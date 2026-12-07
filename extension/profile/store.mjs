import { DEFAULT_SKILLS } from "./defaults.mjs";
import * as resumeDocuments from "./documents.mjs";
import { migrateLegacySkills } from "./migration.mjs";
import { validateProfileState } from "./schema.mjs";

export const PROFILE_STORAGE_KEY = "jobApplicationProfiles";
export const LEGACY_SKILLS_STORAGE_KEY = "workdaySkillProfiles";
export const MAX_BACKUP_BYTES = 64 * 1024 * 1024;
export const MAX_BACKUP_DOCUMENT_BYTES = 40 * 1024 * 1024;
const backupFormat = "job-application-autofill";
const lockName = "job-application-autofill:profiles";

export class ProfileConflictError extends Error {
  constructor() {
    super("Profiles changed in another window. Reload them before saving.");
    this.name = "ProfileConflictError";
  }
}

function documentMetadata(state) {
  const metadata = new Map();
  for (const profile of state.profiles) {
    for (const record of profile.resumes) {
      if (record.sizeBytes > resumeDocuments.MAX_DOCUMENT_BYTES) {
        throw new RangeError("A resume file can be at most 20 MiB.");
      }
      const existing = metadata.get(record.id);
      if (existing && (existing.mediaType !== record.mediaType || existing.sizeBytes !== record.sizeBytes)) {
        throw new TypeError("A resume ID cannot refer to different file types or sizes.");
      }
      metadata.set(record.id, record);
    }
  }
  return metadata;
}

function assertDocumentMatches(blob, record) {
  resumeDocuments.validateDocumentBlob(blob);
  if (!record || blob.type !== record.mediaType || blob.size !== record.sizeBytes) {
    throw new TypeError("A resume file does not match its profile metadata.");
  }
}

function assertRevision(revision, expectedRevision) {
  if (expectedRevision !== undefined && expectedRevision !== revision) {
    throw new ProfileConflictError();
  }
}

function stateSnapshot({ state, revision }) {
  return { state, revision };
}

async function encodeDocument(blob) {
  const bytes = new Uint8Array(await blob.arrayBuffer());
  const chunks = [];
  for (let offset = 0; offset < bytes.length; offset += 32768) {
    chunks.push(String.fromCharCode(...bytes.subarray(offset, offset + 32768)));
  }
  return btoa(chunks.join(""));
}

function decodeDocument(data, record, materialize) {
  if (typeof data !== "string" || data.length !== 4 * Math.ceil(record.sizeBytes / 3) ||
      !/^[A-Za-z0-9+/]*={0,2}$/.test(data)) {
    throw new TypeError("A backup resume has invalid Base64 data.");
  }
  let binary;
  try {
    binary = atob(data);
  } catch {
    throw new TypeError("A backup resume has invalid Base64 data.");
  }
  if (binary.length !== record.sizeBytes) {
    throw new TypeError("A backup resume does not match its stated file size.");
  }
  if (!materialize) return null;
  const bytes = Uint8Array.from(binary, (character) => character.charCodeAt(0));
  return new Blob([bytes], { type: record.mediaType });
}

async function parseBackup(input, materialize = false) {
  if (!(typeof input === "string" || input instanceof Blob)) {
    throw new TypeError("Select a JSON backup file.");
  }
  if (typeof input === "string" && input.length > MAX_BACKUP_BYTES) {
    throw new RangeError("A backup can be at most 64 MiB.");
  }
  const size = typeof input === "string" ? new Blob([input]).size : input.size;
  if (size > MAX_BACKUP_BYTES) throw new RangeError("A backup can be at most 64 MiB.");
  let backup;
  try {
    backup = JSON.parse(typeof input === "string" ? input : await input.text());
  } catch {
    throw new TypeError("The backup is not valid JSON.");
  }
  const supportedKeys = ["format", "version", "state", "documents"];
  if (backup?.format !== backupFormat || backup.version !== 1 || !Array.isArray(backup.documents) ||
      Object.keys(backup).some((key) => !supportedKeys.includes(key))) {
    throw new TypeError("This backup format or version is unsupported.");
  }
  const state = validateProfileState(backup.state);
  const references = documentMetadata(state);
  const documents = new Map();
  let totalBytes = 0;
  for (const entry of backup.documents) {
    const record = references.get(entry?.id);
    if (!record || documents.has(entry.id) ||
        Object.keys(entry).some((key) => key !== "id" && key !== "data")) {
      throw new TypeError("A backup resume must have a unique ID that is listed in a profile.");
    }
    totalBytes += record.sizeBytes;
    if (totalBytes > MAX_BACKUP_DOCUMENT_BYTES) throw new RangeError("A backup can contain at most 40 MiB of resume files.");
    documents.set(entry.id, decodeDocument(entry.data, record, materialize));
  }
  return { state, documents, documentCount: references.size };
}

export async function inspectBackup(input) {
  const { state, documents, documentCount } = await parseBackup(input);
  return {
    profileCount: state.profiles.length,
    profileNames: state.profiles.map(({ name }) => name),
    documentCount: documents.size,
    missingDocumentCount: documentCount - documents.size,
  };
}

function unusedId(id, assigned, reserved, makeId) {
  if (!assigned.has(id)) {
    assigned.add(id);
    return id;
  }
  for (let attempt = 0; attempt < 8; attempt++) {
    const candidate = makeId();
    if (!assigned.has(candidate) && !reserved.has(candidate)) {
      assigned.add(candidate);
      return candidate;
    }
  }
  throw new Error("Could not allocate a unique ID for the restored data.");
}

function prepareRestore(current, backup, mode, makeId) {
  const currentDocuments = documentMetadata(current);
  const incomingDocumentIds = [...documentMetadata(backup.state).keys()];
  const reservedDocumentIds = new Set(incomingDocumentIds);
  const assignedDocumentIds = new Set(currentDocuments.keys());
  const documentIds = new Map(incomingDocumentIds.map((id) => [
    id, unusedId(id, assignedDocumentIds, reservedDocumentIds, makeId),
  ]));
  const reservedProfileIds = new Set(backup.state.profiles.map(({ id }) => id));
  const existing = mode === "merge" ? current.profiles : [];
  const assignedProfileIds = new Set(existing.map(({ id }) => id));
  const profiles = backup.state.profiles.map((profile) => ({
    ...profile,
    id: unusedId(profile.id, assignedProfileIds, reservedProfileIds, makeId),
    resumes: profile.resumes.map((record) => ({ ...record, id: documentIds.get(record.id) })),
    activeResumeId: profile.activeResumeId === null ? null : documentIds.get(profile.activeResumeId),
  }));
  const state = {
    ...backup.state,
    activeProfileId: mode === "merge" ? current.activeProfileId : backup.state.activeProfileId,
    profiles: [...existing, ...profiles],
  };
  const documentWrites = Array.from(backup.documents, ([id, blob]) => ({ id: documentIds.get(id), blob }));
  return { state, documentWrites };
}

/**
 * Serialize reads, migration and writes across extension windows. Only the document
 * journal is updated during staging; the revision changes when profile data commits.
 */
export function createProfileStore({
  getStorage = () => chrome.storage.local,
  withLock = (action) => navigator.locks.request(lockName, action),
  documents = resumeDocuments,
  makeId = () => crypto.randomUUID(),
} = {}) {
  async function useLocal(operation) {
    return withLock(async () => {
      const area = getStorage();
      await area.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" });
      return operation(area);
    });
  }

  function writeEnvelope(area, envelope) {
    return area.set({ [PROFILE_STORAGE_KEY]: envelope });
  }

  async function completePurge(area, envelope) {
    await documents.clearDocuments();
    await area.remove(LEGACY_SKILLS_STORAGE_KEY);
    const reset = { ...envelope };
    delete reset.purgeDocuments;
    await writeEnvelope(area, reset);
    return reset;
  }

  async function retryDocumentCleanup(area, envelope) {
    if (!envelope.pendingDeletion.length) return envelope;
    const references = documentMetadata(envelope.state);
    const candidates = envelope.pendingDeletion.filter((id) => !references.has(id));
    const results = await Promise.allSettled(
      candidates.map(async (id) => documents.removeDocument(id)),
    );
    const updated = {
      ...envelope,
      pendingDeletion: candidates.filter((id, index) => results[index].status === "rejected"),
    };
    if (updated.pendingDeletion.length === envelope.pendingDeletion.length) return envelope;
    try {
      await writeEnvelope(area, updated);
      return updated;
    } catch {
      return envelope;
    }
  }

  async function readEnvelope(area) {
    const stored = await area.get([PROFILE_STORAGE_KEY, LEGACY_SKILLS_STORAGE_KEY]);
    const existing = stored[PROFILE_STORAGE_KEY];
    if (existing === undefined) {
      const migrated = {
        state: migrateLegacySkills(stored[LEGACY_SKILLS_STORAGE_KEY], { defaultSkills: DEFAULT_SKILLS }),
        revision: makeId(),
        pendingDeletion: [],
      };
      await writeEnvelope(area, migrated);
      return migrated;
    }
    if (typeof existing?.revision !== "string" || !existing.revision ||
        !Array.isArray(existing.pendingDeletion) ||
        existing.pendingDeletion.some((id) => typeof id !== "string" || !id.trim())) {
      throw new TypeError("The local profile store has an invalid revision or document journal.");
    }
    const envelope = { ...existing, state: validateProfileState(existing.state) };
    documentMetadata(envelope.state);
    if (envelope.purgeDocuments === true) return completePurge(area, envelope);
    return retryDocumentCleanup(area, envelope);
  }

  async function commit(area, current, next, documentWrites) {
    if (!Array.isArray(documentWrites)) throw new TypeError("Document writes must be an array.");
    const state = validateProfileState(next);
    const before = documentMetadata(current.state);
    const after = documentMetadata(state);
    const stagedIds = new Set();
    const files = Array.from(documentWrites, (file) => {
      const { id, blob } = file;
      if (before.has(id) || stagedIds.has(id)) {
        throw new TypeError("An edited resume must have a fresh unique ID.");
      }
      assertDocumentMatches(blob, after.get(id));
      stagedIds.add(id);
      return { id, blob };
    });
    for (const [id, nextRecord] of after) {
      const previousRecord = before.get(id);
      if (previousRecord &&
          (previousRecord.mediaType !== nextRecord.mediaType || previousRecord.sizeBytes !== nextRecord.sizeBytes)) {
        throw new TypeError("An edited resume must have a fresh unique ID.");
      }
    }
    const journal = {
      ...current,
      pendingDeletion: [...new Set([...current.pendingDeletion, ...stagedIds])],
    };
    const result = {
      state,
      revision: makeId(),
      pendingDeletion: [...new Set([...before.keys(), ...journal.pendingDeletion])].filter((id) => !after.has(id)),
    };
    if (files.length) await writeEnvelope(area, journal);
    try {
      for (const file of files) await documents.writeDocument(file.id, file.blob);
      await writeEnvelope(area, result);
    } catch (error) {
      await retryDocumentCleanup(area, journal);
      throw error;
    }
    await retryDocumentCleanup(area, result);
    return stateSnapshot(result);
  }

  return {
    loadState() {
      return useLocal(async (area) => stateSnapshot(await readEnvelope(area)));
    },
    saveState(state, { expectedRevision, documentWrites = [] } = {}) {
      return useLocal(async (area) => {
        const current = await readEnvelope(area);
        assertRevision(current.revision, expectedRevision);
        return commit(area, current, state, documentWrites);
      });
    },
    deleteProfileData() {
      return useLocal(async (area) => {
        const reset = {
          state: migrateLegacySkills(undefined, { defaultSkills: DEFAULT_SKILLS }),
          revision: makeId(),
          pendingDeletion: [],
          purgeDocuments: true,
        };
        await writeEnvelope(area, reset);
        return stateSnapshot(await completePurge(area, reset));
      });
    },
    exportBackup({ includeDocuments = false } = {}) {
      return useLocal(async (area) => {
        const { state } = await readEnvelope(area);
        const files = [];
        if (includeDocuments) {
          let totalBytes = 0;
          for (const [id, record] of documentMetadata(state)) {
            const blob = await documents.readDocument(id);
            if (!blob) continue;
            assertDocumentMatches(blob, record);
            totalBytes += blob.size;
            if (totalBytes > MAX_BACKUP_DOCUMENT_BYTES) {
              throw new RangeError("A backup can contain at most 40 MiB of resume files.");
            }
            files.push({ id, data: await encodeDocument(blob) });
          }
        }
        const output = JSON.stringify({ format: backupFormat, version: 1, state, documents: files });
        if (new Blob([output]).size > MAX_BACKUP_BYTES) throw new RangeError("A backup can be at most 64 MiB.");
        return output;
      });
    },
    async restoreBackup(input, { mode, expectedRevision } = {}) {
      if (mode !== "merge" && mode !== "replace") throw new TypeError("Choose merge or replace for the backup.");
      const backup = await parseBackup(input, true);
      return useLocal(async (area) => {
        const current = await readEnvelope(area);
        assertRevision(current.revision, expectedRevision);
        const { state, documentWrites } = prepareRestore(current.state, backup, mode, makeId);
        return commit(area, current, state, documentWrites);
      });
    },
  };
}

export const { loadState, saveState, deleteProfileData, exportBackup, restoreBackup } = createProfileStore();
