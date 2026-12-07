const applyPath = /(?:^|\/)(?:apply|application|applynow|apply-now|jobapplications?|careersection)(?:\/|$)/i;

function hostMatches(hostname, domain) {
  return hostname === domain || hostname.endsWith("." + domain);
}

function usesProviderUrl(root, pageUrl, selector, attribute, hosts, path) {
  const elements = [...(root.querySelectorAll?.(selector) ?? [])].slice(0, 40);
  return elements.some((element) => {
    try {
      const target = new URL(element.getAttribute(attribute), pageUrl);
      return /^https?:$/.test(target.protocol) &&
        hosts.some((domain) => hostMatches(target.hostname, domain)) && (!path || path.test(target.pathname));
    } catch {
      return false;
    }
  });
}

export function createAdapter({
  id, label, hosts = [], markers = [], forms = [], automationAttributes = [], applicationPath = applyPath,
  providerPath, embeddedPath,
}) {
  return {
    id,
    label,
    detect({ url, root }) {
      const trustedHost = hosts.some((domain) => hostMatches(url.hostname.toLowerCase(), domain)) &&
        (!providerPath || providerPath.test(url.pathname));
      const marker = markers.some((selector) => Boolean(root.querySelector(selector))) ||
        usesProviderUrl(root, url, "form[action]", "action", hosts, providerPath) ||
        Boolean(embeddedPath && usesProviderUrl(root, url, "iframe[src]", "src", hosts, embeddedPath));
      if (!trustedHost && !marker) return { confidence: 0, reasons: [] };
      return {
        confidence: trustedHost ? (marker ? 0.99 : 0.94) : 0.88,
        reasons: [trustedHost && "provider-host", marker && "provider-marker"].filter(Boolean),
      };
    },
    inspect({ url, root }) {
      const recognized = forms.flatMap((selector) => [...root.querySelectorAll(selector)]);
      return {
        recognized: [...new Set(recognized)],
        applicationPath: applicationPath.test(url.pathname),
        automationAttributes,
      };
    },
  };
}

export const priorityAdapters = [
  createAdapter({
    id: "workday", label: "Workday", hosts: ["myworkdayjobs.com", "myworkdaysite.com"],
    markers: ['[data-automation-id="jobApplicationPage"]', '[data-automation-id="applyFlowPage"]',
      '[data-automation-id="myInformationPage"]', '[data-automation-id="formField-skills"]'],
    forms: ['[data-automation-id="jobApplicationPage"]', '[data-automation-id="applyFlowPage"]',
      '[data-automation-id="myInformationPage"]', '[data-automation-id="myExperiencePage"]',
      '[data-automation-id="applicationQuestionsPage"]', '[data-automation-id="voluntaryDisclosuresPage"]',
      '[data-automation-id="personalInformation"]', '[data-automation-id="workExperienceSection"]'],
    automationAttributes: ["data-automation-id"],
  }),
  createAdapter({
    id: "greenhouse", label: "Greenhouse", hosts: ["greenhouse.io"],
    markers: ['[data-ats="greenhouse"]', '#grnhse_app form'], embeddedPath: /(?:^|\/)embed(?:\/|$)/i,
    forms: ['form#application_form', 'form#application-form', '#grnhse_app form',
      '[data-ats="greenhouse"] form', 'form[data-ats="greenhouse"]'],
    automationAttributes: ["data-testid"],
  }),
  createAdapter({
    id: "lever", label: "Lever", hosts: ["lever.co"],
    markers: ['[data-ats="lever"]', '.application-page form.application-form'],
    forms: ["form.application-form", ".application-page form", 'form[data-ats="lever"]'],
    automationAttributes: ["data-testid", "data-qa"],
  }),
  createAdapter({
    id: "ashby", label: "Ashby", hosts: ["ashbyhq.com"],
    markers: ['[data-ats="ashby"]', '[class*="ashby-application-form"]'],
    forms: ['[class*="ashby-application-form"] form', 'form[class*="ashby-application-form"]', 'form[data-ats="ashby"]'],
    automationAttributes: ["data-testid"],
  }),
];

export const secondaryAdapters = [
  createAdapter({
    id: "smartrecruiters", label: "SmartRecruiters", hosts: ["smartrecruiters.com"],
    markers: ['[data-ats="smartrecruiters"]'],
  }),
  createAdapter({
    id: "icims", label: "iCIMS", hosts: ["icims.com"],
    markers: ['[data-ats="icims"]', 'form#iCIMS_ApplyForm'],
    forms: ["form#iCIMS_ApplyForm"],
  }),
  createAdapter({
    id: "oracle-recruiting", label: "Oracle Recruiting Cloud",
    hosts: ["oraclecloud.com"], markers: ['[data-ats="oracle-recruiting"]'],
    providerPath: /(?:^|\/)candidateexperience(?:\/|$)/i,
    applicationPath: /(?:^|\/)candidateexperience(?:\/|$)/i,
  }),
  createAdapter({
    id: "successfactors", label: "SAP SuccessFactors",
    hosts: ["successfactors.com", "successfactors.eu", "sapsf.com"],
    markers: ['[data-ats="successfactors"]'],
  }),
  createAdapter({
    id: "taleo", label: "Taleo", hosts: ["taleo.net"],
    markers: ['[data-ats="taleo"]'],
  }),
  createAdapter({
    id: "jobvite", label: "Jobvite", hosts: ["jobvite.com"],
    markers: ['[data-ats="jobvite"]'],
  }),
  createAdapter({
    id: "bamboohr", label: "BambooHR", hosts: ["bamboohr.com"],
    markers: ['[data-ats="bamboohr"]'],
  }),
  createAdapter({
    id: "recruitee", label: "Recruitee", hosts: ["recruitee.com"],
    markers: ['[data-ats="recruitee"]'],
  }),
];

export const genericAdapter = createAdapter({ id: "generic", label: "Generic application form" });
export const adapters = Object.freeze([...priorityAdapters, ...secondaryAdapters]);

export function detectAdapter({ url, root }, candidates = adapters) {
  const parsed = url instanceof URL ? url : new URL(url);
  const context = { url: parsed, root };
  const ranked = candidates.map((adapter) => ({ adapter, ...adapter.detect(context) }))
    .filter(({ confidence }) => confidence >= 0.85)
    .sort((first, second) => second.confidence - first.confidence ||
      first.adapter.id.localeCompare(second.adapter.id));

  const [first, second] = ranked;
  return first && (!second || first.confidence - second.confidence >= 0.05) ?
    first : { adapter: genericAdapter, confidence: 0, reasons: second ? ["ambiguous-provider"] : [] };
}
