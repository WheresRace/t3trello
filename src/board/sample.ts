import {
  same,
  updateRef,
  visibleCards,
  type Detail,
  type GitHub,
  type IssueDetail,
  type IssueState,
  type Label,
  type Person,
  type PullDetail,
  type Repo,
} from "./model.ts";
import { newUpdate } from "./updates.ts";
import { memoryJournal, pickups, type Target } from "./pickup.ts";
import { sameModel, type Choice } from "./plans.ts";

function demoTarget(id: string, name: string): Target {
  const models: Choice[] = [
    {
      driver: "demo",
      model: "builder",
      name: "Builder",
      providerName: "Orbit",
      reasoning: {
        id: "reasoningEffort",
        current: "medium",
        options: [
          { id: "low", label: "Low" },
          { id: "medium", label: "Medium" },
          { id: "high", label: "High" },
          { id: "xhigh", label: "Extra high" },
          { id: "max", label: "Max" },
          { id: "ultra", label: "Ultra" },
          { id: "persistent", label: "Persistent" },
        ],
      },
    },
    { driver: "demo", model: "reviewer", name: "Reviewer", providerName: "Orbit" },
    { driver: "demo", model: "tester", name: "Tester", providerName: "Orbit" },
  ];
  return {
    id,
    name,
    folder: "Sample project · " + name,
    models,
    binding(plan) {
      if (!plan.steps.length || plan.steps.some((step) => !models.some((m) => sameModel(m, step))))
        throw new Error("Choose sample models to simulate Pickup.");
      return "simulated";
    },
    async start() {
      return { linked: true };
    },
  };
}
export const sampleTargets = [
  demoTarget("sample", "Orbit"),
  demoTarget("sample-mobile", "Orbit Mobile"),
  demoTarget("sample-docs", "Developer Docs"),
];
export function samplePickups(github: GitHub) {
  return pickups(github, sampleTargets[0]!, "sample", memoryJournal());
}

export const sampleRepo: Repo = { id: "sample", name: "studio/orbit", host: "", sample: true };
const viewer = "alex";
const people: Person[] = ["alex", "nina", "jay", "mika", "sam"].map((login) => ({ login }));
const tags = {
  design: { name: "Design", color: "b49afa" },
  ui: { name: "Frontend", color: "669bff" },
  bug: { name: "Bug", color: "ff7e83" },
  api: { name: "API", color: "55d3bc" },
  docs: { name: "Docs", color: "e3b762" },
  feature: { name: "Feature", color: "8bbbee" },
} satisfies Record<string, Label>;

export const states: IssueState[] = [
  { name: "Todo", category: "open" },
  { name: "In progress", category: "open" },
  { name: "In review", category: "open" },
  { name: "Done", category: "closed", closeReason: "completed" },
  { name: "Not planned", category: "closed", closeReason: "not-planned" },
];

const person = (login: string) => people.find((p) => same(p.login, login)) ?? { login };
const minutesAgo = (minutes: number) => new Date(Date.now() - minutes * 60_000).toISOString();

function issue(
  number: number,
  title: string,
  body: string,
  status: number,
  labels: Label[],
  owners: string[],
  comments: number,
  age: number,
): IssueDetail {
  return {
    kind: "issue",
    number,
    title,
    body,
    labels,
    author: person("nina"),
    url: "sample:issue/" + number,
    assignees: owners.map(person),
    commentCount: comments,
    updatedAt: minutesAgo(age),
    state: states[status]!,
    states,
    viewer,
    access: { assign: true, move: true, label: true, edit: true },
    linked: [],
  };
}

function pull(
  number: number,
  title: string,
  author: string,
  branch: string,
  status: "draft" | "ready" | "pending" | "merged" | "closed",
  age: number,
): PullDetail {
  const waiting = status === "pending";
  const merged = status === "merged";
  return {
    kind: "pr",
    number,
    title,
    labels: [],
    author: person(author),
    url: "sample:pull/" + number,
    state: merged ? "merged" : status === "closed" ? "closed" : "open",
    updatedAt: minutesAgo(age),
    draft: status === "draft",
    head: branch,
    base: "main",
    sha: "a19c43e62989b898b88f1252993bcbfc5a13d188",
    checks: waiting ? "pending" : "passing",
    review: waiting ? "review-required" : status === "draft" ? null : "approved",
    reviewerAccess: { allowed: true, search: false, viewer },
    reviewers: waiting ? [person(viewer)] : [],
    requested: waiting,
    mergeability: "mergeable",
    queued: false,
    checksIncomplete: false,
    allowed: merged ? [] : status === "closed" ? ["reopen"] : ["merge", "ready", "draft", "close"],
    methods: ["squash", "merge", "rebase"],
    body: "Includes the implementation, a regression test and a short note for the team.",
    runs: [
      { name: "Type check", status: "success" },
      { name: "Unit tests", status: "success" },
      { name: "Build", status: waiting ? "pending" : "success" },
    ],
  };
}

function examples(): Detail[] {
  const cards: Detail[] = [
    issue(
      128,
      "Redesign the invite flow",
      "Let people invite their whole team from the workspace switcher. Include an empty state and a shareable invite link.",
      0,
      [tags.design],
      [],
      3,
      13,
    ),
    issue(
      124,
      "Fix search on mobile",
      "The keyboard covers the first result on smaller screens. Keep the active result visible.",
      0,
      [tags.bug],
      [],
      2,
      50,
    ),
    issue(
      121,
      "Add keyboard shortcuts",
      "Start with quick search and a shortcut to create a project.",
      0,
      [tags.ui],
      [],
      0,
      115,
    ),
    issue(
      119,
      "Document the webhooks API",
      "Write a quick start for the first webhook delivery.",
      0,
      [tags.docs],
      [],
      1,
      240,
    ),
    issue(
      126,
      "Build the activity feed",
      "Group notifications by project. Collapse repetitive updates and link each event back to its source.",
      1,
      [tags.ui],
      ["alex"],
      4,
      6,
    ),
    issue(
      122,
      "Cache workspace members",
      "Invalidate the cache on membership changes and test role updates.",
      1,
      [tags.api],
      ["jay", "sam"],
      1,
      42,
    ),
    pull(120, "Add dark mode to charts", "mika", "feat/chart-themes", "draft", 110),
    pull(127, "Remember sidebar width", "nina", "fix/sidebar-width", "ready", 9),
    pull(123, "Ship CSV export", "jay", "feat/export-csv", "pending", 26),
    issue(
      116,
      "Review onboarding copy",
      "Check error messages and the invitation confirmation.",
      2,
      [tags.design],
      ["mika"],
      6,
      80,
    ),
    pull(118, "Reduce initial load time", "alex", "perf/initial-load", "merged", 32),
    issue(114, "Update API examples", "Add a pagination example.", 3, [tags.docs], ["sam"], 2, 140),
    issue(
      110,
      "Fix duplicate alerts",
      "Deduplicate workspace notifications.",
      3,
      [tags.bug],
      ["nina"],
      0,
      380,
    ),
    issue(
      109,
      "Build a legacy importer",
      "The migration is complete. No further work is planned.",
      4,
      [tags.api],
      [],
      2,
      390,
    ),
    pull(108, "Test a compact sidebar", "sam", "experiment/compact", "closed", 420),
  ];
  const tracker = (number: number, name: string, ids: number[]) => {
    const fields = newUpdate(
      name,
      [],
      cards.filter((card) => ids.includes(card.number)),
    );
    return issue(number, fields.title, fields.body, 0, [], [], 0, 2);
  };
  return [
    ...cards,
    tracker(103, "Update 3", [128, 124, 126, 122, 127, 123, 118, 114, 109]),
    tracker(102, "Update 2", [121, 119, 120, 116, 110, 108]),
  ];
}

export type SampleTeam = { people: Person[]; viewAs: (login: string) => void };

// Every sample profile works on the same disposable set of cards. There is no network transport.
export function sampleGitHub(initial: Detail[] = examples()): GitHub & { team: SampleTeam } {
  let profile = viewer;
  const db = new Map(initial.map((item) => [item.number, structuredClone(item)]));
  const get = (number: number) => {
    const result = db.get(number);
    if (!result) throw new Error("Sample card missing.");
    const card = structuredClone(result);
    if (card.kind === "issue" && card.viewer) card.viewer = profile;
    if (card.kind === "pr") {
      card.reviewerAccess.viewer = profile;
      card.requested = card.state === "open" && card.reviewers.some((p) => same(p.login, profile));
    }
    return card;
  };
  const put = (item: Detail) => db.set(item.number, { ...item, updatedAt: minutesAgo(0) });
  return {
    async assigned(login: string) {
      return [...db.values()]
        .filter(
          (c): c is IssueDetail =>
            c.kind === "issue" &&
            c.state.category === "open" &&
            c.assignees.some((p) => same(p.login, login)),
        )
        .map((c) => structuredClone(c));
    },
    team: {
      people,
      viewAs(login) {
        if (people.some((person) => person.login === login)) profile = login;
      },
    },
    async list() {
      const all = [...db.keys()].map(get);
      return {
        cards: visibleCards(all),
        updates: all
          .map(updateRef)
          .filter((entry) => entry !== null)
          .sort((a, b) => b.number - a.number),
        viewer: profile,
        next: {},
        warnings: [],
      };
    },
    async issue(number) {
      const item = get(number);
      if (item.kind !== "issue") throw new Error("Expected an issue.");
      return item;
    },
    async pull(number) {
      const item = get(number);
      if (item.kind !== "pr") throw new Error("Expected a pull request.");
      return item;
    },
    async reviewers(number) {
      const pr = get(number);
      if (pr.kind !== "pr") throw Error("Expected a pull request.");
      return {
        truncated: false,
        candidates: people
          .filter((p) => !same(p.login, pr.author?.login))
          .map((p) => ({
            ...p,
            kind: "user" as const,
            id: p.login,
            isRequested: pr.reviewers.some((r) => same(p.login, r.login)),
          })),
      };
    },
    async requestReview(number, person) {
      const pr = get(number);
      if (pr.kind !== "pr" || pr.state !== "open") throw Error("Expected an open pull request.");
      put({ ...pr, reviewers: [...pr.reviewers, { login: person.login }] });
    },
    async candidates() {
      return { people, labels: Object.values(tags) };
    },
    async create(input) {
      const number = Math.max(0, ...db.keys()) + 1;
      const labels = input.labels.map(
        (name) => Object.values(tags).find((t) => same(t.name, name)) ?? { name, color: null },
      );
      put({
        ...issue(
          number,
          input.title,
          input.body,
          input.assignees.length ? 1 : 0,
          labels,
          input.assignees,
          0,
          0,
        ),
        author: person(profile),
      });
      return number;
    },
    async update(number, fields) {
      const item = await this.issue(number);
      if (fields.body !== undefined) item.body = fields.body;
      if (fields.labels)
        item.labels = fields.labels.map(
          (name) => item.labels.find((l) => l.name === name) ?? { name, color: null },
        );
      if (fields.assignees) item.assignees = fields.assignees.map(person);
      put(item);
    },
    async setState(number, name) {
      const item = await this.issue(number);
      const state = item.states.find((s) => s.name === name);
      if (!state) throw new Error("Unknown status.");
      put({ ...item, state });
    },
    async act(number, input) {
      const item = await this.pull(number);
      if (input.action === "merge") {
        if (input.sha !== item.sha || input.base !== item.base) throw new Error("Commit changed.");
        put({ ...item, state: "merged", allowed: [] });
      } else if (input.action === "close") {
        put({ ...item, state: "closed", allowed: ["reopen"] });
      } else if (input.action === "reopen") {
        put({ ...item, state: "open", allowed: ["merge", "ready", "draft", "close"] });
      } else put({ ...item, draft: input.action === "draft" });
    },
    open() {},
  };
}
