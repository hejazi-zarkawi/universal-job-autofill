import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { resolve } from "node:path";
import { after, before, test } from "node:test";
import { extensionDir, launchBrowser } from "./fixtures/workday.cjs";

const origin = "https://profile-privacy.test";
const managedOrigins = ["https://careers.example/*", "https://provider.example/*"];
const requiredOrigin = "https://required.example/*";
const assets = new Map([
  ["profile/privacy.html", "text/html"], ["profile/privacy.css", "text/css"],
  ["profile/editor.css", "text/css"], ["icon.png", "image/png"],
  ...["privacy", "store", "schema", "documents", "migration", "defaults"].map(
    (name) => ["profile/" + name + ".mjs", "text/javascript"],
  ),
  ["background/application.mjs", "text/javascript"],
  ["updates/release-check.mjs", "text/javascript"],
]);
let browser;

before(async () => { browser = await launchBrowser(); });
after(async () => { await browser?.close(); });

async function openPrivacy(t) {
  const context = await browser.newContext({ acceptDownloads: true });
  t.after(() => context.close());
  const state = {
    local: {
      unrelated: { keep: true },
      jobApplicationAiSettings: { provider: "fixture" },
      jobApplicationUpdatePreferences: { enabled: true },
      workdaySkillProfiles: {
        activeId: "old",
        profiles: [{ id: "old", name: "Technical profile", skills: "Java" }],
      },
    },
    session: {
      unrelated: ["keep"],
      jobApplicationAiKey: "fixture-only-key",
      "application-tab-18": { last: { phase: "done" } },
    },
    origins: new Set([...managedOrigins, requiredOrigin]),
    stopped: false,
  };
  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    const path = url.pathname.slice(1);
    if (url.origin !== origin || !assets.has(path)) {
      await route.abort();
      return;
    }
    await route.fulfill({ contentType: assets.get(path), body: await readFile(resolve(extensionDir, path)) });
  });
  await context.exposeBinding("fixtureBrowser", (_source, operation, data) => {
    switch (operation) {
      case "get": {
        const storage = state[data.scope];
        return Object.fromEntries(data.keys.filter((key) => Object.hasOwn(storage, key)).map((key) => [key, storage[key]]));
      }
      case "set":
        Object.assign(state[data.scope], data.items);
        return;
      case "remove":
        for (const key of [data.keys].flat()) delete state[data.scope][key];
        return;
      case "origins":
        return { origins: [...state.origins] };
      case "revoke": {
        const [originToRemove] = data.origins;
        assert.notEqual(originToRemove, requiredOrigin);
        return state.origins.delete(originToRemove);
      }
      case "message":
        assert.deepEqual(data, { channel: "job-application-autofill", type: "clear-application-data" });
        state.stopped = true;
        for (const key of Object.keys(state.session)) {
          if (/^application-tab-\d+$/.test(key)) delete state.session[key];
        }
        return { ok: true, value: { cleared: true } };
      default:
        throw new Error("Unsupported fixture API");
    }
  });
  await context.addInitScript(() => {
    globalThis.chrome ??= {};
    const call = window.fixtureBrowser;
    const storage = (scope) => ({
      get: (keys) => call("get", { scope, keys }),
      set: (items) => call("set", { scope, items }),
      remove: (keys) => call("remove", { scope, keys }),
      setAccessLevel: () => Promise.resolve(),
    });
    chrome.storage = { local: storage("local"), session: storage("session") };
    chrome.runtime = {
      getManifest: () => ({
        host_permissions: ["https://*.required.example/*"],
        optional_host_permissions: ["https://*/*"],
      }),
      sendMessage: (data) => call("message", data),
    };
    chrome.permissions = {
      getAll: () => call("origins"),
      remove: (data) => call("revoke", data),
    };
  });
  const page = await context.newPage();
  await page.goto(origin + "/profile/privacy.html");
  await page.evaluate(async () => {
    const { loadState, saveState } = await import("./store.mjs");
    const { state, revision } = await loadState();
    const blob = new Blob(["Local résumé"], { type: "text/plain" });
    state.profiles[0].resumes = [{ id: "local-file", name: "resume.txt", mediaType: blob.type, sizeBytes: blob.size }];
    state.profiles[0].activeResumeId = "local-file";
    await saveState(state, { expectedRevision: revision, documentWrites: [{ id: "local-file", blob }] });
  });
  return { page, state };
}

async function downloadBackup(page) {
  const [download] = await Promise.all([
    page.waitForEvent("download"),
    page.getByRole("button", { name: "Download backup" }).click(),
  ]);
  assert.equal(download.suggestedFilename(), "job-application-autofill-backup.json");
  return JSON.parse(await readFile(await download.path(), "utf8"));
}

test("downloads a metadata-only backup by default and includes local resumes only when selected", async (t) => {
  const { page } = await openPrivacy(t);
  const backup = await downloadBackup(page);
  assert.equal(backup.state.profiles[0].resumes[0].name, "resume.txt");
  assert.deepEqual(backup.documents, []);
  assert.ok(!JSON.stringify(backup).includes("fixture-only-key"));
  await page.getByLabel("Include resume files").check();
  const fullBackup = await downloadBackup(page);
  assert.equal(Buffer.from(fullBackup.documents[0].data, "base64").toString(), "Local résumé");
});

test("previews an import, merges it by default, and requires explicit consent to replace", async (t) => {
  const { page, state } = await openPrivacy(t);
  const backup = await downloadBackup(page);
  backup.state.profiles[0].name = "<b>Imported profile</b>";
  const input = { name: "restore.json", mimeType: "application/json", buffer: Buffer.from(JSON.stringify(backup)) };
  const file = page.getByLabel("Choose a backup file");
  await file.setInputFiles({ ...input, buffer: Buffer.from("invalid") });
  await page.getByText("The backup is not valid JSON.").waitFor();
  assert.equal(state.local.jobApplicationProfiles.state.profiles.length, 1);
  await file.setInputFiles(input);
  await page.getByText("1 resume file missing from this backup.", { exact: false }).waitFor();
  await page.getByText("<b>Imported profile</b>", { exact: true }).waitFor();
  const restore = page.getByRole("button", { name: "Restore backup" });
  await restore.click();
  await page.getByText("Backup restored.").waitFor();
  assert.equal(state.local.jobApplicationProfiles.state.profiles.length, 2);

  await file.setInputFiles(input);
  await page.getByText("Backup preview", { exact: true }).waitFor();
  await page.evaluate(async () => {
    const { loadState, saveState } = await import("./store.mjs");
    const { state, revision } = await loadState();
    state.profiles[0].name = "Changed since preview";
    await saveState(state, { expectedRevision: revision });
  });
  await restore.click();
  await page.getByText("Profiles changed while the backup was open.", { exact: false }).waitFor();
  assert.equal(state.local.jobApplicationProfiles.state.profiles.length, 2);

  await file.setInputFiles(input);
  await page.getByText("Backup preview", { exact: true }).waitFor();
  await page.getByLabel("Replace existing profiles and resume files").check();
  assert.equal(await restore.isDisabled(), true);
  await page.getByLabel("I understand that replace removes my current profiles and resume files.").check();
  await restore.click();
  await page.getByText("Backup restored.").waitFor();
  assert.equal(state.local.jobApplicationProfiles.state.profiles.length, 1);
  assert.equal(state.local.jobApplicationProfiles.state.profiles[0].name, "<b>Imported profile</b>");
  assert.equal(await page.evaluate(async () => (await import("./documents.mjs")).readDocument("local-file")), null);
});

test("revokes only optional origins and clears only this extension's saved application data", async (t) => {
  const { page, state } = await openPrivacy(t);
  const revoke = page.getByRole("button", { name: "Revoke access to https://careers.example/*" });
  await revoke.click();
  assert.equal(state.origins.has(managedOrigins[0]), false);
  assert.equal(state.origins.has(requiredOrigin), true);
  assert.equal(await page.getByRole("button", { name: "Revoke access to " + requiredOrigin }).count(), 0);

  const erase = page.getByRole("button", { name: "Delete local data" });
  assert.equal(await erase.isDisabled(), true);
  await page.getByLabel("I want to permanently delete this data from the extension.").check();
  await erase.click();
  await page.getByText("Local data deleted. The default skills profile is ready.").waitFor();
  assert.equal(state.stopped, true);
  assert.deepEqual(state.session, { unrelated: ["keep"] });
  assert.deepEqual([...state.origins], [requiredOrigin]);
  assert.deepEqual(state.local.unrelated, { keep: true });
  assert.equal(Object.hasOwn(state.local, "jobApplicationAiSettings"), false);
  assert.equal(Object.hasOwn(state.local, "jobApplicationUpdatePreferences"), false);
  assert.equal(Object.hasOwn(state.local, "workdaySkillProfiles"), false);
  assert.equal(state.local.jobApplicationProfiles.state.profiles[0].skills.length, 19);
  assert.equal(await page.evaluate(async () => (await import("./documents.mjs")).readDocument("local-file")), null);
});
