import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { build } from "esbuild";
const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, "docs"),
  assets = path.join(output, "assets");
await fs.mkdir(assets, { recursive: true });
const js = await build({
  entryPoints: [path.join(root, "src/app.mjs")],
  bundle: true,
  minify: true,
  write: false,
  format: "iife",
  platform: "browser",
  target: ["es2022"],
  legalComments: "inline",
});
const css = await fs.readFile(path.join(root, "src/app.css"));
const revision = (data) =>
  createHash("sha256").update(data).digest("hex").slice(0, 12);
const jsBytes = js.outputFiles[0].contents;
const jsName = "app-" + revision(jsBytes) + ".js",
  cssName = "app-" + revision(css) + ".css";
await Promise.all([
  fs.writeFile(path.join(assets, jsName), jsBytes),
  fs.writeFile(path.join(assets, cssName), css),
]);
// Only prune earlier generated bundles after the new entry and assets are ready.
const html = (await fs.readFile(path.join(root, "src/index.html"), "utf8"))
  .replace("./assets/app.js", "./assets/" + jsName)
  .replace("./assets/app.css", "./assets/" + cssName);
await fs.writeFile(path.join(output, "index.html"), html);
await fs.writeFile(path.join(output, ".nojekyll"), "");
const watch = (
  await fs.readFile(path.join(root, "src/watch.html"), "utf8")
).replace("./assets/app.css", "./assets/" + cssName);
await fs.writeFile(path.join(output, "watch.html"), watch);
for (const f of await fs.readdir(assets))
  if (/^app-[a-f0-9]{12}\.(js|css)$/.test(f) && f !== jsName && f !== cssName)
    await fs.unlink(path.join(assets, f));
console.log(
  "Built Daybook",
  jsName,
  cssName,
  Math.ceil(jsBytes.length / 1024) + " KiB JS",
);
