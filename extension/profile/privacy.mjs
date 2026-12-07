import { applicationChannel } from "../background/application.mjs";
import { deleteProfileData, exportBackup, inspectBackup, loadState, restoreBackup } from "./store.mjs";
import { UPDATE_KEY } from "../updates/release-check.mjs";

const get = (id) => document.getElementById(id);
const ui = {
  includeResumes: get("include-resumes"),
  download: get("download-backup"),
  exportStatus: get("export-status"),
  file: get("backup-file"),
  preview: get("restore-preview"),
  previewSummary: get("preview-summary"),
  previewProfiles: get("preview-profiles"),
  previewMissing: get("preview-missing"),
  restoreModes: [...document.querySelectorAll("input[name=restore-mode]")],
  replaceConfirmation: get("replace-confirmation"),
  confirmReplace: get("confirm-replace"),
  restore: get("restore-backup"),
  restoreStatus: get("restore-status"),
  permissions: get("site-access-list"),
  permissionsStatus: get("permissions-status"),
  confirmDelete: get("confirm-delete"),
  delete: get("delete-data"),
  deleteStatus: get("delete-status"),
};
const aiKeys = ["jobApplicationAiSettings", "jobApplicationAiKey"];
let backup;
let busy = false;

function setStatus(element, message = "", kind = "") {
  element.textContent = message;
  element.dataset.kind = kind;
}

function restoreMode() {
  return ui.restoreModes.find((input) => input.checked)?.value;
}

function updateControls() {
  const replace = restoreMode() === "replace";
  ui.replaceConfirmation.hidden = !replace;
  ui.includeResumes.disabled = busy;
  ui.download.disabled = busy;
  ui.file.disabled = busy;
  ui.confirmReplace.disabled = busy;
  ui.restoreModes.forEach((control) => { control.disabled = busy; });
  ui.restore.disabled = busy || !backup || (replace && !ui.confirmReplace.checked);
  ui.confirmDelete.disabled = busy;
  ui.delete.disabled = busy || !ui.confirmDelete.checked;
  ui.permissions.querySelectorAll("button").forEach((button) => { button.disabled = busy; });
}

async function runAction(status, operation) {
  if (busy) return;
  busy = true;
  updateControls();
  try {
    await operation();
  } catch (error) {
    setStatus(status, error?.message || "The operation could not finish. Try again.", "error");
  } finally {
    busy = false;
    updateControls();
  }
}

function downloadJson(text) {
  const url = URL.createObjectURL(new Blob([text], { type: "application/json" }));
  const link = document.createElement("a");
  link.href = url;
  link.download = "job-application-autofill-backup.json";
  link.click();
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function resetBackup({ clearFile = false } = {}) {
  backup = undefined;
  ui.preview.hidden = true;
  ui.previewProfiles.replaceChildren();
  ui.restoreModes[0].checked = true;
  ui.confirmReplace.checked = false;
  if (clearFile) ui.file.value = "";
}

function count(value, singular, plural = singular + "s") {
  return value + " " + (value === 1 ? singular : plural);
}

function showBackup(summary) {
  ui.previewSummary.textContent = count(summary.profileCount, "profile") + " and " +
    count(summary.documentCount, "resume file") + " included.";
  const list = document.createDocumentFragment();
  for (const name of summary.profileNames) {
    const item = document.createElement("li");
    item.textContent = name;
    list.append(item);
  }
  ui.previewProfiles.replaceChildren(list);
  ui.previewMissing.hidden = !summary.missingDocumentCount;
  ui.previewMissing.textContent = summary.missingDocumentCount
    ? count(summary.missingDocumentCount, "resume file") +
      " missing from this backup. Add those files again after restoring the profiles."
    : "";
  ui.preview.hidden = false;
}

function manifestCovers(origin, patterns) {
  if (patterns.includes(origin)) return true;
  const webOrigin = /^(https?):\/\/([^/]+)\/\*$/.exec(origin);
  if (!webOrigin) return false;
  const [, scheme, host] = webOrigin;
  return patterns.some((pattern) => {
    if (pattern === "<all_urls>") return true;
    const webPattern = /^(\*|https?):\/\/([^/]+)\/\*$/.exec(pattern);
    if (!webPattern || ![scheme, "*"].includes(webPattern[1])) return false;
    const patternHost = webPattern[2];
    return patternHost === "*" || patternHost === host || (patternHost.startsWith("*.") &&
      (host === patternHost.slice(2) || host.endsWith(patternHost.slice(1))));
  });
}

async function optionalOrigins() {
  const manifest = chrome.runtime.getManifest();
  const { origins = [] } = await chrome.permissions.getAll();
  const required = manifest.host_permissions ?? [];
  const optional = manifest.optional_host_permissions ?? [];
  return [...new Set(origins)].filter((origin) => manifestCovers(origin, optional) &&
    !manifestCovers(origin, required)).sort();
}

async function removeOrigin(origin) {
  if (!(await chrome.permissions.remove({ origins: [origin] }))) {
    throw new Error("Chrome could not revoke access for " + origin + ".");
  }
}

async function showOrigins(message) {
  try {
    const origins = await optionalOrigins();
    ui.permissions.replaceChildren(...origins.map((origin) => {
      const item = document.createElement("li");
      const label = document.createElement("span");
      label.textContent = origin;
      const button = document.createElement("button");
      button.type = "button";
      button.className = "button";
      button.textContent = "Revoke";
      button.setAttribute("aria-label", "Revoke access to " + origin);
      button.addEventListener("click", () => runAction(ui.permissionsStatus, async () => {
        await removeOrigin(origin);
        await showOrigins("Revoked access to " + origin + ".");
        ui.permissionsStatus.focus();
      }));
      item.append(label, button);
      return item;
    }));
    setStatus(ui.permissionsStatus, message ?? (origins.length ? "" : "No optional site access is granted."));
    updateControls();
  } catch {
    setStatus(ui.permissionsStatus, "Could not read Chrome’s site access settings.", "error");
  }
}

async function clearApplicationProgress() {
  const result = await chrome.runtime.sendMessage({ channel: applicationChannel, type: "clear-application-data" });
  if (!result?.ok || !result.value?.cleared) throw new Error("Could not clear autofill progress.");
}

async function clearAiData() {
  await Promise.all([chrome.storage.local.remove([...aiKeys, UPDATE_KEY]), chrome.storage.session?.remove(aiKeys)]);
}

async function revokeOptionalOrigins() {
  const origins = await optionalOrigins();
  const outcomes = await Promise.allSettled(origins.map(removeOrigin));
  if (outcomes.some((result) => result.status === "rejected")) {
    throw new Error("Chrome could not revoke all optional site access.");
  }
}

ui.download.addEventListener("click", () => runAction(ui.exportStatus, async () => {
  const includeDocuments = ui.includeResumes.checked;
  setStatus(ui.exportStatus, "Preparing backup…");
  const output = await exportBackup({ includeDocuments });
  downloadJson(output);
  setStatus(ui.exportStatus, "Backup download started.");
}));

ui.file.addEventListener("change", () => runAction(ui.restoreStatus, async () => {
  const file = ui.file.files[0];
  resetBackup();
  setStatus(ui.restoreStatus);
  if (!file) return;
  setStatus(ui.restoreStatus, "Checking backup…");
  try {
    const [summary, { revision }] = await Promise.all([inspectBackup(file), loadState()]);
    backup = { file, revision };
    showBackup(summary);
    setStatus(ui.restoreStatus);
  } catch (error) {
    resetBackup({ clearFile: true });
    throw error;
  }
}));

for (const radio of ui.restoreModes) {
  radio.addEventListener("change", () => {
    ui.confirmReplace.checked = false;
    updateControls();
  });
}
ui.confirmReplace.addEventListener("change", updateControls);
ui.confirmDelete.addEventListener("change", updateControls);
ui.restore.addEventListener("click", () => runAction(ui.restoreStatus, async () => {
  const mode = restoreMode();
  if (!backup || (mode === "replace" && !ui.confirmReplace.checked)) return;
  setStatus(ui.restoreStatus, "Restoring backup…");
  try {
    await restoreBackup(backup.file, { mode, expectedRevision: backup.revision });
  } catch (error) {
    if (error.name === "ProfileConflictError") {
      resetBackup({ clearFile: true });
      throw new Error("Profiles changed while the backup was open. Choose the backup file again before restoring.", { cause: error });
    }
    throw error;
  }
  resetBackup({ clearFile: true });
  setStatus(ui.restoreStatus, "Backup restored.");
}));

ui.delete.addEventListener("click", () => runAction(ui.deleteStatus, async () => {
  if (!ui.confirmDelete.checked) return;
  setStatus(ui.deleteStatus, "Deleting local data…");
  const application = await Promise.allSettled([clearApplicationProgress()]);
  const cleanup = await Promise.allSettled([deleteProfileData(), clearAiData(), revokeOptionalOrigins()]);
  const labels = ["autofill progress", "profiles and resume files", "AI settings and credentials", "optional site access"];
  const incomplete = [...application, ...cleanup].flatMap((result, index) =>
    result.status === "rejected" ? [labels[index]] : []);
  resetBackup({ clearFile: true });
  ui.includeResumes.checked = false;
  ui.confirmDelete.checked = false;
  await showOrigins();
  if (incomplete.length) {
    setStatus(ui.deleteStatus, "Could not remove " + incomplete.join(", ") + ". Confirm deletion to retry.", "error");
    return;
  }
  setStatus(ui.deleteStatus, "Local data deleted. The default skills profile is ready.");
}));

ui.permissionsStatus.tabIndex = -1;
function refreshOrigins() {
  if (!busy) void showOrigins();
}
chrome.permissions.onAdded?.addListener(refreshOrigins);
chrome.permissions.onRemoved?.addListener(refreshOrigins);
void showOrigins();
