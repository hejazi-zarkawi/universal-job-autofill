export const UPDATE_KEY = "jobApplicationUpdatePreferences";
export const UPDATE_ORIGIN = "https://api.github.com/*";
export const RELEASES_URL = "https://github.com/hejazi-zarkawi/universal-job-autofill/releases";
const latestApi = "https://api.github.com/repos/hejazi-zarkawi/universal-job-autofill/releases/latest";
const interval = 24 * 60 * 60 * 1000;
const versionFormat = /^(0|[1-9]\d*)\.(0|[1-9]\d*)\.(0|[1-9]\d*)$/;

function parseVersion(version) {
  if (typeof version !== "string" || !versionFormat.test(version)) return null;
  const parts = version.split(".").map(Number);
  return parts.every((part) => part <= 65535) ? parts : null;
}

export function newerVersion(installed, latest) {
  const before = parseVersion(installed);
  const after = parseVersion(latest);
  if (!before || !after) return false;
  const differing = after.findIndex((part, index) => part !== before[index]);
  return differing >= 0 && after[differing] > before[differing];
}

function readRelease(data) {
  const tag = data?.tag_name;
  if (data?.draft !== false || data?.prerelease !== false || typeof tag !== "string" ||
      !tag.startsWith("v") || !parseVersion(tag.slice(1))) return null;
  return { version: tag.slice(1), notes: typeof data.body === "string" ? data.body.slice(0, 12000) : "" };
}

function notice(installed, release) {
  return newerVersion(installed, release?.version) ? {
    version: release.version,
    notes: typeof release.notes === "string" ? release.notes.slice(0, 12000) : "",
    url: RELEASES_URL + "/tag/v" + release.version,
  } : null;
}

export async function readUpdateOptions(storage = chrome.storage.local) {
  return (await storage.get(UPDATE_KEY))[UPDATE_KEY] ?? {};
}

export async function setUpdateEnabled(enabled, storage = chrome.storage.local) {
  const options = await readUpdateOptions(storage);
  await storage.set({ [UPDATE_KEY]: { ...options, enabled: enabled === true } });
}

export async function checkForUpdate({
  manual = false, storage = chrome.storage.local, installed = chrome.runtime.getManifest().version,
  hasPermission = () => chrome.permissions.contains({ origins: [UPDATE_ORIGIN] }),
  fetchRelease = globalThis.fetch, now = Date.now(),
} = {}) {
  const options = await readUpdateOptions(storage);
  if (!manual && options.enabled !== true) return { status: "off", update: null };
  if (!manual && options.checkedAt <= now && now - options.checkedAt < interval) {
    return { status: options.status ?? "current", update: notice(installed, options.release) };
  }
  if (!await hasPermission()) return { status: "permission", update: null };

  let release = options.release ?? null;
  let status = "unavailable";
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), 8000);
  try {
    const response = await fetchRelease(latestApi, {
      headers: { Accept: "application/vnd.github+json" }, credentials: "omit",
      redirect: "error", referrerPolicy: "no-referrer", signal: controller.signal,
    });
    if (response.ok) {
      release = readRelease(await response.json());
      status = release ? "current" : "unavailable";
    } else if (response.status === 404) {
      release = null;
      status = "no-release";
    }
  } catch {
    // Keep a previously validated notice during transient network failures.
  } finally {
    clearTimeout(timer);
  }
  const current = await readUpdateOptions(storage);
  await storage.set({ [UPDATE_KEY]: { ...current, checkedAt: now, status, release } });
  return { status, update: notice(installed, release) };
}
