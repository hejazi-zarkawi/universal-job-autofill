import assert from "node:assert/strict";
import test from "node:test";
import { createProfile, validateProfile, validateProfileState } from "../extension/profile/schema.mjs";
import { migrateLegacySkills, parseSkillList } from "../extension/profile/migration.mjs";

test("creates an empty editable profile without inferring data or sharing defaults", () => {
  const backend = createProfile({ id: "backend", name: "Backend" });
  const frontend = createProfile({ id: "frontend", name: "Frontend" });
  assert.equal(backend.personal.fullName, null);
  assert.equal(backend.personal.preferredName, null);
  assert.equal(backend.preferences.requiresSponsorship, null);
  assert.equal(backend.preferences.workAuthorizationCountry, null);
  assert.equal(backend.preferences.sponsorshipCountry, null);
  assert.equal(backend.activeResumeId, null);
  assert.deepEqual(backend.resumes, []);
  backend.skills.push({ id: "skill-1", label: "Java", category: null });
  assert.deepEqual(frontend.skills, []);
  assert.equal(createProfile({ name: "General" }).id.length, 36);
});

test("preserves ordered records, partial dates, units, explicit false and resume selection", () => {
  const seed = {
    id: "backend",
    name: "Backend",
    personal: { firstName: "Sample", preferredName: "Sam" },
    professional: { totalExperienceYears: 0 },
    employment: [
      { id: "previous", startDate: { year: 2020 }, endDate: { year: 2021, month: 3 } },
      { id: "present", startDate: { year: 2024, month: 2, day: 29 }, ongoing: true },
    ],
    education: [{ id: "degree", grade: { value: 8.4, scale: 10 } }],
    skills: [{ id: "skills-1", label: "Java", category: "Language" }],
    links: { github: "https://example.com/profile" },
    preferences: {
      expectedCompensation: { amount: 80000, currency: "USD", period: "year" },
      requiresSponsorship: false,
      workAuthorizationCountry: "US",
      sponsorshipCountry: "US",
    },
    answers: [{ id: "answer-1", question: "What is your notice period?", answer: "Four weeks" }],
    resumes: [
      { id: "resume-v1", name: "resume.pdf", mediaType: "application/pdf", sizeBytes: 512 },
      { id: "resume-v2", name: "resume.txt", mediaType: "text/plain", sizeBytes: 192 },
    ],
    activeResumeId: "resume-v2",
  };
  const profile = createProfile(seed);
  assert.deepEqual(profile.employment.map(({ id }) => id), ["previous", "present"]);
  assert.deepEqual(profile.employment[0].startDate, { year: 2020 });
  assert.deepEqual(profile.employment[0].endDate, { year: 2021, month: 3 });
  assert.deepEqual(profile.employment[1].startDate, { year: 2024, month: 2, day: 29 });
  assert.deepEqual(profile.education[0].grade, { value: 8.4, scale: 10 });
  assert.equal(profile.personal.preferredName, "Sam");
  assert.equal(profile.professional.totalExperienceYears, 0);
  assert.equal(profile.preferences.requiresSponsorship, false);
  assert.equal(profile.preferences.sponsorshipCountry, "US");
  assert.deepEqual(profile.preferences.expectedCompensation, seed.preferences.expectedCompensation);
  assert.equal(profile.activeResumeId, "resume-v2");
  assert.deepEqual(validateProfile(JSON.parse(JSON.stringify(profile))), profile);
  assert.notEqual(profile.employment[0].startDate, seed.employment[0].startDate);
});

test("rejects invalid dates, unsupported links, resume bytes and unresolved references", () => {
  const seed = { id: "profile", name: "General" };
  const invalidProfiles = [
    [{ employment: [{ id: "x", startDate: { year: 2023, month: 2, day: 29 } }] }, /employment\[0\]\.startDate\.day/],
    [{ education: [{ id: "x", graduationDate: { year: 2025, day: 4 } }] }, /education\[0\]\.graduationDate/],
    [{ links: { portfolio: "javascript:alert(1)" } }, /links\.portfolio/],
    [{ links: { portfolio: "https://user:password@example.com/" } }, /links\.portfolio/],
    [{ activeResumeId: "missing" }, /activeResumeId/],
    [{ resumes: [{ id: "x", name: "r.txt", mediaType: "text/plain", sizeBytes: 8, bytes: [1] }] }, /resumes\[0\]/],
    [{ preferences: { requiresSponsorship: "false" } }, /preferences\.requiresSponsorship/],
    [{ personal: JSON.parse('{"__proto__":{"unexpected":true}}') }, /personal contains unsupported fields/],
  ];
  for (const [fields, expectedError] of invalidProfiles) {
    assert.throws(() => createProfile({ ...seed, ...fields }), expectedError);
  }
});

test("copies existing skill profiles without changing their IDs, order, selection, or source", () => {
  const legacy = {
    activeId: "frontend-uuid",
    profiles: [
      { id: "default", name: "Backend", skills: "Java\nKubernetes\nC++" },
      { id: "frontend-uuid", name: "Frontend", skills: " React.js, TypeScript \r\n REACT.JS " },
      { id: "empty-uuid", name: "New profile", skills: "" },
    ],
  };
  const unchanged = structuredClone(legacy);
  const state = migrateLegacySkills(legacy, { defaultSkills: ["Must not replace saved data"] });
  assert.equal(state.schemaVersion, 1);
  assert.equal(state.activeProfileId, "frontend-uuid");
  assert.deepEqual(state.profiles.map(({ id, name, skills }) => [id, name, skills.map(({ label }) => label)]), [
    ["default", "Backend", ["Java", "Kubernetes", "C++"]],
    ["frontend-uuid", "Frontend", ["React.js", "TypeScript"]],
    ["empty-uuid", "New profile", []],
  ]);
  assert.deepEqual(validateProfileState(state), state);
  assert.deepEqual(migrateLegacySkills(legacy), state);
  assert.deepEqual(legacy, unchanged);
});

test("seeds absent legacy data and recovers a stale active profile without discarding saved skills", () => {
  const seeded = migrateLegacySkills(undefined, { defaultSkills: ["Docker", "Git"] });
  assert.equal(seeded.activeProfileId, "default");
  assert.deepEqual(seeded.profiles[0].skills.map(({ label }) => label), ["Docker", "Git"]);
  const recovered = migrateLegacySkills({
    activeId: "deleted-id",
    profiles: [{ id: "kept", name: "Saved", skills: "PostgreSQL" }],
  });
  assert.equal(recovered.activeProfileId, "kept");
  assert.equal(recovered.profiles[0].skills[0].label, "PostgreSQL");
  assert.deepEqual(parseSkillList("ＳＱＬ,\tSQL\nC++\nC#\nCI/CD"), ["ＳＱＬ", "C++", "C#", "CI/CD"]);
});

test("reports corrupt legacy data and unsupported versions instead of discarding records", () => {
  assert.throws(() => migrateLegacySkills({ activeId: "missing", profiles: [] }), /at least one profile/);
  assert.throws(() => migrateLegacySkills({ profiles: [{ id: "broken", name: "Broken", skills: [] }] }), /skills must be text/);
  const duplicate = { id: "duplicate", name: "One", skills: "Docker" };
  assert.throws(() => migrateLegacySkills({ profiles: [duplicate, duplicate] }), /unique IDs/);
  const state = migrateLegacySkills(undefined);
  assert.throws(() => validateProfileState({ ...state, schemaVersion: 999 }), /schemaVersion/);
});
