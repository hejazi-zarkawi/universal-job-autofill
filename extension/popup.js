const { defaultSkills, resultLabels, isWorkdayUrl, parseSkills } = WorkdaySkills;
const ui = {
  editor: document.getElementById("editor"),
  profile: document.getElementById("profile"),
  name: document.getElementById("profile-name"),
  skills: document.getElementById("skills"),
  skillCount: document.getElementById("skill-count"),
  newProfile: document.getElementById("new-profile"),
  save: document.getElementById("save-profile"),
  delete: document.getElementById("delete-profile"),
  profileStatus: document.getElementById("profile-status"),
  fill: document.getElementById("fill"),
  stop: document.getElementById("stop"),
  runStatus: document.getElementById("run-status"),
  results: document.getElementById("results"),
};

const storageKey = "workdaySkillProfiles";
const initialProfile = { id: "default", name: "My skills", skills: defaultSkills.join("\n") };
let settings;
let tabId;
let saving = false;
let starting = false;
let stopping = false;
let pollTimer;
let lastResults = "";
let run = { phase: "idle" };

function activeProfile() {
  return settings?.profiles.find((profile) => profile.id === settings.activeId);
}

function renderControls() {
  const skills = parseSkills(ui.skills.value);
  const selected = activeProfile();
  const running = run.phase === "running";
  const unchanged = selected?.name === ui.name.value.trim() && selected?.skills === ui.skills.value;
  ui.skillCount.textContent = skills.length + (skills.length === 1 ? " skill" : " skills");
  ui.editor.disabled = !selected || saving || starting || running;
  ui.save.disabled = unchanged;
  ui.delete.hidden = !settings || settings.profiles.length < 2;
  ui.fill.disabled = !selected || saving || starting || running || !tabId || !skills.length;
  ui.stop.hidden = !running;
  ui.stop.disabled = stopping;
}

function showProfile() {
  const profile = activeProfile();
  ui.profile.replaceChildren(...settings.profiles.map((entry) => new Option(entry.name, entry.id)));
  ui.profile.value = profile.id;
  ui.name.value = profile.name;
  ui.skills.value = profile.skills;
  renderControls();
}

function renderResults(results) {
  const signature = JSON.stringify(results);
  if (signature === lastResults) return;
  lastResults = signature;
  const open = new Set(Array.from(ui.results.querySelectorAll("details[open]"), (row) => row.dataset.key));
  ui.results.replaceChildren();
  for (const [key, label] of Object.entries(resultLabels)) {
    const skills = results?.[key];
    if (!skills?.length) continue;
    const group = document.createElement("details");
    group.dataset.key = key;
    group.open = open.has(key);
    const summary = document.createElement("summary");
    summary.textContent = label + " (" + skills.length + ")";
    const list = document.createElement("ul");
    for (const skill of skills) {
      const row = document.createElement("li");
      row.textContent = skill;
      list.append(row);
    }
    group.append(summary, list);
    ui.results.append(group);
  }
  ui.results.hidden = !ui.results.children.length;
}

function renderRun() {
  const processed = Object.values(run.results ?? {}).reduce((total, list) => total + list.length, 0);
  let status = run.message;
  if (!status) {
    switch (run.phase) {
      case "running":
        status = stopping ? "Stopping…" :
          "Looking up " + run.current + " (" + Math.min(processed + 1, run.total) + " of " + run.total + ")…";
        break;
      case "done":
        status = "Finished. Review the selections in Workday.";
        break;
      case "stopped":
        status = "Stopped after " + processed + " of " + run.total + " skills.";
        break;
      default:
        status = tabId ? "Open the step that displays the Skills field." :
          "Open a job application on a supported Workday site.";
    }
  }
  ui.runStatus.textContent = status;
  renderResults(run.results);
  renderControls();
}

function showRun(state) {
  clearTimeout(pollTimer);
  run = state ?? { phase: "idle" };
  if (run.phase !== "running") stopping = false;
  renderRun();
  if (run.phase === "running") pollTimer = setTimeout(poll, 350);
}

function send(type, data = {}) {
  return chrome.tabs.sendMessage(tabId, { channel: "workday-skills", type, ...data }, { frameId: 0 });
}

async function poll() {
  try {
    const nextRun = await send("status");
    if (!nextRun || nextRun.phase === "idle") {
      showRun({ phase: "error", message: "The Workday page changed. Open its Skills field to continue." });
      return;
    }
    showRun(nextRun);
  } catch {
    showRun({ phase: "error", message: "The Workday page changed or closed." });
  }
}

async function persist(next, successMessage) {
  saving = true;
  renderControls();
  try {
    await chrome.storage.local.set({ [storageKey]: next });
    settings = next;
    showProfile();
    ui.profileStatus.textContent = successMessage;
    return true;
  } catch {
    ui.profile.value = settings.activeId;
    ui.profileStatus.textContent = "The profile could not be saved.";
    return false;
  } finally {
    saving = false;
    renderControls();
  }
}

ui.profile.addEventListener("change", () => {
  void persist({ ...settings, activeId: ui.profile.value }, "");
});

for (const input of [ui.name, ui.skills]) {
  input.addEventListener("input", () => {
    ui.profileStatus.textContent = "";
    renderControls();
  });
}

ui.newProfile.addEventListener("click", async () => {
  const names = new Set(settings.profiles.map((profile) => profile.name.toLowerCase()));
  let name = "New profile";
  for (let index = 2; names.has(name.toLowerCase()); index++) name = "New profile " + index;
  const profile = { id: crypto.randomUUID(), name, skills: "" };
  if (await persist({ activeId: profile.id, profiles: [...settings.profiles, profile] }, "")) {
    ui.name.focus();
    ui.name.select();
  }
});

ui.save.addEventListener("click", () => {
  const name = ui.name.value.trim();
  if (!name) {
    ui.profileStatus.textContent = "Enter a profile name.";
    ui.name.focus();
    return;
  }
  if (settings.profiles.some((profile) =>
    profile.id !== settings.activeId && profile.name.toLowerCase() === name.toLowerCase())) {
    ui.profileStatus.textContent = "A profile already uses that name.";
    ui.name.focus();
    return;
  }
  const skills = parseSkills(ui.skills.value).join("\n");
  const profiles = settings.profiles.map((profile) =>
    profile.id === settings.activeId ? { ...profile, name, skills } : profile);
  void persist({ ...settings, profiles }, "Profile saved.");
});

ui.delete.addEventListener("click", () => {
  const profiles = settings.profiles.filter((profile) => profile.id !== settings.activeId);
  if (profiles.length) void persist({ activeId: profiles[0].id, profiles }, "Profile deleted.");
});

ui.fill.addEventListener("click", async () => {
  starting = true;
  renderControls();
  ui.runStatus.textContent = "Opening the Skills field…";
  try {
    await chrome.scripting.executeScript({ target: { tabId }, files: ["core.js", "content.js"] });
    showRun(await send("fill", { text: ui.skills.value }));
  } catch {
    showRun({ phase: "error", message: "Could not access this tab. Open the Skills step and reopen the extension." });
  } finally {
    starting = false;
    renderControls();
  }
});

ui.stop.addEventListener("click", async () => {
  stopping = true;
  renderRun();
  try {
    showRun(await send("stop"));
  } catch {
    showRun({ phase: "error", message: "The Workday page changed or closed." });
  }
});

async function initialize() {
  const [stored, tabs] = await Promise.all([
    chrome.storage.local.get(storageKey),
    chrome.tabs.query({ active: true, currentWindow: true }),
  ]);
  settings = stored[storageKey] ?? { activeId: initialProfile.id, profiles: [initialProfile] };
  const tab = tabs[0];
  if (tab && isWorkdayUrl(tab.url)) tabId = tab.id;
  showProfile();
  if (tabId) {
    try {
      showRun(await send("status"));
      return;
    } catch {
      // No batch has run in this document yet.
    }
  }
  renderRun();
}

initialize().catch(() => {
  ui.runStatus.textContent = "Could not load the extension. Reopen it and try again.";
});
