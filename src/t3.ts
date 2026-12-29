import {
  IssueTrackerKind,
  type IssueListEntry,
  type ProjectId,
  type PullRequestDetail,
  type PullRequestListEntry,
  type ScopedThreadRef,
} from "@t3tools/contracts";
import {
  executeAtomQuery,
  runAtomCommand,
  squashAtomCommandFailure,
  type AtomCommandResult,
} from "@t3tools/client-runtime/state/runtime";
import { pullRequestHostAnswer } from "@t3tools/client-runtime/state/pull-requests";
import { appAtomRegistry as registry } from "~/rpc/atomRegistry";
import { issueEnvironment as issues, refreshIssueLists } from "~/state/issues";
import { pullRequestEnvironment as pulls } from "~/state/pullRequests";
import { useRightPanelStore } from "~/rightPanelStore";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import { pullRequestChecksState } from "../pullRequest/pullRequestPresentation";
import { describeError } from "./board/actions.ts";
import {
  mergeBlocker,
  same,
  updateRef,
  visibleCards,
  type Card,
  type GitHub,
  type Issue,
  type Method,
  type Pull,
  type PullDetail,
  type PageCursors,
  type Repo,
} from "./board/model.ts";

export type ProjectRepo = Repo & { id: ProjectId };

function unwrap<T>(result: AtomCommandResult<T, unknown>): T {
  if (result._tag === "Success") return result.value;
  throw new Error(
    readableFailure(
      squashAtomCommandFailure(result),
      "Check GitHub access for this T3 Code project.",
    ),
  );
}

function issueCard(item: IssueListEntry): Issue {
  return {
    kind: "issue",
    number: Number(item.key),
    title: item.title,
    url: item.url,
    updatedAt: item.updatedAt,
    author: item.author,
    labels: item.labels,
    assignees: item.assignees,
    state: item.state,
    commentCount: item.commentCount,
  };
}

function pullCard(item: PullRequestListEntry | PullRequestDetail): Pull {
  return {
    kind: "pr",
    number: item.number,
    title: item.title,
    url: item.url,
    updatedAt: item.updatedAt,
    author: item.author,
    labels: item.labels,
    state: item.state,
    draft: item.isDraft,
    head: item.headBranch,
    base: item.baseBranch,
    review: item.reviewDecision ?? null,
    checks: "checks" in item ? pullRequestChecksState(item.checks) : (item.checksState ?? null),
    mergeability: item.mergeability,
    requested: "viewerReviewRequested" in item && item.viewerReviewRequested,
  };
}

function pullDetails(item: PullRequestDetail): PullDetail {
  return {
    ...pullCard(item),
    reviewerAccess: {
      allowed: !!(
        item.capabilities.reviewers?.request &&
        item.capabilities.reviewers.listCandidates &&
        item.viewerPermissions.requestReviewers
      ),
      search: !!item.capabilities.reviewers?.searchCandidates,
      viewer: item.viewer ?? null,
    },
    reviewers: item.reviewers ?? [],
    sha: item.headSha ?? null,
    body: item.body,
    queued: Boolean(item.autoMergeEnabled || item.mergeQueue),
    checksIncomplete:
      !!item.workflowApprovalsRequired ||
      item.checks.some((check) => check.placeholder) ||
      (item.capabilities.checksAlwaysReport === true && item.checks.length === 0),
    runs: item.checks,
    allowed: (["draft", "ready", "merge", "close", "reopen"] as const).filter(
      (action) =>
        item.capabilities.actions.includes(action) &&
        item.viewerPermissions.actions.includes(action),
    ),
    methods: (["squash", "merge", "rebase"] as const).filter(
      (method) => item.mergeCapabilities[method] && item.capabilities.mergeMethods.includes(method),
    ),
  };
}

const options = { reportFailure: false } as const;

// Keep authentication, project routing, access checks, and write scheduling inside T3.
export function nativeGitHub(
  repo: ProjectRepo,
  thread: ScopedThreadRef | Pick<ScopedThreadRef, "environmentId">,
): GitHub {
  const { environmentId } = thread;
  const projectId = repo.id;
  const host = repo.host;
  const scope = { projectId, host, scope: repo.name, tracker: IssueTrackerKind.make("github") };
  const issueRef = (number: number) => ({ ...scope, key: String(number) });
  const pullRef = (number: number) => ({ projectId, host, repository: repo.name, number });
  const api: GitHub = {
    async assigned(viewer) {
      const items = new Map<number, Issue>();
      let cursors: Readonly<Record<string, string>> | undefined;
      // A partially loaded baseline could mistake old assignments for new work.
      for (let page = 0; page < 20; page++) {
        const result = unwrap(
          await runAtomCommand(
            registry,
            issues.listPage,
            {
              environmentId,
              input: {
                projectId,
                host,
                state: "open",
                assignee: viewer,
                limit: 100,
                ...(cursors ? { cursors } : { refresh: true }),
              },
            },
            options,
          ),
        );
        if (result.errors.length) throw new Error(result.errors[0]!.message);
        for (const row of result.entries) {
          if (row.tracker !== "github" || !same(row.host, host) || !same(row.scope, repo.name))
            continue;
          const issue = issueCard(row);
          if (
            issue.state.category === "open" &&
            issue.assignees.some((p) => same(p.login, viewer)) &&
            !updateRef(issue)
          )
            items.set(issue.number, issue);
        }
        cursors = result.nextCursors;
        if (!Object.keys(cursors).length) return [...items.values()];
      }
      throw new Error("Too many assigned issues to verify the full list. Auto-pickup is paused.");
    },
    cacheScope: JSON.stringify([
      environmentId,
      projectId,
      host.toLowerCase(),
      repo.name.toLowerCase(),
    ]),
    // A continuation reads only the streams that still have pages. "all" is newest first,
    // so transitions between draft, merged and closed cannot create duplicate streams.
    async list(cursor, signal) {
      signal.throwIfAborted();
      const cards = new Map<number, Card>();
      const warnings = new Set<string>();
      const next: PageCursors = {};
      const viewers = new Map<string, string>();
      let answers = 0;
      const account = (login: string | null | undefined) => {
        if (login) viewers.set(login.toLowerCase(), login);
      };
      const add = (card: Card) => {
        const current = cards.get(card.number);
        if (!current || current.updatedAt < card.updatedAt) cards.set(card.number, card);
      };
      const readIssues = async (stream: "issues" | "updates") => {
        const cursors = cursor?.[stream];
        if (cursor && !cursors) return;
        const result = unwrap(
          await runAtomCommand(
            registry,
            issues.listPage,
            {
              environmentId,
              input: {
                projectId,
                host,
                state: "all",
                limit: 100,
                ...(stream === "updates" ? { query: "T3trello" } : {}),
                ...(cursors ? { cursors } : { refresh: true }),
              },
            },
            { ...options, signal },
          ),
        );
        signal.throwIfAborted();
        answers++;
        for (const error of result.errors) warnings.add(error.message);
        for (const row of result.entries) {
          if (row.tracker !== "github" || !same(row.host, host) || !same(row.scope, repo.name))
            continue;
          const card = issueCard(row);
          if (stream === "issues" || updateRef(card)) add(card);
        }
        if (!result.errors.length && Object.keys(result.nextCursors).length)
          next[stream] = result.nextCursors;
      };
      const readPulls = async () => {
        const cursors = cursor?.pulls;
        if (cursor && !cursors) return;
        const atom = pulls.list({
          environmentId,
          input: {
            projectId,
            host,
            state: "all",
            limit: 90,
            ...(cursors ? { cursors } : {}),
          },
        });
        const result = unwrap(
          await executeAtomQuery(registry, pullRequestHostAnswer(atom), {
            ...options,
            signal,
            refresh: true,
          }),
        );
        signal.throwIfAborted();
        answers++;
        for (const error of result.errors) warnings.add(error.message);
        for (const row of result.entries) {
          if (
            row.provider !== "github" ||
            !same(row.host, host) ||
            !same(row.repository, repo.name)
          )
            continue;
          account(row.viewer);
          add(pullCard(row));
        }
        if (!viewers.size) account(result.viewers[host]);
        if (!result.errors.length && Object.keys(result.nextCursors).length)
          next.pulls = result.nextCursors;
        else if (!result.errors.length && result.truncated)
          warnings.add("GitHub returned a partial PR list without a next page.");
      };
      const reads = await Promise.allSettled([
        readIssues("issues"),
        readIssues("updates"),
        readPulls(),
      ]);
      signal.throwIfAborted();
      for (const read of reads)
        if (read.status === "rejected") warnings.add(describeError(read.reason));
      if (!answers) throw new Error([...warnings].join(" ") || "No GitHub pages were available.");
      if (viewers.size > 1)
        throw new Error("GitHub returned more than one account. Refresh the board.");
      let viewer: string | null = viewers.values().next().value ?? null;
      const entries = [...cards.values()];
      if (!cursor && !viewer) {
        const first = entries.find((card) => card.kind === "issue");
        if (first)
          viewer = await api.issue(first.number, signal).then(
            (item) => item.viewer,
            () => null,
          );
        signal.throwIfAborted();
      }
      const updates = entries
        .map(updateRef)
        .filter((ref) => ref !== null)
        .sort((a, b) => b.number - a.number);
      return { cards: visibleCards(entries), updates, viewer, next, warnings: [...warnings] };
    },
    async issue(number, signal) {
      const atom = issues.detail({ environmentId, input: issueRef(number) });
      issues.oweDetailRefresh(registry, atom);
      const item = unwrap(
        await executeAtomQuery(registry, atom, {
          ...options,
          ...(signal ? { signal } : {}),
          refresh: true,
        }),
      );
      return {
        ...issueCard(item),
        body: item.body,
        viewer: item.viewer,
        states: item.states,
        linked: item.linkedPullRequests,
        access: {
          edit: item.writable && item.capabilities.edit && item.viewerPermissions.edit,
          assign: item.writable && item.capabilities.assignees && item.viewerPermissions.assignees,
          move: item.writable && item.viewerPermissions.setState,
          label: item.writable && item.capabilities.labels && item.viewerPermissions.labels,
        },
      };
    },
    async pull(number, signal) {
      const atom = pulls.detail({
        environmentId,
        input: { ...pullRef(number), allowStale: false },
      });
      return pullDetails(
        unwrap(
          await executeAtomQuery(registry, pullRequestHostAnswer(atom), {
            ...options,
            ...(signal ? { signal } : {}),
            refresh: true,
          }),
        ),
      );
    },
    async reviewers(number, query, signal) {
      const input = pullRef(number);
      const atom = query
        ? pulls.reviewerSearch({ environmentId, input: { ...input, query } })
        : pulls.reviewerCandidates({ environmentId, input });
      return unwrap(
        await executeAtomQuery(registry, atom, {
          ...options,
          ...(signal ? { signal } : {}),
          refresh: true,
        }),
      );
    },
    async requestReview(number, { id, kind }) {
      unwrap(
        await runAtomCommand(
          registry,
          pulls.requestReviewers,
          {
            environmentId,
            input: { ...pullRef(number), reviewers: [{ id, kind }], requested: true },
          },
          options,
        ),
      );
    },
    async candidates(signal) {
      const result = unwrap(
        await executeAtomQuery(
          registry,
          issues.candidates({ environmentId, input: scope }),
          signal ? { ...options, signal } : options,
        ),
      );
      return { people: result.assignees, labels: result.labels };
    },
    async create(fields) {
      const result = unwrap(
        await runAtomCommand(
          registry,
          issues.create,
          { environmentId, input: { ...scope, ...fields } },
          options,
        ),
      );
      refreshIssueLists(environmentId);
      return Number(result.key);
    },
    async update(number, fields) {
      unwrap(
        await runAtomCommand(
          registry,
          issues.update,
          {
            environmentId,
            input: { ...issueRef(number), ...fields },
          },
          options,
        ),
      );
      refreshIssueLists(environmentId);
    },
    async setState(number, state) {
      unwrap(
        await runAtomCommand(
          registry,
          issues.setState,
          { environmentId, input: { ...issueRef(number), state } },
          options,
        ),
      );
      refreshIssueLists(environmentId);
    },
    async act(number, input) {
      const pin =
        input.action === "merge"
          ? {
              expectedHeadSha: input.sha,
              // This callback also engages T3's in-queue permission and stack checks.
              resolveMergeMethod: (latest: PullRequestDetail): Method => {
                const fresh = pullDetails(latest);
                const reason = mergeBlocker(fresh);
                if (
                  reason ||
                  fresh.base !== input.base ||
                  fresh.sha !== input.sha ||
                  !fresh.methods.includes(input.method)
                )
                  throw new Error(reason ?? "This pull request changed. Review it again.");
                return input.method;
              },
            }
          : {};
      unwrap(
        await runAtomCommand(
          registry,
          pulls.runAction,
          {
            environmentId,
            input: { ...pullRef(number), action: input.action, ...pin },
          },
          options,
        ),
      );
    },
    open(card) {
      if (!("threadId" in thread)) return;
      const panel = useRightPanelStore.getState();
      if (card.kind === "issue")
        panel.openIssue(thread, { ...issueRef(card.number), url: card.url });
      else panel.openPullRequest(thread, { ...pullRef(card.number), url: card.url });
    },
  };
  return api;
}
