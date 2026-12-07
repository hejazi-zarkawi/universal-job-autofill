import assert from "node:assert/strict";
import { after, before, test } from "node:test";
import { fileURLToPath } from "node:url";
import { isDeepStrictEqual } from "node:util";
import { build } from "esbuild";
import { chromium } from "playwright";
import {
  applicationAnswer, approvedDocument, atsWorkflows, fixtureMonitor, protectedFieldValues,
  repeatedInitial, repeatedNewRows, stepOne, stepTwo, workflowProfile,
} from "./fixtures/ats-workflows.mjs";

let browser;
let engineScript;

before(async () => {
  const sourceRoot = fileURLToPath(new URL("../extension", import.meta.url));
  const bundle = await build({
    stdin: {
      contents: 'export { createEngine } from "./autofill/engine.mjs"; export { matchAnswers } from "./answers/match.mjs";',
      resolveDir: sourceRoot,
    },
    bundle: true,
    write: false,
    format: "iife",
    platform: "browser",
    globalName: "WorkflowEngine",
  });
  engineScript = bundle.outputFiles[0].text;
  browser = await chromium.launch({ executablePath: process.env.CHROMIUM_EXECUTABLE_PATH });
});

after(async () => browser?.close());

async function open(t, url, markup) {
  const page = await browser.newPage();
  t.after(() => page.close());
  const outsideRequests = [];
  await page.route("**/*", (route) => {
    if (route.request().url() === url) {
      return route.fulfill({
        contentType: "text/html",
        body: '<!doctype html><html lang="en"><meta charset="utf-8"><main id="fixture">' + markup + "</main></html>",
      });
    }
    outsideRequests.push(route.request().url());
    return route.abort();
  });
  await page.goto(url);
  await page.evaluate(fixtureMonitor);
  await page.addScriptTag({ content: engineScript });
  t.after(() => assert.deepEqual(outsideRequests, []));
  return page;
}

test("accepts the predeclared priority ATS values without any prohibited writes", async (t) => {
  const coverage = [];
  for (const fixture of atsWorkflows) {
    await t.test(fixture.name, async (subtest) => {
      const page = await open(subtest, fixture.url, fixture.markup);
      const outcome = await page.evaluate(async ({ profile, attachment, answer }) => {
        const engine = WorkflowEngine.createEngine({ document });
        const scan = engine.scan(profile);
        const options = {};
        let noApproval = null;
        if (attachment) {
          const control = scan.fields.find((field) => field.attachment === "resume");
          const file = new File([attachment.text], attachment.name, { type: attachment.type });
          assertField(control, "Resume upload");
          const unapproved = await engine.fill(profile, {
            fieldKeys: [control.key], attachments: { [control.key]: { file, approved: false } },
          });
          noApproval = {
            status: unapproved.fields.find(({ key }) => key === control.key).status,
            files: document.querySelector("#resume").files.length,
          };
          options.attachments = { [control.key]: { file, approved: true } };
        }
        if (answer) {
          const question = scan.fields.find((field) => field.answerable && field.questionText === answer.question);
          assertField(question, "Custom question");
          const matched = WorkflowEngine.matchAnswers(question.questionText, [
            { question: answer.question, answer: answer.value, aliases: [] },
          ]);
          if (matched.status !== "exact") throw new Error("The fixture's saved answer did not match.");
          options.answerMatches = { [question.key]: { value: matched.answer.answer, approved: true } };
          const rejected = scan.fields.find((field) => field.status === "blocked");
          assertField(rejected, "Protected question");
          options.answerMatches[rejected.key] = { value: "wrong approved answer", approved: true };
        }
        const final = await engine.fill(profile, options);
        if (attachment && document.querySelector("#resume").files.length) {
          await new Promise((resolve) => setTimeout(resolve, 0));
        }
        const protectedState = Object.fromEntries(["terms", "signature", "inverted-yes", "inverted-no"].map((id) => {
          const element = document.getElementById(id);
          return [id, element.type === "text" ? element.value : element.checked];
        }));
        return {
          scan,
          final,
          fixture: window.workflow,
          noApproval,
          protectedState,
          otherFiles: document.querySelector("#other-attachment")?.files.length ?? 0,
        };

        function assertField(field, name) {
          if (!field) throw new Error(name + " was not discovered.");
        }
      }, {
        profile: workflowProfile,
        attachment: fixture.useAttachments ? approvedDocument : null,
        answer: fixture.useAnswers ? applicationAnswer : null,
      });
      assert.equal(outcome.scan.ats.id, fixture.id);
      const correct = Object.entries(fixture.expected)
        .filter(([field, expected]) => isDeepStrictEqual(outcome.fixture.model[field], expected)).length;
      const expected = Object.keys(fixture.expected).length;
      coverage.push({ provider: fixture.name, correct, expected });
      subtest.diagnostic("Accepted expected values " + correct + "/" + expected);
      assert.deepEqual(outcome.protectedState, protectedFieldValues);
      assert.equal(outcome.fixture.submissions, 0);
      assert.equal(outcome.otherFiles, 0);
      assert.ok(outcome.final.counts.blocked >= 3);
      assert.equal(outcome.final.phase, "done");
      if (fixture.useAttachments) assert.deepEqual(outcome.noApproval, { status: "review", files: 0 });
      if (fixture.id === "workday") assert.deepEqual(outcome.fixture.optionClicks, ["India"]);
      assert.deepEqual(outcome.fixture.model, fixture.expected, JSON.stringify(outcome.final.fields, null, 2));
      assert.equal(outcome.final.counts.filled, expected);
    });
  }
  const correct = coverage.reduce((sum, entry) => sum + entry.correct, 0);
  const expected = atsWorkflows.reduce((sum, entry) => sum + Object.keys(entry.expected).length, 0);
  t.diagnostic("Priority fixture accepted-value coverage " + correct + "/" + expected);
  assert.ok(correct / expected >= 0.95);
});

test("aborts the stale fill plan when the application moves to its next same-document step", async (t) => {
  const page = await open(t, "https://example.wd1.myworkdayjobs.com/job/backend/apply/step-1", stepOne);
  const outcome = await page.evaluate(async ({ profile, markup }) => {
    const engine = WorkflowEngine.createEngine({ document });
    let moved = false;
    const first = await engine.fill(profile, {
      onProgress(report) {
        if (moved || !report.fields.some(({ status }) => status === "filled")) return;
        moved = true;
        history.pushState({}, "", "/job/backend/apply/step-2");
        document.querySelector("#fixture").innerHTML = markup;
      },
    });
    const before = { ...window.workflow.model };
    const secondScan = engine.scan(profile);
    const second = await engine.fill(profile);
    return { first, before, secondScan, second, fixture: window.workflow };
  }, { profile: workflowProfile, markup: stepTwo });
  assert.equal(outcome.first.phase, "cancelled");
  assert.equal(outcome.first.counts.cancelled, 1);
  assert.deepEqual(outcome.before, { first: "Alex" });
  assert.notEqual(outcome.first.formKey, outcome.secondScan.formKey);
  assert.equal(outcome.second.phase, "done");
  assert.deepEqual(outcome.fixture.model, {
    first: "Alex", "next-email": "alex@example.test", "next-phone": "+1 212 555 0188",
  });
  assert.equal(outcome.fixture.submissions, 0);
});

test("adds at most one confirmed row per requested work and education record", async (t) => {
  const page = await open(t, "https://example.wd1.myworkdayjobs.com/job/backend/apply/experience", repeatedInitial);
  const extended = structuredClone(workflowProfile);
  extended.employment.push({ company: "Example Cooperative", title: "Backend Developer" });
  extended.education.push({ institution: "Evening College", degree: "Master of Science" });
  const outcome = await page.evaluate(async ({ profile, rows }) => {
    for (const [type, buttonId] of [["employment", "add-job"], ["education", "add-edu"]]) {
      const button = document.querySelector("#" + buttonId);
      button.addEventListener("click", () => {
        window.workflow.additions.push(type);
        setTimeout(() => button.insertAdjacentHTML("beforebegin", rows[type]), 45);
      });
    }
    const engine = WorkflowEngine.createEngine({ document });
    const before = engine.scan(profile);
    const final = await engine.fill(profile, { timeoutMs: 1200 });
    const rerun = await engine.fill(profile, { timeoutMs: 1200 });
    return { before, final, rerun, fixture: window.workflow };
  }, { profile: extended, rows: repeatedNewRows });
  assert.deepEqual(outcome.before.repeatGroups.map(({ type, canAdd }) => [type, canAdd]),
    [["employment", true], ["education", true]]);
  assert.deepEqual(outcome.final.repeatOperations.map(({ type, status, added }) => [type, status, added]),
    [["employment", "filled", 1], ["education", "filled", 1]]);
  assert.deepEqual(outcome.fixture.additions, ["employment", "education"]);
  assert.deepEqual(outcome.fixture.model, {
    "company-1": "Example Studio", "title-1": "Software Engineer",
    "company-2": "Example Cooperative", "title-2": "Backend Developer",
    "school-1": "Example University", "degree-1": "Bachelor of Science",
    "school-2": "Evening College", "degree-2": "Master of Science",
  });
  assert.equal(outcome.rerun.counts.filled, 0);
  assert.equal(outcome.fixture.submissions, 0);
});

test("fills accessible same-origin iframe and open Shadow DOM forms", async (t) => {
  for (const context of ["iframe", "shadow"]) {
    await t.test(context, async (subtest) => {
      const page = await open(subtest, "https://jobs.example.test/apply", context === "iframe"
        ? '<iframe title="Application form" id="application"></iframe>'
        : '<div id="application"></div>');
      const outcome = await page.evaluate(async ({ profile, context, markup }) => {
        const host = document.querySelector("#application");
        let root;
        if (context === "iframe") {
          await new Promise((resolve) => {
            host.addEventListener("load", resolve, { once: true });
            host.srcdoc = markup;
          });
          root = host.contentDocument;
        } else {
          root = host.attachShadow({ mode: "open" });
          root.innerHTML = markup;
        }
        const accepted = {};
        const form = root.querySelector("form");
        form.addEventListener("change", ({ target }) => { accepted[target.id] = target.value; });
        const engine = WorkflowEngine.createEngine({ document });
        const result = await engine.fill(profile);
        return { accepted, filled: result.counts.filled, phase: result.phase };
      }, { profile: workflowProfile, context, markup: stepTwo });
      assert.deepEqual(outcome, {
        accepted: { "next-email": "alex@example.test", "next-phone": "+1 212 555 0188" },
        filled: 2,
        phase: "done",
      });
    });
  }
});
