import assert from "node:assert/strict";
import { cp, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import { tmpdir } from "node:os";
import { join } from "node:path";
import { setTimeout as delay } from "node:timers/promises";
import { chromium } from "playwright";

const employer = "https://careers.example.test";
const hosted = "https://boards.greenhouse.io";
const inline = employer + "/careers/job.8405589?gh_jid=8405589";
const delayed = employer + "/careers/same-origin";
const sameFrame = employer + "/forms/123?gh_jid=123";
const crossPage = employer + "/careers/cross-origin";
const crossFrame = hosted + "/embed/job_app?for=example&token=123";
const deniedTab = "https://ungranted.example.test";
const resumeText = "Synthetic applicant resume for native extension tests.";
const form = `<form id="job_application_form" action="/bin/greenhouse/submitForm" method="post">
  <label for="first_name">First Name</label><input id="first_name" name="first_name">
  <label for="last_name">Last Name</label><input id="last_name" name="last_name">
  <label for="email">Email</label><input id="email" type="email" name="email">
  <label for="resume">Resume/CV</label><input type="file" id="resume" accept=".txt">
  <input name="id" type="hidden" value="8405589">
  <label for="signature">Please sign the NDA</label><input id="signature">
  <button type="submit">Submit Application</button>
</form>`;
const monitor = `<script>
  window.submissions = 0;
  document.addEventListener("submit", event => { event.preventDefault(); window.submissions++; });
</script>`;
const markup = new Map([
  [inline, "<h2>Apply For This Job</h2>" + form],
  [delayed, "<h2>Open role</h2><script>setTimeout(() => {" +
    "const frame = document.createElement('iframe'); frame.src = " + JSON.stringify(sameFrame) +
    "; document.body.append(frame); }, 400);</script>"],
  [sameFrame, "<p>Loading…</p><script>setTimeout(() => document.body.insertAdjacentHTML('beforeend'," +
    JSON.stringify(form) + "), 250);</script>"],
  [crossPage, '<h2>Open role</h2><iframe title="Apply for this job" src="' + crossFrame + '"></iframe>'],
  [crossFrame, '<div id="application_form">' + form + "</div>"],
  [deniedTab + "/", form],
]);

async function withExtension(folder, access, run) {
  const temp = await mkdtemp(join(tmpdir(), "universal-autofill-embedded-"));
  const extension = join(temp, "extension");
  let browser;
  try {
    await cp(folder, extension, { recursive: true });
    const manifestPath = join(extension, "manifest.json");
    const manifest = JSON.parse(await readFile(manifestPath, "utf8"));
    // Model the toolbar grant and, when requested, the user-approved ATS host in headless browsers.
    manifest.host_permissions = access;
    await writeFile(manifestPath, JSON.stringify(manifest));
    browser = await chromium.launchPersistentContext(join(temp, "profile"), {
      channel: "chromium", headless: true, executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
      args: ["--disable-extensions-except=" + extension, "--load-extension=" + extension],
    });
    await browser.route("https://**/*", (route) => {
      const body = markup.get(route.request().url());
      return body === undefined ? route.abort() : route.fulfill({ contentType: "text/html", body: monitor + body });
    });
    const worker = browser.serviceWorkers()[0] ?? await browser.waitForEvent("serviceworker", { timeout: 15000 });
    const dashboard = await browser.newPage();
    await dashboard.goto("chrome-extension://" + new URL(worker.url()).host + "/dashboard.html");
    await dashboard.waitForFunction(() => document.getElementById("profile")?.options.length > 0);
    await dashboard.evaluate(async (text) => {
      const store = await import("./profile/store.mjs");
      const { writeDocument } = await import("./profile/documents.mjs");
      const { revision, state } = await store.loadState();
      const profile = state.profiles[0];
      Object.assign(profile.personal, { firstName: "Ada", lastName: "Example", email: "ada@example.test" });
      const blob = new Blob([text], { type: "text/plain" });
      profile.resumes.push({ id: "test-resume", name: "resume.txt", sizeBytes: blob.size, mediaType: blob.type,
        lastModified: null });
      profile.activeResumeId = "test-resume";
      await writeDocument(profile.activeResumeId, blob);
      await store.saveState(state, { expectedRevision: revision });
    }, resumeText);

    const request = (url, type, payload = {}) => dashboard.evaluate(async ({ url, type, payload }) => {
      const [tab] = await chrome.tabs.query({ url });
      return chrome.runtime.sendMessage({ channel: "job-application-autofill", tabId: tab.id,
        expectedUrl: url, type, ...payload });
    }, { url, type, payload });
    const detected = (url) => dashboard.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      const key = "application-tab-" + tab.id;
      return (await chrome.storage.session.get(key))[key].detected.target;
    }, url);
    const waitForRun = async (url, id) => {
      let result;
      for (let attempt = 0; attempt < 100; attempt++) {
        result = await request(url, "status");
        const run = result.value?.run;
        if (!result.ok || (run?.id === id && run.phase !== "running")) break;
        await delay(100);
      }
      assert.equal(result.value?.run?.id, id, JSON.stringify(result));
      assert.equal(result.value.run.phase, "done", JSON.stringify(result));
      return result.value.run.report;
    };
    await run({ browser, dashboard, request, detected, waitForRun });
  } finally {
    await browser?.close();
    await rm(temp, { force: true, recursive: true });
  }
}

async function fill({ request, waitForRun }, url, frame, scan) {
  assert.equal(scan.report.ats.id, "greenhouse");
  assert.equal(scan.report.counts.ready, 3);
  assert.equal(await frame.locator("#first_name").inputValue(), "");
  const result = await request(url, "fill", { documentKey: scan.documentKey });
  assert.equal(result.ok, true, JSON.stringify(result));
  const report = await waitForRun(url, result.value.id);
  assert.equal(report.counts.filled, 3, JSON.stringify(report));
  assert.equal(await frame.locator("#first_name").inputValue(), "Ada");
  assert.equal(await frame.locator("#last_name").inputValue(), "Example");
  assert.equal(await frame.locator("#email").inputValue(), "ada@example.test");
  assert.equal(await frame.locator("#signature").inputValue(), "");
  assert.equal(await frame.locator("#resume").evaluate((input) => input.files.length), 0);
  assert.equal(await frame.evaluate(() => window.submissions), 0);
}

export async function testEmbeddedApplications(folder) {
  await withExtension(folder, [employer + "/*"], async (fixture) => {
    const { browser, dashboard, request, detected } = fixture;
    const job = await browser.newPage();
    await job.goto(inline);
    const inlineScan = (await request(inline, "scan")).value;
    const ignoredStatus = await dashboard.evaluate(async (url) => {
      const [tab] = await chrome.tabs.query({ url });
      return await chrome.tabs.sendMessage(tab.id, { channel: "workday-skills", type: "status" }, { frameId: 0 });
    }, inline);
    assert.equal(ignoredStatus, undefined);
    assert.equal((await detected(inline)).frameId, 0);
    await fill(fixture, inline, job.mainFrame(), inlineScan);

    await job.goto(delayed);
    const sameResult = await request(delayed, "scan");
    assert.equal(sameResult.ok, true, JSON.stringify(sameResult));
    const sameTarget = await detected(delayed);
    assert.ok(sameTarget.frameId > 0);
    assert.equal(sameTarget.url, sameFrame);
    await fill(fixture, delayed, job.frame({ url: sameFrame }), sameResult.value);

    await job.goto(crossPage);
    const crossResult = await request(crossPage, "scan");
    assert.equal(crossResult.ok, true, JSON.stringify(crossResult));
    assert.equal(crossResult.value.report.counts.total, 0);
    assert.deepEqual(crossResult.value.embeddedAccess, [{
      hostname: "boards.greenhouse.io", pattern: hosted + "/*", ats: { id: "greenhouse", label: "Greenhouse" },
    }]);
    assert.equal(await job.frame({ url: crossFrame }).locator("#first_name").inputValue(), "");

    const ungranted = await dashboard.evaluate(async (url) => {
      const tab = await chrome.tabs.create({ url, active: false });
      return chrome.runtime.sendMessage({ channel: "job-application-autofill", type: "scan", tabId: tab.id });
    }, deniedTab);
    assert.equal(ungranted.code, "active-tab-permission");
  });

  await withExtension(folder, [employer + "/*", hosted + "/*"], async (fixture) => {
    const { browser, request, detected, waitForRun } = fixture;
    const job = await browser.newPage();
    await job.goto(crossPage);
    const crossResult = await request(crossPage, "scan");
    assert.equal(crossResult.ok, true, JSON.stringify(crossResult));
    const scan = crossResult.value;
    const originalTarget = await detected(crossPage);
    assert.equal(scan.embeddedHost, "boards.greenhouse.io");
    assert.ok(originalTarget.frameId > 0);
    assert.ok(originalTarget.documentId);
    assert.equal(originalTarget.documentKey, scan.documentKey);
    const frame = job.frame({ url: crossFrame });
    await fill(fixture, crossPage, frame, scan);
    assert.deepEqual(await detected(crossPage), originalTarget);
    const resume = scan.attachments.find(({ kind }) => kind === "resume");
    assert.ok(resume);
    const attach = await request(crossPage, "attach", {
      documentKey: scan.documentKey, fieldKey: resume.key, documentId: "test-resume",
    });
    assert.equal(attach.ok, true, JSON.stringify(attach));
    const attachmentReport = await waitForRun(crossPage, attach.value.id);
    assert.equal(attachmentReport.counts.filled, 1, JSON.stringify(attachmentReport));
    assert.deepEqual(await frame.locator("#resume").evaluate(async (input) => {
      const file = input.files[0];
      return { name: file.name, text: await file.text() };
    }), { name: "resume.txt", text: resumeText });
    assert.equal(await frame.evaluate(() => window.submissions), 0);

    await frame.goto(crossFrame);
    const stale = await request(crossPage, "fill", { documentKey: scan.documentKey });
    assert.equal(stale.code, "stale-frame", JSON.stringify(stale));
    assert.equal(await frame.locator("#first_name").inputValue(), "");
    const fresh = (await request(crossPage, "scan")).value;
    assert.notEqual((await detected(crossPage)).documentId, originalTarget.documentId);
    await fill(fixture, crossPage, frame, fresh);
  });
  console.log("Native inline and embedded Greenhouse autofill, access checks, stale frames, and resume attachment passed.");
}
