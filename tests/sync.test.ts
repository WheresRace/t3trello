import assert from "node:assert/strict";
import test from "node:test";
import { sampleGitHub } from "../src/board/sample.ts";
import { syncBoard } from "../src/board/sync.ts";
import { newUpdate, parseUpdate, progress, readMembers } from "../src/board/updates.ts";
import {
  prioritizeMine,
  type Card,
  type GitHub,
  type BoardPage,
  type Snapshot,
} from "../src/board/model.ts";
import {
  cacheLifetime,
  decode,
  encode,
  summary,
  type CachedBoard,
  type SummaryStore,
} from "../src/board/cache.ts";

async function fixture(size = 124) {
  const base = sampleGitHub();
  const source = await base.pull(127);
  const cards = Array.from({ length: size }, (_, i) => {
    const open = i < 4;
    return summary({
      ...source,
      number: i + 1,
      title: "Change " + i,
      url: "https://github.com/demo/studio/pull/" + (i + 1),
      state: open ? "open" : i < 6 ? "closed" : "merged",
      draft: open,
      updatedAt: new Date(Date.UTC(2026, 5, 1) - i * 1000).toISOString(),
    });
  });
  const { title, body } = newUpdate("Release", [], cards);
  const tracker = { ...(await base.issue(103)), title, body, number: 10000 };
  const calls: string[] = [];
  let viewer = "alex";
  const database = new Map<string, CachedBoard>();
  const store: SummaryStore = {
    async get(key) {
      return database.get(key);
    },
    async put(key, cache) {
      database.set(key, decode(encode(cache)!, cache.verifiedAt)!);
    },
  };
  const api: GitHub = {
    ...base,
    cacheScope: "local/mock/studio",
    async issue(n) {
      assert.equal(n, tracker.number);
      return { ...tracker, viewer };
    },
    async pull() {
      throw new Error("Unexpected detail request");
    },
    async list(next, signal) {
      signal.throwIfAborted();
      const offset = Number(next?.pulls?.page ?? 0);
      calls.push(String(offset));
      return {
        viewer,
        updates: [],
        cards: cards.slice(offset, offset + 90),
        warnings: [],
        next: offset + 90 < cards.length ? { pulls: { page: String(offset + 90) } } : {},
      };
    },
  };
  const frames: Snapshot[] = [];
  const cachedFlags: boolean[] = [];
  const run = async (repository = false, force = false, controller = new AbortController()) => {
    calls.length = frames.length = cachedFlags.length = 0;
    await syncBoard({
      github: api,
      selection: repository ? null : tracker.number,
      repository,
      store,
      signal: controller.signal,
      force,
      publish({ snapshot, cached }) {
        frames.push(snapshot);
        cachedFlags.push(cached);
      },
    });
    return frames.at(-1)!;
  };
  return {
    api,
    cards,
    tracker,
    database,
    calls,
    frames,
    cachedFlags,
    run,
    store,
    setViewer(v: string) {
      viewer = v;
    },
  };
}

test("124-card update streams 90 then 124, reopens from disk and refreshes changes", async () => {
  const t = await fixture();
  const final = await t.run();
  assert.deepEqual(
    t.frames.map((f) => f.cards.length),
    [90, 124],
  );
  assert.deepEqual(t.calls, ["0", "90"]);
  assert.deepEqual(progress(final.cards), { done: 118, closed: 2, total: 122 });
  assert.equal(t.database.size, 1);
  const item = t.cards[0]!;
  item.title = "Live change";
  const again = await t.run();
  assert.equal(t.cachedFlags[0], true);
  assert.equal(t.frames[0]?.cards.length, 124);
  assert.equal(again.cards[0]?.title, "Live change");
  assert.deepEqual(t.calls, ["0"]);
  await t.run(false, true);
  assert.deepEqual(t.calls, ["0", "90"]);
});

test("only current tracker members and verified account can hydrate private history", async () => {
  const t = await fixture();
  await t.run();
  t.tracker.body = newUpdate("Release", [], t.cards.slice(0, 6)).body;
  const reduced = await t.run();
  assert.equal(reduced.cards.length, 6);
  assert.ok(t.frames.every((f) => f.cards.length === 6));
  t.tracker.body = newUpdate("Release", [], t.cards).body;
  t.setViewer("other");
  await t.run();
  assert.equal(t.cachedFlags[0], false);
  assert.deepEqual(t.calls, ["0", "90"]);
  assert.equal(t.database.size, 2);
  t.api.cacheScope = "different-environment";
  await t.run();
  assert.equal(t.cachedFlags[0], false);
  const list = t.api.list;
  t.api.list = async (cursor, signal) => ({
    ...(await list(cursor, signal)),
    viewer: "another-user",
  });
  await assert.rejects(t.run(), /account changed/i);
});

test("repository pagination only follows new cursors, evicts removed rows on full sync and guards cycles", async () => {
  const t = await fixture(361);
  const final = await t.run(true);
  assert.equal(final.cards.length, 361);
  assert.deepEqual(t.calls, ["0", "90", "180", "270", "360"]);
  const warm = await t.run(true);
  assert.equal(warm.cards.length, 361);
  assert.deepEqual(t.calls, ["0"]);
  t.cards.splice(50);
  const fewer = await t.run(true, true);
  assert.equal(fewer.cards.length, 50);
  const first = await t.api.list(undefined, new AbortController().signal);
  let count = 0;
  t.api.list = async () => {
    count++;
    return { ...first, next: { pulls: { page: "same" } } };
  };
  const repeated = await t.run(true, true);
  assert.equal(count, 2);
  assert.match(repeated.warnings.join(), /repeated/);
});

test("cancellation during page changes stops requests, publishing and cache writes", async () => {
  const t = await fixture(400);
  const controller = new AbortController();
  await assert.rejects(
    syncBoard({
      github: t.api,
      selection: null,
      repository: true,
      signal: controller.signal,
      store: t.store,
      publish() {
        controller.abort();
      },
    }),
    { name: "AbortError" },
  );
  assert.deepEqual(t.calls, ["0"]);
  assert.equal(t.database.size, 0);
  const late = await fixture(124);
  let finish!: (page: BoardPage) => void;
  const ctrl = new AbortController();
  late.api.list = () =>
    new Promise((resolve) => {
      finish = resolve;
    });
  const running = late.run(false, false, ctrl);
  ctrl.abort();
  finish({ viewer: "alex", cards: late.cards, updates: [], warnings: [], next: {} });
  await assert.rejects(running, { name: "AbortError" });
  assert.equal(late.frames.length, 0);
  assert.equal(late.database.size, 0);
});

test("direct reads finish sparse updates in batches with three in flight and stop on rate limits", async () => {
  const t = await fixture(37);
  let concurrent = 0,
    peak = 0,
    total = 0;
  const result: Card[] = [];
  const original = await sampleGitHub().pull(127);
  t.api.pull = async (number, signal) => {
    assert.ok(signal);
    peak = Math.max(++concurrent, peak);
    await new Promise((r) => setTimeout(r, 1));
    concurrent--;
    total++;
    return { ...original, number };
  };
  const tracker = parseUpdate(t.tracker);
  const { failed } = await readMembers(t.api, tracker, [], new AbortController().signal, (batch) =>
    result.push(...batch),
  );
  assert.equal(failed, 0);
  assert.equal(result.length, 37);
  assert.equal(total, 37);
  assert.equal(peak, 3);
  assert.ok(result.every((c) => !("body" in c)));
  let limited = 0;
  t.api.pull = async () => {
    limited++;
    throw Error("GitHub rate limit");
  };
  const partial = await readMembers(t.api, tracker, [], new AbortController().signal);
  assert.ok(partial.stopped && limited <= 3);
});

test("summary cache omits sensitive detail, rejects expired, oversized, and malformed records", async () => {
  const api = sampleGitHub();
  const issue = await api.issue(128);
  const content = encode({
    cards: [{ ...issue, body: "secret task notes" } as Card, await api.pull(127)],
    updates: [],
    verifiedAt: Date.now(),
  })!;
  assert.doesNotMatch(
    content,
    /secret task notes|"body"|"runs"|"access"|"linked"|"viewer"|"sha"|data:image/,
  );
  assert.equal(decode(content, 100, 101)?.cards.length, 2);
  assert.equal(decode(content, 100, 100 + cacheLifetime), undefined);
  assert.equal(decode('{"cards":[null],"updates":[]}', 100, 101), undefined);
  assert.equal(decode("broken", 100, 101), undefined);
  assert.equal(
    encode({ cards: [{ ...issue, title: "X".repeat(2_100_000) }], updates: [], verifiedAt: 100 }),
    undefined,
  );
  const t = await fixture();
  t.store.get = async () => {
    throw Error("disabled");
  };
  t.store.put = async () => {
    throw Error("quota");
  };
  assert.equal((await t.run()).cards.length, 124);
});

test("To do and In progress put my work first and preserve order within each group", async () => {
  const issue = await sampleGitHub().issue(128);
  for (const name of ["Todo", "In progress", "In review"]) {
    const entries = [["jay"], ["sam", "Alex"], [], ["alex"]].map((names, i) => ({
      ...issue,
      number: i + 1,
      state: { name, category: "open" as const },
      assignees: names.map((login) => ({ login })),
    }));
    assert.deepEqual(
      prioritizeMine(entries, "alex").map((c) => c.number),
      name === "In review" ? [1, 2, 3, 4] : [2, 4, 1, 3],
    );
    assert.deepEqual(
      prioritizeMine(entries, null).map((c) => c.number),
      [1, 2, 3, 4],
    );
  }
});
