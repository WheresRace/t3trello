import { changeOwner, describeError, moveIssue } from "./actions.ts";
import { issueLane, same, updateRef, type Detail, type GitHub, type IssueDetail } from "./model.ts";
import { readPlan, workPrompt, type Choice, type Plan } from "./plans.ts";
import { assignments } from "./assignments.ts";

export type Job = { cards: Detail[]; plan: Plan; text: string; title: string; worktree: boolean };
export type Receipt = { linked: boolean; open?: () => void };
export type Runner = {
  models: Choice[];
  // Stable, local routing information. Only its digest is stored, never posted to GitHub.
  binding(plan: Plan): string;
  start(job: Job): Promise<Receipt>;
};
export type Target = Runner & { id: string; name: string; folder: string };
export type PickupState = "waiting" | "starting" | "started" | "unlinked" | "blocked";
type Ticket = {
  state: PickupState;
  signature: string;
  nonce: string;
  connections?: (string | null)[];
};
export type Journal = {
  get(key: string): string | null;
  set(key: string, value: string | null): void;
  keys(): string[];
  lock<T>(key: string, action: () => Promise<T>): Promise<T>;
};
export const pickupEvent = "t3trello-pickup";
export const pickupPrefix = "t3trello:pickup:v1:";

export const localJournal: Journal = {
  get: (key) => localStorage.getItem(key),
  set(key, value) {
    if (value === null) localStorage.removeItem(key);
    else localStorage.setItem(key, value);
    window.dispatchEvent(new Event(pickupEvent));
  },
  keys: () => Object.keys(localStorage).filter((key) => key.startsWith(pickupPrefix)),
  async lock(key, action) {
    if (!navigator.locks) throw new Error("Pickup needs Web Locks. Open the board in T3 Code.");
    return navigator.locks.request(key, action);
  },
};

export function memoryJournal(): Journal {
  const data = new Map<string, string>();
  const locks = new Map<string, Promise<void>>();
  return {
    get: (key) => data.get(key) ?? null,
    set(key, value) {
      if (value === null) data.delete(key);
      else data.set(key, value);
    },
    keys: () => [...data.keys()],
    lock(key, action) {
      const result = (locks.get(key) ?? Promise.resolve()).then(action);
      const release = () => {
        if (locks.get(key) === tail) locks.delete(key);
      };
      const tail: Promise<void> = result.then(release, release);
      locks.set(key, tail);
      return result;
    },
  };
}

function ticket(journal: Journal, key: string): Ticket | undefined {
  const raw = journal.get(key);
  if (!raw) return;
  const item = JSON.parse(raw) as Ticket;
  if (
    !item ||
    !["waiting", "starting", "started", "unlinked", "blocked"].includes(item.state) ||
    typeof item.nonce !== "string" ||
    (item.connections !== undefined &&
      (!Array.isArray(item.connections) ||
        item.connections.length > 6 ||
        item.connections.some((v) => v !== null && (typeof v !== "string" || !v)))) ||
    !/^[a-f0-9]{64}$/.test(item.signature)
  )
    throw new Error("Unreadable local Pickup record. Clear it and review this issue again.");
  return item;
}

export function pickupBlocker(issue: IssueDetail): string | null {
  if (issue.state.category !== "open" || updateRef(issue))
    return "Pickup needs an open work issue.";
  if (!issue.viewer) return "Sign in to GitHub to use Pickup.";
  if (issue.assignees.some((p) => !same(issue.viewer, p.login)))
    return "A teammate is assigned to this issue.";
  if (!issue.assignees.length && !issue.access.assign)
    return "Pickup needs permission to claim this issue.";
  return null;
}

function connectedPlan(issue: IssueDetail, connections: Ticket["connections"]): Plan {
  const { plan, invalid } = readPlan(issue.body);
  if (invalid || !plan.steps.length)
    throw new Error("Select at least one model before enabling Pickup.");
  if (!connections) return plan;
  if (connections.length !== plan.steps.length)
    throw new Error("The model plan changed. Reopen this issue.");
  return {
    ...plan,
    steps: plan.steps.map((step, i) => {
      const instanceId = connections[i];
      return instanceId ? { ...step, instanceId } : step;
    }),
  };
}

async function signature(
  key: string,
  issue: IssueDetail,
  runner: Runner,
  connections: Ticket["connections"],
) {
  const plan = connectedPlan(issue, connections);
  const scope = JSON.stringify([
    key,
    issue.url,
    issue.viewer?.toLowerCase(),
    issue.title,
    issue.body,
    runner.binding(plan),
  ]);
  const digest = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(scope));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, "0")).join("");
}

export type PickupResult = { issue: IssueDetail; state: PickupState };
export function pickups(github: GitHub, runner: Runner, scope: string, journal: Journal) {
  const prefix = pickupPrefix + scope + ":";
  const keyFor = (n: number) => prefix + n;
  function status(n: number) {
    try {
      return ticket(journal, keyFor(n))?.state;
    } catch {
      return journal === localJournal ? undefined : ("blocked" as const);
    }
  }
  function waiting() {
    return journal
      .keys()
      .filter((k) => k.startsWith(prefix))
      .map((k) => Number(k.slice(prefix.length)))
      .filter((n) => Number.isSafeInteger(n) && n > 0 && status(n) === "waiting");
  }
  async function cancel(n: number) {
    const key = keyFor(n);
    return journal.lock(key, async () => {
      const current = ticket(journal, key);
      if (current?.state !== "waiting")
        throw new Error("This Pickup is no longer waiting. Check T3 threads.");
      journal.set(key, null);
    });
  }
  async function arm(issue: IssueDetail, expected: PickupState | undefined, approved?: Plan) {
    const key = keyFor(issue.number);
    const blocked = pickupBlocker(issue);
    if (blocked) throw new Error(blocked);
    const connections = approved?.steps.some((s) => s.instanceId)
      ? approved.steps.map((s) => s.instanceId ?? null)
      : undefined;
    const next: Ticket = {
      state: "waiting",
      ...(connections ? { connections } : {}),
      signature: await signature(key, issue, runner, connections),
      nonce: crypto.randomUUID(),
    };
    return journal.lock(key, async () => {
      const previous = ticket(journal, key);
      if (previous?.state !== expected || expected === "starting" || expected === "waiting")
        throw new Error("Pickup changed. Reopen this issue and check its current status.");
      journal.set(key, JSON.stringify(next));
      return attempt(issue.number, next);
    });
  }
  async function check(n: number) {
    const key = keyFor(n);
    if (status(n) !== "waiting") return;
    return journal.lock(key, async () => {
      const pending = ticket(journal, key);
      if (pending?.state === "waiting") return attempt(n, pending);
    });
  }

  async function attempt(n: number, pending: Ticket): Promise<PickupResult> {
    const key = keyFor(n);
    // A transient read failure leaves the waiting ticket intact. No writes have occurred.
    let issue = await github.issue(n);
    const record = (state: PickupState) => journal.set(key, JSON.stringify({ ...pending, state }));
    const verify = async () => {
      const blocked = pickupBlocker(issue);
      if (blocked) throw new Error(blocked);
      if (
        issue.number !== n ||
        (await signature(key, issue, runner, pending.connections)) !== pending.signature
      )
        throw new Error("The issue, GitHub account or model routing changed. Review it again.");
    };
    try {
      await verify();
      if (issueLane(issue) !== "todo") return { state: "waiting", issue };
      // Consume before any side effect. An ambiguous result must never trigger another run.
      record("starting");
      issue = issue.assignees.length
        ? await moveIssue(github, issue, "doing")
        : await changeOwner(github, issue, false, issue.viewer);
      await verify();
      if (
        issueLane(issue) !== "doing" ||
        issue.assignees.length !== 1 ||
        !same(issue.assignees[0]?.login, issue.viewer)
      )
        throw new Error("GitHub didn’t confirm your exclusive claim in In progress.");
      const plan = connectedPlan(issue, pending.connections);
      const result = await runner.start({
        cards: [issue],
        plan,
        text: workPrompt(issue),
        title: "#" + n + " · " + issue.title,
        worktree: true,
      });
      const state = result.linked ? "started" : "unlinked";
      record(state);
      return { state, issue };
    } catch (error) {
      record("blocked");
      throw new Error(
        "Pickup stopped for #" +
          n +
          ". " +
          describeError(error) +
          " Check ownership and T3 threads before retrying.",
      );
    }
  }
  const assigned = assignments(github, runner, journal, prefix);
  return {
    models: runner.models,
    validate: (plan: Plan) => runner.binding(plan),
    status,
    waiting,
    cancel,
    arm,
    check,
    assigned,
  };
}
export type Pickups = ReturnType<typeof pickups>;

export function pickupMessage(n: number, state: PickupState, sample: boolean) {
  const id = "#" + n;
  if (state === "waiting") return "Pickup is waiting for " + id + " to reach To do.";
  if (state === "starting") return "Starting " + id + ". Check T3 threads before retrying.";
  if (state === "blocked")
    return "Pickup stopped for " + id + ". Check the issue and T3 threads before retrying.";
  if (state === "unlinked")
    return "Started " + id + " in T3. Link the issue manually in the new thread.";
  return (sample ? "Simulated Pickup for " : "Started a T3 thread for ") + id + ".";
}
