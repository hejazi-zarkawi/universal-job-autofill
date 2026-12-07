const profileQuestionLimit = 4000;

const narrativeQuestions = [
  ["about-yourself", /^(?:tell us (?:a little |a bit )?about yourself|introduce yourself|please introduce yourself)$/u],
  ["interested-in-role", /^(?:why are you interested in this (?:role|position)|what interests you about this (?:role|position))$/u],
  ["previous-work", /^(?:(?:describe|tell us about) your (?:previous|past) (?:work )?experience)$/u],
  ["technical-skills", /^(?:what are your technical skills|(?:describe|list) your technical skills)$/u],
  ["proud-project", /^(?:(?:describe|tell us about) a project you are proud of)$/u],
  ["achievements", /^(?:what are your achievements|(?:describe|list) your achievements)$/u],
  ["relocation", /^(?:(?:are you|would you be) willing to relocate|are you open to relocation)$/u],
];

const experienceQuestions = [
  /^how many (years?|months?) of (?:(professional|relevant|personal|commercial|academic) )?experience (?:do you have |have you had )?(?:with|in|using) (.+)$/u,
  /^(?:number of )?(years?|months?) of (?:(professional|relevant|personal|commercial|academic) )?experience (?:with|in|using) (.+)$/u,
];

const technologyAliases = new Map([
  ["react.js", "react"], ["reactjs", "react"],
  ["node.js", "node.js"], ["nodejs", "node.js"],
  ["postgres", "postgresql"], ["apache kafka", "kafka"],
  ["java (programming language)", "java"],
]);

const negation = /\b(?:not|no|never|without|cannot|unless|except|[a-z]+n't)\b/u;
const qualifiedAlias = /(?:\p{N}|[$€£¥₹]|[%#+]|\b(?:total|overall|relevant|previous|current|future|expected|desired|years?|months?|weeks?|days?|hourly|monthly|annually|experience|technology|technologies|professional|personal|academic|commercial|compensation|salary|pay|ctc|skills?|eligib(?:le|ility)|authorized|authorised|authorization|authorisation|sponsor(?:ship)?|visa|citizen(?:ship)?|nationality|disability|veteran|gender|race|ethnicity|consent|agree|certify|sign|relocat(?:e|ion)|notice)\b)/u;

function normalize(question) {
  if (typeof question !== "string" || question.length > profileQuestionLimit) return "";
  return question.normalize("NFC").replace(/[’‘]/gu, "'").replace(/\s+/gu, " ")
    .trim().replace(/[?？]+$/u, "").replace(/[.。]$/u, "").trim().toLowerCase();
}

function technologyKey(value) {
  const name = technologyAliases.get(value) ?? value;
  const ambiguous = /\b(?:and|or|also|other|similar|equivalent|professional|personal|commercial|academic|relevant|preferably|required|years?|months?|experience)\b/u;
  if (ambiguous.test(name) || !/^[\p{L}\p{N}.][\p{L}\p{N} .#-]*(?:\+\+)?$/u.test(name)) {
    return null;
  }
  return name;
}

function experienceKey(question) {
  for (const pattern of experienceQuestions) {
    const match = pattern.exec(question);
    if (!match) continue;
    const [, unit, scope = "general", technology] = match;
    const key = technologyKey(technology);
    return key && ["technology-experience", unit.replace(/s$/u, ""), scope, key].join(":");
  }
  const usage = /^how many (years?|months?) (?:have you (?:used|worked with|been using)) (.+)$/u.exec(question);
  if (usage) {
    const key = technologyKey(usage[2]);
    return key && ["technology-experience", usage[1].replace(/s$/u, ""), "general", key].join(":");
  }
  const total = /^(?:how many (years?|months?) of (total|overall|relevant|professional) (?:work )?experience do you have|(total|overall|relevant|professional) (?:work )?experience in (years?|months?))$/u.exec(question);
  if (!total) return null;
  const scope = total[2] ?? total[3];
  const unit = total[1] ?? total[4];
  return ["general-experience", unit.replace(/s$/u, ""), scope === "overall" ? "total" : scope].join(":");
}

function compensationKey(question) {
  const match = /^(?:(?:what (?:is|are) your|please (?:enter|state|provide) your) )?(current|expected|desired) (?:(annual|yearly|monthly|hourly) )?(salary|compensation|pay|ctc)(?: \(?(?:in )?(usd|eur|gbp|inr|cad|aud|sgd|jpy)\)?)?(?: per (year|month|hour))?$/u.exec(question);
  if (!match) return null;
  const [, time, frequency, kind, currency = "", period = ""] = match;
  const equivalentPeriod = { annual: "year", yearly: "year", monthly: "month", hourly: "hour" }[frequency];
  if (frequency && period && equivalentPeriod !== period) return null;
  return ["compensation", time === "desired" ? "expected" : time, kind === "ctc" ? "ctc" : "pay",
    currency, equivalentPeriod ?? period].join(":");
}

function semanticKey(question) {
  if (negation.test(question)) return null;
  const narrative = narrativeQuestions.find(([, pattern]) => pattern.test(question));
  if (narrative) return narrative[0];
  const sponsorship = /^(do|will) you (?:require|need) (?:visa|employment visa) sponsorship$/u.exec(question);
  if (sponsorship) return "visa-sponsorship:" + sponsorship[1];
  const notice = /^(?:(?:what is|how long is) your )?notice period(?: (?:in |\()?(days?|weeks?|months?)\)?)?$/u.exec(question);
  if (notice) return "notice-period:" + (notice[1]?.replace(/s$/u, "") ?? "");
  return experienceKey(question) ?? compensationKey(question);
}

function aliasMatches(alias, query, canonical, queryKey, canonicalKey) {
  if (normalize(alias) !== query) return false;
  if (queryKey || canonicalKey) return queryKey === canonicalKey;
  // A custom alias can connect user-authored narrative questions. A qualified
  // question has to retain its full wording or a recognized meaning.
  return ![canonical, query].some((question) => negation.test(question) || qualifiedAlias.test(question));
}

export function matchAnswers(question, answers) {
  const query = normalize(question);
  if (!query || !Array.isArray(answers)) return { status: "unmatched" };
  const queryKey = semanticKey(query);
  const matches = [];

  for (const answer of answers) {
    const canonical = normalize(answer?.question);
    if (!canonical || typeof answer?.answer !== "string" || !answer.answer.trim()) continue;
    const canonicalKey = semanticKey(canonical);
    if (query === canonical || (Array.isArray(answer.aliases) &&
      answer.aliases.some((alias) => aliasMatches(alias, query, canonical, queryKey, canonicalKey)))) {
      matches.push({ status: "exact", answer });
    } else if (queryKey && queryKey === canonicalKey) {
      matches.push({ status: "semantic", answer });
    }
  }

  if (matches.length > 1) {
    return { status: "ambiguous", candidates: matches.map((match) => match.answer) };
  }
  return matches[0] ?? { status: "unmatched" };
}
