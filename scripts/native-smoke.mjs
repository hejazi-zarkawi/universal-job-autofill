import assert from "node:assert/strict";
import { mkdtemp, rm } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { fileURLToPath } from "node:url";
import { chromium } from "playwright";
import { production, releaseVersion, validateProduction } from "./distribution.mjs";
import { testEmbeddedApplications } from "./native-embedded.mjs";

const version = await releaseVersion();
await validateProduction(version);
const folder = fileURLToPath(production);
const profile = await mkdtemp(join(tmpdir(), "universal-autofill-smoke-"));
let browser;
try {
  browser = await chromium.launchPersistentContext(profile, {
    channel: "chromium", headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
    args: ["--disable-extensions-except=" + folder, "--load-extension=" + folder],
  });
  const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker", { timeout: 15000 });
  const { host } = new URL(worker.url());
  const page = await browser.newPage();
  await page.goto("chrome-extension://" + host + "/dashboard.html");
  assert.equal(await page.evaluate(() => chrome.runtime.getManifest().version), version);
  await page.getByRole("combobox", { name: "Profile" }).waitFor();
  await page.waitForFunction(() => document.getElementById("profile")?.options.length > 0);
  await page.goto("chrome-extension://" + host + "/updates/index.html");
  await page.getByText("Installed version " + version + ".").waitFor();
  assert.equal(await page.getByRole("checkbox").isChecked(), false);
  console.log("Native extension installation, dashboard, and update settings passed.");
} finally {
  await browser?.close();
  await rm(profile, { force: true, recursive: true });
}

await testEmbeddedApplications(folder);
