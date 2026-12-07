const months = [
  "january", "february", "march", "april", "may", "june",
  "july", "august", "september", "october", "november", "december",
];
const yearPattern = "(?:19|20)\\d{2}";
const monthPattern = "[a-z]{3,9}\\.?\\s+" + yearPattern;
const numericPattern = yearPattern + "(?:-\\d{2}(?:-\\d{2})?)?";
const monthFirstPattern = "\\d{1,2}/" + yearPattern;
const datePattern = "(?:" + [numericPattern, monthPattern, monthFirstPattern].join("|") + ")";
const rangePattern = new RegExp("^(" + datePattern + ")\\s*(?:[-–—]|\\bto\\b)\\s*(" +
  datePattern + "|(?:present|current|now|ongoing))$", "i");

export function parseResumeDate(text) {
  const value = text.toLowerCase().trim();
  const numeric = /^((?:19|20)\d{2})(?:-(\d{2})(?:-(\d{2}))?)?$/.exec(value);
  if (numeric) {
    const [, year, month, day] = numeric;
    if (month && (Number(month) < 1 || Number(month) > 12)) return null;
    if (day && (Number(day) < 1 || Number(day) > new Date(Date.UTC(Number(year), Number(month), 0)).getUTCDate())) {
      return null;
    }
    return { year: Number(year), ...(month ? { month: Number(month) } : {}), ...(day ? { day: Number(day) } : {}) };
  }
  const monthFirst = /^(\d{1,2})\/((?:19|20)\d{2})$/.exec(value);
  if (monthFirst) {
    const month = Number(monthFirst[1]);
    return month >= 1 && month <= 12 ? { year: Number(monthFirst[2]), month } : null;
  }
  const spelled = /^([a-z]{3,9})\.?\s+((?:19|20)\d{2})$/.exec(value);
  if (!spelled) return null;
  const month = months.findIndex((name) => name === spelled[1] || name.slice(0, 3) === spelled[1] ||
    (name === "september" && spelled[1] === "sept"));
  return month < 0 ? null : { year: Number(spelled[2]), month: month + 1 };
}

function datesFromRange(text) {
  const match = rangePattern.exec(text.trim().replace(/^\(\s*|\s*\)$/g, ""));
  if (!match) return null;
  const startDate = parseResumeDate(match[1]);
  const ongoing = /^(?:present|current|now|ongoing)$/i.test(match[2]);
  const endDate = ongoing ? null : parseResumeDate(match[2]);
  if (!startDate || (!ongoing && !endDate)) return null;
  return { startDate, ...(ongoing ? { ongoing: true } : { endDate }) };
}

export function labeledLine(text) {
  const match = /^([\p{L}\p{N}& /().-]{1,60})\s*:\s*(.+)$/u.exec(text);
  return match ? [match[1].toLowerCase().trim().replace(/\s+/g, " "), match[2].trim()] : [];
}

const employmentLabels = new Map([
  ["company", "company"], ["company name", "company"], ["employer", "company"], ["organization", "company"],
  ["job title", "title"], ["position", "title"], ["title", "title"], ["role", "title"], ["designation", "title"],
  ["location", "location"], ["responsibilities", "responsibilities"], ["achievements", "achievements"],
  ["start date", "startDate"], ["end date", "endDate"], ["dates", "dates"], ["employment dates", "dates"],
]);
const educationLabels = new Map([
  ["school", "institution"], ["college", "institution"], ["university", "institution"],
  ["educational institution", "institution"], ["institution", "institution"],
  ["degree", "degree"], ["qualification", "degree"], ["specialization", "specialization"],
  ["major", "specialization"], ["field of study", "specialization"],
  ["start date", "startDate"], ["end date", "endDate"], ["dates", "dates"],
  ["graduation year", "graduationDate"], ["graduation date", "graduationDate"], ["graduated", "graduationDate"],
  ["gpa", "grade"], ["cgpa", "grade"], ["grade", "grade"],
]);
const titlePattern = /\b(?:engineer|engineering intern|developer|analyst|consultant|manager|director|designer|architect|specialist|administrator|technician|coordinator|associate|lead|researcher|assistant|intern)\b/i;
const degreePattern = /\b(?:bachelor|master|ph\.?\s*d\.?|doctorate|diploma|associate degree|b\.?s(?:c|\b)|m\.?s(?:c|\b)|b\.?tech|m\.?tech|m\.?b\.?a)\b/i;
const schoolPattern = /\b(?:university|college|institute|school|academy|polytechnic)\b/i;
const bulletPattern = /^[-*•▪◦‣]\s+/;

function readGrade(value) {
  const pair = /^(\d{1,3}(?:\.\d+)?)\s*\/\s*(\d{1,3}(?:\.\d+)?)$/.exec(value);
  if (pair && Number(pair[2]) > 0 && Number(pair[1]) <= Number(pair[2])) {
    return { value: Number(pair[1]), scale: Number(pair[2]) };
  }
  if (/^\d{1,3}(?:\.\d+)?$/.test(value)) return { value: Number(value) };
  if (/^(?:[A-F][+-]?|\d{1,3}(?:\.\d+)?%)$/i.test(value)) return { value };
  return null;
}

function readField(field, value) {
  switch (field) {
    case "startDate":
    case "graduationDate":
      return parseResumeDate(value);
    case "endDate":
      return /^(?:present|current|now|ongoing)$/i.test(value) ? { ongoing: true } : parseResumeDate(value);
    case "dates":
      return datesFromRange(value);
    case "grade":
      return readGrade(value);
    default:
      return value;
  }
}

function shapeFromUnlabeled(line, employment) {
  const parts = line.split(/\s*[|\t]\s*/);
  const at = employment && /^(.+?)\s+at\s+(.+)$/i.exec(line);
  if (at && titlePattern.test(at[1])) return { title: at[1], company: at[2] };
  if (parts.length < 2 || parts.length > 4 || parts.some((part) => !part)) return null;

  const first = employment ? "title" : "degree";
  const second = employment ? "company" : "institution";
  const pattern = employment ? titlePattern : degreePattern;
  const primary = parts.findIndex((part) => pattern.test(part));
  if (primary < 0) return null;
  const secondary = parts.findIndex((part, index) => index !== primary && (employment
    ? !titlePattern.test(part) && !datesFromRange(part) && !parseResumeDate(part)
    : schoolPattern.test(part)));
  if (secondary < 0) return null;

  const row = { [first]: parts[primary], [second]: parts[secondary] };
  for (const [index, part] of parts.entries()) {
    if (index === primary || index === secondary) continue;
    const range = datesFromRange(part);
    if (range) Object.assign(row, range);
    else if (!employment) {
      const graduationDate = parseResumeDate(part);
      if (graduationDate) row.graduationDate = graduationDate;
    }
  }
  return row;
}

export function extractHistory(key, lines) {
  const employment = key === "employment";
  const labels = employment ? employmentLabels : educationLabels;
  const identifyingFields = employment ? ["company", "title"] : ["institution", "degree"];
  const rows = [];
  let evidence;
  let row;
  let skipped = 0;

  function reset() {
    row = { id: crypto.randomUUID() };
    evidence = {};
  }
  function flush() {
    if (identifyingFields.some((field) => row[field])) rows.push({ row, evidence });
    else if (Object.keys(evidence).length) skipped++;
    reset();
  }
  function assign(field, value, line, confidence) {
    if (field === "responsibilities" || field === "achievements") {
      row[field] = row[field] ? row[field] + "\n" + value : value;
      if (evidence[field]) return;
    } else {
      row[field] = value;
    }
    evidence[field] = { evidence: line, confidence };
  }

  reset();
  for (let index = 0; index < lines.length; index++) {
    const line = lines[index];
    if (rows.length >= 100) {
      skipped++;
      break;
    }
    const [label, value] = labeledLine(line);
    const field = labels.get(label);
    if (field) {
      if (identifyingFields.includes(field) && row[field]) flush();
      const parsed = readField(field, value);
      if (parsed === null) {
        skipped++;
      } else if (field === "dates" || (field === "endDate" && parsed.ongoing)) {
        for (const [part, detail] of Object.entries(parsed)) assign(part, detail, line, "high");
      } else {
        assign(field, parsed, line, "high");
      }
      continue;
    }

    const shaped = shapeFromUnlabeled(line, employment);
    if (shaped) {
      flush();
      for (const [part, detail] of Object.entries(shaped)) assign(part, detail, line, "review");
      continue;
    }
    const adjacent = lines[index + 1];
    const later = lines[index + 2];
    const likelyAdjacent = adjacent && adjacent.length < 120 && !labeledLine(adjacent).length &&
      !bulletPattern.test(adjacent) && (employment
      ? titlePattern.test(line) && later && datesFromRange(later)
      : (degreePattern.test(line) && schoolPattern.test(adjacent)) ||
        (degreePattern.test(adjacent) && schoolPattern.test(line)));
    if (likelyAdjacent) {
      const includeDate = later && (datesFromRange(later) || (!employment && parseResumeDate(later)));
      const combined = [line, adjacent, ...(includeDate ? [later] : [])].join(" | ");
      const adjacentRecord = shapeFromUnlabeled(combined, employment);
      if (adjacentRecord) {
        flush();
        for (const [part, detail] of Object.entries(adjacentRecord)) assign(part, detail, combined, "review");
        index += includeDate ? 2 : 1;
        continue;
      }
    }
    const range = datesFromRange(line);
    if (range && identifyingFields.some((item) => row[item]) && !row.startDate) {
      for (const [part, detail] of Object.entries(range)) assign(part, detail, line, "review");
      continue;
    }
    if (employment && identifyingFields.some((item) => row[item]) && bulletPattern.test(line)) {
      assign("responsibilities", line.replace(bulletPattern, ""), line, "review");
      continue;
    }
    skipped++;
  }
  flush();
  return { rows, skipped };
}
