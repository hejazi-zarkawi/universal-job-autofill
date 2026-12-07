import assert from "node:assert/strict";
import test from "node:test";
import {
  createProfileStore, inspectBackup, LEGACY_SKILLS_STORAGE_KEY, PROFILE_STORAGE_KEY, ProfileConflictError,
} from "../extension/profile/store.mjs";

function fixture(legacy) {
  const data = legacy ? { [LEGACY_SKILLS_STORAGE_KEY]: structuredClone(legacy) } : {};
  const binary = new Map();
  const accessLevels = [];
  const fail = { commit: false, cleanup: false, purge: false };
  const storage = {
    get: async (keys) => structuredClone(Object.fromEntries(keys.filter((key) => key in data).map((key) => [key, data[key]]))),
    set: async (items) => {
      if (fail.commit && items[PROFILE_STORAGE_KEY]?.state.profiles[0].name === "Uncommitted") {
        fail.commit = false;
        throw new Error("Storage quota");
      }
      Object.assign(data, structuredClone(items));
    },
    remove: async (key) => { delete data[key]; },
    setAccessLevel: async (value) => { accessLevels.push(value.accessLevel); },
  };
  const documents = {
    readDocument: async (id) => binary.get(id) ?? null,
    writeDocument: async (id, blob) => { binary.set(id, blob); },
    removeDocument: async (id) => {
      if (fail.cleanup) throw new Error("Temporary document database error");
      binary.delete(id);
    },
    clearDocuments: async () => {
      if (fail.purge) throw new Error("Temporary document database clear error");
      binary.clear();
    },
  };
  let sequence = 0;
  let previous = Promise.resolve();
  const storeOptions = {
    getStorage: () => storage,
    withLock(action) {
      const queued = previous.then(action);
      previous = queued.catch(() => {});
      return queued;
    },
    documents,
    makeId: () => "fixture-" + (++sequence),
  };
  return { data, binary, accessLevels, fail, store: createProfileStore(storeOptions), storeOptions };
}

function document(id = "new-doc", text = "Local resume") {
  const blob = new Blob([text], { type: "text/plain" });
  return {
    record: { id, name: id + ".txt", mediaType: blob.type, sizeBytes: blob.size },
    write: { id, blob },
  };
}

function attach(state, record) {
  const profile = state.profiles.find(({ id }) => id === state.activeProfileId);
  profile.activeResumeId = record.id;
  profile.resumes.push(record);
  return state;
}

test("migrates the legacy key once with original records and locks storage access to the extension", async () => {
  const legacy = {
    activeId: "secondary",
    profiles: [
      { id: "first", name: "Backend", skills: "Docker\nJava" },
      { id: "secondary", name: "Frontend", skills: "React.js" },
    ],
  };
  const { store, data, accessLevels } = fixture(legacy);
  const first = await store.loadState();
  assert.equal(first.state.activeProfileId, "secondary");
  assert.deepEqual(first.state.profiles.map(({ id }) => id), ["first", "secondary"]);
  assert.deepEqual(first.state.profiles[0].skills.map(({ label }) => label), ["Docker", "Java"]);
  assert.deepEqual(data[LEGACY_SKILLS_STORAGE_KEY], legacy);
  assert.deepEqual(await store.loadState(), first);
  assert.deepEqual(accessLevels, ["TRUSTED_CONTEXTS", "TRUSTED_CONTEXTS"]);
  const fresh = await fixture().store.loadState();
  assert.equal(fresh.state.profiles[0].skills.length, 19);
});

test("rejects concurrent edits against the same revision with a precise conflict error", async () => {
  const { store, storeOptions } = fixture();
  const alternateWindow = createProfileStore(storeOptions);
  const { state, revision } = await store.loadState();
  const otherState = structuredClone(state);
  state.profiles[0].name = "Backend";
  otherState.profiles[0].name = "Frontend";
  const first = store.saveState(state, { expectedRevision: revision });
  const second = alternateWindow.saveState(otherState, { expectedRevision: revision });
  await assert.rejects(second, ProfileConflictError);
  assert.notEqual((await first).revision, revision);
  assert.equal((await alternateWindow.loadState()).state.profiles[0].name, "Backend");
});

test("commits a local resume with its metadata and cleans document deletions after commit", async () => {
  const { store, binary } = fixture();
  const { state, revision } = await store.loadState();
  const { record, write } = document();
  const saved = await store.saveState(attach(state, record), { expectedRevision: revision, documentWrites: [write] });
  assert.equal(await binary.get(record.id).text(), "Local resume");
  assert.equal(saved.state.profiles[0].activeResumeId, record.id);
  saved.state.profiles[0].resumes = [];
  saved.state.profiles[0].activeResumeId = null;
  await store.saveState(saved.state, { expectedRevision: saved.revision });
  assert.equal(binary.has(record.id), false);
});

test("preserves original data and removes staged files when the profile commit fails", async () => {
  const { store, binary, fail, data } = fixture();
  const old = document("old", "Keep this local file");
  const initial = await store.loadState();
  const saved = await store.saveState(attach(initial.state, old.record), { documentWrites: [old.write] });
  const next = document("new", "Rollback this staged file");
  const draft = structuredClone(saved.state);
  draft.profiles[0].name = "Uncommitted";
  draft.profiles[0].resumes = [next.record];
  draft.profiles[0].activeResumeId = next.record.id;
  fail.commit = true;
  await assert.rejects(store.saveState(draft, { expectedRevision: saved.revision, documentWrites: [next.write] }), /Storage quota/);
  assert.deepEqual(await store.loadState(), saved);
  assert.deepEqual([...binary.keys()], [old.record.id]);
  assert.deepEqual(data[PROFILE_STORAGE_KEY].pendingDeletion, []);
});

test("retries cleanup after a failed document deletion or an interrupted staged write", async () => {
  const { store, binary, fail, data } = fixture();
  const current = await store.loadState();
  const existing = document("old");
  const saved = await store.saveState(attach(current.state, existing.record), { documentWrites: [existing.write] });
  const draft = structuredClone(saved.state);
  draft.profiles[0].resumes = [];
  draft.profiles[0].activeResumeId = null;
  fail.cleanup = true;
  const next = await store.saveState(draft, { expectedRevision: saved.revision });
  assert.deepEqual(data[PROFILE_STORAGE_KEY].pendingDeletion, ["old"]);
  const interrupted = document("interrupted");
  binary.set(interrupted.record.id, interrupted.write.blob);
  data[PROFILE_STORAGE_KEY].pendingDeletion.push(interrupted.record.id);
  fail.cleanup = false;
  assert.deepEqual(await store.loadState(), next);
  assert.equal(binary.size, 0);
  assert.deepEqual(data[PROFILE_STORAGE_KEY].pendingDeletion, []);
});

test("previews a metadata-only backup separately from a backup containing files", async () => {
  const { store } = fixture();
  const initial = await store.loadState();
  initial.state.profiles[0].name = "Portable profile";
  const { record, write } = document("backup", "Résumé – text in UTF-8");
  await store.saveState(attach(initial.state, record), { documentWrites: [write] });
  const metadata = await store.exportBackup();
  assert.deepEqual(await inspectBackup(metadata), {
    profileCount: 1, profileNames: ["Portable profile"], documentCount: 0, missingDocumentCount: 1,
  });
  assert.equal(JSON.parse(metadata).documents.length, 0);
  const backup = new Blob([await store.exportBackup({ includeDocuments: true })], { type: "application/json" });
  assert.deepEqual(await inspectBackup(backup), {
    profileCount: 1, profileNames: ["Portable profile"], documentCount: 1, missingDocumentCount: 0,
  });
  const target = fixture();
  const restored = await target.store.restoreBackup(backup, { mode: "replace" });
  assert.equal(restored.state.profiles[0].activeResumeId, "backup");
  assert.equal(await target.binary.get("backup").text(), "Résumé – text in UTF-8");
  const restoredMetadata = await target.store.restoreBackup(metadata, { mode: "replace" });
  assert.notEqual(restoredMetadata.state.profiles[0].activeResumeId, "backup");
  assert.equal(target.binary.size, 0);
});

test("merges and replaces backups without overwriting colliding profile or resume IDs", async () => {
  const source = fixture();
  const initialSource = await source.store.loadState();
  initialSource.state.profiles[0].name = "Imported";
  const imported = document("same", "New contents");
  await source.store.saveState(attach(initialSource.state, imported.record), { documentWrites: [imported.write] });
  const backup = await source.store.exportBackup({ includeDocuments: true });

  const target = fixture();
  const initial = await target.store.loadState();
  const local = document("same", "Original contents");
  const saved = await target.store.saveState(attach(initial.state, local.record), { documentWrites: [local.write] });
  const merged = await target.store.restoreBackup(backup, { mode: "merge", expectedRevision: saved.revision });
  const [existing, incoming] = merged.state.profiles;
  assert.equal(existing.id, "default");
  assert.equal(merged.state.activeProfileId, "default");
  assert.notEqual(incoming.id, "default");
  assert.notEqual(incoming.activeResumeId, "same");
  assert.equal(await target.binary.get("same").text(), "Original contents");
  assert.equal(await target.binary.get(incoming.activeResumeId).text(), "New contents");

  const replaced = await target.store.restoreBackup(backup, { mode: "replace", expectedRevision: merged.revision });
  assert.equal(replaced.state.profiles.length, 1);
  assert.equal(replaced.state.activeProfileId, "default");
  assert.equal(replaced.state.profiles[0].name, "Imported");
  assert.notEqual(replaced.state.profiles[0].activeResumeId, "same");
  assert.equal(await target.binary.get(replaced.state.profiles[0].activeResumeId).text(), "New contents");
  assert.equal(target.binary.size, 1);
});

test("rejects malformed backups, extra keys and files with unmatched metadata", async () => {
  const { store } = fixture();
  const backup = JSON.parse(await store.exportBackup());
  await assert.rejects(inspectBackup("not JSON"), /valid JSON/);
  await assert.rejects(inspectBackup(JSON.stringify({ ...backup, version: 9 })), /unsupported/);
  await assert.rejects(inspectBackup(JSON.stringify({ ...backup, apiKey: "fixture-only" })), /unsupported/);
  await assert.rejects(inspectBackup(JSON.stringify({ ...backup, documents: [{ id: "unknown", data: "QQ==" }] })), /listed in a profile/);
  const { record } = document("file", "ab");
  attach(backup.state, record);
  await assert.rejects(inspectBackup(JSON.stringify({ ...backup, documents: [{ id: "file", data: "YQ==" }] })), /stated file size/);
  await assert.rejects(store.saveState(backup.state, {
    documentWrites: [{ id: "file", blob: new Blob(["abc"], { type: "text/plain" }) }],
  }), /match its profile metadata/);
});

test("clears profile and legacy data, all document blobs, and invalidates the old revision", async () => {
  const { store, binary, data, fail } = fixture({
    activeId: "legacy",
    profiles: [{ id: "legacy", name: "Legacy", skills: "Workday" }],
  });
  const initial = await store.loadState();
  const legacy = document("legacy-doc");
  const saved = await store.saveState(attach(initial.state, legacy.record), { documentWrites: [legacy.write] });
  binary.set("orphan", document().write.blob);
  fail.purge = true;
  await assert.rejects(store.deleteProfileData(), /Temporary document database clear error/);
  assert.equal(data[PROFILE_STORAGE_KEY].purgeDocuments, true);
  fail.purge = false;
  const reset = await store.loadState();
  assert.equal(reset.state.activeProfileId, "default");
  assert.equal(reset.state.profiles[0].skills.length, 19);
  assert.equal(data[LEGACY_SKILLS_STORAGE_KEY], undefined);
  assert.equal(data[PROFILE_STORAGE_KEY].purgeDocuments, undefined);
  assert.equal(binary.size, 0);
  await assert.rejects(store.saveState(saved.state, { expectedRevision: saved.revision }), ProfileConflictError);
});
