const fields = [
  ["personal.firstName", "First name", "first name|given name|given names|legal first name|forename", "given-name"],
  ["personal.middleName", "Middle name", "middle name|additional name", "additional-name"],
  ["personal.lastName", "Last name", "last name|family name|surname|legal last name", "family-name"],
  ["personal.fullName", "Full name", "name|full name|your name|legal name|applicant name", "name"],
  ["personal.preferredName", "Preferred name", "preferred name|preferred first name|nickname", "nickname"],
  ["personal.email", "Email", "email|email address|personal email|e mail|e mail address", "email"],
  ["personal.phone", "Phone number", "phone|phone number|mobile|mobile number|mobile phone|telephone|telephone number|contact number", "tel|tel-national"],
  ["personal.countryCode", "Phone country code", "country code|phone country code|dialing code|dial code|international dialing code", "tel-country-code"],
  ["personal.addressLine1", "Address line 1", "address|street|street address|address line 1|address 1|mailing address", "street-address|address-line1"],
  ["personal.addressLine2", "Address line 2", "address line 2|address 2|apartment|apt suite|apartment suite|apartment or suite", "address-line2"],
  ["personal.city", "City", "city|town|city town|city or town|current city", "address-level2"],
  ["personal.state", "State or province", "state|region|province|state province|state or province|state province region", "address-level1"],
  ["personal.country", "Country of residence", "country|country of residence|current country|country region", "country|country-name"],
  ["personal.postalCode", "Postal code", "postal code|zip code|zip|post code|postcode|zip postal code|pin code|pincode", "postal-code"],
  ["personal.nationality", "Nationality", "nationality|citizenship|country of citizenship"],
  ["professional.currentEmployer", "Current employer", "current employer|current company|most recent employer|organization|current organization"],
  ["professional.currentTitle", "Current job title", "current job title|current title|current designation|current position|current role|most recent job title"],
  ["professional.employmentStatus", "Employment status", "employment status|current employment status"],
  ["professional.summary", "Professional summary", "professional summary|career summary|professional bio|professional profile"],
  ["professional.totalExperienceYears", "Total experience", "total professional experience|total work experience|total experience|overall experience|professional experience|total years of experience|years of professional experience|years of work experience|total experience in years"],
  ["professional.relevantExperienceYears", "Relevant experience", "relevant experience|years of relevant experience|relevant experience in years"],
  ["links.linkedin", "LinkedIn", "linkedin|linkedin url|linkedin profile|linkedin profile url|linkedin url optional"],
  ["links.github", "GitHub", "github|github url|github profile|github profile url"],
  ["links.portfolio", "Portfolio", "portfolio|portfolio url|personal website|website|personal website url|website url|portfolio website|website portfolio"],
  ["preferences.willingToRelocate", "Relocation", "willing to relocate|are you willing to relocate|are you open to relocation|willingness to relocate"],
  ["preferences.noticePeriod", "Notice period", "notice period|current notice period|required notice period"],
  ["preferences.availability", "Availability", "availability|earliest start date|available start date|available from|when can you start"],
  ["preferences.currentCompensation", "Current compensation", "current compensation|current salary|current ctc|current annual salary"],
  ["preferences.expectedCompensation", "Expected compensation", "expected compensation|expected salary|salary expectations|salary expectation|desired salary|compensation expectations|expected ctc|expected annual salary"],
  ["preferences.preferredTitles", "Preferred job titles", "preferred job title|preferred job titles|desired job title"],
  ["preferences.preferredLocations", "Preferred locations", "preferred job location|preferred job locations|preferred work location|preferred location|preferred locations"],
  ["preferences.workplaceTypes", "Work arrangement", "workplace preference|preferred workplace type|preferred work arrangement|work arrangement preference"],
  ["preferences.employmentTypes", "Employment type preference", "preferred employment type|employment type preference|desired employment type"],
  ["preferences.disclosures.race", "Race", "race|please select your race"],
  ["preferences.disclosures.ethnicity", "Ethnicity", "ethnicity|please select your ethnicity"],
  ["preferences.disclosures.disabilityStatus", "Disability status", "disability status|please select your disability status"],
  ["preferences.disclosures.veteranStatus", "Veteran status", "veteran status|please select your veteran status"],
  ["preferences.disclosures.gender", "Gender", "gender|gender identity|please select your gender"],
];

const groupFields = {
  employment: [
    ["company", "Employer", "company|employer|company name|employer name|organization|organisation|name of employer|name of company"],
    ["title", "Job title", "job title|title|position|designation|role|position title"],
    ["location", "Employment location", "location|job location|work location"],
    ["responsibilities", "Responsibilities", "responsibilities|job responsibilities|job description|role description|description|duties"],
    ["achievements", "Achievements", "achievements|accomplishments"],
    ["startDate", "Employment start date", "start date|from date|from"],
    ["endDate", "Employment end date", "end date|to date|to"],
    ["startDate.month", "Employment start month", "start month|from month"],
    ["startDate.year", "Employment start year", "start year|from year"],
    ["endDate.month", "Employment end month", "end month|to month"],
    ["endDate.year", "Employment end year", "end year|to year"],
    ["ongoing", "Current role", "current role|i currently work here|currently working here|present"],
  ],
  education: [
    ["institution", "Educational institution", "institution|school|university|university name|college|college name|school name|school university|school or university|educational institution"],
    ["degree", "Degree", "degree|qualification|highest qualification|degree type|level of education"],
    ["specialization", "Specialization", "specialization|specialisation|major|field of study|discipline|course of study"],
    ["startDate", "Education start date", "start date|from date|from"],
    ["endDate", "Education end date", "end date|to date|to"],
    ["graduationDate", "Graduation date", "graduation date|graduation|date graduated"],
    ["graduationDate.year", "Graduation year", "graduation year|year graduated|year of graduation"],
    ["graduationDate.month", "Graduation month", "graduation month|month graduated"],
    ["startDate.month", "Education start month", "start month|from month"],
    ["startDate.year", "Education start year", "start year|from year"],
    ["endDate.month", "Education end month", "end month|to month"],
    ["endDate.year", "Education end year", "end year|to year"],
    ["grade.value", "Grade", "grade|gpa|cgpa|grade point average"],
    ["ongoing", "Current education", "currently studying|currently enrolled|ongoing"],
  ],
  languages: [
    ["name", "Language", "language|language name"],
    ["proficiency", "Language proficiency", "proficiency|proficiency level|fluency|language proficiency"],
  ],
  certifications: [
    ["name", "Certification", "certification|certification name|certificate name|certification title"],
    ["issuer", "Issuer", "issuer|issued by|issuing organisation|issuing organization|certification issuer"],
    ["credentialId", "Credential ID", "credential id|certification id|license number|certificate number"],
    ["date", "Issue date", "issue date|issued date|date issued|date acquired"],
    ["expirationDate", "Expiration date", "expiration date|expiry date|valid until"],
    ["url", "Credential URL", "credential url|certificate url|certification url"],
  ],
};

const specialNames = new Map([
  ["resume", ["Resume", "resume|cv|resume cv|resume or cv|curriculum vitae|resume file|upload resume|upload your resume|upload cv|attach resume|attach your resume"]],
  ["cover-letter", ["Cover letter", "cover letter|cover letter file|upload cover letter|upload your cover letter|attach cover letter"]],
]);

const securityBlock = /\b(?:accept|acceptance|agree|agreement|attest|attestation|certify|certification of accuracy|declare|declaration|consent|acknowledg(?:e|ement|ment)|signature|sign here|signed by|privacy (?:policy|notice)|data (?:protection notice|processing)|terms (?:of (?:service|use)|and conditions)|background (?:check|screening)|gdpr|ccpa|under penalty of perjury|i authori[sz]e|give (?:my )?permission|confirm (?:that )?(?:.+ )?(?:accurate|truthful|complete|correct|read))\b/i;
const positiveAuth = /^(?:are you (?:legally )?(?:authorized|authorised|eligible|permitted) to work|do you (?:currently )?have (?:the )?(?:right|authorization|authorisation) to work|(?:legal )?(?:work authorization|work authorisation|right to work)) in (?:the )?(.+)$/;
const positiveSponsorship = /^(?:do you (?:now |currently )?(?:require|need) (?:a |an )?(?:visa sponsorship|sponsorship)|will you (?:now or in the future )?require (?:visa sponsorship|sponsorship)|visa sponsorship required|visa sponsorship) (?:to work )?in (?:the )?(.+)$/;
const specialEligibility = /\b(?:visa|sponsor(?:ship)?|authori[sz](?:ed|ation) to work|right to work|(?:eligible|permitted) to work|work authori[sz]ation|immigration status|work permit)\b/i;
const sensitivePrompt = /\b(?:race|racial|ethnicity|ethnic|nationality|citizenship|disability|disabled|veteran|gender|sex)\b/;
const specificExperience = /\b(?:experience (?:with|using|in (?!years?\b))|(?:years?|months?) (?:using|working with)|(?:Java|React|Python|JavaScript|SQL|Kubernetes|AWS|Azure|Docker) (?:experience|skills?)|(?:technology|framework|programming language) (?:experience|skills?))\b/i;
const securityChallenge = /\b(?:captcha|recaptcha|hcaptcha|turnstile|human (?:check|verification)|verification challenge|antibot|anti bot|bot (?:check|verification)|not a robot|robot (?:check|verification)|honeypot|honey pot|spam trap)\b/;
const sensitive = new Set(["personal.nationality", "preferences.workAuthorization", "preferences.requiresSponsorship",
  ...fields.map(([key]) => key).filter((key) => key.startsWith("preferences.disclosures."))]);
const registered = new Set([...fields.map(([key]) => key), "preferences.workAuthorization", "preferences.requiresSponsorship",
  "preferences.workAuthorizationCountry", "preferences.sponsorshipCountry"]);
const signalWeights = { label: 0.94, autocomplete: 0.97, adapter: 0.90, name: 0.81, id: 0.79, placeholder: 0.73, description: 0.59 };
const genericPrefixes = /^(?:(?:job application|application form|application|candidate|applicant|personal information|personal info|personal details|person|profile|contact|job|job application form|fields?)(?: \d+)? )+/;
const groupPrefixes = /^(?:(?:employment history|work experience|employment|education history|education|language|languages|certification|certifications)(?: \d+)? )+/;

export function normalizeLabel(value) {
  return String(value ?? "")
    .normalize("NFKD").replace(/\p{Mark}/gu, "")
    .replace(/([A-Z])([A-Z][a-z])/g, "$1 $2").replace(/([a-z0-9])([A-Z])/g, "$1 $2")
    .toLowerCase().replace(/[^\p{Letter}\p{Number}]+/gu, " ").trim()
    .replace(/\bgit hub\b/g, "github").replace(/\blinked in\b/g, "linkedin");
}

function baseLabel(value) {
  return normalizeLabel(value).replace(/(?: required| optional| mandatory| max \d+ characters)+$/, "");
}

function normalizedSignal(text, source, group) {
  const normalized = baseLabel(text);
  if (!["id", "name", "adapter"].includes(source)) return normalized;
  const stripped = normalized.replace(/^form field /, "").replace(genericPrefixes, "");
  return group ? stripped.replace(groupPrefixes, "") : stripped;
}

function directLabel(field) {
  return field.signals.find(({ source }) => source === "label")?.text ?? "";
}

function compensationSignals(normalized) {
  return normalized
    .replace(/ (?:[a-z]{3} )?(?:per (?:year|month|hour|annum|week)|annually|yearly|monthly|hourly|weekly)$/, "")
    .replace(/ (?:in )?(?:usd|inr|eur|gbp|cad|aud|jpy|sgd)$/, "");
}

function matchDef(definition, normalized, source) {
  const [key, , aliasList, autocomplete] = definition;
  if (source === "autocomplete") {
    return Boolean(autocomplete?.split("|").some((alias) => {
      const key = normalizeLabel(alias);
      return normalized === key || (/^(?:section |billing |shipping |home |work |mobile )/.test(normalized) &&
        normalized.endsWith(" " + key));
    }));
  }
  const candidate = ["preferences.currentCompensation", "preferences.expectedCompensation"].includes(key) ?
    compensationSignals(normalized) : normalized;
  return aliasList.split("|").some((alias) => normalizeLabel(alias) === candidate);
}

function resolveCountry(country) {
  const value = baseLabel(country);
  const alternatives = [
    ["us", ["us", "usa", "u s", "u s a", "united states", "united states of america"]],
    ["gb", ["gb", "uk", "u k", "united kingdom", "great britain"]],
    ["in", ["in", "india"]], ["ca", ["ca", "canada"]], ["au", ["au", "australia"]],
    ["de", ["de", "germany"]], ["fr", ["fr", "france"]], ["sg", ["sg", "singapore"]],
    ["ie", ["ie", "ireland"]], ["nz", ["nz", "new zealand"]], ["nl", ["nl", "netherlands"]],
  ];
  return alternatives.find(([, variants]) => variants.includes(value.replace(/^the /, "")))?.[0] ?? "";
}

function permissionMatch(label) {
  for (const [pattern, profileKey, jurisdictionKey, displayLabel] of [
    [positiveAuth, "preferences.workAuthorization", "preferences.workAuthorizationCountry", "Work authorization"],
    [positiveSponsorship, "preferences.requiresSponsorship", "preferences.sponsorshipCountry", "Sponsorship"],
  ]) {
    const match = pattern.exec(label);
    const jurisdiction = match && resolveCountry(match[1]);
    if (jurisdiction) {
      return { profileKey, displayLabel, confidence: 0.98, reasons: ["explicit-eligibility-question"],
        jurisdiction, requires: [jurisdictionKey] };
    }
  }
  return null;
}

export function classifyField(field) {
  const labelText = directLabel(field);
  const label = baseLabel(labelText);
  if (field.signals.some(({ text }) => securityChallenge.test(normalizeLabel(text)))) {
    return { profileKey: null, displayLabel: "Verification challenge", confidence: 0,
      reasons: ["security-challenge"], blocked: true };
  }
  if (field.signals.some(({ text }) => securityBlock.test(normalizeLabel(text)))) {
    return { profileKey: null, displayLabel: "Declaration or consent", confidence: 0, reasons: ["protected-control"], blocked: true };
  }

  const permission = permissionMatch(label);
  if (permission || field.signals.some(({ text }) => specialEligibility.test(normalizeLabel(text)))) {
    return permission ?? {
      profileKey: null, displayLabel: "Work eligibility question", confidence: 0,
      reasons: ["eligibility-needs-exact-wording-and-country"], blocked: true,
    };
  }

  if (field.widget === "file") {
    for (const [attachment, [displayLabel, aliases]] of specialNames) {
      if ((label && aliases.split("|").includes(label)) ||
          field.signals.some(({ source, text }) => source === "adapter" && aliases.split("|").includes(baseLabel(text)))) {
        return { profileKey: null, displayLabel, confidence: 0.98, reasons: ["identified-attachment"], attachment };
      }
    }
    return { profileKey: null, displayLabel: "File upload", confidence: 0, reasons: ["unspecified-upload"] };
  }

  const scoped = field.group && groupFields[field.group.type];
  const groupDefinitions = (scoped ?? []).map(([property, ...definition]) =>
    [field.group.type + "." + field.group.index + "." + property, ...definition]);
  const candidates = new Map();
  const hasSpecificExperience = field.signals.some(({ text }) => specificExperience.test(normalizeLabel(text)));

  for (const { source, text } of field.signals) {
    const signal = normalizedSignal(text, source, field.group);
    for (const definition of [...groupDefinitions, ...fields]) {
      const [profileKey, displayLabel] = definition;
      const fromGroup = groupDefinitions.includes(definition);
      if (scoped && !fromGroup && ["personal.fullName", "personal.country", "personal.city", "personal.state",
        "professional.currentEmployer", "professional.currentTitle"].includes(profileKey)) continue;
      if (sensitive.has(profileKey) && source !== "label") continue;
      if (hasSpecificExperience && /^professional\.(?:total|relevant)ExperienceYears$/.test(profileKey)) continue;
      if (!matchDef(definition, signal, source)) continue;
      const previous = candidates.get(profileKey) ?? { profileKey, displayLabel, seen: new Set(), confidence: 0 };
      previous.seen.add(source);
      previous.confidence = Math.max(previous.confidence, signalWeights[source] ?? 0);
      candidates.set(profileKey, previous);
    }
  }

  const ranked = [...candidates.values()].map(({ seen, ...data }) => ({
    ...data,
    confidence: Math.min(0.99, data.confidence + 0.045 * (seen.size - 1)),
    reasons: [...seen].sort().map((source) => "matched-" + source),
  })).sort((left, right) => right.confidence - left.confidence || left.profileKey.localeCompare(right.profileKey));

  const [best, runnerUp] = ranked;
  if (!best || best.confidence < 0.85 || (runnerUp && best.confidence - runnerUp.confidence < 0.075)) {
    if (!best && sensitivePrompt.test(label)) {
      return { profileKey: null, displayLabel: "Sensitive disclosure", confidence: 0,
        reasons: ["disclosure-needs-exact-wording"], blocked: true };
    }
    return { profileKey: null, confidence: best?.confidence ?? 0,
      reasons: [runnerUp ? "competing-matches" : "unmapped-field"],
      answerable: Boolean(!best && labelText &&
        (!hasSpecificExperience || specificExperience.test(label)) &&
        (field.widget === "textarea" || labelText.includes("?"))) };
  }
  return { ...best, confidence: Number(best.confidence.toFixed(3)) };
}

function partsFor(key) {
  if (typeof key !== "string") return null;
  if (registered.has(key)) return key.split(".");
  const [type, index, ...property] = key.split(".");
  if (!Object.hasOwn(groupFields, type) || !/^(?:[0-9]|[1-4][0-9])$/.test(index ?? "")) return null;
  if (!groupFields[type].some(([name]) => name === property.join("."))) return null;
  return [type, Number(index), ...property];
}

export function readProfileValue(profile, profileKey) {
  const parts = partsFor(profileKey);
  if (!parts) return undefined;
  let value = profile;
  for (const part of parts) {
    if (value == null || !Object.hasOwn(value, part)) return undefined;
    value = value[part];
  }
  return value;
}

export function projectProfile(profile, fieldRows = [], repeatGroups = []) {
  const result = {};
  const included = new Set();
  const expanded = [...fieldRows];
  for (const group of repeatGroups) {
    if (!group.canAdd || !Object.hasOwn(groupFields, group.type)) continue;
    const total = Array.isArray(profile?.[group.type]) ? profile[group.type].length : group.rows;
    for (let index = group.rows; index < Math.min(total, group.rows + 5, 50); index++) {
      for (const field of group.template) {
        const parts = partsFor(field.profileKey);
        if (parts?.[0] !== group.type) continue;
        expanded.push({ profileKey: [parts[0], index, ...parts.slice(2)].join(".") });
      }
    }
  }
  for (const field of expanded) {
    if (field.status === "blocked" || !field.profileKey) continue;
    for (const key of [field.profileKey, ...(field.requires ?? [])]) {
      if (included.has(key)) continue;
      included.add(key);
      const value = readProfileValue(profile, key);
      if (value == null || value === "" || (Array.isArray(value) && !value.length)) continue;
      const parts = partsFor(key);
      let target = result;
      for (let index = 0; index < parts.length - 1; index++) {
        const part = parts[index];
        target[part] ??= typeof parts[index + 1] === "number" ? [] : {};
        target = target[part];
      }
      target[parts.at(-1)] = structuredClone(value);
    }
  }
  return result;
}

function formatCompensation(value, field) {
  if (!Number.isFinite(value?.amount) || !value.currency || !value.period) return undefined;
  const text = directLabel(field);
  const requestedCurrency = text.match(/\b(?:USD|INR|EUR|GBP|CAD|AUD|JPY|SGD)\b/i)?.[0]?.toUpperCase();
  const requestedPeriod = normalizeLabel(text).match(/\b(?:per (year|month|hour|annum|week)|(annual(?:ly)?|yearly|monthly|hourly|weekly))\b/);
  const periods = { year: "year", annual: "year", annually: "year", yearly: "year", annum: "year",
    month: "month", monthly: "month", hour: "hour", hourly: "hour", week: "week", weekly: "week" };
  const currentPeriod = periods[normalizeLabel(value.period).replace(/^per /, "")];
  if (requestedCurrency && requestedCurrency !== value.currency.toUpperCase()) return undefined;
  if (requestedPeriod && periods[requestedPeriod[1] ?? requestedPeriod[2]] !== currentPeriod) return undefined;
  if (field.element.type === "number") return requestedCurrency && requestedPeriod ? value.amount : undefined;
  return String(value.amount) + " " + value.currency + " / " + value.period;
}

export function valueForField(field, match, profile) {
  const value = readProfileValue(profile, match.profileKey);
  if (value == null || value === "") return undefined;
  if (match.jurisdiction && resolveCountry(readProfileValue(profile, match.requires[0])) !== match.jurisdiction) return undefined;

  if (["preferences.expectedCompensation", "preferences.currentCompensation"].includes(match.profileKey)) {
    return formatCompensation(value, field);
  }
  if (Array.isArray(value)) {
    if (field.widget === "multi-select") return value.length ? value : undefined;
    if (["select", "radio", "combobox"].includes(field.widget)) return value.length === 1 ? value[0] : undefined;
    return value.length ? value.join(", ") : undefined;
  }
  if (match.profileKey === "preferences.workAuthorization" && ["checkbox", "radio"].includes(field.widget)) {
    const answer = normalizeLabel(value);
    return ["yes", "no"].includes(answer) ? (field.widget === "checkbox" ? answer === "yes" : answer) : undefined;
  }
  return value;
}
