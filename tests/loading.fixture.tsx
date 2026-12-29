import { createRoot } from "react-dom/client";
import { Board } from "../src/board/Board";
import { localSummaries, maxBoards, summary } from "../src/board/cache";
import { sampleGitHub, samplePickups, sampleTargets } from "../src/board/sample";
import { newUpdate } from "../src/board/updates";
import type { GitHub } from "../src/board/model";

const repo = { id: "perf", host: "example.test", name: "studio/fixture" };
const storageKey = "t3trello:update:" + repo.id + ":" + repo.host + "/" + repo.name;
const root = createRoot(document.getElementById("root")!);
const stats = { pages: [] as number[], active: 0, cancelled: 0, delay: 12 };
const frame = () => new Promise<void>((resolve) => requestAnimationFrame(() => resolve()));
const base = sampleGitHub();

async function setup() {
  const source = await base.pull(127);
  const cards = Array.from({ length: 1350 }, (_, i) =>
    summary({
      ...source,
      number: i + 1,
      title:
        "Change " +
        (i + 1) +
        (i % 3
          ? ""
          : " with a longer description to exercise variable row heights when the window narrows"),
      url: "https://example.test/studio/fixture/pull/" + (i + 1),
      state: i < 4 ? "open" : i < 6 ? "closed" : "merged",
      draft: i < 4,
      updatedAt: new Date(Date.UTC(2026, 5, 1) - i * 1000).toISOString(),
    }),
  );
  const { title, body } = newUpdate("Update 3", [], cards.slice(0, 124));
  const tracker = { ...(await base.issue(103)), title, body, number: 10000 };
  const github: GitHub = {
    ...base,
    cacheScope: "local/test/studio",
    async issue(n) {
      if (n !== tracker.number) throw Error("Unexpected issue read");
      return tracker;
    },
    async pull() {
      throw Error("Unexpected detail request");
    },
    async list(next, signal) {
      const offset = Number(next?.pulls?.page ?? 0);
      signal.throwIfAborted();
      stats.pages.push(offset);
      stats.active++;
      try {
        await new Promise<void>((resolve, reject) => {
          const timer = setTimeout(() => {
            signal.removeEventListener("abort", abort);
            resolve();
          }, stats.delay);
          const abort = () => {
            clearTimeout(timer);
            stats.cancelled++;
            reject(signal.reason);
          };
          signal.addEventListener("abort", abort, { once: true });
        });
        return {
          viewer: "alex",
          updates: [{ number: 10000, name: "Update 3", archived: false }],
          cards: cards.slice(offset, offset + 90),
          warnings: [],
          next: offset + 90 < cards.length ? { pulls: { page: String(offset + 90) } } : {},
        };
      } finally {
        stats.active--;
      }
    },
  };
  const queue = samplePickups(github);
  async function mount(mode: "update" | "all" | "hidden" | "unmount") {
    if (mode === "unmount") root.render(null);
    else {
      if (mode === "update") localStorage.setItem(storageKey, "10000");
      if (mode === "all") localStorage.removeItem(storageKey);
      root.render(
        <Board
          github={github}
          queue={queue}
          repo={repo}
          repos={[repo]}
          onSelect={() => {}}
          targets={sampleTargets}
          visible={mode !== "hidden"}
        />,
      );
    }
    await frame();
    await frame();
  }
  async function waitForSync() {
    const deadline = performance.now() + 10000;
    while (!document.querySelector(".tt-status")?.textContent?.includes("Synced")) {
      if (performance.now() >= deadline) throw Error("Sync timed out");
      await frame();
    }
  }
  async function cycle(repeats: number) {
    for (let i = 0; i < repeats; i++) {
      await mount("all");
      await waitForSync();
      const lane = document.querySelector<HTMLElement>('[data-lane="done"] .tt-lane-list')!;
      lane.scrollTop = (lane.scrollHeight * (i % 5)) / 4;
      await frame();
      await frame();
      await mount("unmount");
    }
  }
  async function eviction() {
    const signal = new AbortController().signal;
    for (let i = 0; i < maxBoards + 4; i++) {
      await localSummaries.put(
        "cache-" + i,
        { cards: cards.slice(0, 1), updates: [], verifiedAt: Date.now() },
        signal,
      );
    }
    return new Promise<boolean>((resolve, reject) => {
      const request = indexedDB.open("t3trello-summaries");
      request.onerror = () => reject(request.error);
      request.onsuccess = () => {
        const db = request.result;
        const tx = db.transaction("boards");
        const keys = tx.objectStore("boards").getAllKeys();
        tx.oncomplete = () => {
          db.close();
          resolve(keys.result.length === maxBoards && !keys.result.includes("cache-0"));
        };
        tx.onerror = () => {
          db.close();
          reject(tx.error);
        };
      };
    });
  }
  Object.assign(window, { bench: { mount, stats, cycle, eviction } });
}
void setup();
