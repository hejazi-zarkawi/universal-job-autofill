import assert from "node:assert/strict";
import { test } from "node:test";
import { adapters, detectAdapter } from "../extension/adapters/registry.mjs";
import { classifyField, projectProfile, readProfileValue, valueForField } from "../extension/autofill/matcher.mjs";

const candidate = (label, options = {}) => ({
  widget: options.widget ?? "text", group: options.group,
  element: { type: options.type ?? "text" },
  signals: [{ source: "label", text: label }, ...(options.signals ?? [])],
});
const hostOnly = { querySelector: () => null };

test("scopes supported provider signatures to hostname boundaries and all configured priorities", () => {
  const hosts = {
    workday: "tenant.wd5.myworkdayjobs.com", greenhouse: "job-boards.greenhouse.io",
    lever: "jobs.eu.lever.co", ashby: "jobs.ashbyhq.com", smartrecruiters: "jobs.smartrecruiters.com",
    icims: "careers-employer.icims.com", "oracle-recruiting": "example.fa.oraclecloud.com",
    successfactors: "career5.successfactors.eu", taleo: "employer.taleo.net",
    jobvite: "jobs.jobvite.com", bamboohr: "employer.bamboohr.com", recruitee: "employer.recruitee.com",
  };
  assert.equal(adapters.length, Object.keys(hosts).length);
  for (const [id, host] of Object.entries(hosts)) {
    const path = id === "oracle-recruiting" ? "/hcmUI/CandidateExperience/en/sites/job/123" : "/apply";
    assert.equal(detectAdapter({ url: "https://" + host + path, root: hostOnly }).adapter.id, id);
    assert.equal(detectAdapter({ url: "https://" + host + ".example.net" + path, root: hostOnly }).adapter.id, "generic");
  }
  assert.equal(detectAdapter({ url: "https://www.oraclecloud.com/account", root: hostOnly }).adapter.id, "generic");
  assert.equal(detectAdapter({ url: "https://careers.example.net/apply", root: {
    querySelector: (selector) => selector === '[data-ats="greenhouse"]' ? {} : null,
  } }).adapter.id, "greenhouse");
  const actionRoot = (action) => ({ querySelector: () => null,
    querySelectorAll: (selector) => selector === "form[action]" ? [{ getAttribute: () => action }] : [] });
  assert.equal(detectAdapter({ url: "https://careers.example.net/apply",
    root: actionRoot("https://jobs.lever.co/company/role/apply") }).adapter.id, "lever");
  assert.equal(detectAdapter({ url: "https://careers.example.net/apply",
    root: actionRoot("https://jobs.lever.co.example.net/company/role/apply") }).adapter.id, "generic");
});

test("uses deterministic semantic field mappings and lets disagreement remain reviewable", () => {
  const cases = new Map([
    ["Given Name", "personal.firstName"], ["Family Name", "personal.lastName"],
    ["Preferred Name", "personal.preferredName"], ["Mobile Number", "personal.phone"],
    ["Current Employer", "professional.currentEmployer"], ["Professional Experience", "professional.totalExperienceYears"],
    ["Personal Website", "links.portfolio"], ["GitHub URL", "links.github"], ["LinkedIn profile", "links.linkedin"],
    ["Expected Compensation (USD per year)", "preferences.expectedCompensation"],
  ]);
  for (const [label, key] of cases) {
    const result = classifyField(candidate(label));
    assert.equal(result.profileKey, key);
    assert.ok(result.confidence >= 0.9);
  }
  const scoped = classifyField(candidate("", { signals: [{ source: "autocomplete", text: "section-job shipping address-level2" }] }));
  assert.equal(scoped.profileKey, "personal.city");
  const conflict = classifyField(candidate("First Name", { signals: [{ source: "autocomplete", text: "family-name" }] }));
  assert.equal(conflict.profileKey, null);
  assert.deepEqual(conflict.reasons, ["competing-matches"]);
  const weak = classifyField(candidate("", { signals: [{ source: "placeholder", text: "First Name" }] }));
  assert.equal(weak.profileKey, null);
  const technology = classifyField(candidate("How many years of experience do you have with Java?"));
  assert.equal(technology.profileKey, null);
  assert.equal(technology.answerable, true);
  const contextual = classifyField(candidate("Professional experience", {
    signals: [{ source: "description", text: "Years of experience using React." }],
  }));
  assert.equal(contextual.profileKey, null);
  assert.equal(contextual.answerable, false);
  assert.equal(classifyField(candidate("Years of experience")).profileKey, null);
});

test("blocks legal questions, keeps inverted eligibility manual, and checks declared jurisdiction", () => {
  const consent = classifyField(candidate("I agree to the privacy policy", { widget: "checkbox" }));
  assert.equal(consent.profileKey, null);
  assert.equal(consent.blocked, true);
  const declaration = classifyField(candidate("Do you confirm that your answers are complete and accurate?", { widget: "radio" }));
  assert.equal(declaration.blocked, true);
  assert.equal(classifyField(candidate("Which racial group do you identify with?", { widget: "radio" })).blocked, true);
  const inverted = classifyField(candidate("Can you work without visa sponsorship in Australia?", { widget: "radio" }));
  assert.equal(inverted.blocked, true);
  const unlabeled = classifyField(candidate("Are you legally authorized to work?", { widget: "radio" }));
  assert.equal(unlabeled.blocked, true);
  const field = candidate("Are you legally authorized to work in the United States?", { widget: "radio" });
  const match = classifyField(field);
  assert.equal(match.profileKey, "preferences.workAuthorization");
  assert.equal(valueForField(field, match, { preferences: { workAuthorization: "Yes", workAuthorizationCountry: "Canada" } }), undefined);
  assert.equal(valueForField(field, match, { preferences: { workAuthorization: "Yes", workAuthorizationCountry: "US" } }), "yes");
  assert.equal(classifyField(candidate("Are you eligible to work in Canada?", { widget: "radio" })).profileKey,
    "preferences.workAuthorization");
  assert.equal(classifyField(candidate("Do you need a visa in Canada?", { widget: "radio" })).blocked, true);
});

test("protects verification prompts even when their labels resemble regular fields or custom questions", () => {
  const challenge = classifyField(candidate("What is 2 + 2?", {
    signals: [{ source: "name", text: "captcha-answer" }],
  }));
  assert.deepEqual({ blocked: challenge.blocked, answerable: challenge.answerable, key: challenge.profileKey },
    { blocked: true, answerable: undefined, key: null });
  assert.deepEqual(classifyField(candidate("Personal Website", {
    signals: [{ source: "context", text: "Honeypot" }],
  })).reasons, ["security-challenge"]);
  assert.equal(classifyField(candidate("Tell us about your robot programming experience?", { widget: "textarea" })).blocked,
    undefined);
});

test("uses record-scoped values and projects only allowlisted keys and bounded extra row templates", () => {
  assert.equal(classifyField(candidate("University", { group: { type: "education", index: 1 } })).profileKey,
    "education.1.institution");
  assert.equal(classifyField(candidate("Start Month", { group: { type: "employment", index: 0 } })).profileKey,
    "employment.0.startDate.month");
  assert.equal(readProfileValue({ personal: { constructor: "bad" } }, "personal.constructor"), undefined);
  const profile = {
    personal: { firstName: "Test", email: "secret@example.test" },
    preferences: { workAuthorization: "Yes", workAuthorizationCountry: "US", noticePeriod: "2 weeks" },
    employment: [{ company: "First employer", responsibilities: "Unrelated" }, { company: "Second employer", location: "Unrelated" }],
  };
  const selected = [{ profileKey: "personal.firstName" },
    { profileKey: "preferences.workAuthorization", requires: ["preferences.workAuthorizationCountry"] },
    { profileKey: "employment.0.company" }, { profileKey: "personal.email", status: "blocked" }];
  const repeated = [{ key: "opaque", type: "employment", rows: 1, canAdd: true,
    template: [{ profileKey: "employment.0.company" }] }];
  assert.deepEqual(projectProfile(profile, selected, repeated), {
    personal: { firstName: "Test" }, preferences: { workAuthorization: "Yes", workAuthorizationCountry: "US" },
    employment: [{ company: "First employer" }, { company: "Second employer" }],
  });
});

test("requires trusted field and context evidence for files and numeric compensation", () => {
  const resume = classifyField(candidate("Resume/CV", { widget: "file" }));
  assert.equal(resume.attachment, "resume");
  assert.equal(classifyField(candidate("Upload file", { widget: "file" })).attachment, undefined);
  const profile = { preferences: { expectedCompensation: { amount: 500, currency: "USD", period: "month" } } };
  const numeric = candidate("Expected compensation (USD per month)", { type: "number" });
  assert.equal(valueForField(numeric, classifyField(numeric), profile), 500);
  const ambiguous = candidate("Expected compensation", { type: "number" });
  assert.equal(valueForField(ambiguous, classifyField(ambiguous), profile), undefined);
  const wrong = candidate("Expected compensation (EUR per month)", { type: "number" });
  assert.equal(valueForField(wrong, classifyField(wrong), profile), undefined);
});
