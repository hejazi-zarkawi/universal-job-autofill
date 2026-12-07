import { execFileSync } from "node:child_process";
import { readFile, writeFile } from "node:fs/promises";
import { fileURLToPath } from "node:url";
import { json, releaseVersion, root, validateVersion } from "./distribution.mjs";

const version = validateVersion(process.argv[2]);
const manifestPath = new URL("extension/manifest.json", root);
for (const path of [new URL("package.json", root), new URL("package-lock.json", root)]) {
  const value = await json(path);
  value.version = version;
  if (value.packages) value.packages[""].version = version;
  await writeFile(path, JSON.stringify(value, null, 2) + "\n");
}
const manifest = await readFile(manifestPath, "utf8");
const updated = manifest.replace(/("version"\s*:\s*")\d+\.\d+\.\d+(")/,
  (_, start, end) => start + version + end);
if (JSON.parse(updated).version !== version) throw new Error("Could not update the manifest version.");
await writeFile(manifestPath, updated);
await releaseVersion();
for (const script of ["build-extension.mjs", "package-extension.mjs"]) {
  execFileSync(process.execPath, [fileURLToPath(new URL(script, import.meta.url))], { stdio: "inherit" });
}
