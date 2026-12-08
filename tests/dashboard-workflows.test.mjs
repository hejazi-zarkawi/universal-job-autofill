import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { chromium } from "playwright";
import { PROFILE_SCHEMA_VERSION } from "../extension/profile/schema.mjs";
import { PROFILE_STORAGE_KEY } from "../extension/profile/store.mjs";
import {
  applicationQuestion, compilePageScript, coverLetter, createDashboardFixture, greenhouseOrigin, nextStep,
} from "./fixtures/dashboard-workflows.mjs";

const first = {
  id: "profile-1", name: "Frontend",
  personal: { firstName: "Dana", lastName: "Green", email: "first@example.test" },
};
const second = {
  id: "profile-2", name: "Backend",
  personal: { firstName: "Riley", lastName: "Grey", email: "second@example.test", phone: "+1 212 555 0188",
    nationality: "Profile-only nationality" },
  coverLetters: [coverLetter],
  answers: [{ id: "saved-1", question: "Why are you interested in this role?", answer: "I enjoy building accessible tools." }],
};
const stored = (activeProfileId = first.id) => ({
  [PROFILE_STORAGE_KEY]: {
    revision: "test-profile-revision",
    pendingDeletion: [],
    state: { schemaVersion: PROFILE_SCHEMA_VERSION, activeProfileId, profiles: [first, second] },
  },
});

let browser;
let pageScript;

before(async () => {
  [browser, pageScript] = await Promise.all([
    chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH }),
    compilePageScript(),
  ]);
});

after(async () => browser?.close());

async function open(t, options = {}) {
  const fixture = await createDashboardFixture(browser, { pageScript, storage: stored(), ...options });
  t.after(async () => {
    await fixture.context.close();
    assert.deepEqual(fixture.mock.pageErrors, []);
    assert.deepEqual(fixture.mock.unexpectedRequests, []);
  });
  return fixture;
}

test("dashboard detects Greenhouse, selects a saved profile and fills only accepted eligible values", async (t) => {
  const { dashboard, applicationPage, mock } = await open(t);
  await dashboard.getByText(/boards\.greenhouse\.io.*Greenhouse/).waitFor();
  const profile = dashboard.getByLabel("Profile", { exact: true });
  assert.equal(await profile.inputValue(), first.id);
  assert.equal(await applicationPage.locator("#given").inputValue(), "");
  assert.ok(await dashboard.getByRole("button", { name: "Autofill skills only" }).isDisabled());
  assert.ok(mock.injections.some(([file]) => file === "autofill/page.bundle.js"));

  await profile.selectOption(second.id);
  await dashboard.getByRole("button", { name: "Detect fields" }).click();
  await dashboard.waitForFunction(() => !document.querySelector("#detect").disabled &&
    document.querySelector('[data-count="ready"]').textContent === "3");
  assert.equal(mock.local[PROFILE_STORAGE_KEY].state.activeProfileId, second.id);
  assert.equal(await applicationPage.locator("#email").inputValue(), "");
  assert.ok(await dashboard.getByRole("button", { name: "Generate answers" }).isEnabled());

  await dashboard.getByRole("button", { name: "Autofill current page" }).click();
  await dashboard.getByText("Finished. Review the application before continuing.").waitFor();
  const submitted = mock.pageMessages.find(({ type }) => type === "start");
  assert.ok(submitted);
  assert.ok(!JSON.stringify(submitted).includes(second.personal.nationality));
  const form = await applicationPage.evaluate(() => globalThis.fixtureForm);
  assert.deepEqual(form.accepted, {
    given: second.personal.firstName,
    email: second.personal.email,
    custom: second.answers[0].answer,
  });
  assert.equal(form.submissions, 0);
  assert.equal(await applicationPage.locator("#family").inputValue(), "Kept");
  assert.equal(await applicationPage.locator("#signature").inputValue(), "");
  assert.ok(!await applicationPage.locator("#terms").isChecked());
  assert.equal(await applicationPage.locator("#cover").evaluate((input) => input.files.length), 0);
  const report = dashboard.locator("#review");
  await report.getByText("Review fields").click();
  await report.getByText(applicationQuestion.slice(0, -1), { exact: false }).waitFor();
  assert.equal(await dashboard.locator('[data-count="filled"]').textContent(), "3");
  assert.ok(Number(await dashboard.locator('[data-count="review"]').textContent()) >= 2);
});

test("dashboard migrates legacy Workday profiles and uses the independent Skills Only progress", async (t) => {
  const legacy = { activeId: "backend1", profiles: [{ id: "backend1", name: "Backend", skills: "Docker, Java\njava" }] };
  const { dashboard, applicationPage, mock } = await open(t, {
    workdayForm: true, storage: { workdaySkillProfiles: legacy },
  });
  const fillSkills = dashboard.getByRole("button", { name: "Autofill skills only" });
  await fillSkills.click();
  await dashboard.getByRole("button", { name: "Stop autofill" }).waitFor();
  assert.equal(await dashboard.getByLabel("Profile", { exact: true }).inputValue(), legacy.activeId);
  assert.deepEqual(mock.local.workdaySkillProfiles, legacy);
  assert.deepEqual(mock.local[PROFILE_STORAGE_KEY].state.profiles[0].skills.map(({ label }) => label), ["Docker", "Java"]);
  assert.ok(await dashboard.locator("#progress").isVisible());
  assert.ok(await dashboard.getByRole("button", { name: "Autofill current page" }).isDisabled());
  await applicationPage.waitForFunction(() => globalThis.fixtureApplication.lookups.includes("Java"));
  await applicationPage.evaluate(() => globalThis.fixtureReleaseQuery());

  await dashboard.getByText("Finished. Review the application before continuing.").waitFor();
  await dashboard.getByText("Added (1)", { exact: true }).waitFor();
  await dashboard.getByText("Already selected (1)", { exact: true }).waitFor();
  assert.deepEqual(mock.injections.at(-1), ["core.js", "content.js"]);
  assert.deepEqual(await applicationPage.evaluate(() => globalThis.fixtureApplication.selected), ["Docker", "Java"]);
  assert.equal(await applicationPage.evaluate(() => globalThis.fixtureApplication.submissions), 0);
  assert.ok(!mock.pageMessages.some(({ type }) => type === "start"));
});

test("dashboard reports a disconnected receiver after a successful scan and can retry", async (t) => {
  const { dashboard, applicationPage, mock } = await open(t, { storage: stored(second.id) });
  const fill = dashboard.getByRole("button", { name: "Autofill current page" });
  await dashboard.getByText(/boards\.greenhouse\.io.*Greenhouse/).waitFor();
  mock.startFailure = "The message port closed before a response was received.";
  await fill.click();
  await dashboard.getByText("The form disconnected before replying. Detect fields again and check for any values already filled.").waitFor();
  assert.equal(await applicationPage.locator("#given").inputValue(), "");

  mock.startFailure = undefined;
  await dashboard.getByRole("button", { name: "Detect fields" }).click();
  await fill.click();
  await dashboard.getByText("Finished. Review the application before continuing.").waitFor();
  assert.equal(await applicationPage.locator("#given").inputValue(), second.personal.firstName);
});

test("cover letter attachment requires confirmation and rejects approval for a replaced document", async (t) => {
  const { dashboard, applicationPage, mock } = await open(t, { storage: stored(second.id) });
  const button = dashboard.getByRole("button", { name: "Attach selected document" });
  const confirmation = dashboard.getByRole("dialog", { name: "Confirm file attachment" });
  await button.click();
  await confirmation.getByText(/Backend cover.*Cover letter.*boards\.greenhouse\.io/).waitFor();
  await confirmation.getByRole("button", { name: "Cancel" }).click();
  await confirmation.waitFor({ state: "hidden" });
  assert.ok(!mock.dashboardMessages.includes("attach"));
  assert.equal(await applicationPage.locator("#cover").evaluate((input) => input.files.length), 0);

  await button.click();
  await confirmation.waitFor();
  await applicationPage.reload();
  await confirmation.getByRole("button", { name: "Attach file" }).click();
  await dashboard.getByText("The form is open, but the autofill script is missing. Detect fields to reconnect.").waitFor();
  assert.ok(!mock.pageMessages.some(({ type }) => type === "start"));
  assert.equal(await applicationPage.locator("#cover").evaluate((input) => input.files.length), 0);

  await dashboard.getByRole("button", { name: "Detect fields" }).click();
  await button.click();
  await confirmation.getByRole("button", { name: "Attach file" }).click();
  await dashboard.getByText("Finished. Review the application before continuing.").waitFor();
  await applicationPage.waitForFunction(() => Boolean(globalThis.fixtureForm.accepted.cover));
  assert.deepEqual(await applicationPage.evaluate(() => globalThis.fixtureForm), {
    accepted: { cover: { name: coverLetter.name + ".txt", type: "text/plain", text: coverLetter.text } },
    submissions: 0,
  });
});

test("automatic step fills require site permission and are off before explicit opt-in", async (t) => {
  const { dashboard, applicationPage, mock } = await open(t, { storage: stored(second.id) });
  const checkbox = dashboard.getByLabel("Fill new steps in this application");
  mock.denyPermission = true;
  await checkbox.click();
  await dashboard.getByText("Site permission was declined.").waitFor();
  assert.ok(!await checkbox.isChecked());
  assert.ok(!mock.dashboardMessages.includes("auto"));
  assert.deepEqual(mock.permissionRequests, [greenhouseOrigin]);
  assert.equal(await applicationPage.locator("#given").inputValue(), "");

  mock.denyPermission = false;
  await checkbox.click();
  await dashboard.getByText("New steps in this application can autofill.").waitFor();
  assert.ok(await checkbox.isChecked());
  assert.equal(await applicationPage.locator("#given").inputValue(), "");
  assert.equal(mock.session["application-tab-7"].auto.profileId, second.id);
  assert.deepEqual(mock.permissionRequests, [greenhouseOrigin, greenhouseOrigin]);
  await applicationPage.evaluate((markup) => {
    document.querySelector("#grnhse_app").innerHTML = markup;
  }, nextStep);
  await applicationPage.waitForFunction(() => Boolean(globalThis.fixtureForm.accepted.phone));
  assert.deepEqual(await applicationPage.evaluate(() => globalThis.fixtureForm), {
    accepted: { phone: second.personal.phone }, submissions: 0,
  });
  assert.equal(await applicationPage.locator("#email").inputValue(), "held@example.test");
  assert.ok(!await applicationPage.locator("#terms").isChecked());
});
