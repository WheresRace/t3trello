export const lanes = [
  { id: "todo", title: "To do" },
  { id: "doing", title: "In progress" },
  { id: "review", title: "In review" },
  { id: "done", title: "Done" },
  { id: "closed", title: "Closed" },
] as const;

export type Lane = (typeof lanes)[number]["id"];
export type OpenLane = Exclude<Lane, "done" | "closed">;
export const isOpenLane = (lane: Lane): lane is OpenLane => lane !== "done" && lane !== "closed";
export type Person = { login: string; avatarUrl?: string | null };
export type Label = { name: string; color: string | null };
export type IssueState = {
  name: string;
  category: "open" | "closed";
  closeReason?: string | undefined;
};
export type Method = "merge" | "squash" | "rebase";
export type Review = "approved" | "changes-requested" | "review-required" | null;
export type Checks = "passing" | "pending" | "failing" | null;
export type Repo = { id: string; name: string; host: string; sample?: boolean };

type Item = {
  number: number;
  title: string;
  url: string;
  updatedAt: string;
  labels: readonly Label[];
  author: Person | null;
};

export type Issue = Item & {
  kind: "issue";
  state: IssueState;
  assignees: readonly Person[];
  commentCount: number;
};

export type Pull = Item & {
  kind: "pr";
  state: "open" | "merged" | "closed";
  draft: boolean;
  base: string;
  head: string;
  review: Review;
  checks: Checks;
  mergeability: "mergeable" | "conflicting" | "unknown";
  requested: boolean;
};

export type Card = Issue | Pull;
export type IssueDetail = Issue & {
  body: string;
  viewer: string | null;
  states: readonly IssueState[];
  access: { assign: boolean; move: boolean; label: boolean; edit: boolean };
  linked: readonly { number: number; title: string; url: string; repository: string }[];
};

export type Reviewer = Person & { id: string; kind: "user" | "team"; isRequested: boolean };
export type ReviewerList = { candidates: readonly Reviewer[]; truncated: boolean };
export type PullDetail = Pull & {
  reviewerAccess: { allowed: boolean; search: boolean; viewer: string | null };
  reviewers: readonly Person[];
  body: string;
  sha: string | null;
  allowed: readonly PullAction["action"][];
  methods: readonly Method[];
  queued: boolean;
  checksIncomplete: boolean;
  runs: readonly { name: string; status: string }[];
};

export type Detail = IssueDetail | PullDetail;
export type UpdateRef = { number: number; name: string; archived: boolean };
export type Snapshot = {
  cards: Card[];
  updates: UpdateRef[];
  viewer: string | null;

  warnings: string[];
};
export type PageCursors = Partial<
  Record<"issues" | "updates" | "pulls", Readonly<Record<string, string>>>
>;
export type BoardPage = Snapshot & { next: PageCursors };
export type NewIssue = { title: string; body: string; labels: string[]; assignees: string[] };
export type IssueFields = { labels?: string[]; assignees?: string[]; body?: string };
export type PullAction =
  | { action: "draft" | "ready" | "close" | "reopen" }
  | { action: "merge"; method: Method; sha: string; base: string };

export interface GitHub {
  cacheScope?: string;
  list(cursor: PageCursors | undefined, signal: AbortSignal): Promise<BoardPage>;
  assigned(viewer: string): Promise<Issue[]>;
  issue(number: number, signal?: AbortSignal): Promise<IssueDetail>;
  pull(number: number, signal?: AbortSignal): Promise<PullDetail>;
  reviewers(number: number, query?: string, signal?: AbortSignal): Promise<ReviewerList>;
  requestReview(number: number, person: Reviewer): Promise<void>;
  candidates(
    signal?: AbortSignal,
  ): Promise<{ people: readonly Person[]; labels: readonly Label[] }>;
  create(input: NewIssue): Promise<number>;
  update(number: number, fields: IssueFields): Promise<void>;
  setState(number: number, name: string): Promise<void>;
  act(number: number, input: PullAction): Promise<void>;
  open(card: Card): void;
}

export const same = (left: string | null | undefined, right: string | null | undefined) =>
  !!left && !!right && left.toLowerCase() === right.toLowerCase();

export const statusLabels: Record<OpenLane, string> = {
  todo: "t3:todo",
  doing: "t3:in-progress",
  review: "t3:in-review",
};

const openLanes = ["todo", "doing", "review"] as const;

function namedLane(name: string): OpenLane | undefined {
  switch (name.trim().toLowerCase()) {
    case "to do":
    case "todo":
    case "backlog":
      return "todo";
    case "in progress":
    case "doing":
      return "doing";
    case "in review":
    case "review":
      return "review";
  }
  return undefined;
}

export function isStatus(label: Label) {
  return openLanes.some((id) => same(label.name, statusLabels[id]));
}

function completed(state: IssueState) {
  return state.closeReason
    ? same(state.closeReason, "completed")
    : /^(done|completed)$/i.test(state.name);
}

export function issueLane(issue: Issue): Lane {
  if (issue.state.category === "closed") return completed(issue.state) ? "done" : "closed";
  const native = namedLane(issue.state.name);
  if (native) return native;
  const marked = openLanes.find((id) => issue.labels.some((l) => same(l.name, statusLabels[id])));
  return marked ?? (issue.assignees.length ? "doing" : "todo");
}

export function laneOf(card: Card): Lane {
  if (card.kind === "issue") return issueLane(card);
  if (card.state !== "open") return card.state === "merged" ? "done" : "closed";
  return card.draft ? "doing" : "review";
}

// Reopening is a single GitHub action. Never silently follow it with a merge or draft change.
export function validMove(card: Card, to: Lane) {
  const from = laneOf(card);
  if (from === to) return false;
  if (card.kind === "issue") return isOpenLane(from) || isOpenLane(to);
  if (card.state === "merged") return false;
  if (card.state === "closed") return to === (card.draft ? "doing" : "review");
  return to !== "todo" && !(card.draft && to === "done");
}

export function laneTitle(lane: Lane) {
  return lanes.find((item) => item.id === lane)!.title;
}

export function issueDestination(
  states: readonly IssueState[],
  lane: Lane,
): IssueState | undefined {
  if (lane === "done") {
    return (
      states.find((s) => s.category === "closed" && s.closeReason === "completed") ??
      states.find((s) => s.category === "closed" && completed(s))
    );
  }
  if (lane === "closed") {
    // A duplicate needs a separate reference. Never pick it to cancel a task.
    return (
      states.find(
        (s) => s.category === "closed" && /^not[ _-]planned$/i.test(s.closeReason ?? ""),
      ) ??
      states.find(
        (s) =>
          s.category === "closed" &&
          (/^cancel(l)?ed$/i.test(s.closeReason ?? "") ||
            (!s.closeReason && /^(not planned|cancelled|canceled)$/i.test(s.name))),
      )
    );
  }
  const matches = states.filter((s) => s.category === "open" && namedLane(s.name) === lane);
  return matches.find((s) => !same(s.name, "backlog")) ?? matches[0];
}

export const updatePrefix = "[T3trello update] ";

export function updateRef(card: Card): UpdateRef | null {
  if (card.kind !== "issue" || !card.title.startsWith(updatePrefix)) return null;
  const name = card.title.slice(updatePrefix.length).trim();
  return name ? { number: card.number, name, archived: card.state.category === "closed" } : null;
}

export function visibleCards(cards: Card[]) {
  return cards
    .filter((card) => !updateRef(card))
    .sort((a, b) => b.updatedAt.localeCompare(a.updatedAt) || b.number - a.number);
}

export function owners(card: Card) {
  return card.kind === "issue" ? card.assignees : card.author ? [card.author] : [];
}

export function myPriority(card: Card, viewer: string | null) {
  const lane = laneOf(card);
  return (
    (lane === "todo" || lane === "doing") &&
    (owners(card).some((p) => same(p.login, viewer)) || (card.kind === "pr" && card.requested))
  );
}

// Both groups retain their existing sort order.
export function prioritizeMine(cards: Card[], viewer: string | null) {
  if (!viewer) return cards;
  const mine: Card[] = [],
    rest: Card[] = [];
  for (const card of cards) (myPriority(card, viewer) ? mine : rest).push(card);
  return [...mine, ...rest];
}

export type Filters = {
  text: string;
  scope: "all" | "mine" | "unclaimed";
  kind: "all" | Card["kind"];
  person: string;
  label: string;
};

export const noFilters: Filters = { text: "", scope: "all", kind: "all", person: "", label: "" };

export function matches(card: Card, filters: Filters, viewer: string | null) {
  if (filters.kind !== "all" && filters.kind !== card.kind) return false;
  const people = owners(card);
  if (
    filters.scope === "mine" &&
    !people.some((p) => same(p.login, viewer)) &&
    !(card.kind === "pr" && card.requested)
  )
    return false;
  if (
    filters.scope === "unclaimed" &&
    (card.kind !== "issue" || people.length || card.state.category !== "open")
  )
    return false;
  if (filters.person && !people.some((p) => same(p.login, filters.person))) return false;
  if (filters.label && !card.labels.some((l) => same(l.name, filters.label))) return false;
  const terms = filters.text.trim().toLowerCase().split(/\s+/);
  const haystack = [
    card.title,
    "#" + card.number,
    ...people.map((p) => "@" + p.login),
    ...card.labels.map((l) => l.name),
  ]
    .join(" ")
    .toLowerCase();
  return terms.every((term) => haystack.includes(term));
}

export function mergeBlocker(pull: PullDetail): string | null {
  if (pull.state !== "open") return "This pull request is no longer open.";
  if (pull.queued) return "GitHub is already handling this merge.";
  if (pull.draft) return "Mark this draft ready for review first.";
  if (!pull.allowed.includes("merge") || !pull.methods.length)
    return "You can’t merge this pull request from here.";
  if (!pull.sha) return "The latest commit could not be verified. Refresh and try again.";
  if (pull.mergeability === "conflicting") return "Resolve the merge conflicts first.";
  if (pull.mergeability !== "mergeable")
    return "GitHub hasn’t confirmed mergeability yet. Refresh to check again.";
  if (pull.review === "changes-requested") return "A reviewer requested changes.";
  if (pull.review === "review-required") return "A required review is outstanding.";
  if (pull.checksIncomplete) return "Some checks could not be verified. Review them on GitHub.";
  if (pull.checks === "failing") return "Resolve the failing checks first.";
  if (pull.checks === "pending") return "Wait for the pending checks to finish.";
  return null;
}
