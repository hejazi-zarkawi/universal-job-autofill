import { MAX_RESUME_BYTES, RESUME_ACCEPT, parseResume, resumeMediaType } from "../resume/index.mjs";
import { readDocument } from "./documents.mjs";
import { parseSkillList } from "./migration.mjs";
import { createProfile, validateProfileState } from "./schema.mjs";
import { loadState, ProfileConflictError, saveState } from "./store.mjs";

const ui = {
  form: document.querySelector("#profile-editor"),
  selector: document.querySelector("#active-profile"),
  navigation: document.querySelector("#editor-navigation"),
  title: document.querySelector("#section-title"),
  status: document.querySelector("#editor-status"),
  body: document.querySelector("#section-body"),
  newProfile: document.querySelector("#new-profile"),
  save: document.querySelector("#save-profile"),
  discard: document.querySelector("#discard-changes"),
  remove: document.querySelector("#remove-profile"),
};

const contactFields = [
  ["firstName", "First name"], ["middleName", "Middle name"], ["lastName", "Last name"],
  ["fullName", "Full name"], ["preferredName", "Preferred name"], ["email", "Email", "email"],
  ["countryCode", "Calling code", "tel"], ["phone", "Phone", "tel"],
  ["addressLine1", "Address line 1"], ["addressLine2", "Address line 2"],
  ["city", "City"], ["state", "State or region"], ["postalCode", "Postal code"],
  ["country", "Country"], ["nationality", "Nationality"],
];
const careerFields = [
  ["currentEmployer", "Current employer"], ["currentTitle", "Current job title"],
  ["employmentStatus", "Employment status"], ["totalExperienceYears", "Total experience (years)", "number"],
  ["relevantExperienceYears", "Relevant experience (years)", "number"], ["summary", "Professional summary", "area"],
];
const educationFields = [
  ["institution", "Institution"], ["degree", "Degree"], ["specialization", "Specialization"],
  ["startDate", "Start date", "date"], ["endDate", "End date", "date"],
  ["graduationDate", "Graduation date", "date"], ["ongoing", "Currently enrolled", "boolean"],
];
const employmentFields = [
  ["company", "Company"], ["title", "Job title"], ["location", "Location"],
  ["startDate", "Start date", "date"], ["endDate", "End date", "date"], ["ongoing", "Current role", "boolean"],
  ["responsibilities", "Responsibilities", "area"], ["achievements", "Achievements", "area"],
];
const linkFields = [["linkedin", "LinkedIn", "url"], ["github", "GitHub", "url"], ["portfolio", "Portfolio", "url"]];
const sections = {
  contact: ["Contact", renderContact],
  experience: ["Experience", renderExperience],
  education: ["Education", renderEducation],
  skills: ["Skills", renderSkills],
  credentials: ["Links and credentials", renderCredentials],
  preferences: ["Job preferences", renderPreferences],
  resumes: ["Resumes", renderResumes],
  answers: ["Saved answers", renderAnswers],
};

let revision;
let draftState;
let dirty = false;
let busy = false;
let importedResume;
const documentWrites = new Map();
const hash = location.hash.slice(1);
let section = Object.hasOwn(sections, hash) ? hash : "contact";
let fieldSequence = 0;

function element(tag, text, className) {
  const result = document.createElement(tag);
  if (text !== undefined) result.textContent = text;
  if (className) result.className = className;
  return result;
}

function button(text, onClick, label) {
  const result = element("button", text, "button");
  result.type = "button";
  if (label) result.setAttribute("aria-label", label);
  result.addEventListener("click", onClick);
  return result;
}

function profile() {
  return draftState.profiles.find(({ id }) => id === draftState.activeProfileId);
}

function status(message = "", kind = "info") {
  ui.status.textContent = message;
  ui.status.dataset.kind = kind;
}

function updateControls() {
  const ready = Boolean(draftState) && !busy;
  ui.form.setAttribute("aria-busy", String(busy));
  ui.body.inert = !ready;
  ui.selector.disabled = !ready;
  ui.newProfile.disabled = !ready;
  ui.remove.disabled = !ready || draftState.profiles.length < 2 || Boolean(importedResume);
  ui.save.disabled = !ready || (!dirty && !importedResume);
  ui.discard.disabled = !ready || (!dirty && !importedResume);
}

function changed() {
  if (!dirty) status("Unsaved changes");
  dirty = true;
  updateControls();
}

function applySnapshot(snapshot) {
  revision = snapshot.revision;
  draftState = structuredClone(snapshot.state);
  dirty = false;
  importedResume = undefined;
  documentWrites.clear();
}

function render() {
  const active = profile();
  ui.selector.replaceChildren(...draftState.profiles.map(({ id, name }) => new Option(name || "Untitled profile", id)));
  ui.selector.value = active.id;
  ui.navigation.replaceChildren(...Object.entries(sections).map(([key, [title]]) => {
    const link = button(title, () => selectSection(key, true));
    if (key === section) link.setAttribute("aria-current", "page");
    return link;
  }));
  ui.title.textContent = sections[section][0];
  ui.body.replaceChildren(sections[section][1](active));
  updateControls();
}

function selectSection(key, focusNavigation = false) {
  section = key;
  history.replaceState(null, "", `#${section}`);
  render();
  if (focusNavigation) ui.navigation.querySelector('[aria-current="page"]')?.focus();
}

function dateInput(value) {
  if (!value || typeof value === "string") return value ?? "";
  return [String(value.year).padStart(4, "0"), value.month, value.day]
    .filter((part) => part !== undefined)
    .map((part) => String(part).padStart(2, "0")).join("-");
}

function parseDate(value) {
  const text = value.trim();
  if (!text) return null;
  const date = /^(\d{4})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(text);
  if (!date) return text;
  const [, year, month, day] = date;
  return { year: Number(year), ...(month && { month: Number(month) }), ...(day && { day: Number(day) }) };
}

function labelControl(label, control, wide) {
  const container = element("div", undefined, wide ? "field wide" : "field");
  const caption = element("label", label);
  control.id = `profile-field-${++fieldSequence}`;
  caption.htmlFor = control.id;
  container.append(caption, control);
  return container;
}

function field(model, [key, label, type = "text"], afterChange) {
  const control = element(type === "area" || type === "list" ? "textarea" : type === "boolean" ? "select" : "input");
  const initial = model[key];
  if (type === "boolean") control.append(new Option("Unspecified", ""), new Option("Yes", "yes"), new Option("No", "no"));
  else if (control.tagName === "INPUT") control.type = type === "date" ? "text" : type;
  if (type === "date") control.placeholder = "YYYY, YYYY-MM, or YYYY-MM-DD";
  if (type === "number") { control.min = "0"; control.step = "any"; }
  if (type === "list") control.rows = 2;
  control.value = type === "list" ? (initial ?? []).join("\n") : type === "date" ? dateInput(initial) :
    type === "boolean" ? initial === true ? "yes" : initial === false ? "no" : "" : initial ?? "";
  control.addEventListener("input", () => {
    const value = control.value;
    if (type === "number") model[key] = value || control.validity.badInput ? control.valueAsNumber : null;
    else if (type === "boolean") model[key] = value ? value === "yes" : null;
    else if (type === "date") model[key] = parseDate(value);
    else if (type === "list") model[key] = parseSkillList(value);
    else model[key] = value;
    afterChange?.();
    changed();
  });
  return labelControl(label, control, type === "area" || type === "list");
}

function fields(model, definitions, afterChange) {
  const result = element("div", undefined, "fields");
  result.append(...definitions.map((definition) => field(model, definition, afterChange)));
  return result;
}

function group(title, content) {
  const result = element("section", undefined, "group");
  result.append(element("h3", title), content);
  return result;
}

function optionalGroup(model, key, title, definitions) {
  const value = model[key] ?? {};
  const changedValue = () => {
    model[key] = Object.values(value).some((part) => part !== null && part !== "") ? value : null;
  };
  return group(title, fields(value, definitions, changedValue));
}

function recordEditor(owner, key, singular, definitions, options = {}) {
  const records = owner[key];
  const block = element("div");
  const list = element("div", undefined, "record-list");
  const search = options.search ? element("input") : null;
  if (search) {
    search.type = "search";
    search.addEventListener("input", () => renderRows());
    const searchField = labelControl("Search saved answers", search);
    searchField.classList.add("search-field");
    block.append(searchField);
  }
  block.append(list);
  function renderRows() {
    const query = search?.value.trim().toLowerCase();
    const visibleRecords = records.map((record, index) => ({ record, index })).filter(({ record }) =>
      !query || [record.question, record.answer, record.category, ...record.aliases].some((part) =>
        typeof part === "string" && part.toLowerCase().includes(query)));
    list.replaceChildren();
    if (query && !visibleRecords.length) list.append(element("p", "No saved answers match.", "help"));
    for (const { record, index } of visibleRecords) {
      const position = `${singular} ${index + 1}`;
      const row = element("fieldset", undefined, "record");
      row.dataset.recordId = record.id;
      row.append(element("legend", position), fields(record, definitions));
      for (const extra of options.extras?.(record) ?? []) row.append(extra);
      const actions = element("div", undefined, "record-actions");
      if (options.reorder) {
        for (const [label, offset] of [["Up", -1], ["Down", 1]]) {
          const target = index + offset;
          const move = button(label, () => {
            [records[index], records[target]] = [records[target], records[index]];
            changed();
            renderRows();
            const moved = Array.from(list.children).find((item) => item.dataset.recordId === record.id);
            moved?.querySelector("input")?.focus();
          }, `Move ${position.toLowerCase()} ${label.toLowerCase()}`);
          move.disabled = target < 0 || target >= records.length;
          actions.append(move);
        }
      }
      actions.append(button("Remove", () => {
        records.splice(index, 1);
        changed();
        renderRows();
        add.focus();
      }, `Remove ${position.toLowerCase()}`));
      row.append(actions);
      list.append(row);
    }
  }
  const add = button(`Add ${singular.toLowerCase()}`, () => {
    records.push({ id: crypto.randomUUID(), ...(options.seed?.() ?? {}) });
    if (search) search.value = "";
    changed();
    renderRows();
    list.lastElementChild?.querySelector("input, textarea, select")?.focus();
  });
  add.classList.add("add-row");
  block.append(add);
  renderRows();
  return block;
}

function renderContact(active) {
  const result = element("div");
  result.append(fields(active, [["name", "Profile name"]], () => {
    ui.selector.selectedOptions[0].textContent = active.name || "Untitled profile";
  }), group("Personal information", fields(active.personal, contactFields)));
  return result;
}

function renderExperience(active) {
  const result = element("div");
  result.append(fields(active.professional, careerFields), group("Employment history", recordEditor(active, "employment", "Job", employmentFields)));
  return result;
}

function renderEducation(active) {
  return recordEditor(active, "education", "Education record", educationFields, {
    extras: (record) => [optionalGroup(record, "grade", "Grade", [["value", "Grade or GPA"], ["scale", "GPA scale", "number"]])],
  });
}

function normalizeSkill(value) {
  return value.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function addSkills(active, skills) {
  const existing = new Set(active.skills.map(({ label }) => normalizeSkill(label ?? "")));
  let count = 0;
  for (const { label, category } of skills) {
    const key = normalizeSkill(label);
    if (key && !existing.has(key)) {
      existing.add(key);
      active.skills.push({ id: crypto.randomUUID(), label, category });
      count++;
    }
  }
  return count;
}

function renderSkills(active) {
  const result = element("div");
  const paste = element("textarea");
  paste.rows = 3;
  paste.placeholder = "One skill per line, or comma-separated";
  const bulk = button("Add skills", () => {
    const count = addSkills(active, parseSkillList(paste.value).map((label) => ({ label, category: null })));
    if (count) { changed(); render(); }
    status(count ? `${count} ${count === 1 ? "skill" : "skills"} added to the draft.` : "Enter skills that are not already in this profile.");
  });
  bulk.classList.add("add-row");
  result.append(labelControl("Bulk skills", paste), bulk, group("Skill order", recordEditor(active, "skills", "Skill", [["label", "Skill name"], ["category", "Category"]], { reorder: true })));
  return result;
}

function renderCredentials(active) {
  const result = element("div");
  result.append(fields(active.links, linkFields),
    group("Other links", recordEditor(active.links, "other", "Link", [["label", "Link label"], ["url", "URL", "url"]])),
    group("Languages", recordEditor(active, "languages", "Language", [["name", "Language"], ["proficiency", "Proficiency"]])),
    group("Certifications", recordEditor(active, "certifications", "Certification", [["name", "Certification name"], ["issuer", "Issuer"],
      ["credentialId", "Credential ID"], ["url", "Credential URL", "url"], ["date", "Issued", "date"], ["expirationDate", "Expires", "date"]])),
    group("Projects", recordEditor(active, "projects", "Project", [["name", "Project name"], ["role", "Role"], ["url", "Project URL", "url"],
      ["description", "Description", "area"], ["skills", "Skills", "list"]])),
    group("Publications", recordEditor(active, "publications", "Publication", [["title", "Publication title"], ["publisher", "Publisher"],
      ["url", "Publication URL", "url"], ["date", "Published", "date"], ["description", "Description", "area"]])),
    group("Achievements", recordEditor(active, "achievements", "Achievement", [["title", "Achievement title"], ["date", "Date", "date"], ["description", "Description", "area"]])));
  return result;
}

function renderPreferences(active) {
  const result = element("div");
  const preferences = active.preferences;
  const choices = element("div", undefined, "choice-group");
  for (const [value, text] of [["remote", "Remote"], ["hybrid", "Hybrid"], ["onsite", "Onsite"]]) {
    const label = element("label");
    const check = element("input");
    check.type = "checkbox";
    check.checked = preferences.workplaceTypes.includes(value);
    check.addEventListener("change", () => {
      preferences.workplaceTypes = check.checked ? [...preferences.workplaceTypes, value] :
        preferences.workplaceTypes.filter((item) => item !== value);
      changed();
    });
    label.append(check, document.createTextNode(text));
    choices.append(label);
  }
  const compensation = [["amount", "Amount", "number"], ["currency", "Currency"], ["period", "Pay period"]];
  result.append(fields(preferences, [
    ["preferredTitles", "Target job titles", "list"], ["preferredLocations", "Preferred locations", "list"],
    ["employmentTypes", "Employment types", "list"], ["willingToRelocate", "Willing to relocate", "boolean"],
    ["noticePeriod", "Notice period"], ["availability", "Availability"],
  ]), group("Workplace preferences", choices),
  optionalGroup(preferences, "currentCompensation", "Current compensation", compensation),
  optionalGroup(preferences, "expectedCompensation", "Expected compensation", compensation),
  group("Work authorization", fields(preferences, [["workAuthorization", "Work authorization"], ["workAuthorizationCountry", "Authorization country"],
    ["requiresSponsorship", "Requires sponsorship", "boolean"], ["sponsorshipCountry", "Sponsorship country"]])),
  group("Voluntary disclosures", fields(preferences.disclosures, [["race", "Race"], ["ethnicity", "Ethnicity"],
    ["disabilityStatus", "Disability status"], ["veteranStatus", "Veteran status"], ["gender", "Gender"]])));
  return result;
}

function renderAnswers(active) {
  const result = element("div");
  result.append(recordEditor(active, "answers", "Answer", [
    ["question", "Application question"], ["category", "Category"], ["answer", "Saved answer", "area"],
    ["aliases", "Alternative question wording", "list"],
  ], { search: true, seed: () => ({ aliases: [] }) }),
  group("Cover letter templates", recordEditor(active, "coverLetters", "Template", [["name", "Template name"], ["text", "Cover letter", "area"]])));
  return result;
}

function titleCase(key) {
  return key.replace(/([a-z])([A-Z])/g, "$1 $2").replace(/^./, (character) => character.toUpperCase());
}

function listExtractedValues(value, provenance, path = [], parentConfidence) {
  const confidence = provenance[path.join(".")]?.confidence ?? parentConfidence;
  if (Array.isArray(value)) {
    return value.flatMap((item, index) => listExtractedValues(item, provenance, [...path, index], confidence));
  }
  if (value && typeof value === "object" && !Object.hasOwn(value, "year")) {
    return Object.entries(value).filter(([key]) => key !== "id")
      .flatMap(([key, item]) => listExtractedValues(item, provenance, [...path, key], confidence));
  }
  if (value === undefined || value === null || value === "") return [];
  const label = path.map((part) => typeof part === "number" ? String(part + 1) : titleCase(part)).join(" / ");
  const text = typeof value === "object" ? dateInput(value) : String(value);
  return [{ label, text, confidence }];
}

function importPreview(active, pending) {
  const panel = element("section", undefined, "preview");
  panel.append(element("h3", "Review extracted details"), element("p", pending.file.name, "record-name"),
    element("p", "Add the details to the editable profile, then review them before saving.", "help"));
  const values = listExtractedValues(pending.parsed.draft, pending.parsed.provenance);
  if (values.length) {
    const details = element("details");
    details.open = true;
    details.append(element("summary", "Extracted fields"));
    const list = element("ul");
    for (const { label, text, confidence } of values) {
      const item = element("li", `${label} — ${text}`);
      if (confidence === "review") item.append(element("small", "Needs review", "review-label"));
      list.append(item);
    }
    details.append(list);
    panel.append(details);
  } else {
    panel.append(element("p", "No profile fields were extracted.", "help"));
  }
  if (pending.parsed.review.length) {
    const review = element("ul");
    for (const note of pending.parsed.review) review.append(element("li", note));
    panel.append(review);
  }
  const actions = element("div", undefined, "inline-actions");
  if (values.length) actions.append(button("Add resume and details", () => stageResume(active, true)));
  actions.append(button("Add file only", () => stageResume(active, false)), button("Cancel import", () => {
    importedResume = undefined;
    render();
    status("Import canceled.");
  }));
  panel.append(actions);
  return panel;
}

function renderResumes(active) {
  const result = element("div");
  const upload = element("input");
  upload.type = "file";
  upload.accept = RESUME_ACCEPT;
  upload.addEventListener("change", () => {
    const file = upload.files[0];
    if (file) void inspectResume(file);
  });
  result.append(labelControl("Upload resume", upload));
  if (importedResume) result.append(importPreview(active, importedResume));
  if (active.resumes.length === 0) return result;

  const saved = element("div", undefined, "record-list");
  const select = element("select");
  select.append(new Option("No active resume", ""), ...active.resumes.map((resume) => new Option(resume.label || resume.name, resume.id)));
  select.value = active.activeResumeId ?? "";
  select.addEventListener("change", () => { active.activeResumeId = select.value || null; changed(); });
  saved.append(labelControl("Active resume", select));
  for (const [index, resume] of active.resumes.entries()) {
    const row = element("fieldset", undefined, "record");
    const actions = element("div", undefined, "record-actions");
    row.append(element("legend", `Resume ${index + 1}`), element("p", resume.name, "resume-name"),
      field(resume, ["label", "Version label"], () => {
        const option = Array.from(select.options).find(({ value }) => value === resume.id);
        option.textContent = resume.label || resume.name;
      }));
    actions.append(button("Download", () => void downloadResume(resume), `Download resume ${index + 1}`),
      button("Remove", () => {
        active.resumes.splice(index, 1);
        if (active.activeResumeId === resume.id) active.activeResumeId = active.resumes[0]?.id ?? null;
        documentWrites.delete(resume.id);
        changed();
        render();
      }, `Remove resume ${index + 1}`));
    row.append(actions);
    saved.append(row);
  }
  result.append(group("Saved versions", saved));
  return result;
}

async function downloadResume(resume) {
  try {
    const file = documentWrites.get(resume.id) ?? await readDocument(resume.id);
    if (!file) { status("The file is unavailable. Upload this resume again.", "error"); return; }
    const link = element("a");
    link.href = URL.createObjectURL(file);
    link.download = resume.name;
    link.click();
    setTimeout(() => URL.revokeObjectURL(link.href), 1000);
  } catch {
    status("Could not open the stored resume.", "error");
  }
}

async function inspectResume(file) {
  if (busy) return;
  const mediaType = resumeMediaType(file);
  if (!mediaType || !file.size || file.size > MAX_RESUME_BYTES) {
    status(`Choose a PDF, DOCX, or TXT file up to ${Math.floor(MAX_RESUME_BYTES / 1024 / 1024)} MB.`, "error");
    return;
  }
  busy = true;
  updateControls();
  status("Reading resume locally…");
  try {
    importedResume = { file, mediaType, parsed: await parseResume(file) };
    status("Review the resume before adding it.");
  } catch (error) {
    status(error instanceof Error ? error.message : "Could not read this resume.", "error");
  } finally {
    busy = false;
    render();
  }
}

function applyDetails(active, draft) {
  for (const [key, definitions] of [["personal", contactFields.filter(([name]) => name !== "nationality")],
    ["professional", careerFields], ["links", linkFields]]) {
    for (const [fieldName] of definitions) {
      const current = active[key][fieldName];
      const extracted = draft[key]?.[fieldName];
      if ((current == null || current === "") && extracted != null) active[key][fieldName] = extracted;
    }
  }
  addSkills(active, draft.skills ?? []);
  for (const key of ["employment", "education", "languages", "certifications", "projects", "publications", "achievements"]) {
    active[key].push(...(draft[key] ?? []));
  }
  active.links.other.push(...(draft.links?.other ?? []));
}

function stageResume(active, includeDetails) {
  const { file, mediaType, parsed } = importedResume;
  const id = crypto.randomUUID();
  active.resumes.push({ id, name: file.name, label: null, mediaType, sizeBytes: file.size, lastModified: file.lastModified || null });
  active.activeResumeId = id;
  documentWrites.set(id, file.slice(0, file.size, mediaType));
  if (includeDetails) applyDetails(active, parsed.draft);
  importedResume = undefined;
  changed();
  status(includeDetails ? "Resume and extracted details added to the draft. Edit the profile before saving." : "Resume added to the draft. Save the profile to keep it.");
  selectSection(includeDetails ? "contact" : "resumes");
}

async function commit(next, writes, success) {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    applySnapshot(await saveState(validateProfileState(next), { expectedRevision: revision, documentWrites: writes }));
    status(success);
  } catch (error) {
    if (error instanceof ProfileConflictError) status("This profile changed in another extension view. Reload to get the latest version.", "error");
    else status(error instanceof Error ? error.message : "Could not save the profile.", "error");
  } finally {
    busy = false;
    render();
  }
}

ui.form.addEventListener("submit", (event) => {
  event.preventDefault();
  if (busy || !draftState) return;
  if (importedResume) { selectSection("resumes"); status("Add or cancel the resume import before saving.", "error"); return; }
  if (!dirty) return;
  void commit(draftState, [...documentWrites].map(([id, blob]) => ({ id, blob })), "Profile saved.");
});

ui.selector.addEventListener("change", () => {
  if (dirty || importedResume) {
    ui.selector.value = draftState.activeProfileId;
    status("Save or discard the current draft before switching profiles.", "error");
    return;
  }
  void commit({ ...draftState, activeProfileId: ui.selector.value }, [], "Active profile changed.");
});

ui.newProfile.addEventListener("click", () => {
  if (dirty || importedResume) { status("Save or discard the current draft before creating a profile.", "error"); return; }
  const active = createProfile({ name: "New profile" });
  draftState.profiles.push(active);
  draftState.activeProfileId = active.id;
  changed();
  selectSection("contact");
  ui.body.querySelector("input")?.select();
});

ui.remove.addEventListener("click", () => {
  if (draftState.profiles.length < 2 || importedResume) return;
  const active = profile();
  for (const resume of active.resumes) documentWrites.delete(resume.id);
  draftState.profiles = draftState.profiles.filter(({ id }) => id !== active.id);
  draftState.activeProfileId = draftState.profiles[0].id;
  changed();
  render();
  status("Profile marked for removal. Save to apply or discard the change.");
});

ui.discard.addEventListener("click", async () => {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    applySnapshot(await loadState());
    status("Draft discarded.");
  } catch {
    status("Could not reload the saved profile. Your draft is still available.", "error");
  } finally {
    busy = false;
    render();
  }
});

window.addEventListener("beforeunload", (event) => {
  if (dirty || importedResume) {
    event.preventDefault();
    event.returnValue = true;
  }
});

try {
  applySnapshot(await loadState());
  render();
  status();
} catch {
  status("Could not load professional profiles.", "error");
  updateControls();
}
