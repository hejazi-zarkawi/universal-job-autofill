import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import test from "node:test";
import { launchBrowser } from "./fixtures/workday.cjs";

const origin = "https://profile-storage.test";
const modules = new Set(["store", "documents", "schema", "migration", "defaults"]);

test("persists local blobs across tabs and serializes writes using browser Web Locks", async (t) => {
  const browser = await launchBrowser();
  t.after(() => browser.close());
  const context = await browser.newContext();
  const storage = new Map();

  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    if (url.origin !== origin) {
      await route.abort();
    } else if (url.pathname === "/") {
      await route.fulfill({ contentType: "text/html", body: "<!doctype html><title>Local profile fixture</title>" });
    } else {
      const module = /^\/([a-z]+)\.mjs$/.exec(url.pathname)?.[1];
      if (!modules.has(module)) {
        await route.fulfill({ status: 404 });
        return;
      }
      const body = await readFile(new URL("../extension/profile/" + module + ".mjs", import.meta.url));
      await route.fulfill({ contentType: "text/javascript", body });
    }
  });
  await context.exposeBinding("fixtureStorage", async (_source, operation, input) => {
    if (operation === "get") return Object.fromEntries(input.filter((key) => storage.has(key)).map((key) => [key, storage.get(key)]));
    if (operation === "set") {
      for (const [key, value] of Object.entries(input)) storage.set(key, value);
    }
    if (operation === "remove") storage.delete(input);
    if (operation === "access") assert.equal(input.accessLevel, "TRUSTED_CONTEXTS");
  });
  await context.addInitScript(() => {
    globalThis.chrome ??= {};
    chrome.storage = { local: {
      get: (input) => window.fixtureStorage("get", input),
      set: (input) => window.fixtureStorage("set", input),
      remove: (input) => window.fixtureStorage("remove", input),
      setAccessLevel: (input) => window.fixtureStorage("access", input),
    } };
  });
  const editor = await context.newPage();
  const preview = await context.newPage();
  await Promise.all([editor.goto(origin), preview.goto(origin)]);
  const saved = await editor.evaluate(async () => {
    const store = await import("/store.mjs");
    const { state, revision } = await store.loadState();
    const blob = new Blob(["Local résumé"], { type: "text/plain" });
    const profile = state.profiles[0];
    profile.resumes = [{ id: "local-1", name: "resume.txt", sizeBytes: blob.size, mediaType: blob.type }];
    profile.activeResumeId = "local-1";
    return store.saveState(state, { expectedRevision: revision, documentWrites: [{ id: "local-1", blob }] });
  });
  const secondTab = await preview.evaluate(async () => {
    const { readDocument } = await import("/documents.mjs");
    const { loadState } = await import("/store.mjs");
    const file = await readDocument("local-1");
    return { text: await file.text(), saved: await loadState() };
  });
  assert.equal(secondTab.text, "Local résumé");
  assert.deepEqual(secondTab.saved, saved);

  const edits = await Promise.all([editor, preview].map((page, index) => page.evaluate(async ({ saved, index }) => {
    const { saveState } = await import("/store.mjs");
    saved.state.profiles[0].name = "Edit " + index;
    try {
      await saveState(saved.state, { expectedRevision: saved.revision });
      return "committed";
    } catch (error) {
      return error.name;
    }
  }, { saved, index })));
  assert.deepEqual(edits.sort(), ["ProfileConflictError", "committed"]);

  await editor.evaluate(async () => (await import("/store.mjs")).deleteProfileData());
  assert.equal(await preview.evaluate(async () => (await import("/documents.mjs")).readDocument("local-1")), null);
});
