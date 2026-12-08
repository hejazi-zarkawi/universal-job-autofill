import assert from "node:assert/strict";
import { execFileSync } from "node:child_process";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { fileURLToPath } from "node:url";
import { analyzeCommits } from "@semantic-release/commit-analyzer";
import { generateNotes } from "@semantic-release/release-notes-generator";
import { json, releaseVersion } from "../scripts/distribution.mjs";

const root = new URL("../", import.meta.url);
const extension = new URL("extension/", root);

test("manifest and popup point to packaged files", async () => {
  const manifest = JSON.parse(await readFile(new URL("manifest.json", extension), "utf8"));
  assert.equal(manifest.manifest_version, 3);

  const icons = typeof manifest.action.default_icon === "string"
    ? [manifest.action.default_icon]
    : Object.values(manifest.action.default_icon ?? {});
  const popup = await readFile(new URL(manifest.action.default_popup, extension), "utf8");
  const popupAssets = [...popup.matchAll(/<(?:script|link|img)\b[^>]*\b(?:src|href)="([^"]+)"/g)]
    .map((match) => match[1]);
  const manifestAssets = [manifest.background?.service_worker, manifest.options_ui?.page,
    manifest.side_panel?.default_path].filter(Boolean);

  for (const file of [...icons, ...Object.values(manifest.icons ?? {}), ...popupAssets, ...manifestAssets]) {
    const path = new URL(file, extension);
    assert.ok(path.href.startsWith(extension.href), `${file} should be bundled locally`);
    assert.ok((await readFile(path)).length, `${file} should exist and contain data`);
  }
});

test("published userscript matches its source", () => {
  execFileSync(process.execPath, [fileURLToPath(new URL("build.mjs", root)), "--check"]);
});

test("release configuration maps conventional commits and keeps source versions aligned", async () => {
  const configuration = await json(new URL(".releaserc.json", root));
  const [, options] = configuration.plugins.find((plugin) => plugin[0] === "@semantic-release/commit-analyzer");
  for (const [message, expected] of [
    ["fix: preserve selected fields", "patch"],
    ["feat: add profile selector", "minor"],
    ["feat!: replace the profile format", "major"],
    ["docs: refine the install steps", null],
  ]) {
    const actual = await analyzeCommits(options, { commits: [{ message }], logger: { log() {} } });
    assert.equal(actual, expected);
  }
  assert.match(await releaseVersion(), /^\d+\.\d+\.\d+$/);
});

test("the configured release notes generator renders a Conventional Commit patch", async () => {
  const configuration = await json(new URL(".releaserc.json", root));
  const pkg = await json(new URL("package.json", root));
  const [, options] = configuration.plugins.find((plugin) => plugin[0] === "@semantic-release/release-notes-generator");
  const notes = await generateNotes(options, {
    cwd: fileURLToPath(root),
    options: { repositoryUrl: pkg.repository.url },
    lastRelease: { gitTag: "v2.0.0" },
    nextRelease: { gitTag: "v2.0.1", version: "2.0.1" },
    commits: [{ message: "fix: preserve selected fields", hash: "1234567890abcdef" }],
  });
  assert.match(notes, /\[2\.0\.1\]/);
  assert.match(notes, /Bug Fixes/);
  assert.match(notes, /preserve selected fields/);
});
