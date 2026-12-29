import {
  cpSync,
  existsSync,
  lstatSync,
  mkdirSync,
  readFileSync,
  realpathSync,
  renameSync,
  rmSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { prepare, packageManager, root, upstream, version, web } from "./prepare.mjs";

prepare();
packageManager(web, ["exec", "vp", "build"]);
const output = join(web, "dist");
if (!readFileSync(join(output, "index.html"), "utf8").includes("<script"))
  throw new Error("Missing T3 Code entry point.");
const dist = join(root, "dist");
mkdirSync(dist, { recursive: true });
if (lstatSync(dist).isSymbolicLink() || dirname(realpathSync(dist)) !== realpathSync(root)) {
  throw new Error("Build output must live inside this project.");
}
const name = "T3trello-" + version;
const destination = join(dist, name);
const staging = join(dist, name + ".new");
const buildId = "T3trello build " + version;
const marker = ".t3trello";
function removeBuild(folder) {
  if (!existsSync(folder)) return;
  if (
    lstatSync(folder).isSymbolicLink() ||
    dirname(realpathSync(folder)) !== realpathSync(dist) ||
    readFileSync(join(folder, marker), "utf8") !== buildId
  )
    throw new Error("Unexpected build directory: " + folder);
  rmSync(folder, { recursive: true });
}
removeBuild(staging);
mkdirSync(staging);
writeFileSync(join(staging, marker), buildId);
cpSync(output, staging, { recursive: true });
cpSync(join(upstream, "LICENSE"), join(staging, "T3-Code-LICENSE.txt"));
cpSync(join(upstream, "TRADEMARK.md"), join(staging, "T3-Code-TRADEMARK.md"));
cpSync(join(root, "THIRD-PARTY-NOTICES.txt"), join(staging, "THIRD-PARTY-NOTICES.txt"));
cpSync(join(root, "INSTALL.md"), join(staging, "INSTALL.md"));
removeBuild(destination);
renameSync(staging, destination);
console.log("Use this folder in T3 Code’s View → Use Custom Frontend…\n" + destination);
