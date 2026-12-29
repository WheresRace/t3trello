import test from "node:test";
import assert from "node:assert/strict";
import { sampleGitHub } from "../src/board/sample.ts";
import { laneOf } from "../src/board/model.ts";
import {
  blankPlan,
  readPlan,
  withPlan,
  workPrompt,
  savePlan,
  type Plan,
} from "../src/board/plans.ts";
import { memoryJournal, pickups, type Job, type Runner } from "../src/board/pickup.ts";

const plan: Plan = {
  mode: "parallel",
  steps: [
    {
      driver: "one",
      model: "model-a",
      role: "Engineer",
      instructions: "Implement interface.\nTest it.",
    },
    {
      driver: "two",
      model: "model-b",
      role: "Reviewer",
      instructions: "Check keyboard support and colors.",
    },
  ],
};
async function rig() {
  const api = sampleGitHub();
  const todo = await api.issue(128);
  const card = await savePlan(api, todo, plan);
  const journal = memoryJournal();
  const jobs: Job[] = [];
  const runner: Runner = {
    models: [],
    binding: () => "local-instance",
    async start(job) {
      jobs.push(job);
      return { linked: true };
    },
  };
  const queue = pickups(api, runner, "project", journal);
  return { api, runner, queue, journal, jobs, card, todo };
}

test("shared model plans round-trip with roles and instructions, excluding local state", async () => {
  const { todo, card, api } = await rig();
  assert.deepEqual(readPlan(card.body.replace(/\n/g, "\r\n")), { description: todo.body, plan });
  assert.ok(card.body.includes("### Model plan"));
  assert.doesNotMatch(card.body, /local-instance|pickup|instanceId/i);
  assert.match(workPrompt(card), /parallel/);
  assert.match(workPrompt(card), /two \/ model-b/);
  const edited = await savePlan(api, card, { ...plan, mode: "sequential" });
  assert.match(workPrompt(edited), /steps in order/);
  assert.equal((await savePlan(api, edited, blankPlan)).body, todo.body);
  await assert.rejects(savePlan(api, card, plan), /changed/);
});

test("broken or forged metadata never enables Pickup and cannot clobber the body", async () => {
  const { todo, card, api, queue, jobs } = await rig();
  for (const body of [
    card.body + card.body,
    card.body.replace('"mode":', '"pickup":true,"mode":'),
    card.body.replace("parallel", "unknown"),
    card.body.replace("plan:v1", "plan:v2"),
    card.body + " more text",
  ]) {
    assert.ok(readPlan(body).invalid);
    assert.throws(() => workPrompt({ ...card, body }));
  }
  assert.throws(() => withPlan(card.body, plan), /reserved/);
  assert.throws(() => withPlan("x".repeat(65536), plan), /Shorten/);
  assert.throws(() => withPlan("", { ...plan, steps: Array(7).fill(plan.steps[0]) }));
  assert.throws(() => withPlan("", { ...plan, steps: [{ ...plan.steps[0]!, model: " " }] }));
  await assert.rejects(queue.arm(todo, undefined), /at least one/);
  await queue.check(card.number);
  assert.equal(queue.status(card.number), undefined);
  assert.equal(jobs.length, 0);
  const noEdit = sampleGitHub([{ ...card, access: { ...card.access, edit: false } }]);
  await assert.rejects(savePlan(noEdit, card, blankPlan), /permission/);
  assert.equal((await api.issue(128)).body, card.body);
});

test("only an explicit Pickup claims a To do card and starts one isolated job, including all roles", async () => {
  const { api, card, queue, jobs, journal } = await rig();
  const [a, b] = await Promise.allSettled([queue.arm(card, undefined), queue.arm(card, undefined)]);
  assert.equal([a, b].filter((r) => r.status === "fulfilled").length, 1);
  const mine = await api.issue(128);
  assert.deepEqual(
    mine.assignees.map((a) => a.login),
    ["alex"],
  );
  assert.equal(laneOf(mine), "doing");
  assert.equal(queue.status(128), "started");
  assert.equal(jobs.length, 1);
  assert.equal(jobs[0]!.worktree, true);
  assert.equal(jobs[0]!.text, workPrompt(card));
  assert.deepEqual(jobs[0]!.plan, plan);
  assert.deepEqual(queue.waiting(), []);
  assert.doesNotMatch(
    journal.get(journal.keys()[0]!)!,
    /alex|role|instructions|model-a|invite flow|local-instance/i,
  );
});

test("waiting survives a remount, can be canceled, and concurrent watchers dispatch only once", async () => {
  const { api, runner, queue, journal, jobs } = await rig();
  await api.setState(128, "In review");
  assert.equal((await queue.arm(await api.issue(128), undefined)).state, "waiting");
  const second = pickups(api, runner, "project", journal);
  assert.deepEqual(second.waiting(), [128]);
  assert.deepEqual(pickups(api, runner, "other", journal).waiting(), []);
  assert.equal((await second.check(128))?.state, "waiting");
  await queue.cancel(128);
  await api.setState(128, "Todo");
  assert.equal(await second.check(128), undefined);
  assert.equal(jobs.length, 0);
  await api.setState(128, "In progress");
  await api.update(128, { assignees: ["alex"] });
  await queue.arm(await api.issue(128), undefined);
  await api.setState(128, "Todo");
  await Promise.all([queue.check(128), second.check(128), second.check(128)]);
  assert.equal(jobs.length, 1);
  assert.equal(second.status(128), "started");
  assert.equal(laneOf(await api.issue(128)), "doing");
});

test("a changed assignment, task, viewer, provider, or cancellation prevents a paid run", async () => {
  for (const change of ["other", "edited", "viewer", "binding", "closed", "shared"]) {
    const { api, runner, queue, jobs } = await rig();
    await api.setState(128, "In review");
    await queue.arm(await api.issue(128), undefined);
    await api.setState(128, "Todo");
    if (change === "other") await api.update(128, { assignees: ["sam"] });
    if (change === "shared") await api.update(128, { assignees: ["alex", "sam"] });
    if (change === "edited") await api.update(128, { body: withPlan("Overwritten task", plan) });
    if (change === "viewer") api.team.viewAs("nina");
    if (change === "binding") runner.binding = () => "new provider";
    if (change === "closed") await api.setState(128, "Not planned");
    await assert.rejects(queue.check(128), /Pickup stopped/, change);
    assert.equal(queue.status(128), "blocked");
    assert.equal(jobs.length, 0);
  }
});

test("a network read can retry but an ambiguous dispatch never runs twice", async () => {
  const { api, runner, queue, card, jobs } = await rig();
  const original = api.issue;
  api.issue = async () => {
    throw new Error("offline");
  };
  await assert.rejects(queue.arm(card, undefined), /offline/);
  assert.equal(queue.status(128), "waiting");
  api.issue = original;
  runner.start = async (job) => {
    jobs.push(job);
    throw new Error("lost reply");
  };
  await assert.rejects(queue.check(128), /lost reply/);
  assert.equal(queue.status(128), "blocked");
  await queue.check(128);
  assert.equal(jobs.length, 1);
});

test("claim-time content edits, partial claim and failed linking are handled explicitly", async () => {
  const { api, card, queue, jobs } = await rig();
  const update = api.update.bind(api);
  api.update = async (n, fields) =>
    update(n, { ...fields, body: withPlan("Changed after authorization", plan) });
  await assert.rejects(queue.arm(card, undefined), /changed/);
  assert.equal(jobs.length, 0);
  const split = await rig();
  split.api.update = async (n, fields) => {
    if (fields.assignees) throw new Error("refused");
  };
  await assert.rejects(split.queue.arm(split.card, undefined), /refused/);
  assert.equal(split.jobs.length, 0);
  const link = await rig();
  link.runner.start = async (job) => {
    link.jobs.push(job);
    return { linked: false };
  };
  assert.equal((await link.queue.arm(link.card, undefined)).state, "unlinked");
  await link.queue.check(128);
  assert.equal(link.jobs.length, 1);
});

test("each role keeps its local connection across a restart while GitHub holds only the portable plan", async () => {
  const { api, card, runner, journal, queue, jobs } = await rig();
  const approved: Plan = {
    ...plan,
    steps: plan.steps.map((step, i) => ({
      ...step,
      instanceId: "local-connection-" + i,
      effort: i ? "low" : "high",
    })),
  };
  const saved = await savePlan(api, card, approved);
  assert.doesNotMatch(saved.body, /instanceId|local-connection/);
  assert.equal(readPlan(saved.body).plan.steps[0]?.effort, "high");
  runner.binding = (plan) =>
    JSON.stringify(plan.steps.map(({ instanceId, effort }) => [instanceId, effort]));
  await api.setState(card.number, "In review");
  await queue.arm(await api.issue(card.number), undefined, approved);
  assert.equal(jobs.length, 0);
  await api.setState(card.number, "Todo");
  const restarted = pickups(api, runner, "project", journal);
  await restarted.check(card.number);
  assert.equal(jobs.length, 1);
  assert.deepEqual(jobs[0]?.plan, approved);
  assert.doesNotMatch(jobs[0]!.text, /local-connection|instanceId/);
});
