import { applicationChannel, applicationScope, eligibleUrl, permissionPattern, workdaySkillsUrl } from "./background/application.mjs";
import { loadState, PROFILE_STORAGE_KEY, saveState } from "./profile/store.mjs";
import { checkForUpdate } from "./updates/release-check.mjs";

const $ = (id) => document.getElementById(id);
void checkForUpdate().then(({ update }) => {
  if (!update) return;
  const notice = $("update-notice");
  notice.textContent = "Version " + update.version + " is available";
  notice.hidden = false;
}).catch(() => {});
const ui = {
  site: $("site"), controls: $("profile-controls"), profile: $("profile"), resume: $("resume"),
  detect: $("detect"), fill: $("fill-page"), skills: $("fill-skills"), generate: $("generate"),
  stop: $("stop"), panel: $("open-panel"), status: $("status"), progress: $("progress"), counts: $("counts"),
  review: $("review"), fieldReport: $("field-report"), skillsReport: $("skills-report"),
  overwrite: $("overwrite"), autoRow: $("auto-step-row"), auto: $("auto-step"),
  attachments: $("attachments"), field: $("attachment"), document: $("document-choice"),
  attach: $("attach"), attachmentHelp: $("attachment-help"), confirmation: $("attach-confirm"),
  destination: $("attachment-destination"),
  embeddedAccess: $("embedded-access"), embeddedSite: $("embedded-site"), allowEmbedded: $("allow-embedded"),
};

const statusLabels = {
  ready: "Ready", "needs-value": "Missing profile value", review: "Review", blocked: "Manual only",
  filled: "Filled", existing: "Kept existing value", skipped: "Skipped", failed: "Failed",
  cancelled: "Stopped",
};
const skillLabels = {
  added: "Added", existing: "Already selected", unmatched: "No unique match", unconfirmed: "Selection unconfirmed",
};
const reviewReasons = {
  "competing-matches": "Multiple possible profile fields",
  "explicit-answer-and-matching-country-required": "Add an explicit answer and country",
  "explicit-file-approval-required": "Use the file approval action",
  "file-type-not-accepted": "The application restricts this file type",
  "manual-file-selection": "Use the application's file picker",
  "no-unique-option": "Select an option manually",
  "value-unconfirmed": "The site did not confirm the value",
};
let tab;
let stored;
let latestScan;
let latestStatus;
let preference;
let busy = false;
let timer;
let pendingAttachment;

function profile() {
  return stored?.state.profiles.find(({ id }) => id === stored.state.activeProfileId);
}

function options(select, records, id) {
  select.replaceChildren(...records.map(({ name, id: value }) => new Option(name, value)));
  if (id) select.value = id;
}

function setProfile() {
  const active = profile();
  if (!active) return;
  options(ui.profile, stored.state.profiles, active.id);
  options(ui.resume, [{ id: "", name: "Choose a resume" }, ...active.resumes.map((resume) => ({
    id: resume.id, name: resume.label || resume.name,
  }))], active.activeResumeId);
  if (!active.activeResumeId) ui.resume.value = "";
}

function fieldReport(report) {
  const fields = report?.fields ?? [];
  const counts = report?.counts ?? {};
  const display = {
    detected: counts.total ?? fields.length,
    ready: counts.ready ?? 0,
    filled: counts.filled ?? 0,
    skipped: (counts.skipped ?? 0) + (counts.existing ?? 0) + (counts.cancelled ?? 0),
    failed: counts.failed ?? 0,
    review: (counts.review ?? 0) + (counts.blocked ?? 0) + (counts["needs-value"] ?? 0),
  };
  for (const item of ui.counts.querySelectorAll("[data-count]")) {
    item.textContent = String(display[item.dataset.count]);
  }
  ui.counts.hidden = !report;
  ui.review.hidden = fields.length === 0;
  ui.fieldReport.replaceChildren(...fields.map((field) => {
    const row = document.createElement("li");
    const reason = field.reasons?.map((code) => reviewReasons[code]).find(Boolean);
    row.textContent = field.label + " — " + (statusLabels[field.status] ?? "Review") +
      (reason ? ". " + reason + "." : "");
    return row;
  }));
}

function skillsReport(run) {
  const results = run?.results;
  ui.skillsReport.hidden = !results;
  const open = new Set([...ui.skillsReport.querySelectorAll("details[open]")].map((item) => item.dataset.group));
  ui.skillsReport.replaceChildren();
  for (const [key, label] of Object.entries(skillLabels)) {
    const values = results?.[key] ?? [];
    if (!values.length) continue;
    const group = document.createElement("details");
    group.dataset.group = key;
    group.open = open.has(key);
    const summary = document.createElement("summary");
    summary.textContent = label + " (" + values.length + ")";
    const list = document.createElement("ul");
    for (const item of values) {
      const row = document.createElement("li");
      row.textContent = item;
      list.append(row);
    }
    group.append(summary, list);
    ui.skillsReport.append(group);
  }
}

function activeRun() {
  if (latestStatus?.run?.phase === "running") return latestStatus.run;
  if (latestStatus?.skills?.phase === "running") return latestStatus.skills;
  if (preference === "skills" && latestStatus?.skills?.phase !== "idle") return latestStatus?.skills;
  if (latestStatus?.run?.phase !== "idle") return latestStatus?.run;
  return latestStatus?.skills?.phase !== "idle" ? latestStatus?.skills : undefined;
}

function selectedField() {
  return latestScan?.attachments?.find(({ key }) => key === ui.field.value);
}

function updateAttachmentDocuments() {
  const field = selectedField();
  const selected = profile();
  const documents = field?.kind === "coverLetter" ? selected?.coverLetters : selected?.resumes;
  const id = field?.kind === "resume" ? selected?.activeResumeId : ui.document.value;
  options(ui.document, (documents ?? []).map((item) => ({ id: item.id, name: item.label || item.name })), id);
  if (!ui.document.value && ui.document.options.length) ui.document.selectedIndex = 0;
  ui.attachmentHelp.textContent = ui.document.value ? "Review the file and destination before attaching it." :
    "Add a document to this profile or use the file picker on the application.";
}

function renderScan(scan) {
  latestScan = scan;
  const currentKey = ui.field.value;
  options(ui.field, (scan.attachments ?? []).map(({ key, label }) => ({ name: label, id: key })), currentKey);
  if (!ui.field.value && ui.field.options.length) ui.field.selectedIndex = 0;
  updateAttachmentDocuments();
  ui.attachments.hidden = !scan.attachments?.length;
}

function render(message) {
  const url = eligibleUrl(tab?.url);
  const run = activeRun();
  const isRunning = run?.phase === "running";
  const report = run?.report ?? latestScan?.report;
  const counts = report?.counts ?? {};
  const sites = latestScan?.embeddedAccess ?? [];
  ui.site.textContent = url ? [url.hostname, report?.ats?.label].filter(Boolean).join(" · ") : "No accessible application site";
  ui.controls.disabled = false;
  ui.profile.disabled = ui.resume.disabled = !profile() || busy || Boolean(isRunning);
  ui.detect.disabled = !profile() || !url || busy || Boolean(isRunning);
  ui.fill.disabled = ui.detect.disabled || !latestScan?.documentKey || !latestScan.report?.formKey;
  ui.skills.disabled = ui.detect.disabled || !workdaySkillsUrl(tab?.url) || !profile()?.skills.length;
  ui.generate.disabled = ui.detect.disabled || !latestScan?.questions?.length;
  ui.stop.hidden = !isRunning;
  ui.attach.disabled = ui.detect.disabled || !selectedField() || !ui.document.value;
  ui.overwrite.disabled = busy || Boolean(isRunning);
  ui.embeddedAccess.hidden = !sites.length;
  ui.embeddedSite.textContent = sites.length ?
    "The application is embedded from " + sites.map(({ hostname }) => hostname).join(", ") + "." : "";
  ui.allowEmbedded.disabled = busy || Boolean(isRunning);
  ui.autoRow.hidden = !profile() || !applicationScope(tab?.url);
  ui.auto.disabled = busy || Boolean(isRunning) || !latestScan?.report?.formKey;
  ui.auto.checked = latestStatus?.auto === true;
  ui.panel.hidden = !chrome.sidePanel?.open || !tab?.id;

  fieldReport(report);
  skillsReport(latestStatus?.skills);
  const skillCount = run?.results && Object.values(run.results).reduce((total, list) => total + list.length, 0);
  ui.progress.hidden = !isRunning;
  ui.progress.max = run?.total || counts.total || 1;
  ui.progress.value = skillCount || (counts.filled ?? 0) + (counts.existing ?? 0) +
    (counts.skipped ?? 0) + (counts.failed ?? 0);
  let status = message || run?.message;
  if (!status) {
    if (isRunning) status = run.current ? "Looking up " + run.current + "…" : "Filling eligible application fields…";
    else if (run?.phase === "done") status = "Finished. Review the application before continuing.";
    else if (run?.phase === "stopped") status = "Autofill stopped.";
    else if (sites.length) status = "Grant access to detect fields in the embedded application.";
    else if (report?.formKey) status = "Review the detected fields or start autofill.";
    else if (latestStatus?.last?.counts?.filled) {
      status = String(latestStatus.last.counts.filled) + " fields filled on the preceding step.";
    } else if (tab?.id && !tab.url) status = "Click the extension’s toolbar icon on the application tab to grant temporary access.";
    else status = url ? "Open an application form to detect its fields." : "Switch to an HTTPS job application tab.";
  }
  ui.status.textContent = status;
}

async function send(type, payload = {}) {
  let response;
  try {
    response = await chrome.runtime.sendMessage({ channel: applicationChannel, type, tabId: tab?.id,
      expectedUrl: tab?.url, profileId: profile()?.id, ...payload });
  } catch (error) {
    throw new Error("The extension background service disconnected. Reopen the extension and detect fields again.", { cause: error });
  }
  if (!response) throw new Error("The extension background service did not reply. Reopen the extension and try again.");
  if (!response.ok) throw new Error(response.message);
  return response.value;
}

async function scan() {
  renderScan(await send("scan"));
}

function schedulePoll() {
  clearTimeout(timer);
  if (activeRun()?.phase === "running") timer = setTimeout(poll, 350);
  else if (latestStatus?.auto) timer = setTimeout(poll, 1000);
}

async function poll() {
  clearTimeout(timer);
  if (!eligibleUrl(tab?.url)) return;
  try {
    latestStatus = await send("status");
    render();
    schedulePoll();
  } catch (error) {
    render(error.message);
  }
}

async function handle(action) {
  if (busy) return;
  busy = true;
  render();
  let status;
  try {
    status = await action();
  } catch (error) {
    status = error.message;
  } finally {
    busy = false;
    render(status);
    schedulePoll();
  }
}

async function setTab(active) {
  clearTimeout(timer);
  tab = active;
  latestScan = undefined;
  latestStatus = undefined;
  preference = undefined;
  pendingAttachment = undefined;
  ui.attachments.hidden = true;
  ui.overwrite.checked = false;
  let status;
  if (eligibleUrl(tab?.url)) {
    try {
      latestStatus = await send("status");
    } catch (error) {
      status = error.message;
    }
    if (activeRun()?.phase !== "running") {
      try {
        await scan();
        status = undefined;
      } catch (error) {
        status = error.message;
      }
    }
  }
  render(status);
  schedulePoll();
}

async function activeTab() {
  return (await chrome.tabs.query({ active: true, currentWindow: true }))[0];
}

function recordsForDocument() {
  const field = selectedField();
  return field?.kind === "coverLetter" ? profile()?.coverLetters : profile()?.resumes;
}

ui.profile.addEventListener("change", () => {
  const id = ui.profile.value;
  void handle(async () => {
    if (latestStatus?.auto) await send("auto", { enabled: false });
    try {
      stored = await saveState({ ...stored.state, activeProfileId: id }, { expectedRevision: stored.revision });
    } catch (error) {
      stored = await loadState();
      setProfile();
      throw error;
    }
    setProfile();
    latestStatus = { ...latestStatus, run: { phase: "idle" }, skills: { phase: "idle" }, auto: false };
    if (eligibleUrl(tab?.url)) await scan();
  });
});

ui.resume.addEventListener("change", () => {
  const currentId = profile().id;
  const resumeId = ui.resume.value || null;
  void handle(async () => {
    const profiles = stored.state.profiles.map((entry) => entry.id === currentId ?
      { ...entry, activeResumeId: resumeId } : entry);
    try {
      stored = await saveState({ ...stored.state, profiles }, { expectedRevision: stored.revision });
    } finally {
      setProfile();
      updateAttachmentDocuments();
    }
  });
});

function openProfile(fragment = "") {
  void chrome.tabs.create({ url: chrome.runtime.getURL("profile/editor.html") + fragment });
}
$("manage").addEventListener("click", () => openProfile());
$("upload").addEventListener("click", () => openProfile("#resumes"));
ui.panel.addEventListener("click", () => {
  void chrome.sidePanel.open({ tabId: tab.id }).catch(() => render("The side panel is not available on this tab."));
});
ui.detect.addEventListener("click", () => void handle(async () => {
  latestStatus = { ...latestStatus, run: { phase: "idle" }, skills: { phase: "idle" } };
  await scan();
}));
ui.fill.addEventListener("click", () => void handle(async () => {
  preference = "page";
  const run = await send("fill", { documentKey: latestScan?.documentKey, overwrite: ui.overwrite.checked });
  latestStatus = { ...latestStatus, run };
  ui.overwrite.checked = false;
}));
ui.skills.addEventListener("click", () => void handle(async () => {
  preference = "skills";
  latestStatus = { ...latestStatus, skills: await send("skills") };
}));
ui.stop.addEventListener("click", () => void handle(async () => {
  await send("stop");
  await poll();
}));
ui.field.addEventListener("change", () => { updateAttachmentDocuments(); render(); });
ui.document.addEventListener("change", () => render());
ui.attach.addEventListener("click", () => {
  const field = selectedField();
  const file = recordsForDocument()?.find(({ id }) => id === ui.document.value);
  if (!field || !file || !latestScan?.documentKey) return;
  pendingAttachment = { fieldKey: field.key, documentId: file.id, documentKey: latestScan.documentKey };
  const host = eligibleUrl(tab.url).hostname;
  const destination = latestScan.embeddedHost && latestScan.embeddedHost !== host
    ? latestScan.embeddedHost + " (embedded on " + host + ")" : host;
  ui.destination.textContent = "Attach " + file.name + " to " + field.label + " on " + destination + "?";
  ui.confirmation.returnValue = "";
  ui.confirmation.showModal();
});
ui.confirmation.addEventListener("close", () => {
  const attachment = pendingAttachment;
  pendingAttachment = undefined;
  if (ui.confirmation.returnValue !== "attach" || !attachment) return;
  void handle(async () => {
    preference = "page";
    latestStatus = { ...latestStatus, run: await send("attach", attachment) };
  });
});
ui.generate.addEventListener("click", () => {
  const target = new URL(chrome.runtime.getURL("answers/ai.html"));
  target.searchParams.set("tab", String(tab.id));
  target.searchParams.set("profile", profile().id);
  void chrome.tabs.create({ url: target.href });
});
ui.allowEmbedded.addEventListener("click", () => {
  const origins = latestScan?.embeddedAccess?.map(({ pattern }) => pattern);
  if (!origins?.length) return;
  const permission = chrome.permissions.request({ origins });
  void handle(async () => {
    if (!await permission) return "Embedded application access was declined.";
    await scan();
  });
});
ui.auto.addEventListener("change", () => {
  const enabled = ui.auto.checked;
  const origin = permissionPattern(tab?.url);
  const permission = enabled && origin
    ? chrome.permissions.request({ origins: [origin] })
    : Promise.resolve(true);
  void handle(async () => {
    if (!await permission) return "Site permission was declined.";
    const result = await send("auto", { enabled });
    latestStatus = { ...latestStatus, auto: result.enabled };
    return result.enabled ? "New steps in this application can autofill." : "Automatic new-step fills are off.";
  });
});

chrome.tabs.onActivated?.addListener(() => {
  if (!busy) void activeTab().then(setTab).catch(() => {});
});
chrome.tabs.onUpdated?.addListener((tabId, changes) => {
  if (!busy && tabId === tab?.id && changes.url) {
    void activeTab().then(setTab).catch(() => {});
  }
});
chrome.storage.onChanged?.addListener((changes, area) => {
  if (area !== "local" || !Object.hasOwn(changes, PROFILE_STORAGE_KEY) || busy || activeRun()?.phase === "running") return;
  void loadState().then(async (snapshot) => {
    stored = snapshot;
    setProfile();
    await setTab(tab);
  }).catch(() => render("Could not refresh the saved profiles. Open Manage profile to retry."));
});

Promise.all([loadState(), activeTab()]).then(async ([snapshot, current]) => {
  stored = snapshot;
  setProfile();
  await setTab(current);
}).catch(() => render("Could not load saved profiles. Open Manage profile to retry."));
