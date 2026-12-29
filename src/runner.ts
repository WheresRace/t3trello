import {
  AuthOrchestrationOperateScope,
  IssueTrackerKind,
  type EnvironmentId,
  type ServerProvider,
  type ModelSelection,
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
import { modelName, sameModel, type Choice, type Plan, type Reasoning } from "./board/plans.ts";

const effortKeys = [
  "reasoningEffort",
  "effort",
  "reasoning",
  "variant",
  "reasoning_effort",
  "thinking_level",
  "thought_level",
  "thinking",
];
function reasoning(model: ServerProvider["models"][number]): Reasoning | undefined {
  const controls = (model.capabilities?.optionDescriptors ?? []).filter((d) => d.type === "select");
  const descriptor =
    controls.find((d) => d.role === "reasoning") ??
    effortKeys.map((id) => controls.find((d) => d.role !== "mode" && d.id === id)).find(Boolean);
  if (!descriptor?.options.length) return;
  const options = descriptor.options.filter(
    (o) => !descriptor.promptInjectedValues?.includes(o.id),
  );
  if (!options.length) return;
  return {
    id: descriptor.id,
    options,
    current:
      options.find((o) => o.id === descriptor.currentValue)?.id ??
      options.find((o) => o.isDefault)?.id,
  };
}

export function pickupScope(repo: ProjectRepo, environmentId: EnvironmentId) {
  return JSON.stringify([environmentId, repo.id, repo.host, repo.name]);
}

export function nativeRunner(
  repo: ProjectRepo,
  environmentId: EnvironmentId,
  cwd: string,
  providers: readonly ServerProvider[],
  destination: { id: ProjectId; title: string; defaultModelSelection?: ModelSelection | null } = {
    id: repo.id,
    title: repo.name,
  },
  openThread?: (id: ThreadId) => void,
  current?: ModelSelection | null,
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
  const preferred = current ?? destination.defaultModelSelection;
  const display = (p: ServerProvider) =>
    p.displayName ||
    (
      {
        codex: "Codex",
        claudeAgent: "Claude",
        antigravity: "Antigravity",
        openrouter: "OpenRouter",
      } as Record<string, string>
    )[p.driver] ||
    p.driver;
  for (const provider of enabled) {
    const siblings = enabled.filter(
      (p) => p.driver === provider.driver && display(p) === display(provider),
    );
    const uniqueBadge =
      provider.badgeLabel &&
      siblings.filter((p) => p.badgeLabel === provider.badgeLabel).length === 1;
    const badge = uniqueBadge
      ? provider.badgeLabel
      : siblings.length > 1
        ? "Connection " + (siblings.indexOf(provider) + 1)
        : undefined;
    for (const item of provider.models) {
      if (
        item.subProvider &&
        provider.subProviders?.some((p) => p.name === item.subProvider && p.unavailableReason)
      )
        continue;
      const control = reasoning(item);
      const active = preferred?.instanceId === provider.instanceId && preferred.model === item.slug;
      const selected =
        active && control ? preferred.options?.find((o) => o.id === control.id)?.value : undefined;
      const effort = control?.options.find((o) => o.id === selected)?.id;
      const choice: Choice = {
        driver: provider.driver,
        model: item.slug,
        name: item.name,
        instanceId: provider.instanceId,
        providerName: display(provider),
        badge,
        accentColor: provider.accentColor,
        reasoning: control,
        preferred: active,
        ...(effort ? { effort } : {}),
      };
      if (!models.some((m) => m.instanceId === choice.instanceId && sameModel(m, choice)))
        models.push(choice);
    }
  }
  models.sort((a, b) => Number(!!b.preferred) - Number(!!a.preferred));
  function targets(plan: Plan) {
    if (!readEnvironmentScope(environmentId, AuthOrchestrationOperateScope))
      throw new Error("This T3 connection can’t start threads.");
    if (!plan.steps.length) throw new Error("Choose a model first.");
    return plan.steps.map((step) => {
      const choices = models.filter(
        (m) => sameModel(m, step) && (!step.instanceId || m.instanceId === step.instanceId),
      );
      if (choices.length !== 1)
        throw new Error(
          choices.length
            ? "Choose a connected provider for " +
              modelName(step) +
              ". Multiple connections offer it."
            : "No connected provider for " +
              modelName(step) +
              " in this project. Choose a different model.",
        );
      const choice = choices[0]!;
      const instances = enabled.filter((p) => p.instanceId === choice.instanceId);
      if (instances.length !== 1)
        throw new Error("Check the connected provider for " + modelName(step) + ".");
      const control = choice.reasoning;
      if (step.effort && !control?.options.some((o) => o.id === step.effort))
        throw new Error("Choose a supported reasoning level for " + choice.name + ".");
      return {
        instanceId: instances[0]!.instanceId,
        model: step.model,
        ...(step.effort && control ? { options: [{ id: control.id, value: step.effort }] } : {}),
      };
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
