import { Unzip, UnzipInflate } from "fflate";

const xmlLimit = 2 * 1024 * 1024;
const maxEntries = 2048;
const maxPdfPages = 40;
const pdfDeadlineMs = 20000;
export const maxTextLength = 200000;

export function decodeText(bytes) {
  const encoding = bytes[0] === 0xff && bytes[1] === 0xfe ? "utf-16le" :
    bytes[0] === 0xfe && bytes[1] === 0xff ? "utf-16be" : "utf-8";
  let text;
  try {
    text = new TextDecoder(encoding, { fatal: true }).decode(bytes);
  } catch {
    throw new Error("Save the document with UTF-8 or UTF-16 text encoding and try again.");
  }
  if (text.includes("\0")) throw new Error("The selected document contains binary data where text was expected.");
  return text;
}

function readDocxXml(bytes) {
  const wanted = new Map([["word/document.xml", null], ["word/_rels/document.xml.rels", null]]);
  let entries = 0;
  let total = 0;
  const reader = new Unzip((file) => {
    if (++entries > maxEntries) throw new Error("The DOCX has too many ZIP entries.");
    if (!wanted.has(file.name)) return;
    if (wanted.get(file.name) !== null) throw new Error("The DOCX has duplicate document entries.");
    if (file.originalSize > xmlLimit) throw new Error("The DOCX document text exceeds the extraction limit.");
    const chunks = [];
    wanted.set(file.name, chunks);
    file.ondata = (error, chunk) => {
      if (error) throw new Error("A DOCX document entry could not be decoded.");
      total += chunk.length;
      if (total > xmlLimit) {
        file.terminate();
        throw new Error("The DOCX document text exceeds the extraction limit.");
      }
      chunks.push(chunk.slice());
    };
    file.start();
  });
  reader.register(UnzipInflate);
  // Bound each inflate operation as well as the aggregate inflated data.
  const chunkSize = 1024;
  for (let offset = 0; offset < bytes.length; offset += chunkSize) {
    const end = Math.min(offset + chunkSize, bytes.length);
    reader.push(bytes.subarray(offset, end), end === bytes.length);
  }

  const xml = new Map();
  for (const [name, chunks] of wanted) {
    if (chunks === null) continue;
    const combined = new Uint8Array(chunks.reduce((size, chunk) => size + chunk.length, 0));
    let offset = 0;
    for (const chunk of chunks) {
      combined.set(chunk, offset);
      offset += chunk.length;
    }
    xml.set(name, decodeText(combined));
  }
  if (!xml.has("word/document.xml")) throw new Error("The ZIP file does not contain a DOCX document.");
  return xml;
}

function parseXml(text) {
  if (/<!\s*(?:DOCTYPE|ENTITY)\b/i.test(text)) {
    throw new Error("This DOCX uses XML declarations that are unsupported for local extraction.");
  }
  const xml = new DOMParser().parseFromString(text, "application/xml");
  if (!xml.documentElement || xml.getElementsByTagNameNS("*", "parsererror").length) {
    throw new Error("The DOCX contains invalid XML.");
  }
  return xml;
}

function relationships(xml) {
  if (!xml) return new Map();
  const nodes = parseXml(xml).getElementsByTagNameNS("*", "Relationship");
  return new Map(Array.from(nodes)
    .filter((node) => node.getAttribute("TargetMode") === "External" && node.getAttribute("Type")?.endsWith("/hyperlink"))
    .map((node) => [node.getAttribute("Id"), node.getAttribute("Target")])
    .filter(([id, target]) => id && /^https?:\/\//i.test(target ?? "")));
}

const wordNamespaces = [
  "http://schemas.openxmlformats.org/wordprocessingml/2006/main",
  "http://purl.oclc.org/ooxml/wordprocessingml/main",
];
const relationNamespaces = [
  "http://schemas.openxmlformats.org/officeDocument/2006/relationships",
  "http://purl.oclc.org/ooxml/officeDocument/relationships",
];

function paragraphText(paragraph, urls) {
  const content = [];
  const seenLinks = [];
  const nodes = [...paragraph.children].reverse();
  while (nodes.length) {
    const node = nodes.pop();
    if (wordNamespaces.includes(node.namespaceURI)) {
      switch (node.localName) {
        case "p":
        case "del":
        case "moveFrom":
          continue;
        case "t":
          content.push(node.textContent);
          continue;
        case "tab":
          content.push("\t");
          continue;
        case "br":
        case "cr":
          content.push("\n");
          continue;
        case "hyperlink": {
          const id = relationNamespaces.map((namespace) => node.getAttributeNS(namespace, "id")).find(Boolean);
          if (urls.has(id)) seenLinks.push(urls.get(id));
          break;
        }
      }
    }
    for (let index = node.children.length - 1; index >= 0; index--) nodes.push(node.children[index]);
  }
  const text = content.join("");
  return [text, ...seenLinks.filter((link) => !text.includes(link))].join("\n");
}

export function readDocx(bytes) {
  const files = readDocxXml(bytes);
  const xml = parseXml(files.get("word/document.xml"));
  if (xml.documentElement.localName !== "document" || !wordNamespaces.includes(xml.documentElement.namespaceURI)) {
    throw new Error("The DOCX main document is unsupported.");
  }
  const body = xml.getElementsByTagNameNS(xml.documentElement.namespaceURI, "body")[0];
  if (!body) throw new Error("The DOCX main document has no body.");
  const urls = relationships(files.get("word/_rels/document.xml.rels"));
  const paragraphs = Array.from(body.getElementsByTagNameNS(xml.documentElement.namespaceURI, "p"));
  return paragraphs.map((paragraph) => paragraphText(paragraph, urls)).join("\n");
}

export function pdfTextLines(items) {
  const lines = [];
  let line = "";
  let previous;
  for (const item of items) {
    if (typeof item.str !== "string") continue;
    const [x, y] = item.transform.slice(4);
    const gap = previous ? x - previous.right : 0;
    const sameRow = previous && Math.abs(y - previous.y) <= Math.max(2.5, item.height * .35);
    if (line && (!sameRow || gap > 48 || gap < -8)) {
      lines.push(line);
      line = "";
    }
    if (line && gap > 1.5 && !/\s$/.test(line) && !/^\s/.test(item.str)) line += " ";
    line += item.str;
    if (item.hasEOL) {
      lines.push(line);
      line = "";
    }
    previous = { right: x + item.width, y };
  }
  if (line) lines.push(line);
  return lines;
}

export async function readPdf(bytes, workerUrl) {
  const pdfjs = await import("pdfjs-dist/legacy/build/pdf.mjs");
  if (workerUrl) pdfjs.GlobalWorkerOptions.workerSrc = workerUrl;

  const task = pdfjs.getDocument({
    data: bytes,
    ...(workerUrl ? {
      cMapUrl: new URL("cmaps/", workerUrl).href,
      standardFontDataUrl: new URL("standard_fonts/", workerUrl).href,
    } : {}),
    disableFontFace: true,
    disableRange: true,
    disableStream: true,
    enableXfa: false,
    isEvalSupported: false,
    useWasm: false,
    stopAtErrors: true,
  });
  let timer;
  const extract = async () => {
    const pdf = await task.promise;
    const pages = [];
    let length = 0;
    const pageCount = Math.min(pdf.numPages, maxPdfPages);
    const notices = [];
    if (pdf.numPages > maxPdfPages) notices.push("Only the first " + maxPdfPages + " PDF pages were read.");
    for (let index = 1; index <= pageCount; index++) {
      const page = await pdf.getPage(index);
      const content = await page.getTextContent();
      const text = pdfTextLines(content.items).join("\n");
      pages.push(text.slice(0, maxTextLength - length));
      length += text.length + 1;
      page.cleanup();
      if (length >= maxTextLength) {
        notices.push("PDF extraction reached the text length limit.");
        break;
      }
    }
    return { text: pages.join("\n"), notices };
  };

  try {
    const deadline = new Promise((_, reject) => {
      timer = setTimeout(() => reject(new Error("PDF extraction exceeded its time limit.")), pdfDeadlineMs);
    });
    return await Promise.race([extract(), deadline]);
  } catch (error) {
    if (error.name === "PasswordException") throw new Error("Unlock the password-protected PDF and try again.", { cause: error });
    if (error.name === "InvalidPDFException" || error.name === "FormatError") {
      throw new Error("The selected PDF could not be read. Try exporting a text-based PDF, DOCX or TXT file.", { cause: error });
    }
    throw error;
  } finally {
    clearTimeout(timer);
    await task.destroy();
  }
}
