import assert from "node:assert/strict";
import { build } from "esbuild";
import { launch } from "./chromium.mjs";

const output = await build({
  entryPoints: ["tests/loading.fixture.tsx"],
  bundle: true,
  write: false,
  outdir: "dist/loading",
  minify: true,
  format: "iife",
  target: "chrome125",
  define: { "process.env.NODE_ENV": '"production"' },
});
const source = (ext) => output.outputFiles.find((f) => f.path.endsWith(ext)).text;
const origin = "https://fixture.test/";
const html = `<!doctype html><html lang="en"><head><meta charset="UTF-8"><style>
:root{color-scheme:dark} html,body,#root{display:flex;height:100%;width:100%;margin:0}
${source(".css")}</style></head><body><div id="root"></div><script src="/board.js"></script></body></html>`;
const browser = await launch();
const errors = [];
try {
  const page = await browser.newPage({ viewport: { width: 1350, height: 780 } });
  page.on("pageerror", (error) => {
    errors.push(error.message);
    console.error(error.message);
  });
  await page.route("**/*", (route) => {
    const url = route.request().url();
    if (url === origin) return route.fulfill({ contentType: "text/html", body: html });
    if (url === origin + "board.js")
      return route.fulfill({ contentType: "text/javascript", body: source(".js") });
    return route.abort();
  });
  const cdp = await page.context().newCDPSession(page);
  const mount = (mode) => page.evaluate((mode) => window.bench.mount(mode), mode);
  const stats = () => page.evaluate(() => window.bench.stats);
  const synced = () =>
    page.locator(".tt-status").filter({ hasText: "Synced" }).waitFor({ timeout: 15000 });
  const count = page.locator('[data-lane="done"] .tt-count');
  const metrics = async () => {
    await cdp.send("HeapProfiler.collectGarbage");
    const { usedSize } = await cdp.send("Runtime.getHeapUsage");
    const { nodes, jsEventListeners, documents } = await cdp.send("Memory.getDOMCounters");
    return { heapKiB: Math.round(usedSize / 1024), nodes, jsEventListeners, documents };
  };

  await page.goto(origin);
  await page.waitForFunction(() => window.bench);
  await mount("update");
  await synced();
  assert.equal(await count.innerText(), "118");
  assert.deepEqual((await stats()).pages, [0, 90]);
  assert.match(await page.locator(".tt-progress").innerText(), /118\/122 done/);
  console.log("Cold update fetched 124 cards in two pages without detail reads.");

  await page.reload();
  await page.waitForFunction(() => window.bench);
  await page.evaluate(() => {
    window.bench.stats.delay = 650;
  });
  await mount("update");
  await page.locator(".tt-status").filter({ hasText: "Cached" }).waitFor({ timeout: 2000 });
  assert.equal(await count.innerText(), "118");
  await synced();
  assert.deepEqual((await stats()).pages, [0]);
  console.log(
    "After a page reload the entire cached update rendered before the live first page finished.",
  );

  await mount("unmount");
  await mount("all");
  await page.waitForFunction(() => window.bench.stats.active === 1);
  await mount("hidden");
  assert.equal((await stats()).active, 0);
  assert.equal((await stats()).cancelled, 1);
  assert.equal(await page.locator(".tt-card").count(), 0);
  await page.evaluate(() => {
    window.bench.stats.delay = 4;
    window.bench.stats.pages = [];
  });
  await mount("all");
  await synced();
  assert.equal((await stats()).pages.length, 15);
  assert.equal(await count.innerText(), "1344");
  const rendered = await page.locator(".tt-card").count();
  assert.ok(rendered < 55, "Excessive DOM size: " + rendered);
  await page.setViewportSize({ width: 468, height: 580 });
  await page.locator('[data-lane="done"] .tt-lane-list').evaluate((el) => {
    el.scrollTop = el.scrollHeight;
  });
  await page.locator('.tt-card[data-number="1350"]').waitFor({ state: "attached", timeout: 3500 });
  await page.getByRole("button", { name: "Search cards", exact: true }).click();
  await page
    .getByLabel("Search cards", { exact: true })
    .filter({ visible: true })
    .last()
    .fill("#1001");
  await page.locator('.tt-card[data-number="1001"]').waitFor({ state: "attached", timeout: 2500 });
  assert.equal(await page.locator(".tt-card").count(), 1);
  await mount("unmount");
  console.log(
    "Cancelled hidden read. Repository synced 1,350 cards with " +
      rendered +
      " mounted. Resize, end scroll and search passed.",
  );

  await page.evaluate(() => window.bench.cycle(6));
  const baseline = await metrics();
  await page.evaluate(() => window.bench.cycle(20));
  const middle = await metrics();
  await page.evaluate(() => window.bench.cycle(20));
  const final = await metrics();
  console.log({ baseline, middle, final });
  // Use post-GC deltas, not peak heap or OS process RSS. Allow for small JIT and browser drift.
  assert.ok(final.heapKiB - baseline.heapKiB < 2500, "Retained heap rose by more than 2.5 MiB");
  assert.ok(final.nodes <= baseline.nodes + 100, "Detached DOM trees remained live");
  assert.ok(
    final.jsEventListeners <= baseline.jsEventListeners + 12,
    "Event listeners accumulated",
  );
  assert.ok(final.documents <= baseline.documents, "Document leak");
  assert.equal((await stats()).active, 0);
  assert.equal(await page.evaluate(() => window.bench.eviction()), true, "Cache is not bounded");
  assert.deepEqual(errors, []);
  console.log("40 mount-scroll-unmount cycles, request cleanup and IndexedDB eviction passed.");
} finally {
  await browser.close();
}
