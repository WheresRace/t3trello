import assert from "node:assert/strict";
import test from "node:test";
import { sampleGitHub, sampleTargets, samplePickups } from "../src/board/sample.ts";
import { savePlan } from "../src/board/plans.ts";
import { launchJobs, loadTasks, makeJobs, type TaskOptions } from "../src/board/tasks.ts";
import { layoutGraph, mayAssign, offsetGraph, teamFor } from "../src/board/teamLayout.ts";
import type { Job } from "../src/board/pickup.ts";

const target = sampleTargets[1]!;
test("accepting my assigned To do card moves it to In progress without taking a teammate's work", async () => {
  const api = sampleGitHub();
  await api.update(128, { assignees: ["alex"] });
  await api.update(124, { assignees: ["nina"] });
  const jobs = makeJobs(
    "studio/orbit",
    target,
    [await api.issue(128), await api.issue(124)],
    options,
  );
  const outcomes = await launchJobs(api, samplePickups(api), target, jobs, true, () => {});
  assert.ok(outcomes.every((r) => r.receipt));
  assert.equal((await api.issue(128)).state.name, "In progress");
  assert.equal((await api.issue(124)).state.name, "Todo");
  assert.equal((await api.issue(124)).assignees[0]?.login, "nina");
});
const options: TaskOptions = {
  separate: true,
  claim: true,
  worktree: false,
  usePlans: true,
  model: target.models[0],
  note: "Test keyboard access.",
};

test("one shared launch preserves individual plans, mixed PRs and explicit destination, overriding for one run leaves the card untouched", async () => {
  const api = sampleGitHub();
  const issue = await savePlan(api, await api.issue(128), {
    mode: "parallel",
    steps: [
      { driver: "demo", model: "reviewer", role: "Inspect UI", instructions: "Check spacing." },
    ],
  });
  const cards = await loadTasks(api, [issue, await api.pull(127), await api.issue(124)]);
  const shared = makeJobs("studio/orbit", target, cards, { ...options, separate: false });
  assert.equal(shared.length, 1);
  assert.equal(shared[0]!.worktree, false);
  assert.equal(shared[0]!.plan.steps[0]?.model, "builder");
  assert.match(shared[0]!.text, /reviewer \(Inspect UI\) \[delegate\]/);
  assert.match(shared[0]!.text, /Review pull request #127/);
  assert.match(shared[0]!.text, /Test keyboard access/);
  assert.match(shared[0]!.text, /Orbit Mobile/);
  const split = makeJobs("studio/orbit", target, cards, options);
  assert.equal(split.length, 3);
  assert.ok(split.every((job) => job.worktree));
  assert.equal(split[0]!.plan.steps[0]?.model, "reviewer");
  const override = makeJobs("studio/orbit", target, cards, { ...options, usePlans: false });
  assert.equal(override[0]!.plan.steps[0]?.model, "builder");
  assert.doesNotMatch(override[0]!.text, /Check spacing/);
  assert.equal((await api.issue(128)).body, issue.body);
});

test("a stale card stops only its own chat and the next card still launches once", async () => {
  const api = sampleGitHub();
  const cards = [await api.issue(128), await api.issue(124)];
  const jobs = makeJobs("studio/orbit", target, cards, options);
  const started: Job[] = [];
  const runner = {
    ...target,
    async start(job: Job) {
      started.push(job);
      return { linked: true };
    },
  };
  await api.update(128, { body: "different instructions" });
  const receipts = await launchJobs(api, samplePickups(api), runner, jobs, true, () => {});
  assert.equal(started.length, 1);
  assert.match(receipts[0]?.error ?? "", /changed/);
  assert.ok(receipts[1]?.receipt);
  assert.equal((await api.issue(128)).assignees.length, 0);
  assert.equal((await api.issue(124)).assignees[0]?.login, "alex");
});

test("cancel remaining launches and reject unavailable, duplicate and closed cards before sending", async () => {
  const api = sampleGitHub();
  const cards = [await api.issue(128), await api.issue(124)];
  const jobs = makeJobs("studio/orbit", target, cards, options);
  const controller = new AbortController();
  const results = await launchJobs(
    api,
    samplePickups(api),
    target,
    jobs,
    false,
    () => controller.abort(),
    controller.signal,
  );
  assert.equal(results.length, 1);
  assert.equal((await api.issue(128)).assignees.length, 0);
  assert.throws(
    () => makeJobs("studio/orbit", target, cards, { ...options, model: undefined }),
    /Choose/,
  );
  assert.throws(() => makeJobs("studio/orbit", target, [cards[0]!, cards[0]!], options), /twice/);
  await assert.rejects(loadTasks(api, [await api.issue(109)]), /available/);
  await assert.rejects(loadTasks(api, [await api.issue(103)]), /available/);
});

test("the graph has one leaf per open card, links both owners, and moves children with their portrait", async () => {
  const api = sampleGitHub();
  const { cards, viewer } = await api.list(undefined, new AbortController().signal);
  const team = teamFor((await api.candidates()).people, cards, viewer);
  const alex = team.find((n) => n.person.login === "alex")!;
  assert.equal(mayAssign(alex, await api.issue(128)), true);
  assert.equal(mayAssign(alex, await api.issue(126)), false);
  assert.equal(mayAssign(alex, await api.pull(127)), false);
  assert.equal(mayAssign(alex, await api.issue(109)), false);
  for (const [w, h] of [
    [320, 600],
    [720, 640],
    [1080, 640],
    [1500, 840],
  ] as const) {
    const graph = layoutGraph(team, cards, w, h);
    assert.equal(graph.leaves.length, 10);
    assert.equal(new Set(graph.leaves.map((n) => n.card.number)).size, 10);
    assert.deepEqual(graph.leaves.find((p) => p.card.number === 122)?.keys, ["jay", "sam"]);
    const moved = offsetGraph(graph, { alex: { x: 80, y: 60 }, jay: { x: 40, y: 20 } });
    const shifts = graph.leaves.map((p, i) => ({
      id: p.card.number,
      dx: Math.round(moved.leaves[i]!.x - p.x),
    }));
    assert.equal(shifts.find((p) => p.id === 122)?.dx, 20);
    assert.equal(shifts.find((p) => p.id === 126)?.dx, 80);
    assert.ok(
      [...graph.groups, ...graph.leaves].every((n) => Number.isFinite(n.x) && Number.isFinite(n.y)),
    );
  }
});
