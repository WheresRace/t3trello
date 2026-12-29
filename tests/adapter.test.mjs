import assert from "node:assert/strict";
import { registerHooks } from "node:module";
import test from "node:test";
import { appAtomRegistry as host } from "./host.fixture.mjs";
import { changeOwner, changePull, requestReviewer } from "../src/board/actions.ts";
import { makeJobs } from "../src/board/tasks.ts";
import { withPlan, readPlan } from "../src/board/plans.ts";
import { sampleGitHub, states } from "../src/board/sample.ts";

// Substitute only the host imports in the production adapter. Resolve the real board code normally.
const adapter = new URL("../src/t3.ts", import.meta.url).href;
const runner = new URL("../src/runner.ts", import.meta.url).href;
const fixture = new URL("./host.fixture.mjs", import.meta.url).href;
const hooks = registerHooks({
  resolve(name, context, next) {
    if (
      [adapter, runner].includes(context.parentURL) &&
      /^(?:@t3tools\/|~\/|\.\.\/pullRequest\/)/.test(name)
    ) {
      return { url: fixture, shortCircuit: true };
    }
    return next(name, context);
  },
});
const { nativeGitHub } = await import(adapter);
const { nativeRunner } = await import(runner);
hooks.deregister();

const repo = { id: "project-B", name: "test/repository", host: "github.com" };
const thread = { environmentId: "test-server", threadId: "thread-A" };
const ref = { projectId: repo.id, host: repo.host, tracker: "github", scope: repo.name };
const pr = { projectId: repo.id, host: repo.host, repository: repo.name, number: 127 };
const record = {
  ...(await sampleGitHub().issue(128)),
  ...ref,
  key: "128",
  writable: true,
  capabilities: { assignees: true, labels: true },
  viewerPermissions: { setState: true, assignees: true, labels: true },
  linkedPullRequests: [],
};
const pull = {
  ...(await sampleGitHub().pull(127)),
  ...pr,
  provider: "github",
  isDraft: false,
  headBranch: "feature",
  baseBranch: "main",
  headSha: "a".repeat(40),
  reviewDecision: "approved",
  capabilities: { actions: ["merge", "draft"], mergeMethods: ["squash", "rebase"] },
  viewerPermissions: { actions: ["merge"] },
  mergeCapabilities: { squash: true, merge: true, rebase: false },
  checks: [{ name: "Test", status: "success" }],
};
function connection(dispatch) {
  host.dispatch = async (name, { environmentId, input }, options) => {
    assert.equal(environmentId, thread.environmentId);
    assert.equal(input.projectId, repo.id);
    assert.equal(input.host, repo.host);
    return { _tag: "Success", value: await dispatch(name, input, options) };
  };
  return nativeGitHub(repo, thread);
}

test("list pages exclude neighboring repositories, preserve cursors and surface partial errors", async () => {
  const api = connection((name, input, options) => {
    assert.ok(options.signal instanceof AbortSignal);
    const blank = { entries: [], errors: [], nextCursors: {}, viewers: {} };
    assert.equal(input.state, "all");
    if (input.query) return blank;
    if (name === "pulls.list")
      return {
        ...blank,
        viewers: { "github.com": "alex" },
        entries: [pull, { ...pull, number: 250, repository: "another/project" }],
      };
    assert.equal(name, "issues.list");
    if (input.cursors) {
      assert.deepEqual(input.cursors, { github: "here" });
      return {
        ...blank,
        entries: [{ ...record, key: "5" }],
        errors: [{ message: "Delayed page" }],
      };
    }
    assert.equal(input.refresh, true);
    return {
      ...blank,
      nextCursors: { github: "here" },
      entries: [
        record,
        { ...record, key: "33", scope: "other/project" },
        { ...record, key: "99", host: "other.example" },
      ],
    };
  });
  const first = await api.list(undefined, new AbortController().signal);
  assert.deepEqual(first.cards.map((c) => c.number).sort(), [127, 128]);
  assert.equal(first.viewer, "alex");
  assert.deepEqual(first.next, { issues: { github: "here" } });
  const all = await api.list(first.next, new AbortController().signal);
  assert.deepEqual(
    all.cards.map((c) => c.number),
    [5],
  );
  assert.deepEqual(all.next, {});
  assert.deepEqual(all.warnings, ["Delayed page"]);
});

test("create, claim and move use the selected project even in another project's thread", async () => {
  const fields = { title: "Fixture", body: "a description", labels: ["Design"], assignees: [] };
  const writes = [];
  const issue = structuredClone(record);
  const api = connection((name, input, options) => {
    if (name === "issues.detail") {
      assert.equal(options.refresh, true);
      assert.deepEqual(input, { ...ref, key: "128" });
      return structuredClone(issue);
    }
    writes.push([name, input]);
    if (name === "issues.create") return { key: "128" };
    if (name === "issues.update") issue.assignees = input.assignees.map((login) => ({ login }));
    if (name === "issues.setState") issue.state = states.find((s) => s.name === input.state);
  });
  const number = await api.create(fields);
  const claimed = await changeOwner(api, await api.issue(number), false, "alex");
  assert.deepEqual(claimed.assignees, [{ login: "alex" }]);
  assert.equal(claimed.state.name, "In progress");
  assert.deepEqual(writes, [
    ["issues.create", { ...ref, ...fields }],
    ["issues.update", { ...ref, key: "128", assignees: ["alex"] }],
    ["issues.setState", { ...ref, key: "128", state: "In progress" }],
  ]);
});

test("the final in-queue merge callback rejects changed checks, branches, SHA and methods", async () => {
  let detail = structuredClone(pull);
  let actions = 0;
  const api = connection((name, input, options) => {
    if (name === "pulls.detail") {
      assert.equal(options.refresh, true);
      assert.deepEqual(input, { ...pr, allowStale: false });
      return structuredClone(detail);
    }
    assert.equal(name, "pulls.runAction");
    actions++;
    const { resolveMergeMethod, ...params } = input;
    assert.deepEqual(params, { ...pr, action: "merge", expectedHeadSha: pull.headSha });
    for (const patch of [
      { baseBranch: "release" },
      { headSha: "b".repeat(40) },
      { checks: [{ status: "pending" }] },
      { mergeCapabilities: { squash: false } },
      { viewerPermissions: { actions: [] } },
      { autoMergeEnabled: true },
    ]) {
      assert.throws(() => resolveMergeMethod({ ...pull, ...patch }));
    }
    assert.equal(resolveMergeMethod(detail), "squash");
    detail = { ...detail, state: "merged" };
  });
  const reviewed = await api.pull(127);
  assert.deepEqual(reviewed.methods, ["squash"]);
  assert.deepEqual(reviewed.allowed, ["merge"]);
  const finished = await changePull(api, reviewed, "done", "squash");
  assert.equal(finished.state, "merged");
  assert.equal(actions, 1);
});

test("a complete assignment snapshot verifies the viewer and repository across all pages", async () => {
  const api = connection((name, input) => {
    assert.equal(name, "issues.list");
    assert.equal(input.assignee, "alex");
    const row = { ...record, assignees: [{ login: "Alex" }] };
    return input.cursors
      ? { entries: [{ ...row, key: "120" }], nextCursors: {}, errors: [] }
      : {
          entries: [
            row,
            { ...row, key: "129", scope: "elsewhere/project" },
            { ...row, key: "131", assignees: [] },
          ],
          nextCursors: { github: "second" },
          errors: [],
        };
  });
  assert.deepEqual(
    (await api.assigned("alex")).map((c) => c.number),
    [128, 120],
  );
  const incomplete = connection(() => ({
    entries: [],
    nextCursors: {},
    errors: [{ message: "Rate limited" }],
  }));
  await assert.rejects(incomplete.assigned("alex"), /Rate limited/);
});

const provider = {
  driver: "fixture",
  instanceId: "local-1",
  enabled: true,
  installed: true,
  status: "ready",
  auth: { status: "authenticated" },
  models: [
    { slug: "build", name: "Builder" },
    { slug: "review", name: "Reviewer" },
  ],
};
const task = {
  cards: [record, pull],
  worktree: true,
  text: "Test job",
  title: "Test",
  plan: {
    mode: "sequential",
    steps: [
      { driver: "fixture", model: "build", role: "Implement", instructions: "" },
      { driver: "fixture", model: "review", role: "Review", instructions: "" },
    ],
  },
};
test("actual runner routes the lead into the selected project, links original issues and PRs, and offers the new chat", async () => {
  const calls = [];
  host.dispatch = async (name, request) => {
    calls.push([name, request]);
    return { _tag: "Success" };
  };
  let opened;
  const target = nativeRunner(
    repo,
    thread.environmentId,
    "/project/C",
    [provider],
    { id: "C", title: "Mobile" },
    (id) => (opened = id),
  );
  const receipt = await target.start(task);
  assert.equal(receipt.linked, true);
  assert.deepEqual(
    calls.map(([name]) => name),
    ["thread.start", "thread.issue", "thread.pr"],
  );
  const { environmentId, input } = calls[0][1];
  assert.equal(environmentId, thread.environmentId);
  assert.equal(input.bootstrap.createThread.projectId, "C");
  assert.equal(input.bootstrap.runSetupScript, false);
  assert.deepEqual(input.bootstrap.prepareWorktree, {
    projectCwd: "/project/C",
    requireWorktree: true,
  });
  assert.equal(input.runtimeMode, "approval-required");
  assert.equal(input.bootstrap.createThread.runtimeMode, "approval-required");
  assert.deepEqual(input.modelSelection, { instanceId: "local-1", model: "build" });
  assert.equal(input.message.text, "Test job");
  assert.equal(calls[1][1].input.projectId, repo.id);
  assert.equal(calls[1][1].input.threadId, input.threadId);
  assert.equal(calls[2][1].input.threadId, input.threadId);
  receipt.open();
  assert.equal(opened, "task-chat");
});
test("runner rejects ambiguous or disconnected routes, denied environments, and unconfirmed startup without retrying", async () => {
  for (const sources of [
    [],
    [provider, provider],
    [{ ...provider, enabled: false }],
    [{ ...provider, supportedRuntimeModes: ["full-access"] }],
    [{ ...provider, auth: { status: "unauthenticated" } }],
  ]) {
    const target = nativeRunner(repo, thread.environmentId, "/project", sources);
    assert.throws(() => target.binding(task.plan), /connected provider/);
  }
  const target = nativeRunner(repo, thread.environmentId, "/project", [provider]);
  host.operate = false;
  try {
    assert.throws(() => target.binding(task.plan), /connection/);
  } finally {
    host.operate = true;
  }
  let starts = 0;
  host.dispatch = async () => {
    starts++;
    return { _tag: "Failure", error: new Error("ambiguous") };
  };
  await assert.rejects(target.start(task), /ambiguous/);
  assert.equal(starts, 1);
  host.dispatch = async (name, { input }) => {
    if (name === "thread.start") {
      starts++;
      assert.equal(input.bootstrap.prepareWorktree, undefined);
      return { _tag: "Success" };
    }
    throw new Error("link failed");
  };
  assert.equal((await target.start({ ...task, worktree: false })).linked, false);
  assert.equal(starts, 2);
});

test("two Codex connections with Astra route High to exactly the chosen instance and never publish the local ID", async () => {
  const model = {
    slug: "gpt-6.3-astra",
    name: "GPT-6.3-Astra",
    capabilities: {
      optionDescriptors: [
        { type: "select", role: "mode", id: "mode", options: [{ id: "bypass", label: "Bypass" }] },
        {
          type: "select",
          id: "reasoningEffort",
          currentValue: "medium",
          options: [
            { id: "medium", label: "Medium" },
            { id: "high", label: "High" },
          ],
        },
      ],
    },
  };
  const connection = (instanceId) => ({
    ...provider,
    driver: "codex",
    instanceId,
    displayName: "Codex",
    models: [model],
  });
  const target = nativeRunner(
    repo,
    thread.environmentId,
    "/project",
    [connection("first"), connection("second")],
    {
      id: "local",
      title: "Launch project",
      defaultModelSelection: { instanceId: "second", model: model.slug },
    },
  );
  assert.equal(target.models.length, 2);
  assert.equal(target.models[0].instanceId, "second");
  assert.notEqual(target.models[0].badge, target.models[1].badge);
  const options = {
    usePlans: false,
    model: { ...target.models[0], effort: "high" },
    worktree: true,
    separate: false,
    note: "",
    claim: false,
  };
  const job = makeJobs(repo.name, target, [pull], options)[0];
  const calls = [];
  host.dispatch = async (name, request) => {
    calls.push([name, request.input]);
    return { _tag: "Success" };
  };
  await target.start(job);
  const selection = {
    instanceId: "second",
    model: model.slug,
    options: [{ id: "reasoningEffort", value: "high" }],
  };
  assert.deepEqual(calls[0][1].modelSelection, selection);
  assert.deepEqual(calls[0][1].bootstrap.createThread.modelSelection, selection);
  assert.equal(calls[0][1].runtimeMode, "approval-required");
  assert.doesNotMatch(job.text, /instanceId|Connection 2/);
  const body = withPlan("Build the feature", job.plan);
  assert.doesNotMatch(body, /instanceId|second/);
  const parsed = readPlan(body).plan;
  assert.equal(parsed.steps[0].effort, "high");
  assert.throws(() => target.binding(parsed), /Multiple connections/);
  const external = body.replace('"driver":', '"instanceId": "first", "driver":');
  assert.equal(readPlan(external).invalid, true);
  const planned = makeJobs(repo.name, target, [{ ...record, body }], {
    ...options,
    usePlans: true,
    connections: [target.models[1]],
  })[0];
  assert.equal(planned.plan.steps[0].instanceId, "first");
  assert.throws(
    () => target.binding({ ...job.plan, steps: [{ ...job.plan.steps[0], instanceId: "missing" }] }),
    /connected provider/,
  );
  assert.throws(
    () => target.binding({ ...job.plan, steps: [{ ...job.plan.steps[0], effort: "bypass" }] }),
    /reasoning/,
  );
});

test("request a PR review by stable identity after rechecking access, account, head and membership", async () => {
  const person = { login: "tester", kind: "user", id: "user-9", isRequested: false };
  const teammate = { login: "repo/docs", kind: "team", id: "team-3", isRequested: false };
  const latest = {
    ...pull,
    viewer: "alex",
    capabilities: {
      ...pull.capabilities,
      reviewers: { listCandidates: true, request: true, searchCandidates: true },
    },
    viewerPermissions: { ...pull.viewerPermissions, requestReviewers: true },
  };
  const commands = [];
  let candidate = { ...person };
  const api = connection((name, input) => {
    assert.equal(input.number, 127);
    assert.equal(input.repository, repo.name);
    if (name === "pulls.detail") return latest;
    if (name === "pulls.reviewerCandidates") return { truncated: true, candidates: [teammate] };
    if (name === "pulls.reviewerSearch") {
      assert.equal(input.query, "tester");
      return { truncated: false, candidates: [candidate] };
    }
    assert.equal(name, "pulls.requestReviewers");
    commands.push(input);
  });
  const shown = await api.pull(127);
  await requestReviewer(api, shown, person);
  await requestReviewer(api, shown, teammate);
  assert.deepEqual(
    commands,
    [person, teammate].map(({ id, kind }) => ({
      ...pr,
      reviewers: [{ id, kind }],
      requested: true,
    })),
  );
  candidate = { ...person, isRequested: true };
  await assert.rejects(requestReviewer(api, shown, person), /already/);
  candidate = { ...person, id: "replaced" };
  await assert.rejects(requestReviewer(api, shown, person), /no longer available/);
  await assert.rejects(
    requestReviewer(api, shown, { ...person, login: shown.author.login }),
    /author/,
  );
  latest.viewer = "other";
  await assert.rejects(requestReviewer(api, shown, person), /account/);
  latest.viewer = "alex";
  latest.viewerPermissions.requestReviewers = false;
  await assert.rejects(requestReviewer(api, shown, person), /can’t request/);
  latest.viewerPermissions.requestReviewers = true;
  latest.headSha = "b".repeat(40);
  await assert.rejects(requestReviewer(api, shown, person), /PR or GitHub account/);
  assert.equal(commands.length, 2);
});
