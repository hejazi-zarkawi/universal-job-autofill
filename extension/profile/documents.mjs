import { RESUME_MEDIA_TYPES } from "./schema.mjs";

export const MAX_DOCUMENT_BYTES = 20 * 1024 * 1024;
const databaseName = "job-application-autofill";
const tableName = "resume-documents";

function validateId(id) {
  if (typeof id !== "string" || !id.trim()) throw new TypeError("The resume ID must be nonempty text.");
}

export function validateDocumentBlob(blob) {
  if (!(blob instanceof Blob) || !RESUME_MEDIA_TYPES.includes(blob.type)) {
    throw new TypeError("The resume file must be a PDF, DOCX, or TXT Blob with its corresponding media type.");
  }
  if (blob.size > MAX_DOCUMENT_BYTES) {
    throw new RangeError("A resume file can be at most 20 MiB.");
  }
  return blob;
}

function createDocumentStore() {
  let connection;

  function openDatabase() {
    if (connection) return connection;
    connection = new Promise((resolve, reject) => {
      const request = indexedDB.open(databaseName, 1);
      request.onupgradeneeded = () => request.result.createObjectStore(tableName);
      request.onsuccess = () => {
        const database = request.result;
        database.onversionchange = () => {
          database.close();
          connection = undefined;
        };
        database.onclose = () => { connection = undefined; };
        resolve(database);
      };
      request.onerror = () => reject(request.error);
    }).catch((error) => {
      connection = undefined;
      throw error;
    });
    return connection;
  }

  async function transact(mode, operation) {
    const database = await openDatabase();
    return new Promise((resolve, reject) => {
      const transaction = database.transaction(tableName, mode);
      const request = operation(transaction.objectStore(tableName));
      transaction.oncomplete = () => resolve(request.result);
      transaction.onabort = () => reject(transaction.error ?? new Error("The resume operation was aborted."));
    });
  }

  return {
    async readDocument(id) {
      validateId(id);
      return (await transact("readonly", (table) => table.get(id))) ?? null;
    },
    async writeDocument(id, blob) {
      validateId(id);
      validateDocumentBlob(blob);
      await transact("readwrite", (table) => table.put(blob, id));
    },
    async removeDocument(id) {
      validateId(id);
      await transact("readwrite", (table) => table.delete(id));
    },
    async clearDocuments() {
      await transact("readwrite", (table) => table.clear());
    },
  };
}

export const { readDocument, writeDocument, removeDocument, clearDocuments } = createDocumentStore();
