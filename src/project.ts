import { sourceControlClients } from "@t3tools/client-runtime/source-control-clients";
import type { EnvironmentProject } from "@t3tools/client-runtime/state/shell";
import type { ProjectRepo } from "./t3";

export function projectRepo(project: EnvironmentProject): ProjectRepo | null {
  if (project.isScratch || project.archivedAt) return null;
  const identity = project.repositoryIdentity;
  if (identity?.provider !== "github") return null;
  const name =
    identity.owner && identity.name ? identity.owner + "/" + identity.name : identity.displayName;
  if (!name || !/^[^/]+\/[^/]+$/.test(name)) return null;
  return {
    id: project.id,
    name,
    host: sourceControlClients.changeRequestHost(identity, identity.provider),
  };
}
