import { matchAnswers } from "../answers/match.mjs";
import { projectProfile } from "../autofill/matcher.mjs";
import { readDocument } from "../profile/documents.mjs";
import { loadState } from "../profile/store.mjs";
import { applicationChannel, applicationScope, eligibleUrl, permissionPattern, workdaySkillsUrl } from "./application.mjs";
import { assertFrameAvailable, locateApplication, RoutingError, scanTarget, sendToFrame, staleFrame } from "./frames.mjs";

const activeStarts = new Set();
const maxAttachmentBytes = 20 * 1024 * 1024;
const terminal = new Set(["done", "stopped", "error"]);
const autoMaxAge = 2 * 60 * 60 * 1000;
const userPages = new Set(["dashboard.html", "answers/ai.html", "profile/privacy.html"]);
const tabUpdates = new Map();
let clearingData = false;
let dataEpoch = 0;

void chrome.storage.local.setAccessLevel?.({ accessLevel: "TRUSTED_CONTEXTS" }).catch(() => {});

class ReportedError extends Error {}

function assertDataEpoch(epoch) {
  if (clearingData || epoch !== dataEpoch) throw new ReportedError("Local data changed. Reopen the extension to continue.");
}

function currentDataKey(tabId) {
  return "application-tab-" + tabId;
}

async function readTabData(tabId) {
  const key = currentDataKey(tabId);
  return (await chrome.storage.session.get(key))[key] ?? {};
}

async function saveTabData(tabId, update) {
  const key = currentDataKey(tabId);
  const previousUpdate = tabUpdates.get(key);
  const nextUpdate = Promise.resolve(previousUpdate).catch(() => {}).then(async () => {
    const previous = await readTabData(tabId);
    const next = typeof update === "function" ? update(previous) : { ...previous, ...update };
    if (next) await chrome.storage.session.set({ [key]: next });
  });
  tabUpdates.set(key, nextUpdate);
  try {
    await nextUpdate;
  } finally {
    if (tabUpdates.get(key) === nextUpdate) tabUpdates.delete(key);
  }
}

function extensionPage(sender) {
  if (sender?.id !== chrome.runtime.id || !sender.url?.startsWith(chrome.runtime.getURL(""))) return false;
  return userPages.has(new URL(sender.url).pathname.replace(/^\//, ""));
}

function send(tabId, type, options = {}, channel = applicationChannel, target) {
  return sendToFrame(tabId, target, type, options, channel);
}

async function tryStatus(tabId, channel, target) {
  try {
    return await send(tabId, "status", {}, channel, target);
  } catch {
    return { phase: "idle" };
  }
}

async function requireTab(tabId, expectedUrl) {
  if (!Number.isInteger(tabId)) throw new RoutingError("missing-tab", "Open a job application tab.");
  let tab;
  try {
    tab = await chrome.tabs.get(tabId);
  } catch (error) {
    throw new RoutingError("missing-tab", "The application tab closed. Open the extension on the application tab.", error);
  }
  if (!tab.url) throw new RoutingError("active-tab-permission",
    "The extension cannot read this tab. Click its toolbar icon on the application tab to grant temporary access.");
  const url = eligibleUrl(tab.url);
  if (!url) throw new ReportedError("Open a job application on an HTTPS site.");
  if (expectedUrl && url.href !== expectedUrl) {
    throw new RoutingError("stale-frame", "The application page changed. Detect its fields again.");
  }
  return { ...tab, url: url.href };
}

async function selectedProfile(profileId) {
  const { state } = await loadState();
  const id = profileId ?? state.activeProfileId;
  const profile = state.profiles.find((entry) => entry.id === id);
  if (!profile) throw new ReportedError("Choose an existing profile.");
  return profile;
}

function savedAnswersFor(fields, profile) {
  const answers = {};
  for (const field of fields) {
    if (!answerCandidate(field)) continue;
    const match = matchAnswers(field.questionText ?? field.label, profile.answers);
    if (["exact", "semantic"].includes(match.status)) answers[field.key] = match.answer.answer;
  }
  return answers;
}

function answerCandidate(field) {
  return !["blocked", "forbidden"].includes(field.status) &&
    field.answerable === true && Boolean(field.questionText);
}

function documentCandidate(field) {
  if (["blocked", "forbidden"].includes(field.status)) return null;
  if (field.profileKey === "resume" || field.profileKey === "activeResumeId" || field.attachment === "resume") {
    return "resume";
  }
  if (field.profileKey === "coverLetter" || field.attachment === "cover-letter") return "coverLetter";
  return null;
}

function fieldCandidates(report) {
  return report?.fields ?? [];
}

function attachmentOptions(fields) {
  return fields.flatMap((field) => {
    const kind = documentCandidate(field);
    return kind ? [{ key: field.key, label: field.label, kind }] : [];
  });
}

function questionOptions(fields) {
  return fields.filter(answerCandidate).map(({ key, label, questionText }) => ({
    key, label: questionText ?? label,
  }));
}

async function inspected(tab, profile, { repeat = false, fieldKey, target, origin, source } = {}) {
  const initial = target ? await scanTarget(tab, target) : await locateApplication(tab, { origin, source });
  if (!initial.report.formKey) return initial;
  const selected = initial.target;
  const fields = fieldCandidates(initial.report);
  const selectedFields = fieldKey ? fields.filter(({ key }) => key === fieldKey) : fields;
  const pageProfile = projectProfile(profile, selectedFields, repeat ? initial.report.repeatGroups : undefined);
  const answerMatches = savedAnswersFor(selectedFields, profile);
  await requireTab(tab.id, tab.url);
  if (!target) await assertFrameAvailable(tab, selected);
  const current = await send(tab.id, "scan", { expectedUrl: selected.url, documentKey: selected.documentKey,
    profile: pageProfile, answerMatches }, applicationChannel, selected);
  if (current.report?.formKey !== selected.formKey || current.documentKey !== selected.documentKey) throw staleFrame();
  return { ...current, target: selected, attachmentOptions: attachmentOptions(fields), questions: questionOptions(fields),
    pageProfile, answerMatches };
}

async function attachmentFrom(profile, field, documentId) {
  if (!field || !documentId) throw new ReportedError("Choose a document and its application field.");
  if (field.kind === "coverLetter") {
    const coverLetter = profile.coverLetters.find(({ id }) => id === documentId);
    if (!coverLetter) throw new ReportedError("Choose a cover letter from this profile.");
    const name = coverLetter.name.endsWith(".txt") ? coverLetter.name : coverLetter.name + ".txt";
    const data = new TextEncoder().encode(coverLetter.text);
    if (data.length > maxAttachmentBytes) throw new ReportedError("The cover letter is too large to attach.");
    return { fieldKey: field.key, name, type: "text/plain", encoded: encodeBytes(data) };
  }
  const resume = profile.resumes.find(({ id }) => id === documentId);
  if (!resume) throw new ReportedError("Choose a resume from this profile.");
  const blob = await readDocument(resume.id);
  if (!blob || blob.size !== resume.sizeBytes || blob.size > maxAttachmentBytes) {
    throw new ReportedError("This resume file is unavailable. Upload it again in Manage profile.");
  }
  return { fieldKey: field.key, name: resume.name, type: resume.mediaType,
    encoded: encodeBytes(new Uint8Array(await blob.arrayBuffer())) };
}

function encodeBytes(bytes) {
  let binary = "";
  for (let offset = 0; offset < bytes.length; offset += 8192) {
    binary += String.fromCharCode(...bytes.subarray(offset, offset + 8192));
  }
  return btoa(binary);
}

function userScan(scan) {
  const frame = scan.target?.frameId > 0 ? eligibleUrl(scan.target.origin) : null;
  return { documentKey: scan.documentKey, report: scan.report, attachments: scan.attachmentOptions,
    embeddedHost: frame?.hostname, embeddedAccess: scan.embeddedAccess,
    questions: scan.questions };
}

function targetOnTab(record, tab) {
  return record?.topUrl === tab.url ? record.target : undefined;
}

async function rememberDetection(tab, scan) {
  await saveTabData(tab.id, { detected: scan.target ? { topUrl: tab.url, target: scan.target } : null });
}

function requireForm(scan) {
  if (scan.report.formKey) return;
  if (scan.embeddedAccess?.length) {
    throw new RoutingError("embedded-permission", "Grant access to the embedded application before filling.");
  }
  if (scan.report.reason === "ambiguous-application-form") {
    throw new RoutingError("ambiguous-form", "Multiple application forms are open. Open the intended form on its own tab.");
  }
  throw new ReportedError("No eligible application form was detected.");
}

async function startApplication(tab, profile, {
  expectedDocument, target, fieldKey, attachment, answer, questionLabel, overwrite = false, epoch = dataEpoch,
} = {}) {
  assertDataEpoch(epoch);
  if (activeStarts.has(tab.id)) throw new ReportedError("Autofill is already starting on this tab.");
  activeStarts.add(tab.id);
  try {
    const skills = await tryStatus(tab.id, "workday-skills");
    if (skills.phase === "running") throw new ReportedError("Stop Skills Only before starting another run.");
    const data = await readTabData(tab.id);
    const running = await tryStatus(tab.id, applicationChannel, targetOnTab(data.active, tab));
    if (running.phase === "running") {
      if (fieldKey) throw new ReportedError("Stop the current page run before inserting a file or answer.");
      return running;
    }
    if (expectedDocument) {
      target ??= targetOnTab(data.detected, tab);
      if (target?.documentKey !== expectedDocument) throw staleFrame();
    }
    const scan = await inspected(tab, profile, { repeat: !fieldKey, fieldKey, target });
    requireForm(scan);
    const fieldKeys = fieldKey ? [fieldKey] : undefined;
    if (attachment) {
      const field = scan.attachmentOptions.find((entry) => entry.key === fieldKey);
      attachment = await attachmentFrom(profile, field, attachment);
    }
    if (answer !== undefined) {
      if (!scan.questions.some(({ key, label }) => key === fieldKey && label === questionLabel) ||
          typeof answer !== "string" ||
          answer.length > 8000 || !answer.trim()) {
        throw new ReportedError("That application question is unavailable.");
      }
      scan.answerMatches = { [fieldKey]: answer };
    }

    await requireTab(tab.id, tab.url);
    assertDataEpoch(epoch);
    const record = { topUrl: tab.url, target: scan.target };
    await saveTabData(tab.id, { active: record, detected: record });
    await assertFrameAvailable(tab, scan.target);
    assertDataEpoch(epoch);
    return await send(tab.id, "start", { expectedUrl: scan.target.url, documentKey: scan.documentKey, formKey: scan.report.formKey,
      profile: scan.pageProfile, answerMatches: scan.answerMatches, fieldKeys, attachment, overwrite },
    applicationChannel, scan.target);
  } finally {
    activeStarts.delete(tab.id);
  }
}

async function startSkills(tab, profile, epoch) {
  assertDataEpoch(epoch);
  if (!workdaySkillsUrl(tab.url)) throw new ReportedError("Skills Only is available on supported Workday sites.");
  if (!profile.skills.length) throw new ReportedError("Add skills to this profile first.");
  if (activeStarts.has(tab.id)) {
    throw new ReportedError("Stop the current page run before starting Skills Only.");
  }
  activeStarts.add(tab.id);
  try {
    const data = await readTabData(tab.id);
    if ((await tryStatus(tab.id, applicationChannel, targetOnTab(data.active, tab))).phase === "running") {
      throw new ReportedError("Stop the current page run before starting Skills Only.");
    }
    await chrome.scripting.executeScript({ target: { tabId: tab.id }, files: ["core.js", "content.js"] });
    await requireTab(tab.id, tab.url);
    assertDataEpoch(epoch);
    await saveTabData(tab.id, { hasSkills: true });
    assertDataEpoch(epoch);
    return await send(tab.id, "fill", { expectedUrl: tab.url,
      text: profile.skills.map(({ label }) => label).join("\n") }, "workday-skills");
  } finally {
    activeStarts.delete(tab.id);
  }
}

async function configureAuto(tab, request) {
  const epoch = dataEpoch;
  assertDataEpoch(epoch);
  if (!request.enabled) {
    const { auto } = await readTabData(tab.id);
    await saveTabData(tab.id, { auto: null });
    if (auto?.target) {
      try { await send(tab.id, "watch", { enabled: false }, applicationChannel, auto.target); } catch { /* frame gone */ }
    }
    return { enabled: false };
  }
  const scope = applicationScope(tab.url);
  if (!scope) throw new ReportedError("This application does not expose a stable job identifier.");
  const profile = await selectedProfile(request.profileId);
  const granted = await chrome.permissions.contains({ origins: [permissionPattern(tab.url)] });
  if (!granted) throw new ReportedError("Site access is required for automatic step detection.");
  const scan = await inspected(tab, profile);
  requireForm(scan);
  assertDataEpoch(epoch);
  await saveTabData(tab.id, { auto: { scope, profileId: profile.id, expires: Date.now() + autoMaxAge,
    sourceDocument: scan.documentKey, target: scan.target } });
  assertDataEpoch(epoch);
  await send(tab.id, "watch", { expectedUrl: scan.target.url, documentKey: scan.documentKey, enabled: true },
    applicationChannel, scan.target);
  return { enabled: true };
}

async function autoNext(tabId, { fromMutation = false, documentKey } = {}) {
  if (clearingData || activeStarts.has(tabId)) return;
  const epoch = dataEpoch;
  const settings = await readTabData(tabId);
  if (!settings.auto) return;
  const tab = await requireTab(tabId);
  if (applicationScope(tab.url) !== settings.auto.scope || settings.auto.expires <= Date.now() ||
      !await chrome.permissions.contains({ origins: [permissionPattern(tab.url)] })) {
    await saveTabData(tabId, { auto: null });
    if (settings.auto.target) {
      try { await send(tabId, "watch", { enabled: false }, applicationChannel, settings.auto.target); } catch { /* frame gone */ }
    }
    return;
  }
  const profile = await selectedProfile(settings.auto.profileId);
  const origin = settings.auto.target?.origin ?? new URL(tab.url).origin;
  const scan = await inspected(tab, profile, { origin, source: fromMutation ? settings.auto.target : undefined });
  if (!scan.target) return;
  if (!fromMutation && settings.auto.sourceDocument === scan.documentKey) return;
  if (documentKey && scan.documentKey !== documentKey) return;
  assertDataEpoch(epoch);
  const current = (await readTabData(tabId)).auto;
  if (current?.expires !== settings.auto.expires || current?.scope !== settings.auto.scope) return;
  await send(tab.id, "watch", { expectedUrl: scan.target.url, documentKey: scan.documentKey, enabled: true },
    applicationChannel, scan.target);
  if (scan.report.formKey) {
    await startApplication(tab, profile, { expectedDocument: scan.documentKey, target: scan.target, epoch });
    await saveTabData(tabId, (data) => data.auto?.expires === current.expires
      ? { ...data, auto: { ...data.auto, sourceDocument: scan.documentKey, target: scan.target } } : undefined);
  }
}

async function clearApplicationData() {
  clearingData = true;
  dataEpoch++;
  try {
    await Promise.allSettled(tabUpdates.values());
    const entries = await chrome.storage.session.get(null);
    const keys = Object.keys(entries).filter((key) => key.startsWith("application-tab-"));
    await Promise.allSettled(keys.flatMap((key) => {
      const tabId = Number(key.slice("application-tab-".length));
      const stored = entries[key];
      return [send(tabId, "stop", {}, applicationChannel, stored.active?.target),
        send(tabId, "stop", {}, "workday-skills"),
        send(tabId, "watch", { enabled: false }, applicationChannel, stored.auto?.target)];
    }));
    await chrome.storage.session.remove(keys);
    return { cleared: true };
  } finally {
    clearingData = false;
  }
}

async function dispatch(request, sender) {
  if (request?.channel !== applicationChannel) return undefined;
  if (!extensionPage(sender)) {
    if (sender.id !== chrome.runtime.id || !Number.isInteger(sender.frameId) || !sender.tab) return undefined;
    if (request.type === "step-detected") {
      const { auto } = await readTabData(sender.tab.id);
      if (matchesSender(auto?.target, sender, request.documentKey)) {
        await autoNext(sender.tab.id, { fromMutation: true, documentKey: request.documentKey });
      }
    } else if (!clearingData && request.type === "run-summary" && terminal.has(request.run?.phase)) {
      await saveTabData(sender.tab.id, (data) => {
        if (!matchesSender(data.active?.target, sender, request.run.documentKey)) return undefined;
        return { ...data, active: null, last: { scope: applicationScope(data.active.topUrl) ?? data.active.topUrl,
          phase: request.run.phase, counts: request.run.report?.counts } };
      });
    }
    return undefined;
  }
  if (request.type === "clear-application-data" && new URL(sender.url).pathname === "/profile/privacy.html") {
    return clearApplicationData();
  }
  const tab = await requireTab(request.tabId, request.expectedUrl);
  const epoch = dataEpoch;
  switch (request.type) {
    case "status": {
      const data = await readTabData(tab.id);
      const active = targetOnTab(data.active, tab);
      const [run, skills] = await Promise.all([
        active ? send(tab.id, "status", { expectedUrl: active.url, documentKey: active.documentKey }, applicationChannel, active)
          : tryStatus(tab.id, applicationChannel, targetOnTab(data.detected, tab)),
        tryStatus(tab.id, "workday-skills"),
      ]);
      return { run, skills, last: data.last?.scope === (applicationScope(tab.url) ?? tab.url) ? data.last : null,
        auto: data.auto?.scope === applicationScope(tab.url) && data.auto.expires > Date.now() };
    }
    case "scan": {
      const scan = await inspected(tab, await selectedProfile(request.profileId));
      await rememberDetection(tab, scan);
      return userScan(scan);
    }
    case "fill":
      if (typeof request.documentKey !== "string" || !request.documentKey) throw staleFrame();
      return startApplication(tab, await selectedProfile(request.profileId), {
        expectedDocument: request.documentKey, overwrite: request.overwrite === true, epoch,
      });
    case "skills":
      return startSkills(tab, await selectedProfile(request.profileId), epoch);
    case "attach":
      if (!request.documentKey || !request.fieldKey || typeof request.documentId !== "string" || !request.documentId) {
        throw new ReportedError("Choose a document and its application field.");
      }
      return startApplication(tab, await selectedProfile(request.profileId), {
        expectedDocument: request.documentKey, fieldKey: request.fieldKey, attachment: request.documentId, epoch,
      });
    case "approved-answer":
      if (!request.documentKey || !request.fieldKey || typeof request.questionLabel !== "string" ||
          typeof request.answer !== "string" || !request.answer.trim()) {
        throw new ReportedError("Choose an application question and enter an answer.");
      }
      return startApplication(tab, await selectedProfile(request.profileId), {
        expectedDocument: request.documentKey, fieldKey: request.fieldKey, answer: request.answer,
        questionLabel: request.questionLabel, epoch,
      });
    case "stop": {
      const data = await readTabData(tab.id);
      const target = targetOnTab(data.active, tab) ?? targetOnTab(data.detected, tab);
      await Promise.allSettled([send(tab.id, "stop", {}, applicationChannel, target),
        send(tab.id, "stop", {}, "workday-skills")]);
      return { stopped: true };
    }
    case "auto":
      return configureAuto(tab, request);
    case "job-context": {
      const scan = await inspected(tab, await selectedProfile(request.profileId));
      requireForm(scan);
      await rememberDetection(tab, scan);
      const context = scan.target.frameId === 0
        ? await send(tab.id, "job-context", { expectedUrl: scan.target.url, documentKey: scan.documentKey },
          applicationChannel, scan.target)
        : await send(tab.id, "job-context", { expectedUrl: tab.url });
      return { ...context, documentKey: scan.documentKey, questions: scan.questions };
    }
  }
  return undefined;
}

function matchesSender(target, sender, documentKey) {
  return target?.documentKey === documentKey && target?.frameId === sender.frameId &&
    target?.url === sender.url && (!target.documentId || target.documentId === sender.documentId);
}

chrome.runtime.onMessage.addListener((request, sender, respond) => {
  if (request?.channel !== applicationChannel) return;
  void dispatch(request, sender).then((value) => respond({ ok: true, value }), (error) => {
    respond({ ok: false, code: error.code,
      message: error instanceof ReportedError || error instanceof RoutingError ? error.message :
        "The extension could not prepare this autofill run. Detect fields again and retry." });
  });
  return true;
});

chrome.tabs.onUpdated.addListener((tabId, changes) => {
  if (changes.status === "complete") void autoNext(tabId).catch(() => {});
});
chrome.tabs.onRemoved.addListener((tabId) => {
  void chrome.storage.session.remove(currentDataKey(tabId));
});
