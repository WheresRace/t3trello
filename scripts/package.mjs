import { execFileSync } from "node:child_process";
import { createHash } from "node:crypto";
import {
  existsSync,
  lstatSync,
  readFileSync,
  readdirSync,
  realpathSync,
  renameSync,
  writeFileSync,
} from "node:fs";
import { dirname, join } from "node:path";
import { root, version } from "./prepare.mjs";

const dist = join(root, "dist");
const name = "T3trello-" + version;
const source = [
  "README.md",
  "INSTALL.md",
  "THIRD-PARTY-NOTICES.txt",
  "package.json",
  "package-lock.json",
  "tsconfig.json",
  ".gitignore",
  ".gitattributes",
  "integration",
  "docs",
  "demo",
  "scripts",
  "src",
  "tests",
];
if (!existsSync(join(dist, name, "index.html")) || !existsSync(join(dist, name, "INSTALL.md")))
  throw new Error("Run npm run build first.");
if (lstatSync(dist).isSymbolicLink() || dirname(realpathSync(dist)) !== realpathSync(root))
  throw new Error("Expected a local dist directory.");

// Only pack known project sources and the frontend. Keep test profiles, credentials and build caches out.
function files(cwd, path) {
  const absolute = join(cwd, path);
  const stat = lstatSync(absolute);
  if (stat.isSymbolicLink()) throw new Error("Unexpected symlink in release: " + path);
  if (stat.isDirectory())
    return readdirSync(absolute).flatMap((child) => files(cwd, path + "/" + child));
  if (
    !stat.isFile() ||
    /(^|\/)(\.git|\.work|node_modules|\.env.*|.*\.(?:log|pem|key))$/i.test(path)
  )
    throw new Error("Unexpected file in release: " + path);
  return [path];
}

function pack(id, cwd, entries) {
  const zip = id + ".zip";
  const destination = join(dist, zip);
  const staging = join(dist, id + "." + process.pid + ".zip");
  if (existsSync(staging)) throw new Error("Unexpected staging archive.");
  const paths = entries.flatMap((entry) => files(cwd, entry));
  const options = { cwd, windowsHide: true };
  if (process.platform === "win32") {
    const tar = join(process.env.SystemRoot, "System32", "tar.exe");
    execFileSync(tar, ["-a", "-c", "-f", staging, "-T", "-"], {
      ...options,
      input: paths.join("\n") + "\n",
    });
    const manifest = execFileSync(tar, ["-t", "-f", staging], { ...options, encoding: "utf8" })
      .trim()
      .split(/\r?\n/);
    if (paths.length !== manifest.length || paths.some((path, i) => path !== manifest[i]))
      throw new Error("Archive manifest mismatch.");
  } else {
    execFileSync("zip", ["-q", "-X", staging, "-@"], {
      ...options,
      input: paths.join("\n") + "\n",
    });
    execFileSync("unzip", ["-tq", staging], options);
  }
  const bytes = readFileSync(staging);
  if (bytes.readUInt32LE(0) !== 0x04034b50) throw new Error("Unexpected ZIP format.");
  renameSync(staging, destination);
  console.log(zip, paths.length, "files,", (bytes.length / 1048576).toFixed(2), "MiB");
  return createHash("sha256").update(bytes).digest("hex") + "  " + zip;
}

const hashes = [pack(name, dist, [name]), pack("T3trello-source", root, source)];
writeFileSync(join(dist, "SHA256SUMS.txt"), hashes.join("\n") + "\n");
