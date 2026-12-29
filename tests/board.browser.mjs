import assert from "node:assert/strict";
import { mkdirSync } from "node:fs";
import { join } from "node:path";
import { pathToFileURL } from "node:url";
import { root } from "../scripts/prepare.mjs";
import { launch } from "./chromium.mjs";

const artifacts = join(root, "test-results");
mkdirSync(artifacts, { recursive: true });
const browser = await launch();
const page = await browser.newPage({ viewport: { width: 1080, height: 812 }, colorScheme: "dark" });
page.setDefaultTimeout(5000);
const errors = [];
page.on("pageerror", (error) => errors.push(error.message));
page.on("request", (request) => {
  if (!request.url().startsWith("file:")) errors.push("Unexpected network request in example");
});
const button = (name) => page.getByRole("button", { name, exact: true });
const card = (id, lane = "") =>
  page.locator(
    (lane ? '.tt-lane[data-lane="' + lane + '"] ' : "") + 'article[data-number="' + id + '"]',
  );
const dialog = page.getByRole("dialog");
const snap = (name) => page.screenshot({ path: join(artifacts, name + ".png") });
const drag = async (id, target, useStrip = false) => {
  await dialog.waitFor({ state: "hidden" });
  await card(id).getByRole("button").first().waitFor();
  const from = await card(id).boundingBox();
  const zone = useStrip ? ".tt-nav button" : ".tt-lane";
  const into = await page.locator(zone + '[data-lane="' + target + '"]').boundingBox();
  await page.mouse.move(from.x + from.width / 2, from.y + 30);
  await page.mouse.down();
  await page.mouse.move(from.x + from.width / 2 + 14, from.y + 30, { steps: 3 });
  await page.locator(".tt-floating").waitFor();
  await page.mouse.move(into.x + into.width / 2, into.y + (useStrip ? into.height / 2 : 82), {
    steps: 14,
  });
  await page.locator(useStrip ? ".tt-nav button[data-hover]" : ".tt-drop").waitFor();
  await page.mouse.up();
  // dnd-kit retains a capture-phase click suppressor for 50 ms after pointer release.
  await page.locator(".tt-floating").waitFor({ state: "hidden" });
  await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 65)));
};

try {
  await page.goto(pathToFileURL(join(root, "dist/demo.html")).toString());
  await card(128, "todo").waitFor();
  assert.equal(await page.locator(".tt-card").count(), 15);
  await snap("board");
  await button("Request review for #127").click();
  await dialog.getByLabel("Find reviewer").fill("sam");
  await dialog.getByRole("button", { name: "@sam", exact: true }).click();
  await button("Cancel").click();
  await card(127).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Request review…" }).click();
  const sam = dialog.getByRole("button", { name: "@sam", exact: true });
  await sam.waitFor();
  assert.equal(await sam.isEnabled(), true);
  assert.equal(await dialog.getByRole("button", { name: "@nina", exact: true }).count(), 0);
  await sam.click();
  await snap("review-request");
  await button("Request review from @sam").click();
  await dialog.waitFor({ state: "hidden" });
  await button("Request review for #127").click();
  await sam.waitFor();
  assert.equal(await sam.isDisabled(), true);
  await button("Cancel").click();
  assert.equal(await card(127).locator(".tt-owner").getAttribute("title"), "Author @nina");
  await page.reload();
  await card(128, "todo").waitFor();
  console.log("PR reviewer selection, cancel, confirmation and author preservation passed");
  await button("Switch update, All updates").click();
  await button("Update 3").click();
  await page.getByText("2/8 done").waitFor();
  assert.equal(await page.locator(".tt-card").count(), 9);
  assert.equal(await card(121).count(), 0);
  await page.mouse.move(0, 0);
  await snap("update-3");
  await button("T3 Bubble").click();
  await page.locator('.tt-person[data-login="nina"]').waitFor();
  await page.mouse.move(1, 1);
  await snap("bubble");
  const actor = page.locator('.tt-person[data-login="alex"]');
  const initialBounds = await actor.boundingBox();
  await page.mouse.move(initialBounds.x + 68, initialBounds.y + 36);
  await page.mouse.down();
  await page.mouse.move(initialBounds.x + 125, initialBounds.y + 65, { steps: 6 });
  await page.mouse.up();
  assert.ok((await actor.boundingBox()).x > initialBounds.x + 30);
  await button("Reset positions").click();
  await button("Expand view").click();
  await page.locator(".tt-board:popover-open").waitFor();
  await button("Return to panel").click();
  assert.equal(await page.locator(".tt-board:popover-open").count(), 0);
  await button("Zoom in").click();
  await button("Fit team").click();
  await button("Find teammate").click();
  await page.getByLabel("Find teammate by name").fill("nina");
  await page.locator(".tt-find-panel button").click();
  await button("Close teammate").click();
  await button("Reset view").click();
  await button("Board").click();
  await button("Manage cards").click();
  await dialog.getByRole("button", { name: /Include #121 / }).click();
  await button("Save cards").click();
  await card(121).waitFor();
  await button("Switch update, Update 3").click();
  await dialog.getByLabel("New update").fill("Update 4");
  await button("Create update").click();
  await button("Switch update, Update 4").waitFor();
  await page.getByText("No cards", { exact: true }).waitFor();
  await button("New card").click();
  await dialog.getByLabel("Title").fill("Build release notes");
  await dialog.getByLabel("Description").fill("Summarize the changes.");
  assert.equal(await dialog.getByLabel("Pickup", { exact: true }).isChecked(), false);
  await button("Add model").click();
  await dialog.getByLabel("Instructions 1").fill("Only include user-facing changes.");
  await button("Add model").click();
  await button("Model 2").click();
  await dialog.getByRole("option", { name: /Reviewer/ }).click();
  await dialog.getByLabel("Role 2").fill("Fact check");
  await dialog.getByLabel("Coordination").selectOption("parallel");
  await dialog.getByLabel("Pickup", { exact: true }).check();
  await button("Add & simulate Pickup").click();
  await card(130, "doing").getByText("Picked up").waitFor();
  assert.equal(await page.locator(".tt-card").count(), 1);
  await card(130).locator(".tt-card-open").click();
  await dialog.getByText("2. Fact check").waitFor();
  await dialog.getByText(/In parallel/).waitFor();
  await button("Edit plan & Pickup").click();
  await dialog.getByLabel("Pickup", { exact: true }).check();
  await button("Save & enable Pickup").click();
  await card(130).getByText("Pickup queued").waitFor();
  await card(130).locator(".tt-card-open").click();
  await dialog.getByLabel("Pickup", { exact: true }).click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await card(130).locator(".tt-run-status").count(), 0);
  await card(130).locator(".tt-card-open").click();
  await button("Edit plan & Pickup").click();
  await dialog.getByLabel("Pickup", { exact: true }).check();
  await button("Save & enable Pickup").click();
  await drag(130, "todo");
  await card(130, "doing").getByText("Picked up").waitFor();
  console.log(
    "Update grouping, membership, automatic inclusion, parallel plans, opt-in Pickup, cancel and rearm passed",
  );

  await page.reload();
  await card(128, "todo").waitFor();
  await drag(128, "closed");
  await button("Close as Not planned").click();
  await card(128, "closed").waitFor();
  await card(128).locator(".tt-card-open").click();
  await dialog.getByRole("button", { name: "To do", exact: true }).click();
  await button("Reopen issue").click();
  await card(128, "todo").waitFor();
  await drag(127, "closed");
  await button("Close without merging").click();
  await card(127, "closed").getByText("Unmerged").waitFor();
  await card(127).locator(".tt-card-open").click();
  await dialog.getByRole("button", { name: "In review", exact: true }).click();
  await button("Reopen pull request").click();
  await card(127, "review").waitFor();
  console.log("Closed is separate from Done for issues and pull requests");

  await card(128).click({ button: "right" });
  await page.getByRole("menuitem", { name: "Start task" }).click();
  await button("Project").click();
  await dialog.getByRole("option", { name: /Orbit Mobile/ }).click();
  assert.deepEqual(
    await dialog
      .locator(".tt-tab-row")
      .evaluateAll((rows) => rows.map((row) => row.querySelectorAll("label").length)),
    [4, 3],
  );
  await dialog
    .locator(".tt-tab")
    .filter({ hasText: /^Persistent$/ })
    .click();
  assert.equal(await dialog.getByRole("radio", { name: "Persistent" }).isChecked(), true);
  assert.equal(await dialog.locator(".tt-tab-row").last().locator(".tt-glider").count(), 1);
  await dialog
    .locator(".tt-tab")
    .filter({ hasText: /^High$/ })
    .click();
  const high = dialog.getByRole("radio", { name: "High", exact: true });
  assert.equal(await high.isChecked(), true);
  await high.press("ArrowRight");
  assert.equal(
    await dialog.getByRole("radio", { name: "Extra high", exact: true }).isChecked(),
    true,
  );
  await page.keyboard.press("ArrowLeft");
  assert.equal(await high.isChecked(), true);
  await page.waitForFunction(() => {
    const tab = document.querySelector(".tt-levels input:checked + label");
    const glider = document.querySelector(".tt-glider");
    return (
      tab &&
      glider &&
      Math.abs(glider.getBoundingClientRect().x - tab.getBoundingClientRect().x) < 1
    );
  });
  await page.evaluate(async () => {
    await Promise.all(
      document
        .getAnimations()
        .filter((a) => a.effect?.target?.closest(".tt-levels"))
        .map((a) => a.finished.catch(() => {})),
    );
  });
  await snap("launch-high");
  await page.setViewportSize({ width: 355, height: 537 });
  const launchButton = button("Simulate 1 chat");
  const rect = await launchButton.boundingBox();
  assert.ok(
    rect && rect.y + rect.height <= 537 && rect.x >= 0 && rect.x + rect.width <= 355,
    "Start button is off-screen",
  );
  await snap("compact-launch");
  await page.setViewportSize({ width: 1080, height: 812 });
  await button("Launch model").click();
  await dialog.getByLabel("Search models or providers").fill("test");
  await page.waitForFunction(
    () =>
      Number.parseFloat(
        getComputedStyle(document.querySelector(".tt-switch-search input")).paddingRight,
      ) > 35,
  );
  await snap("model-switch");
  await page.keyboard.press("Enter");
  assert.match(await button("Launch model").innerText(), /Tester/);
  assert.equal(await dialog.locator(".tt-levels").count(), 0);
  await button("Launch model").click();
  await page.keyboard.press("Escape");
  await button("Launch model").waitFor();
  assert.equal(await dialog.locator(".tt-switch-panel").count(), 0);
  await dialog.getByLabel("Extra instructions").fill("Check narrow screens.");
  await dialog.locator("summary").click();
  assert.match(await dialog.locator("pre").innerText(), /Check narrow screens/);
  await button("Simulate 1 chat").click();
  await dialog.getByText(/1\/1 simulated in Orbit Mobile/).waitFor();
  await button("Done").click();
  await card(128, "doing").waitFor();
  await button("Actions for #124").click();
  await page.getByRole("menuitem", { name: "Select card" }).click();
  await card(127).locator(".tt-card-open").click();
  await button("Start selected tasks").click();
  await button("Chat per card").waitFor();
  await snap("bulk-start");
  await button("One chat").click();
  await button("Simulate 1 chat").waitFor();
  await button("Chat per card").click();
  await button("Simulate 2 chats").click();
  await dialog.getByText(/2\/2 simulated in Orbit/).waitFor();
  await button("Done").click();
  await card(124, "doing").waitFor();
  await button("Select cards").click();
  await button("Select all").click();
  await button("Start selected tasks").click();
  await button("One chat").click();
  await button("Simulate 1 chat").click();
  await dialog.getByText(/1\/1 simulated/).waitFor();
  await button("Done").click();
  console.log(
    "Right-click, alternate project, model selection, claim, multi-select and both chat layouts passed",
  );

  await page.reload();
  await card(128, "todo").waitFor();
  await button("T3 Bubble").click();
  const dropOn = async (id, login) => {
    const target = page.locator('.tt-person[data-login="' + login + '"]');
    await target.waitFor();
    const from = await page
      .locator('.tt-leaf[data-number="' + id + '"] .tt-leaf-open')
      .boundingBox();
    const into = await target.boundingBox();
    await page.mouse.move(from.x + from.width / 2, from.y + 15);
    await page.mouse.down();
    await page.mouse.move(from.x + from.width / 2 + 15, from.y + 15, { steps: 4 });
    await page.locator(".tt-floating").waitFor();
    await page.mouse.move(into.x + into.width / 2, into.y + into.height / 2 - 10, { steps: 14 });
    await target.getByText("Release to assign").waitFor();
    await page.mouse.up();
    await page.locator(".tt-floating").waitFor({ state: "hidden" });
    await page.evaluate(() => new Promise((resolve) => setTimeout(resolve, 80)));
  };
  await dropOn(128, "nina");
  await page.locator('.tt-person[data-login="nina"]').getByText("2", { exact: true }).waitFor();
  await page.locator('.tt-person[data-login="nina"]').click();
  await page.locator(".tt-inspector").getByText("Redesign the invite flow").waitFor();
  await button("Close teammate").click();
  await dropOn(128, "sam");
  await button("Board").click();
  assert.equal(
    await card(128).locator(".tt-owner").getAttribute("title"),
    "Assigned to @nina, @sam",
  );
  console.log(
    "Bubble team map, find, zoom, drag to assign, preserve owners and sync to board passed",
  );
  await page.reload();
  await card(128, "todo").waitFor();
  await button("Assign #128").click();
  await dialog.getByLabel("Find assignee").fill("ni");
  await dialog.getByRole("button", { name: "@nina", exact: true }).click();
  await snap("assign");
  await button("Assign @nina").click();
  await card(128).locator('.tt-owner[title="Assigned to @nina"]').waitFor();
  await button("Actions for #124").click();
  await page.getByRole("menuitem", { name: "Assign to…" }).click();
  await dialog.getByRole("button", { name: "@alex", exact: true }).click();
  await button("Assign @alex").click();
  await page.locator('.tt-card[data-number="124"][data-mine=true]').waitFor();
  await page.reload();
  await card(128, "todo").waitFor();
  await button("Pickup settings").click();
  const auto = dialog.getByLabel("Auto-pick up assigned");
  assert.equal(await auto.isChecked(), false);
  await auto.check();
  await dialog.getByLabel("Project goal").fill("Improve the game invite flow and mobile search.");
  await dialog.locator("summary").click();
  await button("Allow another model").click();
  await dialog.getByRole("option", { name: /Reviewer/ }).click();
  await button("Enable Pickup").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await button("Pickup settings").getAttribute("aria-pressed"), "true");
  await button("T3 Bubble").click();
  await dropOn(128, "alex");
  await button("Board").click();
  await card(128, "doing").waitFor();
  await button("Claim #119").click();
  await card(119, "doing").waitFor();
  await button("Pickup settings").click();
  await dialog.getByText("Held for review").waitFor();
  await dialog.getByText("Simulated", { exact: true }).waitFor();
  await snap("assigned");
  await auto.uncheck();
  await button("Turn off").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(await button("Pickup settings").getAttribute("aria-pressed"), "false");
  console.log("Assignment rules, eligible pickup, held item and disable passed");
  await page.reload();
  await card(128, "todo").waitFor();
  await button("Unclaimed").click();
  assert.equal(await page.locator(".tt-card").count(), 4);
  await button("Claim #128").click();
  await card(128).waitFor({ state: "hidden" });
  await button("Mine").click();
  await card(128, "doing").waitFor();
  await button("Switch sample teammate, @alex").click();
  await dialog.getByRole("button", { name: /@nina/ }).click();
  await card(128).waitFor({ state: "hidden" });
  await card(127, "review").waitFor();
  await button("All cards 15").click();
  await card(128).locator(".tt-card-open").click();
  assert.equal(await dialog.getByText("@alex", { exact: true }).count(), 1);
  assert.equal(await button("Release").count(), 0);
  assert.equal(await button("Claim").count(), 0);
  await button("Close dialog").click();
  await button("Switch sample teammate, @nina").click();
  await dialog.getByRole("button", { name: /@alex/ }).click();
  await button("Mine").click();
  await card(128).locator(".tt-card-open").click();
  await dialog.getByText("@alex", { exact: true }).waitFor();
  await button("Release").click();
  await dialog.waitFor({ state: "hidden" });
  await button("All cards 15").click();
  await card(128, "doing").waitFor();
  console.log("Two teammates, Claim, Mine, shared ownership and Release passed");

  await card(122).getByRole("button").first().click();
  await button("Add assignee").click();
  await dialog.getByRole("button", { name: "@alex", exact: true }).click();
  await button("Assign @alex").click();
  await dialog.waitFor({ state: "hidden" });
  assert.equal(
    await card(122).locator(".tt-owner").getAttribute("title"),
    "Assigned to @jay, @sam, @alex",
  );

  await drag(128, "review");
  await card(128, "review").waitFor();
  await drag(128, "done");
  await button("Complete issue").waitFor();
  await button("Cancel").click();
  await card(128, "review").waitFor();
  await card(128).getByRole("button").first().click();
  await dialog.getByRole("button", { name: "Done", exact: true }).click();
  await button("Complete issue").click();
  await card(128, "done").waitFor();
  await card(128).getByRole("button").first().click();
  await dialog.getByRole("button", { name: "To do", exact: true }).click();
  await button("Reopen issue").click();
  await card(128, "todo").waitFor();
  console.log("Drag, cancel, close and reopen passed");

  await drag(123, "done");
  await dialog.getByRole("alert").waitFor();
  assert.equal(await button("Simulate merge").count(), 0);
  await button("Cancel").click();
  await drag(127, "done");
  await button("Simulate merge").waitFor();
  await snap("merge");
  await page.keyboard.press("Escape");
  await dialog.getByText("Pull request", { exact: true }).waitFor();
  await page.keyboard.press("Escape");
  await card(127, "review").waitFor();
  await drag(127, "done");
  await dialog.getByRole("combobox").selectOption("rebase");
  await button("Simulate merge").click();
  await card(127, "done").waitFor();
  assert.equal(await card(127).getByText("Merged").count(), 1);
  console.log("Blocked, dismissed and explicitly confirmed merge passed");

  await button("New card").click();
  const title = dialog.getByLabel("Title");
  assert.ok(await title.evaluate((node) => node === document.activeElement));
  assert.equal(await button("Add card").isEnabled(), false);
  await title.fill("Add shared Saved views");
  await dialog.getByLabel("Description").fill("Remember labels and project filters.");
  await button("Assignee").click();
  await dialog.getByRole("option", { name: /@alex/ }).click();
  await dialog.getByRole("combobox", { name: "Labels" }).selectOption("Design");
  await button("Add card").click();
  await card(129, "doing").waitFor();
  await button("Search cards").click();
  await page.getByRole("textbox", { name: "Search cards" }).fill("#129 design");
  assert.equal(await page.locator(".tt-card").count(), 1);
  await page.keyboard.press("Escape");
  await button("Filter cards").click();
  await dialog.getByRole("combobox", { name: "Type" }).selectOption("issue");
  await dialog.getByRole("combobox", { name: "Label" }).selectOption("Design");
  await dialog.getByRole("button", { name: /@alex/ }).click();
  await button("Show cards").click();
  assert.equal(await page.locator(".tt-card").count(), 1);
  await page.getByTitle("Clear filters").click();
  await button("Switch board, studio/orbit").click();
  await button("Sample board").click();
  assert.equal(await page.locator(".tt-card").count(), 16);
  console.log("New card, assignees, labels, search, team filters and board picker passed");

  await page.reload();
  await card(128).waitFor();
  for (const width of [
    1280, 1020, 880, 844, 843, 690, 678, 540, 516, 490, 451, 400, 375, 358, 328, 260,
  ]) {
    await page.setViewportSize({ width, height: 770 });
    await page.emulateMedia({ colorScheme: width === 400 || width === 880 ? "light" : "dark" });
    const problems = await page.evaluate(() => {
      const selectors = [
        ".tt-top",
        ".tt-tools",
        ".tt-update-bar",
        ".tt-footer",
        ".tt-nav",
        ".tt-lane",
        ".tt-card",
        ".tt-card-foot",
      ];
      return selectors.filter((s) =>
        Array.from(document.querySelectorAll(s)).some((n) => n.scrollWidth > n.clientWidth + 1),
      );
    });
    assert.deepEqual(problems, [], "Overflow at " + width + "px: " + problems);
    if ([400, 540, 1280, 328].includes(width)) await snap("board-" + width);
    if ([1280, 540, 400, 328].includes(width)) {
      await button("T3 Bubble").click();
      await page.locator('.tt-person[data-login="alex"]').waitFor();
      await button("Fit team").click();
      await snap("graph-" + width);
      const graphOverflow = await page
        .locator(".tt-board")
        .evaluate((el) => el.scrollWidth > el.clientWidth + 1);
      assert.equal(graphOverflow, false);
      await button("Board").click();
    }
    if (width === 540) {
      await drag(128, "done", true);
      await button("Complete issue").waitFor();
      await button("Cancel").click();
      await card(128, "todo").waitFor();
      console.log("Dragging to a hidden column through the bottom strip passed");
    }
    if (width < 844) {
      await page.locator('.tt-nav button[data-lane="closed"]').click();
      await page.waitForFunction(
        () =>
          document.querySelector('.tt-lane[data-lane="closed"]').getBoundingClientRect().right <=
          innerWidth,
      );
      await page.locator('.tt-nav button[data-lane="todo"]').click();
      await page.waitForFunction(
        () =>
          document.querySelector('.tt-lane[data-lane="todo"]').getBoundingClientRect().left >= 0,
      );
      await card(128).getByRole("button").first().focus();
      await page.keyboard.press("Enter");
      await dialog.waitFor();
      assert.ok(await dialog.evaluate((node) => node.scrollWidth <= node.clientWidth));
      await page.keyboard.press("Escape");
    }
  }
  assert.deepEqual(errors, []);
  console.log(
    "16 viewport sizes, keyboard navigation, light and dark themes, no external requests or browser errors",
  );
} catch (error) {
  await snap("failure");
  throw error;
} finally {
  await browser.close();
}
