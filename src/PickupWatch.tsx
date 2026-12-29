import { useEffect, useRef } from "react";
import { resolveProvidersForCwd } from "@t3tools/client-runtime/providerSkills";
import { AuthOrchestrationOperateScope } from "@t3tools/contracts";
import { useProjects } from "~/state/entities";
import { useEnvironmentProvidersIgnoringCheckedAt } from "~/state/environments";
import { readEnvironmentScope } from "~/state/session";
import { toastManager } from "../ui/toast";
import { describeError } from "./board/actions.ts";
import { pickups, localJournal, pickupMessage, pickupPrefix } from "./board/pickup.ts";
import { projectRepo } from "./project";
import { nativeRunner, pickupScope } from "./runner";
import { nativeGitHub } from "./t3";

export default function PickupWatch() {
  const projects = useProjects();
  const providers = useEnvironmentProvidersIgnoringCheckedAt();
  const running = useRef(false);
  const next = useRef(0);
  useEffect(() => {
    let stopped = false;
    async function scan() {
      if (running.current || Date.now() < next.current) return;
      running.current = true;
      next.current = Date.now() + 20000;
      try {
        const keys = localJournal.keys();
        for (const project of projects) {
          const repo = projectRepo(project);
          const { environmentId, workspaceRoot } = project;
          if (
            !repo ||
            !workspaceRoot ||
            !readEnvironmentScope(environmentId, AuthOrchestrationOperateScope)
          )
            continue;
          const scope = pickupScope(repo, environmentId);
          if (!keys.some((key) => key.startsWith(pickupPrefix + scope + ":"))) continue;
          const available = providers.get(environmentId);
          if (!available?.length) continue;
          const runner = nativeRunner(
            repo,
            environmentId,
            workspaceRoot,
            resolveProvidersForCwd(available, workspaceRoot),
          );
          if (!runner.models.length) continue;
          const queue = pickups(nativeGitHub(repo, { environmentId }), runner, scope, localJournal);
          if (queue.assigned.settings() && !stopped) {
            try {
              const events = await queue.assigned.scan();
              for (const item of events.slice(0, 3))
                toastManager.add({
                  type: item.state === "started" ? "success" : "info",
                  title: repo.name + " #" + item.number,
                  description: item.message,
                });
            } catch {
              // An offline tracker hasn't established any new assignment. Try again later.
            }
          }
          for (const n of queue.waiting()) {
            if (stopped) return;
            try {
              const result = await queue.check(n);
              if (result && result.state !== "waiting")
                toastManager.add({
                  type: "success",
                  title: repo.name,
                  description: pickupMessage(n, result.state, false),
                });
            } catch (error) {
              // Transient reads can retry on the next scan. Only report terminal failures once.
              if (queue.status(n) !== "waiting")
                toastManager.add({
                  type: "error",
                  title: repo.name,
                  description: describeError(error),
                });
            }
          }
        }
      } catch {
        /* Storage may be disabled after an opt-in. Leave the journal untouched. */
      } finally {
        running.current = false;
      }
    }
    void scan();
    const timer = window.setInterval(() => void scan(), 5000);
    return () => {
      stopped = true;
      window.clearInterval(timer);
    };
  }, [projects, providers]);
  return null;
}
