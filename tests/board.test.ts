import assert from "node:assert/strict";
import test from "node:test";
import { addAssignee, changeOwner, changePull, moveIssue } from "../src/board/actions.ts";
import {
  issueDestination,
  laneOf,
  matches,
  mergeBlocker,
  noFilters,
  visibleCards,
  type GitHub,
  type IssueDetail,
  type PullDetail,
} from "../src/board/model.ts";
import { sampleGitHub, states } from "../src/board/sample.ts";

async function legacyIssue(overrides: Partial<IssueDetail> = {}) {
  const base = await sampleGitHub().issue(128);
  const legacy = [
    { name: "Open", category: "open" },
    { name: "Completed", category: "closed", closeReason: "completed" },
  ] as const;
  return { ...base, state: legacy[0], states: legacy, ...overrides };
}

test("a teammate can claim, move, release and reclaim one shared GitHub issue", async () => {
  const api = sampleGitHub();
  const todo = await api.issue(128);
  assert.equal(laneOf(todo), "todo");
  const mine = await changeOwner(api, todo, false);
  assert.equal(laneOf(mine), "doing");
  assert.deepEqual(
    mine.assignees.map((p) => p.login),
    ["alex"],
  );
  assert.equal(matches(mine, { ...noFilters, scope: "mine" }, "Alex"), true);
  assert.equal(matches(mine, { ...noFilters, scope: "unclaimed" }, "alex"), false);
  const reviewed = await moveIssue(api, mine, "review");
  const released = await changeOwner(api, reviewed, true);
  assert.deepEqual(released.assignees, []);
  assert.equal(matches(released, { ...noFilters, scope: "unclaimed" }, "alex"), true);
  assert.equal(laneOf(await changeOwner(api, released, false)), "review");
});

test("claim rechecks ownership immediately, including a teammate claiming before this request", async () => {
  const api = sampleGitHub();
  const old = await api.issue(128);
  await api.update(128, { assignees: ["nina"] });
  await assert.rejects(changeOwner(api, old, false), /Already claimed by @nina/);
  await assert.rejects(changeOwner(api, await api.issue(128), true), /only release your own/);
  assert.equal((await api.issue(128)).assignees[0]?.login, "nina");
});

test("two teammates can hand off the same card without taking each other's assignment", async () => {
  const api = sampleGitHub();
  const before = await api.issue(128);
  await changeOwner(api, before, false, "alex");
  api.team.viewAs("nina");
  await assert.rejects(changeOwner(api, before, false, "nina"), /Already claimed by @alex/);
  const teammate = await api.issue(128);
  await assert.rejects(changeOwner(api, teammate, true, "nina"), /only release your own/);
  api.team.viewAs("alex");
  await changeOwner(api, await api.issue(128), true, "alex");
  api.team.viewAs("nina");
  const handoff = await changeOwner(api, await api.issue(128), false, "nina");
  assert.deepEqual(
    handoff.assignees.map((person) => person.login),
    ["nina"],
  );
  api.team.viewAs("alex");
  assert.equal((await api.issue(128)).assignees[0]?.login, "nina");
});

test("release preserves every other assignee, and a stale list cannot remove a new teammate", async () => {
  const api = sampleGitHub();
  await api.update(128, { assignees: ["sam", "alex"] });
  const before = await api.issue(128);
  await api.update(128, { assignees: ["sam", "alex", "nina"] });
  await assert.rejects(changeOwner(api, before, true), /teammate changed/);
  const after = await changeOwner(api, await api.issue(128), true);
  assert.deepEqual(
    after.assignees.map((p) => p.login),
    ["sam", "nina"],
  );
});

test("adding a teammate keeps existing owners, and assigning requires a current card", async () => {
  const api = sampleGitHub();
  const current = await api.issue(122);
  const result = await addAssignee(api, current, "nina");
  assert.deepEqual(
    result.assignees.map((p) => p.login),
    ["jay", "sam", "nina"],
  );
  await assert.rejects(addAssignee(api, current, "mika"), /teammate changed/);
  await assert.rejects(
    changeOwner(api, await api.issue(128), false, "differentLogin"),
    /account changed/,
  );
});

test("refused assignment, missing sign-in, and permission denial never claim locally", async () => {
  const initial = await legacyIssue();
  for (const start of [
    { ...initial, access: { ...initial.access, assign: false } },
    { ...initial, viewer: null },
    initial,
  ]) {
    const api = sampleGitHub([start]);
    let writes = 0;
    api.update = async () => {
      writes++;
    };
    await assert.rejects(changeOwner(api, start, false));
    assert.equal(writes, start === initial ? 1 : 0);
    assert.deepEqual((await api.issue(128)).assignees, []);
  }
});

test("native statuses, issue completion and reopening use actual GitHub state names", async () => {
  const api = sampleGitHub();
  const done = await moveIssue(api, await api.issue(128), "done");
  assert.equal(done.state.name, "Done");
  assert.equal(laneOf(await moveIssue(api, done, "doing")), "doing");
  assert.equal(
    issueDestination([{ name: "Backlog", category: "open" }, ...states], "todo")?.name,
    "Todo",
  );
  assert.equal(
    issueDestination([{ name: "Duplicate", category: "closed", closeReason: "duplicate" }], "done"),
    undefined,
  );
  const canceled = visibleCards([
    { ...done, state: { name: "Not planned", category: "closed", closeReason: "not-planned" } },
  ]);
  assert.equal(laneOf(canceled[0]!), "closed");
});

test("legacy boards keep unrelated labels and can move an unassigned issue without taking it", async () => {
  const issue = await legacyIssue();
  const api = sampleGitHub([issue]);
  const doing = await moveIssue(api, issue, "doing");
  assert.equal(doing.assignees.length, 0);
  assert.deepEqual(
    doing.labels.map((l) => l.name),
    ["Design", "t3:in-progress"],
  );
  const review = await moveIssue(api, doing, "review");
  assert.deepEqual(
    review.labels.map((l) => l.name),
    ["Design", "t3:in-review"],
  );
  const mine = await changeOwner(api, review, false);
  assert.equal(laneOf(mine), "review");
  const todo = await moveIssue(api, mine, "todo");
  assert.deepEqual(
    todo.labels.map((l) => l.name),
    ["Design", "t3:todo"],
  );
  const released = await changeOwner(api, todo, true);
  const claimed = await changeOwner(api, released, false);
  assert.deepEqual(
    claimed.labels.map((l) => l.name),
    ["Design"],
  );
  assert.equal(laneOf(claimed), "doing");
  const done = await moveIssue(api, claimed, "done");
  const reopened = await moveIssue(api, done, "todo");
  assert.equal(laneOf(reopened), "todo");
  assert.equal(reopened.assignees[0]?.login, "alex");
});

test("native assignment auto-advance doesn’t trigger a redundant status write", async () => {
  const api = sampleGitHub();
  const base = api.update.bind(api);
  api.update = async (n, fields) => {
    await base(n, fields);
    await set(n, "In review");
  };
  const set = api.setState.bind(api);
  api.setState = async () => {
    assert.fail("Do not overwrite a new status");
  };
  const current = await changeOwner(api, await api.issue(128), false);
  assert.equal(laneOf(current), "review");
});

test("a reassignment during the status update cannot be reported as a successful claim", async () => {
  const api = sampleGitHub();
  const setState = api.setState.bind(api);
  api.setState = async (number, name) => {
    await setState(number, name);
    await api.update(number, { assignees: ["nina"] });
  };
  await assert.rejects(changeOwner(api, await api.issue(128), false), /assignee changed/);
  assert.equal((await api.issue(128)).assignees[0]?.login, "nina");
});

test("blocked or changed pull requests never reach the write path", async () => {
  const ready = await sampleGitHub().pull(127);
  const blocked: Partial<PullDetail>[] = [
    { state: "merged" },
    { state: "closed" },
    { draft: true },
    { sha: null },
    { checks: "pending" },
    { checks: "failing" },
    { checksIncomplete: true },
    { mergeability: "unknown" },
    { mergeability: "conflicting" },
    { allowed: [] },
    { methods: [] },
    { queued: true },
    { review: "changes-requested" },
    { review: "review-required" },
  ];
  for (const patch of [...blocked, { sha: "different" }, { base: "release" }, { head: "other" }]) {
    const current = { ...ready, ...patch };
    const api = sampleGitHub([current]);
    let writes = 0;
    api.act = async () => {
      writes++;
    };
    if (blocked.includes(patch)) assert.ok(mergeBlocker(current));
    await assert.rejects(changePull(api, ready, "done", "squash"));
    assert.equal(writes, 0);
  }
});

test("the merge request includes the exact reviewed head, target and method", async () => {
  const api = sampleGitHub();
  const initial = await api.pull(127);
  const act = api.act.bind(api);
  let writes = 0;
  api.act = async (n, input) => {
    assert.deepEqual(input, { action: "merge", sha: initial.sha, base: "main", method: "squash" });
    writes++;
    await act(n, input);
  };
  assert.equal((await changePull(api, initial, "done", "squash")).state, "merged");
  assert.equal(writes, 1);
  await assert.rejects(changePull(api, initial, "done", "squash"));
  assert.equal(writes, 1);
});

test("no success from a refused, partial, or unconfirmed merge", async () => {
  const api = sampleGitHub();
  const ready = await api.pull(127);
  await assert.rejects(changePull(api, ready, "done"), /available merge method/);
  api.act = async () => {
    throw new Error("Branch protected");
  };
  await assert.rejects(changePull(api, ready, "done", "merge"), /Branch protected/);
  api.act = async () => {};
  await assert.rejects(changePull(api, ready, "done", "merge"), /confirmed/);
  assert.equal(laneOf(await api.pull(127)), "review");
});

test("moving PRs between progress and review changes draft status, never closes them", async () => {
  const api = sampleGitHub();
  const ready = await changePull(api, await api.pull(120), "review");
  assert.equal(ready.draft, false);
  assert.equal((await changePull(api, ready, "doing")).draft, true);
  await assert.rejects(changePull(api, await api.pull(120), "todo"));
});

test("filter by person, label, type and search in one pass", async () => {
  const api: GitHub = sampleGitHub();
  const { cards, viewer } = await api.list(undefined, new AbortController().signal);
  const found = cards.filter((c) =>
    matches(
      c,
      { ...noFilters, text: "CACHE #122", person: "sam", label: "API", kind: "issue" },
      viewer,
    ),
  );
  assert.deepEqual(
    found.map((c) => c.number),
    [122],
  );
  const mine = cards.filter((c) => matches(c, { ...noFilters, scope: "mine" }, viewer));
  assert.ok(
    mine.some((c) => c.number === 123),
    "requested reviews are mine",
  );
  assert.ok(mine.every((c) => c.kind === "pr" || c.assignees.some((p) => p.login === viewer)));
  assert.deepEqual(
    cards
      .filter((c) => matches(c, { ...noFilters, scope: "unclaimed" }, viewer))
      .map((c) => c.number),
    [128, 124, 121, 119],
  );
});
