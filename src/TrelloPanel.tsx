import { useMemo, useState } from "react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { scopedThreadKey, scopeThreadRef } from "@t3tools/client-runtime/environment";
import { useNavigate } from "@tanstack/react-router";
import { buildThreadRouteParams } from "~/threadRoutes";
import type { ProjectId, ScopedThreadRef } from "@t3tools/contracts";
import { useProjects, useQuietThreadShellSelector } from "~/state/entities";
import { ProviderDriverKind } from "@t3tools/contracts";
import { ProviderInstanceIcon } from "../chat/ProviderInstanceIcon";
import { ProviderMark } from "./board/ModelSwitch";
import type { Choice } from "./board/plans.ts";
import { PullRequestMarkdown } from "../pullRequest/PullRequestMarkdown";
import { Board } from "./board/Board";
import { sampleGitHub, sampleRepo, samplePickups, sampleTargets } from "./board/sample";
import { pickups, localJournal } from "./board/pickup.ts";
import { projectRepo } from "./project";
import { nativeRunner, pickupScope } from "./runner";
import { nativeGitHub, type ProjectRepo } from "./t3";

function T3ProviderMark({ choice }: { choice: Choice }) {
  return (
    <ProviderInstanceIcon
      driverKind={ProviderDriverKind.make(choice.driver)}
      displayName={choice.providerName || choice.driver}
      accentColor={choice.accentColor}
      showBadge={false}
      iconClassName="size-4"
    />
  );
}

export default function TrelloPanel({
  thread,
  projectId,
  visible,
}: {
  thread: ScopedThreadRef;
  projectId: ProjectId | undefined;
  visible: boolean;
}) {
  const projects = useProjects();
  const activeModel = useQuietThreadShellSelector(thread, (shell) => shell?.modelSelection);
  const navigate = useNavigate();
  const repos: ProjectRepo[] = [];
  for (const project of projects) {
    if (project.environmentId !== thread.environmentId) continue;
    const repo = projectRepo(project);
    if (repo) repos.push(repo);
  }

  const storageKey = "t3trello:project:" + scopedThreadKey(thread);
  const [selection, setSelection] = useState(() => {
    try {
      return sessionStorage.getItem(storageKey);
    } catch {
      return null;
    }
  });
  const selectRepo = (id: string) => {
    setSelection(id);
    try {
      sessionStorage.setItem(storageKey, id);
    } catch {
      /* session-only preference */
    }
  };
  const selected =
    selection === sampleRepo.id
      ? undefined
      : (repos.find((repo) => repo.id === selection) ??
        repos.find((repo) => repo.id === projectId));
  const [sample] = useState(() => sampleGitHub());
  const [simulation] = useState(() => samplePickups(sample));
  const providers = useEnvironmentProvidersIgnoringCheckedAt();
  const id = selected?.id;
  const name = selected?.name;
  const host = selected?.host;
  const { environmentId, threadId } = thread;
  const github = useMemo(
    () =>
      id && name && host ? nativeGitHub({ id, name, host }, { environmentId, threadId }) : sample,
    [environmentId, threadId, id, name, host, sample],
  );
  const repo = selected ?? sampleRepo;
  const cwd = projects.find(
    (project) => project.id === id && project.environmentId === environmentId,
  )?.workspaceRoot;
  const { queue, targets } = useMemo(() => {
    if (!id || !name || !host) return { queue: simulation, targets: sampleTargets };
    const source = { id, name, host };
    const available = providers.get(environmentId) ?? [];
    const targets = projects
      .filter(
        (p) =>
          p.environmentId === environmentId && !p.archivedAt && !p.isScratch && p.workspaceRoot,
      )
      .map((p) =>
        nativeRunner(
          source,
          environmentId,
          p.workspaceRoot,
          resolveProvidersForCwd(available, p.workspaceRoot),
          p,
          (threadId) =>
            void navigate({
              to: "/$environmentId/$threadId",
              params: buildThreadRouteParams(scopeThreadRef(environmentId, threadId)),
            }),
          p.id === projectId ? activeModel : null,
        ),
      );
    const runner = targets.find((t) => t.id === id) ?? nativeRunner(source, environmentId, "", []);
    return {
      queue: pickups(github, runner, pickupScope(source, environmentId), localJournal),
      targets,
    };
  }, [
    id,
    name,
    host,
    projects,
    navigate,
    providers,
    environmentId,
    github,
    simulation,
    projectId,
    activeModel,
  ]);
  return (
    <ProviderMark.Provider value={repo.sample ? null : T3ProviderMark}>
      <Board
        key={JSON.stringify([environmentId, repo.id, repo.host, repo.name])}
        repo={repo}
        repos={[...repos, sampleRepo]}
        onSelect={selectRepo}
        github={github}
        queue={queue}
        targets={targets}
        visible={visible}
        sampleTeam={repo.sample ? sample.team : undefined}
        renderBody={
          !cwd
            ? undefined
            : (text) => (
                <PullRequestMarkdown
                  text={text}
                  cwd={cwd}
                  environmentId={environmentId}
                  threadRef={thread}
                />
              )
        }
      />
    </ProviderMark.Provider>
  );
}
