import {
  AuthOrchestrationOperateScope,
  IssueTrackerKind,
  type EnvironmentId,
  type ServerProvider,
  type ProjectId,
  type ThreadId,
} from "@t3tools/contracts";
import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import { planThreadPullRequestMutation } from "@t3tools/client-runtime/thread-pull-request-compatibility";
import { environmentServerConfigsAtom } from "~/state/server";
import { runAtomCommand, squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { appAtomRegistry } from "~/rpc/atomRegistry";
import { newMessageId, newThreadId } from "~/lib/utils";
import { readEnvironmentScope } from "~/state/session";
import { threadEnvironment } from "~/state/threads";
import { readableFailure } from "../pullRequest/pullRequestDetail.logic";
import type { ProjectRepo } from "./t3";
import type { Target } from "./board/pickup.ts";
import { modelName, sameModel, type Choice, type Plan } from "./board/plans.ts";

export function pickupScope(repo: ProjectRepo, environmentId: EnvironmentId) {
  return JSON.stringify([environmentId, repo.id, repo.host, repo.name]);
}

export function nativeRunner(
  repo: ProjectRepo,
  environmentId: EnvironmentId,
  cwd: string,
  providers: readonly ServerProvider[],
  destination: { id: ProjectId; title: string } = { id: repo.id, title: repo.name },
  openThread?: (id: ThreadId) => void,
): Target {
  const enabled = providers.filter(
    (p) =>
      p.enabled &&
      p.installed &&
      p.status !== "error" &&
      p.status !== "disabled" &&
      p.auth.status !== "unauthenticated" &&
      p.availability !== "unavailable" &&
      (!p.supportedRuntimeModes || p.supportedRuntimeModes.includes("approval-required")),
  );
  const models: Choice[] = [];
  for (const provider of enabled) {
    for (const item of provider.models) {
      if (
        item.subProvider &&
        provider.subProviders?.some((p) => p.name === item.subProvider && p.unavailableReason)
      )
        continue;
      const choice = { driver: provider.driver, model: item.slug, name: item.name };
      if (!models.some((m) => sameModel(m, choice))) models.push(choice);
    }
  }
  function targets(plan: Plan) {
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      throw new Error("This T3 connection can’t start threads.");
    if (!plan.steps.length) throw new Error("Choose a model to use Pickup.");
    return plan.steps.map((step) => {
      const matches = enabled.filter(
        (p) => p.driver === step.driver && p.models.some((m) => m.slug === step.model),
      );
      if (!models.some((m) => sameModel(m, step)) || matches.length !== 1)
        throw new Error(
          "Pickup needs one connected provider for " +
            modelName(step) +
            ". Choose a model from the list.",
        );
      return { instanceId: matches[0]!.instanceId, model: step.model };
    });
  }
  return {
    id: destination.id,
    name: destination.title,
    folder: cwd,
    models,
    binding: (plan) => JSON.stringify([destination.id, cwd, targets(plan)]),
    async start({ cards, plan, text, title: seed, worktree }) {
      const modelSelection = targets(plan)[0]!;
      const threadId = newThreadId();
      const createdAt = new Date().toISOString();
      const title = seed.slice(0, 120);
      const settings = {
        modelSelection,
        runtimeMode: "approval-required",
        interactionMode: "default",
      } as const;
      const started = await runAtomCommand(
        appAtomRegistry,
        threadEnvironment.startTurn,
        {
          environmentId,
          input: {
            threadId,
            ...settings,
            createdAt,
            message: { messageId: newMessageId(), role: "user", text, attachments: [] },
            bootstrap: {
              createThread: {
                projectId: destination.id,
                title,
                ...settings,
                branch: null,
                worktreePath: null,
                createdAt,
              },
              ...(worktree ? { prepareWorktree: { projectCwd: cwd, requireWorktree: true } } : {}),
              runSetupScript: false,
            },
          },
        },
        { reportFailure: false },
      );
      if (started._tag !== "Success")
        throw new Error(
          readableFailure(squashAtomCommandFailure(started), "T3 couldn’t confirm thread startup."),
        );
      // Linking is best-effort. A missing link must never make us retry the paid turn.
      let complete = true;
      for (const issue of cards)
        try {
          if (issue.kind === "pr") {
            const parsed = sourceControlClients.parseChangeRequestUrl(issue.url)?.link;
            const mutation =
              parsed &&
              planThreadPullRequestMutation({
                capabilities: appAtomRegistry.get(environmentServerConfigsAtom).get(environmentId)
                  ?.environment.capabilities,
                threadId,
                reference: { ...parsed, url: issue.url },
                linked: true,
              });
            if (mutation?.type !== "thread.pull-request.link") {
              complete = false;
              continue;
            }
            const linked = await runAtomCommand(
              appAtomRegistry,
              threadEnvironment.linkPullRequest,
              { environmentId, input: mutation.input },
              { reportFailure: false },
            );
            if (linked._tag !== "Success") complete = false;
            continue;
          }
          const linked = await runAtomCommand(
            appAtomRegistry,
            threadEnvironment.linkIssue,
            {
              environmentId,
              input: {
                threadId,
                projectId: repo.id,
                tracker: IssueTrackerKind.make("github"),
                host: repo.host,
                scope: repo.name,
                key: String(issue.number),
                url: issue.url,
                displayKey: "#" + issue.number,
                title: issue.title,
                source: "manual",
              },
            },
            { reportFailure: false },
          );
          if (linked._tag !== "Success") complete = false;
        } catch {
          complete = false;
        }
      return { linked: complete, ...(openThread ? { open: () => openThread(threadId) } : {}) };
    },
  };
}
