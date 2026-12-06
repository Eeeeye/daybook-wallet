import fs from "node:fs/promises";
import path from "node:path";
import { fileURLToPath } from "node:url";
import { createHash } from "node:crypto";
import { execFileSync } from "node:child_process";
import { build } from "esbuild";
const root = path.dirname(fileURLToPath(import.meta.url));
const output = path.join(root, "docs"),
  assets = path.join(output, "assets");
await fs.mkdir(assets, { recursive: true });
const bundle = (entry, format = "iife") =>
  build({
    entryPoints: [path.join(root, "src", entry)],
    bundle: true,
    minify: true,
    write: false,
    format,
    platform: "browser",
    target: ["es2022"],
    legalComments: "inline",
  });
const [js, voice, balanceUI, balanceAction] = await Promise.all([
  bundle("app.mjs"), bundle("voice.mjs"), bundle("balance-ui.mjs"), bundle("balance.mjs", "esm"),
]);
const css = await fs.readFile(path.join(root, "src/app.css"));
const revision = (data) =>
  createHash("sha256").update(data).digest("hex").slice(0, 12);
const jsBytes = js.outputFiles[0].contents;
const voiceBytes = voice.outputFiles[0].contents;
const voiceName = "voice-" + revision(voiceBytes) + ".js";
const balanceBytes = balanceUI.outputFiles[0].contents;
const balanceName = "balance-ui-" + revision(balanceBytes) + ".js";
const jsName = "app-" + revision(jsBytes) + ".js",
  cssName = "app-" + revision(css) + ".css";
await Promise.all([
  fs.writeFile(path.join(assets, jsName), jsBytes),
  fs.writeFile(path.join(assets, voiceName), voiceBytes),
  fs.writeFile(path.join(assets, balanceName), balanceBytes),
  fs.writeFile(path.join(assets, cssName), css),
]);
// A cached HTML page may still refer to an earlier published bundle during a Pages rollout.
let published = new Set();
try {
  published = new Set(
    execFileSync("git", ["ls-files", "--", "docs/assets"], {
      cwd: root,
      encoding: "utf8",
      stdio: ["ignore", "pipe", "ignore"],
    })
      .trim()
      .split("\n")
      .map((file) => path.basename(file)),
  );
} catch {
  published = new Set(await fs.readdir(assets));
}
const html = (await fs.readFile(path.join(root, "src/index.html"), "utf8"))
  .replace("./assets/app.js", "./assets/" + jsName)
  .replace("./assets/app.css", "./assets/" + cssName);
await fs.writeFile(path.join(output, "index.html"), html);
await fs.mkdir(path.join(output, "actions"), { recursive: true });
await fs.writeFile(path.join(output, "actions/reconcile-usdc.js"), balanceAction.outputFiles[0].contents);
const balancePage = (await fs.readFile(path.join(root, "src/balance.html"), "utf8"))
  .replace("./assets/balance-ui.js", "./assets/" + balanceName)
  .replace("./assets/app.css", "./assets/" + cssName);
await fs.writeFile(path.join(output, "balance.html"), balancePage);
await fs.writeFile(path.join(output, ".nojekyll"), "");
const picturePath = "./media/judge-picture.mp4";
const pictureRevision = revision(await fs.readFile(path.join(output, picturePath)));
const cues = JSON.parse(await fs.readFile(path.join(root, "src/narration.json"), "utf8"));
const stamp = seconds => new Date(Math.round(seconds * 1000)).toISOString().slice(11, 23);
const clock = seconds => Math.floor(seconds / 60) + ":" + String(seconds % 60).padStart(2, "0");
const englishScript = cues.map(cue => clock(cue.start) + " – " + clock(cue.end) + "\n" + cue.en).join("\n\n") + "\n";
const scriptPath = "./media/daybook-voiceover.en.txt";
await fs.writeFile(path.join(output, scriptPath), englishScript);
const subtitleVersions = {};
for (const lang of ["en", "zh"]) {
  const lines = ["WEBVTT", ""];
  const segmenter = new Intl.Segmenter(lang, { granularity: "sentence" });
  for (const cue of cues) {
    const sentences = [...segmenter.segment(cue[lang])].map(part => part.segment.trim()).filter(Boolean);
    const length = sentences.reduce((sum, sentence) => sum + sentence.length, 0);
    const duration = cue.end - cue.start;
    // Give short spoken answers such as “Zero.” a full second on screen.
    const minimum = lang === "en" ? Math.min(1, duration / sentences.length) : 0;
    const remaining = duration - minimum * sentences.length;
    let begin = cue.start;
    for (const sentence of sentences) {
      const end = begin + minimum + remaining * sentence.length / length;
      lines.push(stamp(begin) + " --> " + stamp(end), sentence, "");
      begin = end;
    }
  }
  const subtitles = lines.join("\n");
  subtitleVersions[lang] = revision(subtitles);
  await fs.writeFile(path.join(output, "media", "judge-picture." + lang + ".vtt"), subtitles);
}
const watch = (
  await fs.readFile(path.join(root, "src/watch.html"), "utf8")
).replace("./assets/app.css", "./assets/" + cssName)
  .replaceAll(picturePath, picturePath + "?v=" + pictureRevision)
  .replace("judge-cover.jpg", "judge-cover.jpg?v=" + pictureRevision)
  .replace(/judge-picture\.(en|zh)\.vtt/g, (file, lang) => file + "?v=" + subtitleVersions[lang]);
await fs.writeFile(path.join(output, "watch.html"), watch);
const narrate = (await fs.readFile(path.join(root, "src/narrate.html"), "utf8"))
  .replace("./assets/voice.js", "./assets/" + voiceName)
  .replace("./assets/app.css", "./assets/" + cssName)
  .replace(scriptPath, scriptPath + "?v=" + revision(englishScript))
  .replaceAll(picturePath, picturePath + "?v=" + pictureRevision);
await fs.writeFile(path.join(output, "narrate.html"), narrate);
await fs.copyFile(
  path.join(root, "public/agent.json"),
  path.join(output, "agent.json"),
);
for (const f of await fs.readdir(assets))
  if (
    /^(?:app|voice|balance-ui)-[a-f0-9]{12}\.(js|css)$/.test(f) &&
    f !== jsName &&
    f !== voiceName &&
    f !== balanceName &&
    f !== cssName &&
    !published.has(f)
  )
    await fs.unlink(path.join(assets, f));
console.log(
  "Built Daybook",
  jsName,
  cssName,
  Math.ceil(jsBytes.length / 1024) + " KiB JS",
);
