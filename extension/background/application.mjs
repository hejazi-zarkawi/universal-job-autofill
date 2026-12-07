export const applicationChannel = "job-application-autofill";

export function eligibleUrl(value) {
  try {
    const url = new URL(value);
    return url.protocol === "https:" && !url.username && !url.password ? url : null;
  } catch {
    return null;
  }
}

export function workdaySkillsUrl(value) {
  const url = eligibleUrl(value);
  return url && /(?:^|\.)(?:myworkdayjobs\.com|myworkdaysite\.com)$/.test(url.hostname);
}

export function permissionPattern(value) {
  const url = eligibleUrl(value);
  return url ? url.protocol + "//" + url.hostname + "/*" : null;
}

export function applicationScope(value) {
  const url = eligibleUrl(value);
  if (!url) return null;
  for (const [name, id] of url.searchParams) {
    if (/^(?:gh_jid|job_?id|requisition_?id|req_?id)$/i.test(name) && /^[\w-]{1,100}$/.test(id)) {
      return url.origin + "/?job=" + id;
    }
  }
  const applicationPath = url.pathname.match(/^(.*\/(?:jobs?\/[^/]+(?:\/[^/]+)*?|applications\/[\w-]+))(?:\/(?:apply|steps?)\/.*|\/apply|\/steps?\/\d+)?\/?$/i);
  if (applicationPath && !/\/(?:search|job-search|list|listings|openings|all|careers|apply)$/i.test(applicationPath[1])) {
    return url.origin + applicationPath[1];
  }
  const postingPath = url.pathname.match(/^((?:\/[^/]+)+\/[\da-f]{8}(?:-[\da-f]{4}){3}-[\da-f]{12})(?:\/apply(?:\/.*)?)?\/?$/i);
  return postingPath ? url.origin + postingPath[1] : null;
}
