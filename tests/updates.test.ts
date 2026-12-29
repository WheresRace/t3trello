import test from "node:test";
import assert from "node:assert/strict";
import { changePull, moveIssue, moveBlocker } from "../src/board/actions.ts";
import { laneOf, validMove, issueDestination } from "../src/board/model.ts";
import { sampleGitHub, states } from "../src/board/sample.ts";
import {
  cardsInUpdate,
  newUpdate,
  parseUpdate,
  progress,
  readMembers,
  saveMembers,
} from "../src/board/updates.ts";

test("a canceled issue stays separate from completed work until explicitly reopened", async () => {
  const api = sampleGitHub();
  const closed = await moveIssue(api, await api.issue(128), "closed");
  assert.equal(laneOf(closed), "closed");
  assert.equal(closed.state.closeReason, "not-planned");
  assert.equal(validMove(closed, "done"), false);
  assert.equal(laneOf(await moveIssue(api, closed, "review")), "review");
  assert.equal(issueDestination(states.slice(0, 4), "closed"), undefined);
  assert.equal(
    issueDestination(
      [{ name: "Duplicate", category: "closed", closeReason: "duplicate" }],
      "closed",
    ),
    undefined,
  );
  assert.equal(
    laneOf({ ...closed, state: { name: "Closed", category: "closed", closeReason: "duplicate" } }),
    "closed",
  );
  const fake = { ...api, setState: async () => {} };
  await assert.rejects(moveIssue(fake, await api.issue(128), "closed"), /different status/);
});

test("closing a PR never merges, reopening restores its former review or draft lane", async () => {
  const api = sampleGitHub();
  const ready = await api.pull(127);
  const draft = { ...ready, draft: true };
  for (const open of [ready, draft]) {
    const store = sampleGitHub([open]);
    const closed = await changePull(store, open, "closed");
    assert.equal(closed.state, "closed");
    assert.equal(laneOf(closed), "closed");
    assert.equal(validMove(closed, "done"), false);
    assert.equal(validMove(closed, open.draft ? "review" : "doing"), false);
    const restored = await changePull(store, closed, open.draft ? "doing" : "review");
    assert.equal(restored.state, "open");
    assert.equal(restored.draft, open.draft);
  }
  assert.match(moveBlocker({ ...ready, queued: true }, "closed")!, /queue/);
  assert.match(moveBlocker({ ...ready, allowed: [] }, "closed")!, /allow/);
  assert.equal(validMove({ ...ready, state: "merged" }, "closed"), false);
  await assert.rejects(changePull({ ...api, act: async () => {} }, ready, "closed"), /confirmed/);
  await assert.rejects(
    changePull({ ...api, pull: async () => ({ ...ready, head: "other" }) }, ready, "closed"),
    /branch changed/,
  );
});

test("updates share issues and PRs across users, keep trackers out, and exclude canceled cards from progress", async () => {
  const api = sampleGitHub();
  const all = await api.list(undefined, new AbortController().signal);
  assert.equal(all.cards.length, 15);
  assert.deepEqual(
    all.updates.map((u) => u.name),
    ["Update 3", "Update 2"],
  );
  assert.throws(() => newUpdate("  UPDATE 3  ", all.updates), /already/);
  assert.throws(() => newUpdate("A\nB", all.updates), /name/);
  const group = parseUpdate(await api.issue(103));
  const members = cardsInUpdate(all.cards, group);
  assert.deepEqual(progress(members), { done: 2, total: 8, closed: 1 });
  assert.ok(members.some((c) => c.kind === "pr"));
  const n = await api.create(newUpdate("Update 4", all.updates));
  const empty = parseUpdate(await api.issue(n));
  assert.deepEqual(empty.members, []);
  const added = [
    { kind: "issue", number: 128 },
    { kind: "pr", number: 127 },
  ] as const;
  const saved = await saveMembers(api, empty, [...added]);
  assert.deepEqual(saved.members, [...added]);
  api.team.viewAs("jay");
  const shared = parseUpdate(await api.issue(n));
  assert.deepEqual(shared.members, saved.members);
  const changed = await saveMembers(api, shared, [added[1]]);
  assert.deepEqual(changed.members, [added[1]]);
  assert.equal(laneOf(await api.issue(128)), "todo");
  await assert.rejects(saveMembers(api, saved, []), /teammate/);
});

test("a membership edit preserves external notes and rejects malformed, archived or read-only trackers", async () => {
  const api = sampleGitHub();
  const issue = await api.issue(103);
  const shown = parseUpdate(issue);
  const body = issue.body + "\n\n### Team notes\nPlease check the launch window.";
  await api.update(103, { body });
  const saved = await saveMembers(api, shown, [shown.members[0]!]);
  assert.ok(saved.issue.body.endsWith("Please check the launch window."));
  for (const modified of [
    body + body,
    body.replace("- Issue #128", "- Issue #103"),
    body.replace("- Issue #128", "broken"),
    body.replace("- Issue #128", "- Issue #127"),
  ]) {
    assert.throws(() => parseUpdate({ ...issue, body: modified }));
  }
  const readOnly = sampleGitHub([{ ...issue, access: { ...issue.access, edit: false } }]);
  await assert.rejects(saveMembers(readOnly, shown, []), /permission/);
  await api.setState(103, "Done");
  await assert.rejects(saveMembers(api, saved, []), /permission/);
});

test("off-page members are fetched directly with bounded reads and partial failure reporting", async () => {
  const api = sampleGitHub();
  const group = parseUpdate(await api.issue(103));
  const signal = new AbortController().signal;
  let delivered = 0;
  const extra = await readMembers(api, group, [await api.issue(128)], signal, (cards) => {
    delivered += cards.length;
    assert.ok(cards.every((c) => !("body" in c)));
  });
  assert.equal(delivered, 8);
  assert.equal(extra.failed, 0);
  assert.equal(extra.stopped, false);
  const large = {
    ...group,
    members: Array.from({ length: 29 }, (_, i) => ({ number: 1500 + i, kind: "issue" as const })),
  };
  const missing = await readMembers(api, large, [], signal);
  assert.equal(missing.failed, 12);
  assert.equal(missing.stopped, true);
  await readMembers(api, group, [], AbortSignal.abort(), () => assert.fail("canceled"));
});
