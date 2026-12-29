import { cpSync, existsSync, mkdirSync, readFileSync, realpathSync } from "node:fs";
import { join, resolve } from "node:path";
import { homedir } from "node:os";
import { root, version } from "./prepare.mjs";

const release = JSON.parse(readFileSync(join(root, "package.json"), "utf8")).version;
if (!/^\d+\.\d+\.\d+$/.test(release)) throw new Error("Expected a numbered release.");
const data =
  process.platform === "win32"
    ? (process.env.LOCALAPPDATA ?? join(homedir(), "AppData", "Local"))
    : process.platform === "darwin"
      ? join(homedir(), "Library", "Application Support")
      : (process.env.XDG_DATA_HOME ?? join(homedir(), ".local", "share"));
const source = join(root, "dist", "T3trello-" + version);
if (
  !existsSync(join(source, "index.html")) ||
  readFileSync(join(source, ".t3trello"), "utf8") !== "T3trello build " + version
)
  throw new Error("Build this version before installing it.");
const base = resolve(data, "T3trello");
mkdirSync(base, { recursive: true });
const target = realpathSync(base);
let suffix = 1;
let copy;
for (;;) {
  const name = "v" + release + (suffix === 1 ? "" : "-" + suffix);
  copy = join(target, name);
  try {
    mkdirSync(copy);
    break;
  } catch (error) {
    if (error.code !== "EEXIST") throw error;
    suffix++;
  }
}
const folder = join(copy, "T3trello-" + version);
cpSync(source, folder, { recursive: true, force: false, errorOnExist: true });
if (!existsSync(join(folder, "index.html")))
  throw new Error("Missing frontend entry point after copying.");
console.log(
  "Ready for T3 Code " + version + ". Save unsent work, then open View → Use Custom Frontend…",
);
console.log(folder);
console.log("Trust only code you reviewed. Open the right panel and press K in Open a surface.");
