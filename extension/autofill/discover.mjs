import { detectAdapter } from "../adapters/registry.mjs";
import { availableControl, classifyControl } from "./controls.mjs";
import { classifyField, normalizeLabel } from "./matcher.mjs";

const controlSelector = 'input, select, textarea, [role="combobox"]';
const groupSelector = 'fieldset, [role="group"], [role="radiogroup"], section, [data-automation-id], [data-section]';
const applicationHeadline = /\b(?:job application|career application|employment application|application form|apply for (?:this|the) (?:job|position|role)|apply to (?:this|the) (?:job|position|role)|submit (?:your )?application)\b/;
const excludedPurpose = /\b(?:sign in|log in|newsletter|newsletter sign up|create (?:your |an? )?account|search jobs|search roles|job alerts|subscribe)\b/;
const groupNames = [
  ["employment", /^(?:job experience|work experience|employment history|professional experience|work history|previous employment|employment)(?: \d+)?$/],
  ["education", /^(?:education history|academic history|academic background|educational background|education)(?: \d+)?$/],
  ["languages", /^(?:languages|language skills|language)(?: \d+)?$/],
  ["certifications", /^(?:certifications|professional certifications|licenses and certifications|certification)(?: \d+)?$/],
];
const addLabels = {
  employment: /^(?:add (?:another |new )?(?:job|employer|employment(?: history)?|work experience|professional experience))$/,
  education: /^(?:add (?:another |new )?(?:education|academic record|degree|school))$/,
  languages: /^(?:add (?:another |new )?language)$/,
  certifications: /^(?:add (?:another |new )?(?:certification|certificate|credential))$/,
};

function text(value) {
  return String(value ?? "").trim().replace(/\s+/g, " ").slice(0, 320);
}

function textOf(element) {
  if (!element) return "";
  const children = element.querySelector("input, select, textarea, button") ? element.cloneNode(true) : element;
  if (children !== element) {
    for (const control of children.querySelectorAll("input, select, textarea, button, [aria-hidden=true]")) control.remove();
  }
  return text(children.textContent);
}

function references(element, attribute) {
  const root = element.getRootNode();
  const ids = (element.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean);
  return ids.slice(0, 8).map((id) => root.getElementById?.(id))
    .filter(Boolean).map(textOf).filter(Boolean).join(" ");
}

function directSignals(element) {
  return [
    ["label", references(element, "aria-labelledby") || element.getAttribute("aria-label")],
    ...Array.from(element.labels ?? [], (label) => ["label", textOf(label)]),
  ];
}

function questionGroup(element, container, kind) {
  if (kind !== "radio") return null;
  const group = element.closest('fieldset, [role="radiogroup"]');
  return group && container.contains(group) ? group : container;
}

function controlLabel(element, radioGroup) {
  if (!radioGroup) return directSignals(element);
  const matches = [
    references(radioGroup, "aria-labelledby"), radioGroup.getAttribute("aria-label"),
    textOf(radioGroup.querySelector(":scope > legend")),
  ].filter(Boolean);
  if (matches.length) return matches.map((value) => ["label", value]);
  return [];
}

function signalsFor(element, radioGroup, adapterAttributes, container) {
  const ownedGroup = element.closest('fieldset, [role="group"], [role="radiogroup"]');
  const questionContext = ownedGroup && ownedGroup !== container && container.contains(ownedGroup)
    ? references(ownedGroup, "aria-labelledby") || ownedGroup.getAttribute("aria-label") ||
      textOf(ownedGroup.querySelector(":scope > legend"))
    : "";
  const challenge = element.closest(
    '[data-honeypot], [data-captcha], [data-bot-check], .honeypot, .captcha, .cf-turnstile, .g-recaptcha, .h-captcha',
  );
  const native = [
    ...controlLabel(element, radioGroup),
    ["autocomplete", element.getAttribute("autocomplete")],
    ["name", element.getAttribute("name")],
    ["id", element.id],
    ["placeholder", element.getAttribute("placeholder")],
    ["description", references(element, "aria-describedby")],
    ["context", questionContext],
    ["context", challenge && "verification challenge"],
  ];
  const adapter = adapterAttributes.flatMap((attribute) => {
    const own = element.getAttribute(attribute);
    const ancestor = element.closest('label, [data-automation-id^="formField-" i]');
    const parent = ancestor && !(element.type === "radio" && ancestor.localName === "label") ?
      ancestor.getAttribute(attribute) : "";
    return [["adapter", own], ["adapter", parent]];
  });
  return [...native, ...adapter].map(([source, value]) => ({ source, text: text(value) }))
    .filter(({ text }) => text);
}

function primaryLabel(element, signals, widget) {
  const direct = signals.find(({ source }) => source === "label")?.text;
  if (direct) return direct;
  return widget === "file" ? "File upload" : "Application field";
}

function eligibleControls(container) {
  const transparent = new WeakMap();
  const transparentAncestor = (element) => {
    if (transparent.has(element)) return transparent.get(element);
    const parent = element.parentElement ?? element.getRootNode().host;
    const hidden = element.ownerDocument.defaultView.getComputedStyle(element).opacity === "0" ||
      Boolean(parent && transparentAncestor(parent));
    transparent.set(element, hidden);
    return hidden;
  };
  const all = [...container.querySelectorAll(controlSelector)]
    .filter((element) => {
      if (!availableControl(element)) return false;
      const rect = element.getBoundingClientRect();
      const { scrollX, scrollY } = element.ownerDocument.defaultView;
      return rect.width >= 2 && rect.height >= 2 && rect.right + scrollX > 0 && rect.bottom + scrollY > 0 &&
        (element.type === "file" || !transparentAncestor(element));
    });
  return all.filter((element) => {
    if (!classifyControl(element)) return false;
    const combo = element.parentElement?.closest('[role="combobox"]');
    if (combo && combo !== element && ["button", "input"].includes(combo.localName)) return false;
    if (element.getAttribute("role") === "combobox" && !["button", "input", "select"].includes(element.localName)) return false;
    return !element.closest('[role="listbox"], [role="option"], [contenteditable="true"]');
  });
}

function groupSignal(node) {
  return [
    references(node, "aria-labelledby"),
    node.getAttribute("aria-label"),
    node.getAttribute("data-section"),
    node.getAttribute("data-automation-id"),
    textOf(node.querySelector(":scope > legend, :scope > h2, :scope > h3, :scope > h4, :scope > [role=heading]")),
  ].map((entry) => normalizeLabel(entry).replace(/ (?:section|page|container|group|panel)$/, ""));
}

function classifyGroup(node) {
  const labels = groupSignal(node);
  return groupNames.find(([, predicate]) => labels.some((label) => predicate.test(label)))?.[0] ?? null;
}

function findGroup(element, container) {
  for (let node = element.parentElement; node; node = node.parentElement) {
    if (node.matches(groupSelector)) {
      const type = classifyGroup(node);
      if (type) return { type, element: node };
    }
    if (node === container) break;
  }
  return null;
}

function groupIdentity(groups, item) {
  if (!groups.has(item.type)) groups.set(item.type, []);
  const siblings = groups.get(item.type);
  let group = siblings.find(({ element }) => item.element === element);
  if (!group) {
    group = { ...item, index: siblings.length };
    siblings.push(group);
  }
  return group;
}

function recognizedSections(container, groups) {
  const rows = new Set([...groups.values()].flat().map(({ element }) => element));
  const sections = [];
  for (const candidate of [container, ...container.querySelectorAll(groupSelector)]) {
    const type = classifyGroup(candidate);
    if (!type || rows.has(candidate) || sections.some((item) => item.element === candidate)) continue;
    const childGroups = (groups.get(type) ?? []).filter((row) => candidate.contains(row.element));
    if (childGroups.length || candidate.querySelector("button")) {
      const buttons = [...candidate.querySelectorAll('button[type="button"], input[type="button"]')]
        .filter((element) => availableControl(element) && !element.closest("a[href]") &&
          !childGroups.some((row) => row.element.contains(element)) &&
          addLabels[type].test(normalizeLabel(element.getAttribute("aria-label") ||
            (element.localName === "input" ? element.value : element.textContent))));
      sections.push({ type, element: candidate, rows: childGroups, addButton: buttons.length === 1 ? buttons[0] : null });
    }
  }
  return sections;
}

function localHeadingFor(container) {
  return [
    container.getAttribute("aria-label"), references(container, "aria-labelledby"),
    textOf(container.querySelector(":scope > h1, :scope > h2, :scope > h3, :scope > legend, :scope > header h1, :scope > header h2")),
    container.getAttribute("id"), container.getAttribute("name"),
  ].filter(Boolean).map(normalizeLabel);
}

function formHeading(container, document) {
  return [...localHeadingFor(container), ...[document.title, textOf(document.querySelector("main h1, h1"))]
    .filter(Boolean).map(normalizeLabel)];
}

function applicationForm(container, context, agent, inspected, candidates) {
  const fields = eligibleControls(container).slice(0, 120);
  if (!fields.length) return null;
  const headlines = formHeading(container, context.document);
  const localHeading = localHeadingFor(container);
  const recognized = inspected.recognized.includes(container);
  const knownFormName = normalizeLabel(container.getAttribute("id")).replace(/ \d+$/, "");
  const applicationIdentified = /^(?:job )?application(?: form)?$/.test(knownFormName) ||
    localHeading.some((heading) => applicationHeadline.test(heading));
  const applicationPage = headlines.some((heading) => applicationHeadline.test(heading)) ||
    inspected.applicationPath;
  const hasPassword = Boolean(container.querySelector('input[type="password"]'));
  const blockedForm = hasPassword || localHeading.some((heading) => excludedPurpose.test(heading));
  if (blockedForm) return null;

  const prepared = prepareFields(container, fields, inspected.automationAttributes);
  const matched = prepared.fields.filter(({ match }) => match.profileKey);
  const knownContact = matched.filter(({ match }) => /^personal\.(?:firstName|lastName|fullName|email|phone)$/.test(match.profileKey));
  const attachment = prepared.fields.some(({ match }) => match.attachment === "resume");
  const submitButton = [...container.querySelectorAll('button, input[type="submit"]')].find((button) =>
    /^(?:apply|submit (?:your )?application|send application)$/.test(normalizeLabel(
      button.getAttribute("aria-label") || (button.localName === "input" ? button.value : button.textContent))));
  const declaredApplication = recognized || applicationIdentified || Boolean(submitButton);
  const conventionalForm = container.matches('form, [role="form"]');
  if (!(declaredApplication || (applicationPage && (conventionalForm || knownContact.length >= 2 || attachment)))) return null;

  const knownProvider = agent.adapter.id !== "generic" && !embeddedOnly(agent);
  if (!matched.length && !attachment && !declaredApplication && !knownProvider) return null;
  if (!conventionalForm && [...candidates].some((nested) => nested !== container && nested.matches("form") && container.contains(nested))) {
    return null;
  }

  const confidence = 0.45 + 0.16 * Number(declaredApplication) + 0.11 * Number(applicationPage) +
    0.09 * Number(knownProvider) + 0.08 * Number(conventionalForm) +
    0.05 * Number(attachment) + Math.min(0.08, knownContact.length * 0.035);

  if (confidence < (knownProvider ? 0.62 : 0.67)) return null;
  return { ...prepared, container, confidence: Math.min(confidence, 1), context, agent };
}

function widgetsFor(element, kind) {
  if (element.localName === "textarea") return "textarea";
  if (kind === "select" && element.multiple) return "multi-select";
  if (kind === "combobox") {
    const root = element.getRootNode();
    const popup = (element.getAttribute("aria-controls") ?? "").split(/\s+/)
      .map((id) => root.getElementById?.(id)).find(Boolean);
    if (popup?.getAttribute("aria-multiselectable") === "true") return "multi-select";
  }
  return kind;
}

function prepareFields(container, fields, adapterAttributes) {
  const parsedFields = [];
  const groupMap = new Map();
  const radios = new Map();
  for (const element of fields) {
    const kind = classifyControl(element);
    const radioScope = questionGroup(element, container, kind);
    if (kind === "radio") {
      const identity = element.name || element.id || element;
      if (!radios.has(radioScope)) radios.set(radioScope, new Set());
      if (radios.get(radioScope).has(identity)) continue;
      radios.get(radioScope).add(identity);
    }

    const groupRef = findGroup(element, container);
    const group = groupRef ? groupIdentity(groupMap, groupRef) : null;
    const widget = widgetsFor(element, kind);
    const signals = signalsFor(element, radioScope, adapterAttributes, container);
    const field = { element, widget, kind, radioScope, group, signals, label: primaryLabel(element, signals, widget) };
    field.match = classifyField(field);
    parsedFields.push(field);
  }
  return { fields: parsedFields, groups: recognizedSections(container, groupMap) };
}

function contextsFor(document, initialUrl, includeFrames) {
  const roots = [{ root: document, document, url: initialUrl, scope: "top" }];
  for (let i = 0; i < roots.length && roots.length < 28; i++) {
    const context = roots[i];
    for (const [index, element] of [...context.root.querySelectorAll("*")].slice(0, 12000).entries()) {
      if (roots.length >= 28) break;
      if (element.shadowRoot?.mode === "open") {
        roots.push({ ...context, root: element.shadowRoot, scope: context.scope + "/shadow-" + index });
      }
      if (includeFrames && element.localName === "iframe" && availableControl(element)) {
        const child = element.contentDocument;
        if (!child?.body) continue;
        const url = child.URL.startsWith("about:") ? context.url : new URL(child.URL);
        if (url.origin !== initialUrl.origin || !/^https?:$/.test(url.protocol)) continue;
        roots.push({ root: child, document: child, url, scope: context.scope + "/frame-" + index });
      }
    }
  }
  return roots;
}

function hashKey(value) {
  let hash = 2166136261;
  for (const character of value) {
    hash ^= character.codePointAt(0);
    hash = Math.imul(hash, 16777619);
  }
  return (hash >>> 0).toString(36);
}

function formKey(form) {
  const { context, container } = form;
  const marker = container.getAttribute("id") || container.getAttribute("name") || container.getAttribute("data-automation-id") ||
    container.getAttribute("aria-label") || container.localName;
  return "form-" + hashKey([context.scope, context.url.origin, context.url.pathname, context.url.search, context.url.hash,
    marker, formHeading(container, context.document)[0] ?? ""].join("\n"));
}

function identityFor(field, formId) {
  const stable = field.element.id || field.element.name ||
    field.element.getAttribute("data-automation-id") || normalizeLabel(field.label);
  const groupIdentity = field.group ? field.group.type + "." + field.group.index : "";
  return "field-" + hashKey([formId, groupIdentity, field.kind, field.match.profileKey ?? "",
    stable, normalizeLabel(field.label)].join("\n"));
}

function markAmbiguous(fields, id) {
  const duplicated = new Map();
  for (const field of fields) {
    field.key = identityFor(field, id);
    const entry = duplicated.get(field.key) ?? [];
    entry.push(field);
    duplicated.set(field.key, entry);
  }
  for (const entries of duplicated.values()) {
    if (entries.length < 2) continue;
    for (const [index, field] of entries.entries()) {
      field.key += "-" + index;
      if (!field.match.blocked) field.match = { profileKey: null, confidence: 0,
        reasons: ["duplicate-field-identity"] };
    }
  }
  const scalarMatches = new Map();
  for (const field of fields) {
    if (!field.match.profileKey) continue;
    const sameKey = scalarMatches.get(field.match.profileKey) ?? [];
    sameKey.push(field);
    scalarMatches.set(field.match.profileKey, sameKey);
  }
  for (const entries of scalarMatches.values()) {
    if (entries.length < 2) continue;
    for (const field of entries) {
      field.match = { profileKey: null, confidence: 0, reasons: ["multiple-fields-for-profile-key"] };
    }
  }
}

function assignGroupKeys(groups, formId) {
  for (const [index, group] of groups.entries()) {
    const marker = group.element.id || group.element.getAttribute("data-automation-id") ||
      group.element.getAttribute("aria-label") || index;
    group.key = "group-" + hashKey([formId, group.type, marker].join("\n"));
  }
}

function embeddedOnly(agent) {
  return agent.reasons.length === 1 && agent.reasons[0] === "provider-frame";
}

export function discoverPage({ document, url = document.URL, includeFrames = true }) {
  const initial = new URL(url);
  if (!/^https?:$/.test(initial.protocol)) return { ats: null, form: null, reason: "unsupported-page" };
  const forms = [];
  let detected;
  for (const context of contextsFor(document, initial, includeFrames)) {
    const agent = detectAdapter(context);
    if (!detected || agent.confidence > detected.confidence) detected = agent;
    const inspected = agent.adapter.inspect(context);
    const candidates = new Set([...inspected.recognized,
      ...context.root.querySelectorAll('form, [role="form"], main, [aria-label="Job application" i]')]);
    if (context.root !== context.document && !candidates.size) {
      for (const child of context.root.children) candidates.add(child);
    }
    for (const container of candidates) {
      const found = applicationForm(container, context, agent, inspected, candidates);
      if (found) forms.push(found);
    }
  }
  forms.sort((left, right) => right.confidence - left.confidence);
  const first = forms[0];
  const second = forms.find((entry) => entry !== first &&
    (entry.fields.length !== first.fields.length ||
      entry.fields.some((field) => !first.fields.some((current) => current.element === field.element))));
  const agent = first?.agent ?? detected;
  const ats = agent ? { id: agent.adapter.id, label: agent.adapter.label, confidence: agent.confidence,
    ...(embeddedOnly(agent) ? { embeddedOnly: true } : {}) } : null;
  if (!first) return { ats, form: null, reason: "no-application-form" };
  if (second && first.confidence - second.confidence < 0.045) {
    return { ats, form: null, reason: "ambiguous-application-form" };
  }

  const key = formKey(first);
  markAmbiguous(first.fields, key);
  assignGroupKeys(first.groups, key);
  return { ats, form: { ...first, key } };
}
