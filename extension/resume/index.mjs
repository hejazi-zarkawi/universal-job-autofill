import { extractProfile } from "./extract.mjs";
import { decodeText, maxTextLength, readDocx, readPdf } from "./formats.mjs";

const types = Object.freeze({
  pdf: { source: "PDF", mediaType: "application/pdf" },
  docx: { source: "DOCX", mediaType: "application/vnd.openxmlformats-officedocument.wordprocessingml.document" },
  txt: { source: "TXT", mediaType: "text/plain" },
});
export const MAX_RESUME_BYTES = 20 * 1024 * 1024;
export const RESUME_ACCEPT = ".pdf,.docx,.txt," + Object.values(types).map(({ mediaType }) => mediaType).join(",");

function fileExtension(name) {
  const dot = typeof name === "string" ? name.lastIndexOf(".") : -1;
  return dot < 1 ? "" : name.slice(dot + 1).toLowerCase();
}

export function resumeMediaType(file) {
  const extension = fileExtension(file?.name);
  return Object.hasOwn(types, extension) ? types[extension].mediaType : null;
}

function readFileType(file) {
  if (typeof file?.name !== "string" || typeof file.arrayBuffer !== "function") {
    throw new TypeError("Choose a PDF, DOCX or TXT resume file.");
  }
  if (!Number.isSafeInteger(file.size) || file.size < 1) throw new Error("The selected document is empty.");
  if (file.size > MAX_RESUME_BYTES) throw new Error("The resume exceeds the 20 MiB file limit.");
  const extension = fileExtension(file.name);
  if (!Object.hasOwn(types, extension)) throw new Error("Choose a PDF, DOCX or TXT resume file.");
  return types[extension];
}

function extensionPdfWorker() {
  return globalThis.chrome?.runtime?.getURL?.("vendor/pdf.worker.mjs");
}

export async function parseResume(file, { workerUrl = extensionPdfWorker() } = {}) {
  const { source } = readFileType(file);
  const bytes = new Uint8Array(await file.arrayBuffer());
  if (bytes.length !== file.size) throw new Error("Could not read the complete resume.");
  let text;
  let notices = [];
  switch (source) {
    case "PDF": {
      if (!new TextDecoder("ascii").decode(bytes.subarray(0, 1024)).includes("%PDF-")) {
        throw new Error("The selected file does not have a PDF header.");
      }
      ({ text, notices } = await readPdf(bytes, workerUrl));
      break;
    }
    case "DOCX": {
      if (bytes[0] !== 0x50 || bytes[1] !== 0x4b || bytes[2] !== 3 || bytes[3] !== 4) {
        throw new Error("The selected file does not have a DOCX ZIP header.");
      }
      text = readDocx(bytes);
      break;
    }
    default:
      text = decodeText(bytes);
  }
  if (text.length > maxTextLength) {
    text = text.slice(0, maxTextLength);
    notices.push("Extraction reached the text length limit. Review the remainder in the original file.");
  }
  return extractProfile(text, source, notices);
}
