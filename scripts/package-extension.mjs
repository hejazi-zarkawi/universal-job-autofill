import assert from "node:assert/strict";
import { createHash } from "node:crypto";
import { readFile, writeFile } from "node:fs/promises";
import { unzipSync, zipSync } from "fflate";
import { output, production, releaseVersion, validateProduction } from "./distribution.mjs";

const version = await releaseVersion();
const files = await validateProduction(version);
const contents = Object.fromEntries(await Promise.all(files.map(async (name) =>
  [name, await readFile(new URL(name, production))])));

// fflate packs the local date components into the ZIP header.
const archive = zipSync(contents, { level: 6, mtime: new Date(2000, 0, 1, 0, 0, 0) });
const unpacked = unzipSync(archive);
assert.deepEqual(Object.keys(unpacked), files);
for (const name of files) assert.deepEqual(unpacked[name], new Uint8Array(contents[name]), name);
const manifest = JSON.parse(new TextDecoder().decode(unpacked["manifest.json"]));
assert.equal(manifest.version, version);
const name = "universal-job-autofill-v" + version + ".zip";
const digest = createHash("sha256").update(archive).digest("hex");

await Promise.all([
  writeFile(new URL(name, output), archive),
  writeFile(new URL(name + ".sha256", output), digest + "  " + name + "\n"),
]);
console.log("Packaged dist/" + name + " and verified " + files.length + " ZIP entries.");
