import assert from "node:assert/strict";
import { readFile } from "node:fs/promises";
import { after, before, test } from "node:test";
import { chromium } from "playwright";

const base = "https://autofill-controls.test/";
const modules = new Set(["controls.mjs", "combobox.mjs", "repeated.mjs"]);
let browser;

before(async () => {
  browser = await chromium.launch({
    executablePath: process.env.CHROMIUM_EXECUTABLE_PATH,
  });
});

after(async () => {
  await browser?.close();
});

async function open(t, html) {
  const page = await browser.newPage();
  t.after(() => page.close());
  await page.route(base + "**", async (route) => {
    const name = new URL(route.request().url()).pathname.slice(1);
    if (modules.has(name)) {
      return route.fulfill({
        contentType: "text/javascript",
        body: await readFile(new URL("../extension/autofill/" + name, import.meta.url)),
      });
    }
    return route.fulfill({ contentType: "text/html", body: html });
  });
  await page.goto(base);
  await page.evaluate(async () => { window.driver = await import("/controls.mjs"); });
  return page;
}

test("accepts text via native setters and framework input and blur events", async (t) => {
  const page = await open(t, '<form><input type="email" id="email"><textarea id="note"></textarea></form>');
  const actual = await page.evaluate(async () => {
    const email = document.querySelector("#email");
    const note = document.querySelector("#note");
    const state = { modelEmail: null, note: null, events: [] };
    const { get, set } = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value");
    let tracked = "";
    // Framework value tracker distinguishes direct assignments from native browser inputs.
    Object.defineProperty(email, "value", {
      get() { return get.call(this); },
      set(value) { tracked = value; set.call(this, value); },
    });
    email.addEventListener("input", () => {
      if (email.value !== tracked) {
        state.modelEmail = tracked = email.value;
      }
      state.events.push("input");
    });
    email.addEventListener("change", () => state.events.push("change"));
    email.addEventListener("blur", () => state.events.push("blur"));
    note.addEventListener("change", () => { state.note = note.value; });
    const result = await window.driver.fillControl(email, { value: "applicant@example.test" });
    const notesResult = await window.driver.fillControl(note, { value: "Built the service." });
    const preserved = await window.driver.fillControl(email, { value: "other@example.test" });
    return { ...state, result, notesResult, preserved, visible: email.value };
  });
  assert.deepEqual(actual, {
    modelEmail: "applicant@example.test",
    note: "Built the service.",
    events: ["input", "change", "blur"],
    result: { status: "filled", reason: "accepted" },
    notesResult: { status: "filled", reason: "accepted" },
    preserved: { status: "existing", reason: "preserved" },
    visible: "applicant@example.test",
  });
});

test("verifies a re-rendered target and declines a value the page resets", async (t) => {
  const page = await open(t, '<form><input id="location"><input id="reject"></form>');
  const actual = await page.evaluate(async () => {
    const location = document.querySelector("#location");
    const reject = document.querySelector("#reject");
    let stored = "";
    location.addEventListener("input", () => {
      stored = location.value;
      setTimeout(() => {
        const updated = location.cloneNode();
        updated.value = stored;
        location.replaceWith(updated);
      }, 35);
    });
    reject.addEventListener("input", () => setTimeout(() => { reject.value = ""; }, 30));
    const replaced = await window.driver.fillControl(location, {
      value: "Pune", resolve: () => document.querySelector("#location"),
    });
    const refused = await window.driver.fillControl(reject, { value: "Bad", timeoutMs: 280 });
    return { stored, replaced, refused, visible: document.querySelector("#location").value, rejected: reject.value };
  });
  assert.deepEqual(actual, {
    stored: "Pune", replaced: { status: "filled", reason: "accepted" },
    refused: { status: "failed", reason: "value-unconfirmed" }, visible: "Pune", rejected: "",
  });
});

test("matches native choices exactly, appends to multi-selects, and preserves other sections", async (t) => {
  const page = await open(t, '<form>' +
    '<select id="country"><option value="">Select</option><option value="in">India</option>' +
    '<option value="id">Indonesia</option></select>' +
    '<select id="tech" multiple><option value="js" selected>JavaScript</option><option value="java">Java</option></select>' +
    '<select id="duplicate"><option value="">Select</option><option value="1">India</option><option value="2">India</option></select>' +
    '<input type="checkbox" id="relocate">' +
    '<fieldset id="intended"><input type="radio" name="response" value="yes"><input type="radio" name="response" value="no"></fieldset>' +
    '<fieldset id="outside"><input type="radio" name="response" value="yes"></fieldset>' +
    '<button type="submit">Submit</button></form>');
  const actual = await page.evaluate(async () => {
    const { fillControl } = window.driver;
    const query = (selector) => document.querySelector(selector);
    let submissions = 0;
    query("form").addEventListener("submit", (event) => { event.preventDefault(); submissions++; });
    const radio = await fillControl(query("#intended input"), { value: true, group: query("#intended") });
    const statuses = [
      (await fillControl(query("#country"), { value: "India" })).status,
      (await fillControl(query("#tech"), { value: ["Java"] })).status,
      (await fillControl(query("#duplicate"), { value: "India" })).status,
      (await fillControl(query("#relocate"), { value: true })).status,
      (await fillControl(query("#relocate"), { value: false })).status,
      (await fillControl(query("#relocate"), { value: false, overwrite: true })).status,
      (await fillControl(query("button"), { value: true })).status,
    ];
    return {
      statuses, radio, country: query("#country").value, duplicate: query("#duplicate").value,
      tech: Array.from(query("#tech").selectedOptions, (choice) => choice.value),
      relocate: query("#relocate").checked, outside: query("#outside input").checked, submissions,
    };
  });
  assert.deepEqual(actual, {
    statuses: ["filled", "filled", "review", "filled", "existing", "filled", "review"],
    radio: { status: "filled", reason: "accepted" },
    country: "in", duplicate: "", tech: ["js", "java"], relocate: false, outside: false, submissions: 0,
  });
});

test("handles dates and numeric constraints without inventing partial values", async (t) => {
  const page = await open(t, '<input id="month" type="month"><input id="day" type="date">' +
    '<input id="number" type="number" min="0" max="20"><input type="tel" id="phone">');
  const actual = await page.evaluate(async () => {
    const { fillControl } = window.driver;
    const query = (id) => document.getElementById(id);
    const results = [
      await fillControl(query("month"), { value: { year: 2022, month: 3 } }),
      await fillControl(query("day"), { value: { year: 2022, month: 3 } }),
      await fillControl(query("day"), { value: "2024-02-29" }),
      await fillControl(query("number"), { value: 21 }),
      await fillControl(query("number"), { value: "7" }),
      await fillControl(query("phone"), { value: "+91 1234 567 890" }),
    ];
    return {
      statuses: results.map(({ status }) => status),
      values: Array.from(document.querySelectorAll("input"), (input) => input.value),
    };
  });
  assert.deepEqual(actual, {
    statuses: ["filled", "review", "filled", "review", "filled", "filled"],
    values: ["2022-03", "2024-02-29", "7", "+91 1234 567 890"],
  });
});

test("requires an approved same-realm file, verifies its bytes through fixture state and preserves other inputs", async (t) => {
  const page = await open(t, '<input type="file" id="resume" accept=".txt"><input type="file" id="other">');
  const actual = await page.evaluate(async () => {
    const resume = document.querySelector("#resume");
    let observed;
    resume.addEventListener("change", async () => { observed = await resume.files[0].text(); });
    const approvedFile = new File(["Verified sample"], "resume.txt", { type: "text/plain" });
    const wrongFile = new File(["PDF sample"], "resume.pdf", { type: "application/pdf" });
    const unauthenticated = await window.driver.fillControl(resume, { value: approvedFile });
    const incompatible = await window.driver.fillControl(resume, { value: wrongFile, fileApproved: true });
    const accepted = await window.driver.fillControl(resume, { value: approvedFile, fileApproved: true });
    return { unauthenticated, incompatible, accepted, observed, other: document.querySelector("#other").files.length };
  });
  assert.deepEqual(actual, {
    unauthenticated: { status: "review", reason: "manual-file-selection" },
    incompatible: { status: "review", reason: "file-type-not-accepted" },
    accepted: { status: "filled", reason: "accepted" },
    observed: "Verified sample", other: 0,
  });
});

test("awaits current combobox results, selects an exact match and observes the page's accepted state", async (t) => {
  const page = await open(t, '<input role="combobox" id="region" aria-expanded="false" aria-controls="active">' +
    '<div role="listbox" id="unrelated"><div role="option" id="unrelated-option">India</div></div>' +
    '<div role="listbox" id="active" hidden></div>');
  const actual = await page.evaluate(async () => {
    const region = document.querySelector("#region");
    const active = document.querySelector("#active");
    const clicks = [];
    document.querySelector("#unrelated-option").onclick = () => clicks.push("unrelated");
    region.oninput = () => {
      setTimeout(() => {
        active.innerHTML = '<div role="option">Indonesia</div><div role="option">India</div>';
        active.hidden = false;
        region.setAttribute("aria-expanded", "true");
        for (const option of active.children) {
          option.onclick = () => {
            clicks.push(option.textContent);
            option.setAttribute("aria-selected", "true");
            region.setAttribute("aria-expanded", "false");
            region.value = option.textContent;
            active.hidden = true;
          };
        }
      }, 65);
    };
    const status = await window.driver.fillControl(region, { value: "India", timeoutMs: 900 });
    return { status, clicks, value: region.value, selected: active.querySelector('[aria-selected="true"]')?.textContent };
  });
  assert.deepEqual(actual, {
    status: { status: "filled", reason: "accepted" }, clicks: ["India"], value: "India", selected: "India",
  });
});

test("leaves an ambiguous combobox untouched and aborts if an operation is canceled", async (t) => {
  const page = await open(t, '<input role="combobox" id="region" aria-expanded="false" aria-controls="active">' +
    '<div role="listbox" id="active" hidden></div><input id="simple">');
  const actual = await page.evaluate(async () => {
    const region = document.querySelector("#region");
    const active = document.querySelector("#active");
    let clicks = 0;
    region.oninput = () => {
      if (!region.value) return;
      active.innerHTML = '<div role="option">India</div><div role="option">India</div>';
      active.hidden = false;
      region.setAttribute("aria-expanded", "true");
      for (const option of active.children) option.onclick = () => { clicks++; };
    };
    const review = await window.driver.fillControl(region, { value: "India", timeoutMs: 260 });
    const abort = new AbortController();
    abort.abort();
    const simple = document.querySelector("#simple");
    const cancelled = await window.driver.fillControl(simple, { value: "untouched", signal: abort.signal });
    return { review, cancelled, clicks, simple: simple.value, query: region.value };
  });
  assert.deepEqual(actual, {
    review: { status: "review", reason: "no-unique-option" },
    cancelled: { status: "cancelled", reason: "operation-aborted" },
    clicks: 0, simple: "", query: "",
  });
});

test("adds a missing ARIA multi-select option without toggling existing values", async (t) => {
  const page = await open(t, '<input role="combobox" id="skills" aria-expanded="false" aria-controls="options">' +
    '<div role="listbox" aria-multiselectable="true" id="options" hidden>' +
    '<div role="option" aria-selected="true">JavaScript</div>' +
    '<div role="option" aria-selected="false">Java</div></div>');
  const actual = await page.evaluate(async () => {
    const input = document.querySelector("#skills");
    const list = document.querySelector("#options");
    const [existing, missing] = list.children;
    const clicks = [];
    input.oninput = () => {
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
    };
    existing.onclick = () => { clicks.push(existing.textContent); };
    missing.onclick = () => {
      clicks.push(missing.textContent);
      missing.setAttribute("aria-selected", "true");
      input.value = "";
      input.setAttribute("aria-expanded", "false");
      list.hidden = true;
    };
    const selection = await window.driver.fillControl(input, { value: ["JavaScript", "Java"] });
    return { selection, clicks, selected: window.driver.readControl(input).value };
  });
  assert.deepEqual(actual, {
    selection: { status: "filled", reason: "accepted" }, clicks: ["Java"], selected: ["JavaScript", "Java"],
  });
});

test("ignores stale suggestions and timeouts leave valid selection unchanged", async (t) => {
  const page = await open(t, '<input role="combobox" id="region" aria-expanded="true" aria-controls="options">' +
    '<div role="listbox" id="options"><div role="option">India</div></div>');
  const actual = await page.evaluate(async () => {
    const region = document.querySelector("#region");
    let clicks = 0;
    document.querySelector('[role="option"]').onclick = () => { clicks++; };
    const result = await window.driver.fillControl(region, { value: "India", timeoutMs: 220 });
    return { result, clicks, value: region.value };
  });
  assert.deepEqual(actual, {
    result: { status: "review", reason: "no-unique-option" }, clicks: 0, value: "",
  });
});

test("adds exactly the requested scoped rows, preserves existing records, and avoids submit controls", async (t) => {
  const page = await open(t, '<form id="application"><section id="group"><div data-row="one"><input value="User-entered"></div>' +
    '<button type="button" id="repeat">Add employment</button></section>' +
    '<section id="other"><button type="submit">Submit</button></section></form>');
  const actual = await page.evaluate(async () => {
    const { ensureRepeatedRows } = await import("/repeated.mjs");
    const root = document.querySelector("#group");
    const other = document.querySelector("#other");
    const button = root.querySelector("button");
    let submissions = 0;
    let additions = 0;
    document.querySelector("#application").onsubmit = (event) => { event.preventDefault(); submissions++; };
    button.onclick = () => {
      additions++;
      setTimeout(() => {
        const row = document.createElement("div");
        row.dataset.row = "new-" + additions;
        row.append(document.createElement("input"));
        root.insertBefore(row, button);
      }, 45);
    };
    const readGroup = () => ({
      root, addButton: button, rows: Array.from(root.querySelectorAll("[data-row]"), (element) =>
        ({ element, key: element.dataset.row })),
    });
    const added = await ensureRepeatedRows(readGroup, { targetCount: 3 });
    const preserved = await ensureRepeatedRows(readGroup, { targetCount: 1 });
    const forbidden = await ensureRepeatedRows(() => ({ root: other, addButton: other.querySelector("button"), rows: [] }),
      { targetCount: 1 });
    return {
      added: [added.status, added.reason, added.added, added.rows.map((row) => row.key)],
      preserved: preserved.status, forbidden: [forbidden.status, forbidden.reason],
      additions, submissions, existingValue: root.querySelector("input").value,
    };
  });
  assert.deepEqual(actual, {
    added: ["filled", "rows-added", 2, ["one", "new-1", "new-2"]], preserved: "existing",
    forbidden: ["review", "unconfirmed-add-control"], additions: 2, submissions: 0, existingValue: "User-entered",
  });
});

test("preserves a checked radio outside an explicit scope, even with overwrite enabled", async (t) => {
  const page = await open(t, '<form><div id="intended"><input type="radio" name="choice" value="yes"></div>' +
    '<div id="outside"><input type="radio" name="choice" value="no" checked></div></form>');
  const actual = await page.evaluate(async () => {
    const scope = document.querySelector("#intended");
    const candidate = scope.querySelector("input");
    const result = await window.driver.fillControl(candidate, { value: "yes", group: scope, overwrite: true });
    return { result, current: candidate.checked, outside: document.querySelector("#outside input").checked };
  });
  assert.deepEqual(actual, {
    result: { status: "review", reason: "radio-scope-conflict" }, current: false, outside: true,
  });
});

test("clears its own canceled query and verifies a committed choice after blur", async (t) => {
  const page = await open(t, '<input role="combobox" id="region" aria-expanded="false" aria-controls="options">' +
    '<div role="listbox" id="options" hidden></div>');
  const actual = await page.evaluate(async () => {
    const input = document.querySelector("#region");
    const list = document.querySelector("#options");
    let changes = 0;
    input.onchange = () => { changes++; };
    const controller = new AbortController();
    const inProgress = window.driver.fillControl(input, { value: "India", signal: controller.signal });
    controller.abort();
    const cancel = await inProgress;
    const afterCancel = input.value;

    input.oninput = () => {
      const option = document.createElement("div");
      option.setAttribute("role", "option");
      option.textContent = "India";
      list.replaceChildren(option);
      list.hidden = false;
      input.setAttribute("aria-expanded", "true");
      option.onclick = () => {
        input.setAttribute("aria-expanded", "false");
        input.value = "India";
        list.hidden = true;
      };
    };
    input.onblur = () => { input.value = ""; };
    const rejected = await window.driver.fillControl(input, { value: "India", timeoutMs: 400 });
    return { cancel, afterCancel, rejected, changes, finalValue: input.value };
  });
  assert.deepEqual(actual, {
    cancel: { status: "cancelled", reason: "operation-aborted" }, afterCancel: "",
    rejected: { status: "failed", reason: "selection-unconfirmed" }, changes: 0, finalValue: "",
  });
});
