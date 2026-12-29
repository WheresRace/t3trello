import { moveIssue } from "./actions.ts";
import { issueLane, same, type GitHub, type IssueDetail } from "./model.ts";
import type { Journal, Runner } from "./pickup.ts";
import type { Model, Plan } from "./plans.ts";
import { reviewAssignment, topics, type Rules } from "./review.ts";

export type Activity = {
  number: number;
  time: number;
  state: "held" | "starting" | "started" | "unlinked" | "failed";
  message: string;
};
type Settings = Rules & {
  version: string;
  enabledAt: number;
  routes: string;
  seen: number[];
  history: Activity[];
  starts: number[];
};
const maxHistory = 60;
const asPlan = (m: Model): Plan => ({
  mode: "sequential",
  steps: [{ driver: m.driver, model: m.model, role: "Implement", instructions: "" }],
});
const unchanged = (a: IssueDetail, b: IssueDetail) =>
  a.title === b.title &&
  a.body === b.body &&
  a.url === b.url &&
  a.number === b.number &&
  same(a.author?.login, b.author?.login) &&
  same(a.viewer, b.viewer);

// One rule per device, environment, project and repository. Never derive a rule from issue content.
export function assignments(api: GitHub, runner: Runner, journal: Journal, prefix: string) {
  const key = prefix + "assigned";
  function settings(): Settings | null {
    try {
      const s = JSON.parse(journal.get(key) ?? "null") as Settings | null;
      return s &&
        typeof s.version === "string" &&
        s.viewer &&
        s.goal &&
        s.routes &&
        Array.isArray(s.allowed) &&
        s.allowed.length &&
        s.allowed.length <= 12 &&
        Number.isSafeInteger(s.enabledAt) &&
        Array.isArray(s.seen) &&
        Array.isArray(s.history) &&
        Array.isArray(s.starts) &&
        Number.isInteger(s.limit) &&
        s.limit > 0 &&
        s.limit <= 10
        ? s
        : null;
    } catch {
      return null;
    }
  }
  const routing = (allowed: Model[]) =>
    JSON.stringify(allowed.map((m) => runner.binding(asPlan(m))));
  async function enable(input: Rules) {
    const { viewer, goal, limit } = input;
    if (!viewer) throw new Error("Connect your GitHub account before enabling assigned work.");
    if (!topics(goal).length || goal.length > 400)
      throw new Error("Name the project features or areas that are in scope.");
    if (!Number.isInteger(limit) || limit < 1 || limit > 10)
      throw new Error("Choose a limit of 1–10 starts per hour.");
    const allowed = input.allowed.map(({ driver, model }) => ({ driver, model }));
    if (!allowed.length || allowed.length > 12)
      throw new Error("Choose a default model and up to eleven more models.");
    const routes = routing(allowed);
    const old = settings();
    const baseline = await api.assigned(viewer);
    if (settings()?.version !== old?.version)
      throw new Error("Settings changed in another window. Reopen Pickup.");
    const seen = [...new Set([...(old?.seen ?? []), ...baseline.map((i) => i.number)])];
    const config: Settings = {
      viewer,
      goal: goal.trim(),
      allowed,
      limit,
      routes,
      seen,
      history: old?.history ?? [],
      starts: old?.starts ?? [],
      enabledAt: Date.now(),
      version: crypto.randomUUID(),
    };
    await journal.lock(key, async () => {
      if (settings()?.version !== old?.version) throw new Error("Settings changed. Reopen Pickup.");
      journal.set(key, JSON.stringify(config));
    });
    return config;
  }
  function disable() {
    // Invalidate all pending scans immediately, even during an outstanding read.
    journal.set(key, null);
  }
  function change(version: string, update: (s: Settings) => void) {
    const latest = settings();
    if (latest?.version !== version) return false;
    update(latest);
    journal.set(key, JSON.stringify(latest));
    return true;
  }
  function markManual(number: number) {
    const s = settings();
    if (!s) return;
    if (s.history.some((e) => e.number === number && e.state === "starting"))
      throw new Error("Auto-pickup is starting this issue. Check T3 threads first.");
    if (!s.seen.includes(number)) change(s.version, (config) => config.seen.push(number));
  }
  const latest = (number: number) => settings()?.history.find((e) => e.number === number);
  async function scan(): Promise<Activity[]> {
    const config = settings();
    if (!config) return [];
    const { version, viewer } = config;
    const assigned = await api.assigned(viewer);
    const fresh = assigned.filter((i) => !config.seen.includes(i.number));
    if (!fresh.length || settings()?.version !== version) return [];
    const team = await api.candidates();
    const authors = [viewer, ...team.people.map((p) => p.login)];
    const results: Activity[] = [];
    for (const row of fresh) {
      const n = row.number;
      if (settings()?.version !== version) break;
      await journal.lock(prefix + n, async () => {
        const now = settings();
        if (!now || now.version !== version || now.seen.includes(n)) return;
        // A manual request or explicit per-card Pickup always wins.
        if (journal.get(prefix + n) !== null) {
          markManual(n);
          return;
        }
        const record = (state: Activity["state"], message: string) => {
          const entry = { number: n, state, time: Date.now(), message };
          const stored = change(version, (s) => {
            if (!s.seen.includes(n)) s.seen.push(n);
            s.history = [entry, ...s.history.filter((item) => item.number !== n)].slice(
              0,
              maxHistory,
            );
            if (state === "starting")
              s.starts = [...s.starts.filter((time) => time > Date.now() - 3600000), Date.now()];
          });
          if (stored && state !== "starting") results.push(entry);
          return stored;
        };
        const hold = (reason: string) => {
          record("held", reason);
        };
        if (!Number.isSafeInteger(n) || n <= 0 || !row.assignees.some((p) => same(p.login, viewer)))
          return;
        if (
          !Number.isFinite(Date.parse(row.updatedAt)) ||
          Date.parse(row.updatedAt) < now.enabledAt - 5000
        )
          return hold("This assignment may predate your opt-in");
        // Only a new, confirmed, current assignment can use the local rule.
        const issue = await api.issue(n);
        if (issue.number !== n || issue.url !== row.url || issue.title !== row.title)
          return hold("GitHub returned inconsistent issue details");
        const review = reviewAssignment(issue, now, authors);
        if (!review.ok) return hold(review.reason);
        try {
          if (routing(now.allowed) !== now.routes) return hold("Project or model routing changed");
          runner.binding(review.plan);
        } catch {
          return hold("One of the approved models is no longer available");
        }
        const verified = await api.issue(n);
        if (!unchanged(issue, verified) || !reviewAssignment(verified, now, authors).ok)
          return hold("The card changed during review");
        const live = settings();
        if (
          !live ||
          live.version !== version ||
          live.seen.includes(n) ||
          journal.get(prefix + n) !== null
        )
          return;
        // Serialize budget reservations across windows, including different issues.
        const reserved = await journal.lock(key, async () => {
          const active = settings();
          if (!active || active.version !== version || active.seen.includes(n)) return false;
          if (active.starts.filter((time) => time > Date.now() - 3600000).length >= active.limit) {
            hold("Hourly start limit reached");
            return false;
          }
          return record("starting", "Starting in T3");
        });
        if (!reserved || settings()?.version !== version) return;
        try {
          const current =
            issueLane(verified) === "todo" ? await moveIssue(api, verified, "doing") : verified;
          if (settings()?.version !== version) return;
          if (
            !unchanged(issue, current) ||
            issueLane(current) !== "doing" ||
            !reviewAssignment(current, now, authors).ok
          )
            return hold("The issue or ownership changed before launch");
          if (routing(now.allowed) !== now.routes)
            return hold("Routing changed. Review the model settings.");
          const result = await runner.start({
            cards: [current],
            worktree: true,
            plan: review.plan,
            text: review.text,
            title: "#" + n + " · " + current.title,
          });
          record(
            result.linked ? "started" : "unlinked",
            result.linked
              ? "Started a supervised chat"
              : "Started. Link the GitHub issue manually.",
          );
        } catch {
          // Don't store provider errors, paths or issue bodies in the journal.
          record("failed", "Start unconfirmed. Check T3 threads and issue status.");
        }
      });
    }
    return results;
  }
  return { settings, enable, disable, latest, scan, markManual };
}
