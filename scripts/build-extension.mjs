import { build } from "esbuild";
import { copyFile, cp, mkdir, rm } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { production, releaseVersion, root, validateProduction } from "./distribution.mjs";

const source = new URL("extension/", root);
const paths = (name) => fileURLToPath(new URL(name, root));
const version = await releaseVersion();

// Enumerate shipped source so adding a local profile, fixture, or debug dump never adds it to a release.
const runtime = [
  "manifest.json", "core.js", "content.js", "icon.png", "dashboard.html", "dashboard.css", "dashboard.mjs",
  "popup.html", "popup.css", "popup.js",
  "adapters/registry.mjs", "autofill/matcher.mjs",
  "background/application.mjs", "background/service.mjs", "background/frames.mjs",
  "answers/ai.html", "answers/ai.css", "answers/match.mjs",
  "profile/defaults.mjs", "profile/documents.mjs", "profile/schema.mjs", "profile/store.mjs",
  "profile/migration.mjs", "profile/editor.html", "profile/editor.css",
  "profile/privacy.html", "profile/privacy.css", "profile/privacy.mjs",
  "updates/index.html", "updates/updates.css", "updates/updates.mjs", "updates/release-check.mjs",
];

await rm(production, { recursive: true, force: true });
await mkdir(production, { recursive: true });

const bundle = {
  absWorkingDir: paths("."), bundle: true, legalComments: "linked", platform: "browser", target: "chrome102",
};
const entries = [
  ["profile/editor.mjs", "profile/editor.bundle.mjs", "esm"],
  ["autofill/page.mjs", "autofill/page.bundle.js", "iife"],
  ["answers/ai.mjs", "answers/ai.bundle.mjs", "esm"],
];
const out = (name) => new URL(name, production);
await Promise.all([...new Set(runtime.map((name) => new URL(".", out(name)).href))]
  .map((dir) => mkdir(new URL(dir), { recursive: true })));
await mkdir(out("vendor/"), { recursive: true });

await Promise.all([
  ...runtime.map((name) => copyFile(new URL(name, source), out(name))),
  copyFile(new URL("LICENSE", root), out("LICENSE")),
  ...entries.map(([entry, name, format]) => build({
    ...bundle, entryPoints: ["extension/" + entry], outfile: fileURLToPath(out(name)), format,
  })),
  copyFile(paths("node_modules/pdfjs-dist/legacy/build/pdf.worker.mjs"), out("vendor/pdf.worker.mjs")),
  copyFile(paths("node_modules/pdfjs-dist/LICENSE"), out("vendor/PDF.js-LICENSE.txt")),
  copyFile(paths("node_modules/fflate/LICENSE"), out("vendor/fflate-LICENSE.txt")),
  cp(paths("node_modules/pdfjs-dist/cmaps"), out("vendor/cmaps/"), { recursive: true }),
  cp(paths("node_modules/pdfjs-dist/standard_fonts"), out("vendor/standard_fonts/"), { recursive: true }),
]);

const files = await validateProduction(version);
console.log("Built Manifest V3 " + version + " with " + files.length + " runtime files in dist/extension.");
