import { chromium } from "playwright-core";
import { existsSync, readdirSync } from "node:fs";
import { homedir } from "node:os";
import { join } from "node:path";

export async function launch() {
  const dir = join(homedir(), ".t3", "tools", "chrome-headless-shell");
  const local = existsSync(dir)
    ? readdirSync(dir, { recursive: true })
        .filter((path) => /(^|[\\/])chrome-headless-shell(\.exe)?$/.test(path))
        .map((path) => join(dir, path))
        .sort()
        .reverse()
    : [];
  const path = [
    process.env.CHROMIUM_PATH,
    ...local,
    chromium.executablePath(),
    process.env.ProgramFiles &&
      join(process.env.ProgramFiles, "Google/Chrome/Application/chrome.exe"),
    "/Applications/Google Chrome.app/Contents/MacOS/Google Chrome",
    "/usr/bin/chromium",
  ].find((p) => p && existsSync(p));
  if (!path) throw new Error("Set CHROMIUM_PATH to a local Chromium executable.");
  return chromium.launch({ executablePath: path, headless: true });
}
