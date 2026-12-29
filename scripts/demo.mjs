import { mkdirSync, writeFileSync } from "node:fs";
import { join } from "node:path";
import { build } from "esbuild";
import { root } from "./prepare.mjs";

// The example has no transport. The runtime and icons are bundled, so it works offline.
const output = await build({
  entryPoints: [join(root, "demo/index.tsx")],
  bundle: true,
  target: "chrome125",
  outdir: "dist/demo",
  write: false,
  format: "iife",
  minify: true,
  legalComments: "inline",
  define: { "process.env.NODE_ENV": '"production"' },
});
const css = output.outputFiles.find((file) => file.path.endsWith(".css")).text;
const script = output.outputFiles
  .find((file) => file.path.endsWith(".js"))
  .text.replace(/<\/script/gi, "<\\/script");
const page = (inline) => `<!doctype html>
<html lang="en"><head>
<meta charset="UTF-8">
<meta name="viewport" content="width=device-width,initial-scale=1">
<title>T3trello — Sample board</title>
<style>${
  inline
    ? `#app{display:flex;height:700px} #app > .tt-board{background:transparent}`
    : `:root{color-scheme:light dark;--background:light-dark(#f9fafb,#111116);--foreground:light-dark(#1c2029,#f1f2f5);--font-sans:"Segoe UI",system-ui,sans-serif}
html,body{margin:0;min-width:0;height:100%;background:var(--background)}
#app{display:flex;height:100%;max-width:1350px;margin:auto}`
}
${inline ? css.replace(/([\d.]+)d?vh\b/g, (_, value) => Number(value) * 7 + "px") : css}</style></head><body><div id="app" data-view="${inline ? "bubble" : "board"}"></div><script>${script}</script></body></html>`;
mkdirSync(join(root, "dist"), { recursive: true });
writeFileSync(join(root, "dist/demo.html"), page(false));
writeFileSync(join(root, "dist/inline.html"), page(true));
