// Opt-in Windows smoke test. Only the sample board is ever changed.
// The packaged T3 server uses a disposable profile, a test checkout and a loopback port.
// Load the local frontend in Chromium while T3 handles its ordinary GitHub reads.
import assert from "node:assert/strict";
import { spawn, execFileSync } from "node:child_process";
import { existsSync, mkdirSync, mkdtempSync, realpathSync, rmSync, statSync } from "node:fs";
import { dirname, resolve, join, relative, isAbsolute, extname } from "node:path";
import { createServer } from "node:net";
import { once } from "node:events";
import { launch } from "./chromium.mjs";
import { root, version, work } from "../scripts/prepare.mjs";

const program =
  process.env.T3_PROGRAM_DIR || join(process.env.LOCALAPPDATA ?? "", "Programs", "t3code");
const exe = join(program, "T3 Code (Beta).exe");
const bin = join(program, "resources/server.asar/apps/server/dist/bin.mjs");
const artifact = join(root, "dist/T3trello-" + version);
if (!existsSync(exe))
  throw new Error(
    "This smoke test uses T3 Code (Beta) " + version + " on Windows. Set T3_PROGRAM_DIR if needed.",
  );
if (!existsSync(join(artifact, "index.html"))) throw new Error("Build the custom frontend first.");

mkdirSync(work, { recursive: true });
mkdirSync(join(root, "test-results"), { recursive: true });
const qa = mkdtempSync(join(work, "verify-"));
const home = join(qa, "data");
const checkout = join(qa, "checkout");
mkdirSync(home);
mkdirSync(checkout);
const env = { ...process.env };
for (const key of Object.keys(env)) if (key.startsWith("T3CODE_")) delete env[key];
Object.assign(env, {
  T3CODE_HOME: home,
  ELECTRON_RUN_AS_NODE: "1",
  T3CODE_DESKTOP_CLI_LAUNCHER: "1",
});
execFileSync("git", ["init", "-q", "-b", "main"], { cwd: checkout, windowsHide: true });
execFileSync("git", ["remote", "add", "origin", "https://github.com/pingdotgg/t3code.git"], {
  cwd: checkout,
  windowsHide: true,
});
const probe = createServer().listen(0, "127.0.0.1");
await once(probe, "listening");
const port = probe.address().port;
await new Promise((resolve) => probe.close(resolve));
const base = "http://127.0.0.1:" + port;
const server = spawn(
  exe,
  [bin, "serve", "--host", "127.0.0.1", "--port", String(port), "--base-dir", home],
  { cwd: checkout, windowsHide: true, env, stdio: ["ignore", "pipe", "pipe"] },
);

function pairingUrl() {
  return new Promise((resolve, reject) => {
    let output = "";
    const timer = setTimeout(() => reject(new Error("Isolated server startup timed out")), 60000);
    function receive(chunk) {
      output += chunk.toString();
      const found = output.match(
        /Pairing URL: (http:\/\/127\.0\.0\.1:\d+\/pair#token=[a-zA-Z0-9_.%~-]+)/,
      );
      if (found) {
        clearTimeout(timer);
        resolve(found[1]);
      }
      output = output.slice(-16000);
    }
    server.stdout.on("data", receive);
    server.stderr.on("data", receive);
    server.on("exit", (code) => {
      clearTimeout(timer);
      reject(new Error("Isolated server exited with code " + code));
    });
    server.on("error", reject);
  });
}

let browser;
let page;
const errors = [];
const snap = async (name) =>
  page.screenshot({ path: join(root, "test-results", "native-" + name + ".png") });
try {
  const pairing = await pairingUrl();
  assert.ok(pairing.startsWith(base + "/pair#"));
  execFileSync(
    exe,
    [bin, "project", "add", checkout, "--title", "T3trello QA", "--base-dir", home],
    { cwd: work, env, windowsHide: true, timeout: 30000, stdio: "ignore" },
  );
  browser = await launch();
  page = await browser.newPage({ viewport: { width: 1560, height: 940 }, colorScheme: "dark" });
  await page.context().grantPermissions(["local-network-access"], { origin: base });
  page.setDefaultTimeout(25000);
  page.on("pageerror", (e) => errors.push(e.name));
  await page.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== base) return route.fulfill({ status: 204 });
    if (/^\/(api|oauth|\.well-known|ws)(\/|$)/.test(url.pathname)) return route.continue();
    const filename =
      route.request().resourceType() === "document" && !url.pathname.endsWith(".html")
        ? "index.html"
        : "." + decodeURIComponent(url.pathname);
    const path = resolve(artifact, filename);
    const rel = relative(artifact, path);
    if (rel.startsWith("..") || isAbsolute(rel) || !existsSync(path) || !statSync(path).isFile())
      return route.continue();
    return route.fulfill({
      path,
      ...(extname(path) === ".js" ? { contentType: "application/javascript" } : {}),
    });
  });
  await page.goto(pairing, { waitUntil: "domcontentloaded" });
  await page.getByText("T3trello QA", { exact: true }).first().waitFor();
  const button = (name) => page.getByRole("button", { name, exact: true });
  const board = page.locator(".tt-board");
  const modal = board.getByRole("dialog");
  await button("Toggle right panel").last().click();
  await page.mouse.move(830, 250);
  await page.getByRole("button", { name: /T3trello.*K/ }).waitFor();
  await snap("picker");
  await page.keyboard.press("k");
  await button("Switch board, pingdotgg/t3code").waitFor();
  await board.locator(".tt-card").first().waitFor({ timeout: 45000 });
  await board.locator(".tt-footer .tt-user").waitFor();
  assert.equal(await button("Mine").isEnabled(), true);
  assert.equal(await board.locator(".tt-failure").count(), 0);
  await snap("data");
  console.log(
    "GitHub board loaded",
    await board.locator(".tt-card").count(),
    "cards with an identified viewer",
  );
  await board.locator(".tt-card-open[aria-label^='Open issue']").first().click();
  await modal.locator(".tt-modal-body > h3").waitFor();
  await snap("issue");
  await button("Open issue in T3").click();
  await button("Refresh issue").waitFor();
  const boardTab = page
    .locator("[data-right-panel-tab-list] [data-active-tab]")
    .filter({ hasText: "T3trello" });
  await boardTab.click();
  await board.locator(".tt-nav button[data-lane=review]").click();
  await board.locator("[data-lane=review] .tt-card-open[aria-label^='Open pull']").first().click();
  await modal.locator(".tt-pr-info").waitFor();
  await snap("pr");
  console.log("Native issue tab and GitHub PR details opened");
  await button("Close dialog").click();
  await button("New card").click();
  const labels = modal.getByRole("combobox", { name: "Labels" });
  await labels.locator("option").nth(1).waitFor({ state: "attached" });
  console.log("GitHub labels loaded", (await labels.locator("option").count()) - 1);
  await modal.getByRole("button", { name: "Add model" }).click();
  await modal.getByRole("button", { name: "Model 1", exact: true }).click();
  const modelOptions = modal
    .getByRole("option")
    .filter({ has: modal.page().locator(".tt-provider-mark") });
  assert.ok((await modelOptions.count()) > 0);
  console.log("Connected model choices in isolated profile", await modelOptions.count());
  await page.keyboard.press("Escape");
  assert.equal(await modal.getByLabel("Pickup", { exact: true }).isChecked(), false);
  await button("Cancel").click();
  const surfaceButton = (name) => board.getByRole("button", { name, exact: true });
  await surfaceButton("Pickup settings").click();
  assert.equal(await modal.getByLabel("Auto-pick up assigned").isChecked(), false);
  await surfaceButton("Close dialog").click();
  await surfaceButton("T3 Bubble").click();
  await board.locator(".tt-person").first().waitFor();
  await board.locator(".tt-leaf").first().waitFor();
  await surfaceButton("Expand view").click();
  await board.locator(".tt-map").waitFor();
  await surfaceButton("Return to panel").click();
  await surfaceButton("Board").click();
  await board.locator(".tt-card").first().click({ button: "right" });
  await board.getByRole("menuitem", { name: "Start task", exact: true }).click();
  await modal.getByRole("button", { name: "Project", exact: true }).waitFor();
  await modal.getByRole("button", { name: "Launch model" }).click();
  await snap("connections");
  await page.keyboard.press("Escape");
  assert.equal(await modal.locator(".tt-warning").count(), 0);
  await snap("launcher");
  await surfaceButton("Cancel").click();
  console.log(
    "Live graph, expand, launch preview and default-off Pickup verified without writes or agent runs",
  );
  await button("Add panel surface").click();
  await page.getByRole("menuitem", { name: /T3trello/ }).click();
  assert.equal(await boardTab.count(), 1);
  await button("Switch board, pingdotgg/t3code").click();
  await modal.getByRole("button", { name: "Sample board" }).click();
  const sample = page.locator('.tt-board[data-sample="true"]');
  await sample.getByRole("button", { name: "Switch board, studio/orbit" }).waitFor();
  await sample.getByRole("button", { name: "Claim #128", exact: true }).click();
  await sample.locator(".tt-lane[data-lane=doing] [data-number='128']").waitFor();
  await snap("sample");
  assert.deepEqual(errors, []);
  console.log(
    "Both launchers, a single board tab, repository switching, and a sample claim passed",
  );
} catch (error) {
  if (page) await snap("fail").catch(() => {});
  console.error(
    error.message
      .replace(/(?:https?|wss?):\/\/\S+/gi, "[URL]")
      .replace(/token=\S+/gi, "[redacted]")
      .slice(0, 650),
  );
  process.exitCode = 1;
} finally {
  await browser?.close();
  if (server.exitCode === null && server.signalCode === null) {
    const stopped = once(server, "exit");
    server.kill();
    await stopped;
  }
  if (
    dirname(realpathSync(qa)) === realpathSync(work) &&
    dirname(realpathSync(work)) === realpathSync(root)
  ) {
    rmSync(qa, { recursive: true, maxRetries: 4, retryDelay: 250 });
  }
}
