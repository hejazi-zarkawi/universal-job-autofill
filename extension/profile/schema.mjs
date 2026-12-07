export const PROFILE_SCHEMA_VERSION = 1;
export const RESUME_MEDIA_TYPES = Object.freeze([
  "application/pdf",
  "application/vnd.openxmlformats-officedocument.wordprocessingml.document",
  "text/plain",
]);

function invalid(path, reason) {
  throw new TypeError(path + " " + reason);
}

function readRecord(value, path, fields) {
  if (value === null || typeof value !== "object" ||
      ![Object.prototype, null].includes(Object.getPrototypeOf(value))) {
    invalid(path, "must be an object.");
  }
  if (Object.keys(value).some((key) => !Object.hasOwn(fields, key))) {
    invalid(path, "contains unsupported fields.");
  }
  return Object.fromEntries(Object.entries(fields).map(([key, read]) => [
    key,
    read(Object.hasOwn(value, key) ? value[key] : undefined, path + "." + key),
  ]));
}

function requiredText(value, path) {
  if (typeof value !== "string" || value.trim() === "") invalid(path, "must be nonempty text.");
  return value;
}

function optionalText(value, path) {
  if (value == null || (typeof value === "string" && value.trim() === "")) return null;
  return requiredText(value, path);
}

function nonnegativeNumber(value, path) {
  if (!Number.isFinite(value) || value < 0) invalid(path, "must be a nonnegative number.");
  return value;
}

function nonnegativeInteger(value, path) {
  if (!Number.isSafeInteger(value) || value < 0) invalid(path, "must be a nonnegative integer.");
  return value;
}

function boolean(value, path) {
  if (typeof value !== "boolean") invalid(path, "must be true or false.");
  return value;
}

function nullable(read) {
  return (value, path) => value == null ? null : read(value, path);
}

function listOf(read) {
  return (items = [], path) => {
    if (!Array.isArray(items)) invalid(path, "must be an array.");
    return Array.from(items, (item, index) => read(item, path + "[" + index + "]"));
  };
}

function ensureUniqueIds(records, path) {
  if (new Set(records.map(({ id }) => id)).size !== records.length) {
    invalid(path, "must have unique IDs.");
  }
  return records;
}

function recordsWithIds(fields) {
  const shape = { id: requiredText, ...fields };
  const read = listOf((record, path) => readRecord(record, path, shape));
  return (records, path) => ensureUniqueIds(read(records, path), path);
}

function textFields(names) {
  return Object.fromEntries(names.map((name) => [name, optionalText]));
}

function enumOf(choices) {
  return (value, path) => {
    if (!choices.includes(value)) invalid(path, "has an unsupported value.");
    return value;
  };
}

function webUrl(value, path) {
  const text = requiredText(value, path);
  let parsed;
  try {
    parsed = new URL(text);
  } catch {
    invalid(path, "must be an absolute HTTP or HTTPS URL.");
  }
  if (!["https:", "http:"].includes(parsed.protocol) || parsed.username || parsed.password) {
    invalid(path, "must be an HTTP or HTTPS URL without embedded credentials.");
  }
  return text;
}

function optionalUrl(value, path) {
  const text = optionalText(value, path);
  return text === null ? null : webUrl(text, path);
}

function datePart(value, path, max) {
  if (!Number.isInteger(value) || value < 1 || value > max) invalid(path, "is out of range.");
  return value;
}

function readDate(value, path) {
  const { year, month, day } = readRecord(value, path, {
    year: (part, at) => datePart(part, at, 9999),
    month: nullable((part, at) => datePart(part, at, 12)),
    day: nullable((part, at) => datePart(part, at, 31)),
  });
  if (day !== null) {
    if (month === null) invalid(path, "must include a month if it includes a day.");
    const leap = year % 4 === 0 && (year % 100 !== 0 || year % 400 === 0);
    const daysInMonth = [31, leap ? 29 : 28, 31, 30, 31, 30, 31, 31, 30, 31, 30, 31];
    datePart(day, path + ".day", daysInMonth[month - 1]);
  }
  return { year, ...(month === null ? {} : { month }), ...(day === null ? {} : { day }) };
}

const date = nullable(readDate);
const optionalNumber = nullable(nonnegativeNumber);
const optionalBoolean = nullable(boolean);
const textList = listOf(requiredText);

function readCompensation(value, path) {
  return readRecord(value, path, {
    amount: nonnegativeNumber,
    currency: requiredText,
    period: requiredText,
  });
}

function readGrade(value, path) {
  return readRecord(value, path, {
    value: (grade, at) => typeof grade === "number" ? nonnegativeNumber(grade, at) : requiredText(grade, at),
    scale: optionalNumber,
  });
}

const personalFields = textFields([
  "firstName", "middleName", "lastName", "fullName", "preferredName", "email", "phone", "countryCode",
  "addressLine1", "addressLine2", "city", "state", "country", "postalCode", "nationality",
]);
const professionalFields = {
  ...textFields(["summary", "currentEmployer", "currentTitle", "employmentStatus"]),
  totalExperienceYears: optionalNumber,
  relevantExperienceYears: optionalNumber,
};
const linkFields = {
  linkedin: optionalUrl,
  github: optionalUrl,
  portfolio: optionalUrl,
  other: recordsWithIds({ label: requiredText, url: webUrl }),
};
const disclosureFields = textFields(["race", "ethnicity", "disabilityStatus", "veteranStatus", "gender"]);
const preferenceFields = {
  // Authorization text and its jurisdiction are supplied by the user.
  ...textFields(["noticePeriod", "availability", "workAuthorization", "workAuthorizationCountry", "sponsorshipCountry"]),
  preferredTitles: textList,
  preferredLocations: textList,
  workplaceTypes: listOf(enumOf(["remote", "hybrid", "onsite"])),
  willingToRelocate: optionalBoolean,
  currentCompensation: nullable(readCompensation),
  expectedCompensation: nullable(readCompensation),
  employmentTypes: textList,
  requiresSponsorship: optionalBoolean,
  disclosures: (value = {}, path) => readRecord(value, path, disclosureFields),
};

const profileFields = {
  id: requiredText,
  name: requiredText,
  personal: (value = {}, path) => readRecord(value, path, personalFields),
  professional: (value = {}, path) => readRecord(value, path, professionalFields),
  employment: recordsWithIds({
    ...textFields(["company", "title", "location", "responsibilities", "achievements"]),
    startDate: date,
    endDate: date,
    ongoing: optionalBoolean,
  }),
  education: recordsWithIds({
    ...textFields(["institution", "degree", "specialization"]),
    startDate: date,
    endDate: date,
    graduationDate: date,
    ongoing: optionalBoolean,
    grade: nullable(readGrade),
  }),
  skills: recordsWithIds({ label: requiredText, category: optionalText }),
  languages: recordsWithIds({ name: requiredText, proficiency: optionalText }),
  certifications: recordsWithIds({
    name: requiredText,
    ...textFields(["issuer", "credentialId"]),
    date,
    expirationDate: date,
    url: optionalUrl,
  }),
  projects: recordsWithIds({
    name: requiredText,
    ...textFields(["description", "role"]),
    url: optionalUrl,
    skills: textList,
  }),
  publications: recordsWithIds({
    title: requiredText,
    ...textFields(["description", "publisher"]),
    date,
    url: optionalUrl,
  }),
  achievements: recordsWithIds({ title: requiredText, description: optionalText, date }),
  links: (value = {}, path) => readRecord(value, path, linkFields),
  preferences: (value = {}, path) => readRecord(value, path, preferenceFields),
  answers: recordsWithIds({
    question: requiredText,
    answer: requiredText,
    category: optionalText,
    aliases: textList,
  }),
  coverLetters: recordsWithIds({ name: requiredText, text: requiredText }),
  resumes: recordsWithIds({
    name: requiredText,
    label: optionalText,
    mediaType: enumOf(RESUME_MEDIA_TYPES),
    sizeBytes: nonnegativeInteger,
    lastModified: nullable(nonnegativeInteger),
  }),
  activeResumeId: nullable(requiredText),
};

function readProfile(value, path) {
  const profile = readRecord(value, path, profileFields);
  if (profile.activeResumeId !== null &&
      !profile.resumes.some(({ id }) => id === profile.activeResumeId)) {
    invalid(path + ".activeResumeId", "must refer to one of this profile's resumes.");
  }
  return profile;
}

export function createProfile({ id = crypto.randomUUID(), ...fields }) {
  return validateProfile({ id, ...fields });
}

/** Return a detached profile with absent optional fields represented by null or empty lists. */
export function validateProfile(value) {
  return readProfile(value, "profile");
}

export function validateProfileState(value) {
  const state = readRecord(value, "state", {
    schemaVersion: enumOf([PROFILE_SCHEMA_VERSION]),
    activeProfileId: requiredText,
    profiles: listOf(readProfile),
  });
  ensureUniqueIds(state.profiles, "state.profiles");
  if (!state.profiles.some(({ id }) => id === state.activeProfileId)) {
    invalid("state.activeProfileId", "must refer to a stored profile.");
  }
  return state;
}
