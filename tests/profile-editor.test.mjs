import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { build } from "esbuild";
import { chromium } from "playwright";

const extension = new URL("../extension/", import.meta.url);
const editorUrl = "https://profile-editor.test/profile/editor.html";
const jsonStorageKey = "fixture-extension-storage";
let browser;
let editorModule;

before(async () => {
  const compiled = await build({
    entryPoints: [fileURLToPath(new URL("profile/editor.mjs", extension))],
    bundle: true,
    format: "esm",
    platform: "browser",
    target: "chrome102",
    write: false,
  });
  editorModule = compiled.outputFiles[0].text;
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH || undefined,
    headless: true,
  });
});

after(async () => { await browser?.close(); });

async function openEditor(t) {
  const context = await browser.newContext({ acceptDownloads: true });
  t.after(() => context.close());

  await context.route("**/*", async (route) => {
    const url = new URL(route.request().url());
    assert.equal(url.origin, new URL(editorUrl).origin, "profile and resume processing stays local");
    const asset = {
      "/profile/editor.html": ["text/html", "profile/editor.html"],
      "/profile/editor.css": ["text/css", "profile/editor.css"],
      "/icon.png": ["image/png", "icon.png"],
    }[url.pathname];
    if (url.pathname === "/profile/editor.bundle.mjs") {
      await route.fulfill({ contentType: "text/javascript", body: editorModule });
    } else if (asset) {
      await route.fulfill({ contentType: asset[0], body: await readFile(new URL(asset[1], extension)) });
    } else {
      await route.fulfill({ status: 404 });
    }
  });

  await context.addInitScript(({ storageKey }) => {
    const storage = () => JSON.parse(localStorage.getItem(storageKey) || "{}");
    const save = (data) => localStorage.setItem(storageKey, JSON.stringify(data));
    window.chrome = {
      runtime: { getURL: (path) => new URL(`/${path}`, location.origin).href },
      storage: {
        local: {
          async get(keys) {
            const data = storage();
            if (keys == null) return data;
            return Object.fromEntries([keys].flat().filter((key) => Object.hasOwn(data, key)).map((key) => [key, data[key]]));
          },
          async set(data) { save({ ...storage(), ...data }); },
          async remove(keys) {
            const data = storage();
            for (const key of [keys].flat()) delete data[key];
            save(data);
          },
          async setAccessLevel() {},
        },
      },
    };
  }, { storageKey: jsonStorageKey });

  const page = await context.newPage();
  await page.goto(editorUrl);
  await page.getByRole("button", { name: "New profile" }).waitFor();
  await page.getByLabel("Profile name").waitFor();
  return { context, page };
}

async function clickSection(page, name) {
  await page.getByRole("navigation", { name: "Profile sections" }).getByRole("button", { name, exact: true }).click();
}

async function readProfiles(page) {
  return page.evaluate((storageKey) => JSON.parse(localStorage.getItem(storageKey)).jobApplicationProfiles.state, jsonStorageKey);
}

async function saveProfile(page) {
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await page.getByRole("status").getByText("Profile saved.", { exact: true }).waitFor();
}

const resume = (name, text) => ({ name, mimeType: "text/plain", buffer: Buffer.from(text) });

test("creates and switches profiles with persisted records, skill order, and saved answers", async (t) => {
  const { page } = await openEditor(t);
  await page.getByRole("button", { name: "New profile" }).click();
  await page.getByLabel("Profile name").fill("Backend applications");
  await page.getByLabel("Email", { exact: true }).fill("alex@example.com");

  await clickSection(page, "Experience");
  await page.getByRole("button", { name: "Add job", exact: true }).click();
  const job = page.getByRole("group", { name: "Job 1" });
  await job.getByLabel("Company").fill("Example Labs");
  await job.getByLabel("Job title", { exact: true }).fill("Backend Engineer");
  await job.getByLabel("Start date").fill("2022-04");

  await clickSection(page, "Education");
  await page.getByRole("button", { name: "Add education record" }).click();
  const education = page.getByRole("group", { name: "Education record 1" });
  await education.getByLabel("Institution").fill("Example University");
  await education.getByLabel("Degree", { exact: true }).fill("BSc Computer Science");
  await education.getByLabel("Graduation date").fill("2021");

  await clickSection(page, "Skills");
  await page.getByLabel("Bulk skills").fill("Java, PostgreSQL\nDocker, java");
  await page.getByRole("button", { name: "Add skills", exact: true }).click();
  await page.getByRole("group", { name: "Skill 1" }).getByLabel("Category").fill("Languages");
  await page.getByRole("button", { name: "Move skill 2 up" }).click();

  await clickSection(page, "Job preferences");
  await page.getByLabel("Remote", { exact: true }).check();
  await page.getByLabel("Requires sponsorship").selectOption("no");
  await page.getByLabel("Sponsorship country").fill("India");

  await clickSection(page, "Saved answers");
  await page.getByRole("button", { name: "Add answer" }).click();
  await page.getByLabel("Application question").fill("How many years of Java experience do you have?");
  await page.getByLabel("Saved answer", { exact: true }).fill("Three years.");
  await page.getByLabel("Category", { exact: true }).fill("Experience");
  await saveProfile(page);

  const state = await readProfiles(page);
  const profile = state.profiles.find(({ id }) => id === state.activeProfileId);
  assert.equal(profile.name, "Backend applications");
  assert.equal(profile.personal.email, "alex@example.com");
  assert.deepEqual(profile.employment[0].startDate, { year: 2022, month: 4 });
  assert.deepEqual(profile.education[0].graduationDate, { year: 2021 });
  assert.deepEqual(profile.skills.map(({ label, category }) => [label, category]), [
    ["PostgreSQL", null], ["Java", "Languages"], ["Docker", null],
  ]);
  assert.deepEqual(profile.preferences.workplaceTypes, ["remote"]);
  assert.equal(profile.preferences.requiresSponsorship, false);
  assert.equal(profile.preferences.sponsorshipCountry, "India");

  await page.reload();
  await page.getByLabel("Search saved answers").fill("unrelated");
  await page.getByText("No saved answers match.").waitFor();
  await page.getByLabel("Search saved answers").fill("java");
  assert.equal(await page.getByLabel("Saved answer", { exact: true }).inputValue(), "Three years.");
  await page.getByLabel("Active profile").selectOption({ label: "My skills" });
  await page.getByRole("status").getByText("Active profile changed.").waitFor();
  assert.equal((await readProfiles(page)).activeProfileId, "default");
});

test("stages reviewed local resume data, saves versions, and reads the persisted binary", async (t) => {
  const { page } = await openEditor(t);
  await clickSection(page, "Resumes");
  await page.getByLabel("Upload resume").setInputFiles(resume("backend.txt", [
    "Alex Morgan", "alex@example.com", "Summary", "Backend engineer building APIs.", "Skills", "Java, PostgreSQL",
  ].join("\n")));
  await page.getByRole("heading", { name: "Review extracted details" }).waitFor();
  await page.getByText(/alex@example\.com/).first().waitFor();
  await page.getByText("Needs review", { exact: true }).first().waitFor();
  assert.equal((await readProfiles(page)).profiles[0].resumes.length, 0);

  await page.getByRole("button", { name: "Add resume and details" }).click();
  assert.equal(await page.getByLabel("Full name", { exact: true }).inputValue(), "Alex Morgan");
  await page.getByLabel("Full name", { exact: true }).fill("Alex R. Morgan");
  await clickSection(page, "Resumes");
  await page.getByLabel("Version label").fill("Java backend");
  await saveProfile(page);

  const saved = (await readProfiles(page)).profiles[0];
  assert.equal(saved.personal.fullName, "Alex R. Morgan");
  assert.equal(saved.activeResumeId, saved.resumes[0].id);
  assert.equal(saved.resumes[0].label, "Java backend");
  assert.ok(saved.skills.some(({ label }) => label === "PostgreSQL"));

  const downloadPromise = page.waitForEvent("download");
  await page.getByRole("button", { name: "Download resume 1" }).click();
  const downloaded = await downloadPromise;
  assert.equal(downloaded.suggestedFilename(), "backend.txt");
  assert.match(await readFile(await downloaded.path(), "utf8"), /Backend engineer building APIs\./);

  await page.getByLabel("Upload resume").setInputFiles(resume("alternate.txt", "Another Name\nanother@example.com"));
  await page.getByRole("button", { name: "Add file only" }).click();
  await saveProfile(page);
  const versioned = (await readProfiles(page)).profiles[0];
  assert.equal(versioned.resumes.length, 2);
  assert.equal(versioned.activeResumeId, versioned.resumes[1].id);
  assert.equal(versioned.personal.email, "alex@example.com");

  await page.getByRole("button", { name: "Remove resume 2" }).click();
  await saveProfile(page);
  assert.equal((await readProfiles(page)).profiles[0].activeResumeId, saved.resumes[0].id);
});

test("preserves the saved profile when a different editor has already written a new revision", async (t) => {
  const { context, page } = await openEditor(t);
  const second = await context.newPage();
  t.after(() => second.close());
  await second.goto(editorUrl);
  await second.getByLabel("First name", { exact: true }).fill("First revision");
  await saveProfile(second);

  await page.getByLabel("First name", { exact: true }).fill("Stale revision");
  await page.getByRole("button", { name: "Save profile", exact: true }).click();
  await page.getByText("This profile changed in another extension view. Reload to get the latest version.").waitFor();
  assert.equal((await readProfiles(page)).profiles[0].personal.firstName, "First revision");
  await page.getByRole("button", { name: "Discard changes" }).click();
  await page.getByText("Draft discarded.").waitFor();
  assert.equal(await page.getByLabel("First name", { exact: true }).inputValue(), "First revision");
});
