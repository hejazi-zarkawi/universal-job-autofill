import { checkForUpdate, readUpdateOptions, setUpdateEnabled, UPDATE_ORIGIN } from "./release-check.mjs";

const get = (id) => document.getElementById(id);
const enabled = get("enabled");
const check = get("check");
const status = get("status");
const installed = chrome.runtime.getManifest().version;
const access = { origins: [UPDATE_ORIGIN] };

get("installed").textContent = "Installed version " + installed + ".";

function show(result) {
  const update = result.update;
  get("latest").hidden = !update;
  if (update) {
    get("version").textContent = "Version " + update.version + " is available";
    get("download").href = update.url;
    get("notes").textContent = update.notes || "See GitHub for the release details.";
  }
  status.textContent = {
    current: update ? "A newer version is available." : "This version is current.",
    unavailable: "GitHub could not be checked. Try again later.",
    "no-release": "GitHub has no published stable release yet.",
    permission: "Chrome has not granted access to the GitHub API.",
  }[result.status] ?? "";
}

async function useControls(task) {
  enabled.disabled = check.disabled = true;
  try {
    await task();
  } catch {
    status.textContent = "Could not check or save the update preference.";
  } finally {
    enabled.checked = (await readUpdateOptions().catch(() => ({}))).enabled === true;
    enabled.disabled = check.disabled = false;
  }
}

enabled.addEventListener("change", () => {
  const wanted = enabled.checked;
  const permission = wanted ? chrome.permissions.request(access) : Promise.resolve(true);
  void useControls(async () => {
    if (!await permission) {
      status.textContent = "GitHub access was declined.";
      return;
    }
    await setUpdateEnabled(wanted);
    if (wanted) show(await checkForUpdate({ manual: true, installed }));
    else status.textContent = "Automatic update checks are off.";
  });
});

check.addEventListener("click", () => {
  const permission = chrome.permissions.request(access);
  void useControls(async () => {
    if (!await permission) {
      status.textContent = "GitHub access was declined.";
      return;
    }
    status.textContent = "Checking GitHub…";
    show(await checkForUpdate({ manual: true, installed }));
  });
});

void useControls(async () => show(await checkForUpdate({ installed })));
