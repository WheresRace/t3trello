import { execFileSync, spawnSync } from "node:child_process";
import { cpSync, existsSync, mkdirSync, readFileSync } from "node:fs";
import { join, resolve } from "node:path";
import { fileURLToPath } from "node:url";

export const root = fileURLToPath(new URL("..", import.meta.url));
export const work = join(root, ".work");
export const upstream = join(work, "t3");
export const web = join(upstream, "apps/web");
export const version = "0.1.17";
const commit = "7d83e0cad934e53da313b1e4e410695d9706669d";
const tools = join(work, "tools");
const packages = join(tools, "node_modules");
const nodeName =
  "node-" + (process.platform === "win32" ? "win" : process.platform) + "-" + process.arch;
const bin = join(packages, nodeName, "bin");
const node = join(bin, process.platform === "win32" ? "node.exe" : "node");
const pnpm = join(packages, "pnpm/bin/pnpm.mjs");
const env = { ...process.env, CI: "true", T3CODE_WEB_SOURCEMAP: "false" };
for (const key of Object.keys(env)) {
  if (key.toLowerCase() === "path")
    env[key] = [bin, join(packages, ".bin"), env[key]].join(
      process.platform === "win32" ? ";" : ":",
    );
  if (/^(VITE_|GITHUB_REPOSITORY$)/.test(key)) delete env[key];
}

function run(cwd, command, args) {
  execFileSync(command, args, { cwd, env, stdio: "inherit" });
}

export function packageManager(cwd, args) {
  run(cwd, node, [pnpm, ...args]);
}

function installTools() {
  const has = (name, version) => {
    const path = join(packages, name, "package.json");
    return existsSync(path) && JSON.parse(readFileSync(path, "utf8")).version === version;
  };
  if (has(nodeName, "26.14.0") && has("pnpm", "12.26.0")) return;
  const npm = process.env.npm_execpath;
  if (!npm) throw new Error("Run npm run build to bootstrap the local toolchain.");
  run(work, process.execPath, [
    npm,
    "install",
    "--prefix",
    tools,
    "--no-audit",
    "--no-fund",
    "--ignore-scripts",
    nodeName + "@26.14.0",
    "pnpm@12.26.0",
  ]);
}

export function prepare() {
  mkdirSync(work, { recursive: true });
  if (!existsSync(join(upstream, ".git"))) {
    run(work, "git", [
      "clone",
      "--filter=blob:none",
      "--depth",
      "1",
      "--branch",
      "v" + version,
      "--sparse",
      "https://github.com/pingdotgg/t3code.git",
      "t3",
    ]);
    run(upstream, "git", ["config", "core.longpaths", "true"]);
    run(upstream, "git", ["sparse-checkout", "set", "--no-cone", "/*", "!/.repos/"]);
  }
  const head = execFileSync("git", ["rev-parse", "HEAD"], {
    cwd: upstream,
    encoding: "utf8",
  }).trim();
  if (head !== commit)
    throw new Error("This addon targets T3 Code v" + version + " at " + commit + ".");
  const patch = join(root, "integration/t3code.patch");
  const applied = spawnSync("git", ["apply", "--reverse", "--check", patch], { cwd: upstream });
  if (applied.status !== 0) run(upstream, "git", ["apply", patch]);
  cpSync(join(root, "src"), join(web, "src/components/t3trello"), { recursive: true });
  installTools();
  if (
    !existsSync(join(web, "node_modules/.bin/vp" + (process.platform === "win32" ? ".cmd" : "")))
  ) {
    packageManager(upstream, [
      "--filter",
      "@t3tools/web...",
      "--filter",
      "@t3tools/monorepo",
      "--filter",
      "@t3tools/scripts",
      "--filter",
      "oxlint-plugin-t3code",
      "install",
      "--frozen-lockfile",
      "--reporter=append-only",
    ]);
  }
}

if (resolve(process.argv[1]) === fileURLToPath(import.meta.url)) prepare();
