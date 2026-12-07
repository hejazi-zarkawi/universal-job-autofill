import { extractHistory, labeledLine, parseResumeDate } from "./records.mjs";

const sectionDescriptors = {
  contact: ["contact", "contact information", "personal information", "personal details"],
  summary: ["summary", "professional summary", "professional profile", "profile", "career summary", "career objective",
    "objective", "about me", "overview"],
  skills: ["skills", "technical skills", "core skills", "tech stack", "core competencies", "technologies"],
  employment: ["experience", "professional experience", "employment history", "employment", "work history",
    "work experience", "professional background", "career history", "relevant experience"],
  education: ["education", "education and training", "educational background", "academic background",
    "academic qualifications", "academic history"],
  certifications: ["certifications", "certificates", "licenses and certifications", "credentials"],
  projects: ["projects", "personal projects", "selected projects", "academic projects", "portfolio projects"],
  publications: ["publications", "selected publications", "research publications", "papers"],
  achievements: ["achievements", "honors", "awards", "honors and awards", "awards and achievements"],
  languages: ["languages", "language skills"],
  links: ["links", "professional links", "social profiles", "online profiles"],
  other: ["references", "interests", "hobbies", "volunteering", "volunteer experience", "community involvement",
    "other information", "additional information"],
};
const sectionsByLabel = new Map(Object.entries(sectionDescriptors).flatMap(([key, labels]) =>
  labels.map((label) => [label, key])));

const contactLabels = new Map([
  ["name", "fullName"], ["full name", "fullName"], ["first name", "firstName"], ["given name", "firstName"],
  ["middle name", "middleName"], ["last name", "lastName"], ["family name", "lastName"], ["surname", "lastName"],
  ["preferred name", "preferredName"], ["email", "email"], ["email address", "email"], ["e-mail", "email"],
  ["phone", "phone"], ["telephone", "phone"], ["mobile", "phone"], ["phone number", "phone"],
  ["mobile number", "phone"], ["contact number", "phone"], ["country code", "countryCode"],
  ["calling code", "countryCode"], ["country calling code", "countryCode"], ["dialing code", "countryCode"],
  ["address", "addressLine1"], ["street address", "addressLine1"], ["address line 1", "addressLine1"],
  ["address line 2", "addressLine2"], ["city", "city"], ["state", "state"], ["province", "state"],
  ["region", "state"], ["country", "country"], ["postal code", "postalCode"], ["postcode", "postalCode"],
  ["zip code", "postalCode"], ["zip", "postalCode"],
]);
const professionalLabels = new Map([
  ["current employer", "currentEmployer"], ["current company", "currentEmployer"],
  ["current title", "currentTitle"], ["current job title", "currentTitle"],
  ["employment status", "employmentStatus"], ["total experience", "totalExperienceYears"],
  ["total work experience", "totalExperienceYears"], ["total professional experience", "totalExperienceYears"],
  ["relevant experience", "relevantExperienceYears"],
]);
const portfolioLabels = new Set(["website", "personal website", "portfolio", "personal portfolio", "portfolio website"]);
const emailPattern = /(?<![\w.+-])[\w.+-]+@[\w.-]+\.[a-z]{2,}(?![\w.-])/gi;
const phonePattern = /(?<![\w@])(?:\+?\d[\d(). \u00a0-]{6,}\d)(?![\w@-])/g;
const urlPattern = /(?:https?:\/\/|www\.|(?:linkedin\.com|github\.com)\/)[^\s<>"|]+/gi;
const bulletPattern = /^[-*•▪◦‣]\s*/;
const nameStopWords = /\b(?:resume|résumé|cv|curriculum|vitae|profile|engineer|developer|designer|manager|architect|consultant|analyst|senior|junior|student|director|scientist|specialist|technician|administrator|assistant|technologist|intern)\b/i;

function splitSections(text) {
  const sections = { preamble: [] };
  let section = sections.preamble;
  for (const input of text.split(/\r?\n|\r|\f/)) {
    const line = input.trim().replace(/[ \u00a0]+/g, " ");
    if (!line) continue;
    const [label, rest] = labeledLine(line);
    const key = sectionsByLabel.get(label ?? line.toLowerCase().replace(/\s*:\s*$/, ""));
    const skillCategory = key === "languages" && rest && section === sections.skills;
    if (key && !skillCategory) {
      section = (sections[key] ??= []);
      if (rest) section.push(rest);
    } else {
      section.push(line);
    }
  }
  return sections;
}

function asPhone(text) {
  const value = text.trim();
  const count = (value.match(/\d/g) ?? []).length;
  return /^[+\d(). -]+$/.test(value) && count >= 9 && count <= 15 &&
    !/^(?:19|20)\d{2}[-.]\d{1,2}[-.]\d{1,2}/.test(value) ? value : null;
}

function possibleName(text) {
  if (text.length > 70 || nameStopWords.test(text)) return false;
  return /^(?:[\p{L}\p{M}][\p{L}\p{M}’'.-]+\s+){1,4}[\p{L}\p{M}][\p{L}\p{M}’'.-]+$/u.test(text);
}

function distinctCandidates(candidates) {
  const normalized = new Map();
  for (const item of candidates) {
    const key = item.value.toLowerCase().replace(/\s+/g, " ");
    if (!normalized.has(key)) normalized.set(key, item);
  }
  return [...normalized.values()];
}

function matchCandidates(lines, regex, transform = (text) => text) {
  return lines.flatMap((line) => [...line.matchAll(regex)].flatMap((match) => {
    const value = transform(match[0]);
    return value ? [{ value, line }] : [];
  }));
}

function safeResumeUrl(text) {
  let raw = text.trim().replace(/[.,;!?)\]}]+$/, "");
  if (!/^https?:\/\//i.test(raw)) raw = "https://" + raw;
  try {
    const url = new URL(raw);
    if (!["http:", "https:"].includes(url.protocol) || url.username || url.password || !url.hostname.includes(".")) {
      return null;
    }
    return url;
  } catch {
    return null;
  }
}

function hostMatches(host, suffix) {
  return host === suffix || host.endsWith("." + suffix);
}

function captureContact(sections, put, review) {
  const lines = [...sections.preamble, ...(sections.contact ?? [])];
  const explicit = new Map();
  let labeledName = false;
  for (const line of lines) {
    const [label, value] = labeledLine(line);
    const key = contactLabels.get(label);
    if (!key) continue;
    let candidate = value;
    if (key === "email") candidate = [...value.matchAll(emailPattern)][0]?.[0];
    else if (key === "phone") candidate = asPhone(value);
    else if (key === "countryCode") candidate = /^\+\d{1,3}$/.test(value) ? value : null;
    if (!candidate) {
      review.add("Check the labeled contact details in the resume. One or more values could not be read.");
      continue;
    }
    if (["fullName", "firstName", "lastName", "middleName"].includes(key)) labeledName = true;
    explicit.set(key, [...(explicit.get(key) ?? []), { value: candidate, line }]);
  }
  for (const [key, candidates] of explicit) {
    const matches = distinctCandidates(candidates);
    if (matches.length === 1) put("personal", key, matches[0].value, matches[0].line, "high");
    else review.add("Multiple labeled contact values were found. Review the contact section.");
  }
  for (const [key, pattern, transform] of [
    ["email", emailPattern, undefined],
    ["phone", phonePattern, asPhone],
  ]) {
    if (explicit.has(key)) continue;
    const matches = distinctCandidates(matchCandidates(lines, pattern, transform));
    if (matches.length === 1) put("personal", key, matches[0].value, matches[0].line, "high");
    else if (matches.length > 1) review.add("Multiple " + key + " values were found. Choose the one to use.");
  }
  if (!labeledName && sections.preamble[0] && possibleName(sections.preamble[0])) {
    put("personal", "fullName", sections.preamble[0], sections.preamble[0], "review");
    review.add("Check the extracted full name and enter any missing name components.");
  }
}

function captureLinks(sections, put, review) {
  const lines = [...sections.preamble, ...(sections.contact ?? []), ...(sections.links ?? [])];
  const byKind = new Map();
  const other = [];
  const seenUrls = new Set();
  for (const line of lines) {
    const [label] = labeledLine(line);
    for (const match of line.matchAll(urlPattern)) {
      const url = safeResumeUrl(match[0]);
      if (!url || seenUrls.has(url.href)) continue;
      seenUrls.add(url.href);
      let key;
      if (hostMatches(url.hostname, "linkedin.com")) key = "linkedin";
      else if (hostMatches(url.hostname, "github.com")) key = "github";
      else if (portfolioLabels.has(label)) key = "portfolio";
      if (key) {
        byKind.set(key, [...(byKind.get(key) ?? []), { value: url.href, line }]);
      } else if (other.length < 100) {
        other.push({ id: crypto.randomUUID(), label: label || url.hostname, url: url.href });
      }
    }
  }
  for (const [key, matches] of byKind) {
    if (matches.length === 1) put("links", key, matches[0].value, matches[0].line, "high");
    else review.add("Multiple " + key + " links were found. Choose the one to use.");
  }
  if (other.length) put("links", "other", other, "Links listed in the contact or links section.", "review");
}

function captureProfessional(sections, put, review) {
  if (sections.summary?.length) {
    const text = sections.summary.join("\n");
    put("professional", "summary", text, text, "high");
  }
  for (const line of [...sections.preamble, ...(sections.summary ?? []), ...(sections.employment ?? [])]) {
    const [label, value] = labeledLine(line);
    const key = professionalLabels.get(label);
    if (!key) continue;
    if (key.endsWith("Years")) {
      const years = /^(\d{1,2}(?:\.\d+)?)\s*(?:years?|yrs?)$/i.exec(value);
      if (years) put("professional", key, Number(years[1]), line, "high");
      else review.add("Check the stated experience duration. Enter it in years.");
    } else {
      put("professional", key, value, line, "high");
    }
  }
}

function captureSkills(lines) {
  const entries = [];
  const seen = new Set();
  for (const line of lines) {
    const clean = line.replace(bulletPattern, "");
    const [category, content] = labeledLine(clean);
    for (const value of (content ?? clean).split(/[,;|•\t]+/)) {
      if (entries.length >= 500) return entries;
      const label = value.trim().replace(/\.$/, "");
      const normalized = label.normalize("NFKC").toLowerCase();
      if (!label || label.length > 80 || label.split(/\s+/).length > 10 || seen.has(normalized)) continue;
      seen.add(normalized);
      entries.push({ entry: { id: crypto.randomUUID(), label, ...(category ? { category } : {}) }, line });
    }
  }
  return entries;
}

function captureNamedRecords(key, lines) {
  const output = [];
  for (const input of lines) {
    if (output.length >= 100) break;
    const line = input.replace(bulletPattern, "");
    const [first, ...parts] = line.split(/\s*\|\s*/);
    if (!first || first.length > 160) continue;
    const primary = key === "publications" || key === "achievements" ? "title" : "name";
    const record = { id: crypto.randomUUID(), [primary]: first };
    const url = parts.map((part) => /^https?:\/\//i.test(part) && safeResumeUrl(part)).find(Boolean);
    const date = parts.map(parseResumeDate).find(Boolean);
    const details = parts.filter((part) => !/^https?:/i.test(part) && !parseResumeDate(part));
    const description = details.join(" | ");
    if (key === "certifications") {
      if (description) record.issuer = description;
      if (date) record.date = date;
      if (url) record.url = url.href;
    } else if (key === "languages") {
      if (description) record.proficiency = description;
    } else {
      if (description) record.description = description;
      if (key !== "projects" && date) record.date = date;
      if (key !== "achievements" && url) record.url = url.href;
    }
    output.push({ record, line });
  }
  return output;
}

export function extractProfile(text, source, notices = []) {
  const draft = {};
  const provenance = {};
  const review = new Set(notices);
  if (!text.trim()) {
    review.add(source === "PDF"
      ? "No selectable text was found. This PDF may be scanned. You can keep the original file and enter your profile manually."
      : "No text was found. You can keep the original file and enter your profile manually.");
    return { draft, review: [...review], provenance };
  }
  const sections = splitSections(text);
  const mark = (path, evidence, confidence) => {
    provenance[path] = { source, evidence: evidence.slice(0, 240), confidence };
  };
  const put = (section, key, value, evidence, confidence) => {
    draft[section] ??= {};
    if (draft[section][key] !== undefined && draft[section][key] !== value) {
      delete draft[section][key];
      mark(section + "." + key, evidence, "review");
      review.add("Conflicting " + section + " values were found. Check the source resume.");
    } else if (provenance[section + "." + key]?.confidence !== "review") {
      draft[section][key] = value;
      mark(section + "." + key, evidence, confidence);
    }
  };
  captureContact(sections, put, review);
  captureLinks(sections, put, review);
  captureProfessional(sections, put, review);
  for (const key of ["employment", "education"]) {
    const history = extractHistory(key, sections[key] ?? []);
    if (history.rows.length) {
      draft[key] = history.rows.map(({ row }) => row);
      for (const [index, { evidence }] of history.rows.entries()) {
        for (const [field, detail] of Object.entries(evidence)) {
          mark(key + "." + index + "." + field, detail.evidence, detail.confidence);
        }
      }
    }
    if (history.skipped) review.add("Check the " + key + " section for dates or records that could not be read.");
  }
  const skills = captureSkills(sections.skills ?? []);
  if (skills.length) {
    draft.skills = skills.map(({ entry }) => entry);
    for (const [index, { entry, line }] of skills.entries()) {
      mark("skills." + index + ".label", line, "high");
      if (entry.category) mark("skills." + index + ".category", line, "high");
    }
  }
  if (skills.length === 500) review.add("Review any skills beyond the 500-skill extraction limit.");
  for (const key of ["certifications", "projects", "publications", "achievements", "languages"]) {
    const entries = captureNamedRecords(key, sections[key] ?? []);
    if (!entries.length) continue;
    draft[key] = entries.map(({ record }) => record);
    for (const [index, { record, line }] of entries.entries()) {
      for (const field of Object.keys(record).filter((name) => name !== "id")) {
        mark(key + "." + index + "." + field, line, "review");
      }
    }
  }
  if (!draft.personal?.email) review.add("Add or confirm your email address.");
  if (source === "PDF") review.add("Check extracted text order and dates when the PDF uses columns, tables or decorative fonts.");
  return { draft, review: ["Review the extracted fields before saving.", ...review], provenance };
}
