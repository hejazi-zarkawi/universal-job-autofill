import { readFile, writeFile } from "node:fs/promises";

const [core, entry] = await Promise.all([
  readFile(new URL("./extension/core.js", import.meta.url), "utf8"),
  readFile(new URL("./tampermonkey/entry.js", import.meta.url), "utf8"),
]);

const metadata = [
  "// ==UserScript==",
  "// @name         Workday Skills Autofill",
  "// @namespace    workday-skills-autofill",
  "// @version      1.1.0",
  "// @description  Select saved skills in Workday applications.",
  "// @match        https://myworkdayjobs.com/*",
  "// @match        https://*.myworkdayjobs.com/*",
  "// @match        https://myworkdaysite.com/*",
  "// @match        https://*.myworkdaysite.com/*",
  "// @grant        GM_registerMenuCommand",
  "// @grant        GM_getValue",
  "// @grant        GM_setValue",
  "// @run-at       document-idle",
  "// @noframes",
  "// ==/UserScript==",
].join("\n");

const output = new URL("./Workday-Skills-Autofill.user.js", import.meta.url);
const userscript = [metadata, "", "(() => {", core, entry, "})();", ""].join("\n");

if (process.argv.includes("--check")) {
  if (await readFile(output, "utf8") !== userscript) {
    throw new Error("The Tampermonkey bundle is stale. Run npm run build:userscript.");
  }
} else {
  await writeFile(output, userscript);
}
