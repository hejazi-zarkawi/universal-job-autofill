import { readFile, readdir } from "node:fs/promises";
import { relative, resolve, sep } from "node:path";
import { fileURLToPath } from "node:url";

export const root = new URL("../", import.meta.url);
export const output = new URL("dist/", root);
export const production = new URL("extension/", output);
export const stableVersion = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

export function validateVersion(version) {
  if (typeof version !== "string" || !stableVersion.test(version) || version === "0.0.0" ||
      version.split(".").some((part) => Number(part) > 65535)) {
    throw new Error("Use a stable Semantic Version valid in a Chrome manifest.");
  }
  return version;
}

export const json = async (url) => JSON.parse(await readFile(url, "utf8"));

export async function releaseVersion() {
  const [pkg, lock, manifest] = await Promise.all([
    json(new URL("package.json", root)),
    json(new URL("package-lock.json", root)),
    json(new URL("extension/manifest.json", root)),
  ]);
  const version = validateVersion(pkg.version);
  if ([lock.version, lock.packages?.[""]?.version, manifest.version].some((value) => value !== version)) {
    throw new Error("The package, lockfile, and Chrome manifest versions must match.");
  }
  return version;
}

export async function regularFiles(folder) {
  const parent = fileURLToPath(folder);
  const entries = await readdir(folder, { recursive: true, withFileTypes: true });
  if (entries.some((entry) => !entry.isFile() && !entry.isDirectory())) {
    throw new Error("Extension package directories may only contain regular files.");
  }
  return entries.filter((entry) => entry.isFile())
    .map((entry) => relative(parent, resolve(entry.parentPath, entry.name)).split(sep).join("/"))
    .sort();
}

export async function validateProduction(version) {
  const manifest = await json(new URL("manifest.json", production));
  if (manifest.manifest_version !== 3 || manifest.version !== version ||
      manifest.background?.type !== "module" || manifest.update_url) {
    throw new Error("The production manifest is not the expected Manifest V3 build.");
  }
  const files = await regularFiles(production);
  const supported = new Set(files);
  const required = [
    "icon.png", "dashboard.html", "dashboard.css", "dashboard.mjs",
    "profile/editor.html", "profile/editor.bundle.mjs", "profile/privacy.html", "updates/index.html",
    "answers/ai.html", "answers/ai.bundle.mjs", "autofill/page.bundle.js", "core.js", "content.js",
    "vendor/pdf.worker.mjs", "vendor/PDF.js-LICENSE.txt", "vendor/fflate-LICENSE.txt", "LICENSE",
    manifest.action?.default_popup, manifest.background?.service_worker,
    manifest.options_ui?.page, manifest.side_panel?.default_path, ...Object.values(manifest.icons ?? {}),
  ];
  for (const name of required) {
    if (!supported.has(name) || !(await readFile(new URL(name, production))).length) {
      throw new Error("Missing required extension asset " + name);
    }
  }
  for (const name of files.filter((file) => file.endsWith(".html"))) {
    const html = await readFile(new URL(name, production), "utf8");
    for (const [, target] of html.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^"]+)"/g)) {
      const url = new URL(target, new URL(name, production));
      if (!url.href.startsWith(production.href) || !supported.has(url.href.slice(production.href.length))) {
        throw new Error("Unbundled or remote asset in " + name);
      }
    }
  }
  const excluded = /(?:^|\/)(?:\.|node_modules\/|tests?\/|private\/)|\.(?:map|pdf|docx?|env|key|pem|log|zip)$/i;
  if (files.some((name) => excluded.test(name))) {
    throw new Error("The production extension contains an excluded file.");
  }
  return files;
}
