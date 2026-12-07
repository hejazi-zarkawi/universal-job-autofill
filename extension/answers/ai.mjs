import { applicationChannel } from "../background/application.mjs";
import { readDocument } from "../profile/documents.mjs";
import { loadState } from "../profile/store.mjs";
import { parseResume } from "../resume/index.mjs";
import { AI_PROVIDERS, generateAnswer, prepareAnswerRequest } from "./providers.mjs";

const settingsKey = "jobApplicationAiSettings";
const credentialKey = "jobApplicationAiKey";
const $ = (id) => document.getElementById(id);
const params = new URL(location.href).searchParams;
const requestedTab = Number(params.get("tab"));
const tabId = Number.isSafeInteger(requestedTab) && requestedTab > 0 ? requestedTab : undefined;
const requestedProfile = params.get("profile");
const wordSegments = new Intl.Segmenter(undefined, { granularity: "word" });
let profile;
let tab;
let context;
let facts = [];
let credentials = {};
let settings;
let initialized = false;
let saving = false;
let prepared;
let generation;
let preparing = false;
let inserting = false;
let draftTarget;
let configuration = 0;

function message(text = "", error = false) {
  $("status").textContent = text;
  $("status").dataset.error = String(error);
}

function updateControls() {
  const provider = AI_PROVIDERS[$("provider").value];
  const enabled = $("enabled").checked;
  const editing = initialized && !saving;
  $("provider-settings").disabled = !editing;
  $("key-label").hidden = !provider?.requiresKey;
  $("remember-label").hidden = !provider?.requiresKey || !chrome.storage.session;
  $("prepare").disabled = !editing || !enabled || !context?.questions?.length || Boolean(generation) || preparing || inserting;
  $("preview-area").hidden = !prepared && !generation;
  $("approve").disabled = !editing || !enabled || !prepared || Boolean(generation);
  $("cancel").hidden = !generation;
  $("cancel").disabled = generation?.signal.aborted ?? false;
  $("draft-area").hidden = !draftTarget;
  updateDraftLength();
}

function invalidateRequest({ notice = false } = {}) {
  const hadRequest = prepared || generation || preparing;
  configuration += 1;
  prepared = undefined;
  generation?.abort();
  if (notice && hadRequest) message("Request edited. Preview it again before sending.");
  updateControls();
}

function clearDraft() {
  draftTarget = undefined;
  $("draft").value = "";
}

function countWords(text) {
  return [...wordSegments.segment(text)].filter(({ isWordLike }) => isWordLike).length;
}

function updateDraftLength() {
  const text = $("draft").value.trim();
  const words = text ? countWords(text) : 0;
  const allowed = Boolean(draftTarget && words <= draftTarget.maxWords && text.length <= draftTarget.maxCharacters);
  $("draft").disabled = inserting;
  $("insert").disabled = !$("enabled").checked || inserting || !allowed || !text;
  $("draft-length").dataset.overLimit = String(!allowed);
  $("draft-length").textContent = draftTarget ?
    `${words} / ${draftTarget.maxWords} words · ${text.length} / ${draftTarget.maxCharacters} characters` : "";
}

function factList(source) {
  const list = [];
  const add = (label, value) => {
    if (typeof value === "string" && value.trim() && list.length < 24) {
      list.push({ label, text: value.trim().slice(0, 4000) });
    }
  };
  add("Professional summary", source.professional?.summary);
  for (const entry of source.employment ?? []) {
    const context = [entry.title, entry.company].filter(Boolean).join(" at ");
    const details = [entry.responsibilities, entry.achievements].filter(Boolean).join("\n");
    if (context) add("Employment", "Role: " + context + (details ? "\n" + details : ""));
  }
  for (const entry of source.projects ?? []) {
    add("Project", "Project: " + entry.name + (entry.description ? "\n" + entry.description : ""));
  }
  for (const entry of source.education ?? []) {
    const text = [entry.degree, entry.specialization, entry.institution].filter(Boolean).join(", ");
    if (text) add("Education", "Education: " + text);
  }
  for (const entry of source.achievements ?? []) {
    add("Achievement", "Achievement: " + entry.title + (entry.description ? "\n" + entry.description : ""));
  }
  for (const entry of source.certifications ?? []) {
    add("Certification", "Certification: " + entry.name + (entry.issuer ? " (" + entry.issuer + ")" : ""));
  }
  if (source.skills?.length) add("Technical skills", "Skills: " + source.skills.map(({ label }) => label).join(", "));
  for (const entry of source.answers ?? []) add("Saved answer — " + entry.question.slice(0, 100), entry.answer);
  return list;
}

function renderFacts() {
  const root = $("facts");
  root.replaceChildren(...facts.map(({ label, text }, index) => {
    const wrapper = document.createElement("label");
    wrapper.className = "check";
    const check = document.createElement("input");
    check.type = "checkbox";
    check.value = String(index);
    const description = document.createElement("span");
    description.textContent = label + " — " + text;
    wrapper.append(check, description);
    return wrapper;
  }));
  if (!facts.length) root.textContent = "Add experience, skills, projects, or saved answers to this profile.";
}

function send(type, value = {}) {
  return chrome.runtime.sendMessage({ channel: applicationChannel, type, tabId, expectedUrl: tab?.url,
    profileId: profile?.id, ...value }).then((result) => {
    if (!result?.ok) throw new Error(result?.message ?? "Could not access the application tab.");
    return result.value;
  });
}

function selectedQuestion() {
  return context?.questions.find(({ key }) => key === $("question").value);
}

async function resumeFacts(includeResume) {
  if (!includeResume) return [];
  const resume = profile.resumes.find(({ id }) => id === profile.activeResumeId);
  const blob = resume && await readDocument(resume.id);
  if (!blob) throw new Error("The selected resume is unavailable. Choose an uploaded resume first.");
  const { draft } = await parseResume(new File([blob], resume.name, { type: resume.mediaType }));
  return factList(draft).slice(0, 12).map((fact) => ({ ...fact, label: "Resume excerpt — " + fact.label }));
}

$("provider").addEventListener("change", () => {
  const provider = $("provider").value;
  $("key").value = credentials[provider] ?? "";
  $("remember").checked = Boolean($("key").value);
  $("model").value = settings.provider === provider ? settings.model : "";
  updateControls();
});
for (const id of ["enabled", "provider", "model", "key", "question", "job-title", "company", "description",
  "include-resume", "facts", "words", "characters"]) {
  $(id).addEventListener("input", () => {
    if (id === "question" || (id === "enabled" && !$("enabled").checked)) clearDraft();
    invalidateRequest({ notice: true });
  });
}
$("draft").addEventListener("input", updateDraftLength);
$("save").addEventListener("click", async () => {
  if (!initialized || saving) return;
  const provider = $("provider").value;
  saving = true;
  updateControls();
  const providerSettings = { enabled: $("enabled").checked, provider, model: $("model").value.trim() };
  const nextCredentials = providerSettings.enabled ? { ...credentials } : {};
  if (providerSettings.enabled && $("remember").checked && $("key").value) nextCredentials[provider] = $("key").value.trim();
  else delete nextCredentials[provider];
  try {
    if (chrome.storage.session) {
      if (Object.keys(nextCredentials).length) await chrome.storage.session.set({ [credentialKey]: nextCredentials });
      else await chrome.storage.session.remove(credentialKey);
    }
    credentials = nextCredentials;
    await chrome.storage.local.set({ [settingsKey]: providerSettings });
    settings = providerSettings;
    message("Provider settings saved.");
  } catch {
    message("Could not save the provider settings.", true);
  } finally {
    saving = false;
    updateControls();
  }
});
$("prepare").addEventListener("click", async () => {
  const question = selectedQuestion();
  if (!question || !$("enabled").checked || preparing || generation || inserting) return;
  invalidateRequest();
  clearDraft();
  const currentConfiguration = configuration;
  const input = {
    provider: $("provider").value,
    model: $("model").value,
    question: question.label,
    jobTitle: $("job-title").value,
    companyName: $("company").value,
    jobDescription: $("description").value,
    maxWords: Number($("words").value),
    maxCharacters: Number($("characters").value),
  };
  const includeResume = $("include-resume").checked;
  const target = { ...question, documentKey: context.documentKey,
    maxWords: input.maxWords, maxCharacters: input.maxCharacters };
  preparing = true;
  updateControls();
  const selected = [...$("facts").querySelectorAll("input:checked")].map((input) => facts[Number(input.value)]);
  try {
    if (includeResume) message("Reading selected resume excerpts locally…");
    const source = [...selected, ...await resumeFacts(includeResume)].slice(0, 35);
    if (configuration !== currentConfiguration) return;
    if (!source.length) throw new Error("Select a source fact or include the selected resume.");
    const request = prepareAnswerRequest({ ...input,
      facts: source.map((fact, index) => ({ ...fact, id: "fact-" + (index + 1) })),
    });
    prepared = { request, target };
    $("endpoint").textContent = request.endpoint;
    $("preview").textContent = request.preview;
    message("Check the destination and complete request before approving it.");
  } catch (error) {
    if (configuration === currentConfiguration) message(error.message, true);
  } finally {
    preparing = false;
    updateControls();
    if (prepared) $("preview-heading").focus();
  }
});
$("approve").addEventListener("click", async () => {
  const approval = prepared;
  if (!approval || generation || !$("enabled").checked) return;
  const { request, target } = approval;
  const apiKey = $("key").value.trim();
  if (AI_PROVIDERS[request.provider].requiresKey && !apiKey) {
    message("Enter the API key, then preview the request again.", true);
    $("key").focus();
    return;
  }
  const controller = new AbortController();
  generation = controller;
  updateControls();
  try {
    const permitted = await chrome.permissions.request({ origins: [request.permission] });
    if (controller.signal.aborted) return;
    if (!permitted) throw new Error("Provider access permission was declined.");
    if (prepared !== approval) return;
    message("Waiting for the approved provider response…");
    const result = await generateAnswer(request, {
      approval: { requestId: request.id, preview: request.preview }, apiKey, signal: controller.signal,
    });
    if (controller.signal.aborted || prepared !== approval) return;
    if (result.status === "clarification") {
      message("The approved sources do not answer this question. Select more relevant facts or edit the profile.");
    } else {
      draftTarget = target;
      $("draft").value = result.text;
      $("draft").maxLength = target.maxCharacters;
      $("draft-question").textContent = target.label;
      message("Review the draft. Insert it only when it answers the application question accurately.");
    }
  } catch (error) {
    if (!controller.signal.aborted) message(error.message, true);
  } finally {
    generation = undefined;
    if (prepared === approval) prepared = undefined;
    updateControls();
    if (draftTarget === target) $("draft").focus();
  }
});
$("cancel").addEventListener("click", () => {
  invalidateRequest();
  message("Generation canceled. Preview another request to try again.");
});
$("insert").addEventListener("click", async () => {
  const answer = $("draft").value.trim();
  const target = draftTarget;
  if (!target || inserting || !$("enabled").checked || !answer ||
      answer.length > target.maxCharacters || countWords(answer) > target.maxWords) return;
  inserting = true;
  updateControls();
  try {
    const current = await send("job-context");
    if (draftTarget !== target || !$("enabled").checked || current.documentKey !== target.documentKey ||
        !current.questions.some(({ key, label }) => key === target.key && label === target.label)) {
      throw new Error("The original question changed. Reopen the answer workspace from the application.");
    }
    const run = await send("approved-answer", {
      documentKey: target.documentKey, fieldKey: target.key, questionLabel: target.label, answer,
    });
    if (run?.phase === "error") throw new Error(run.message);
    if (!run?.id) throw new Error("The application did not start the insertion. Check the question before trying again.");
    for (let index = 0; index < 20; index++) {
      await new Promise((resolve) => setTimeout(resolve, 200));
      const state = (await send("status")).run;
      if (state?.id !== run.id || state.documentKey !== target.documentKey) {
        message("Could not confirm the insertion. Check the application question.", true);
        return;
      }
      if (state.phase === "running") continue;
      const field = state.report?.fields?.find(({ key }) => key === target.key);
      if (field?.status === "filled") {
        if (draftTarget === target) clearDraft();
        message("Answer inserted. Review it in the application.");
      } else if (field?.status === "existing") message("The existing application answer was kept.");
      else message("Could not confirm the insertion. Check the question and try manually if needed.", true);
      return;
    }
    message("The application is still processing the answer. Check it before continuing.");
  } catch (error) {
    message(error.message, true);
  } finally {
    inserting = false;
    updateControls();
  }
});

async function initialize() {
  const [local, session] = await Promise.all([
    chrome.storage.local.get(settingsKey), chrome.storage.session?.get(credentialKey) ?? {},
  ]);
  const saved = local[settingsKey] ?? {};
  settings = { enabled: saved.enabled === true, provider: Object.hasOwn(AI_PROVIDERS, saved.provider) ? saved.provider : "openai",
    model: typeof saved.model === "string" ? saved.model : "" };
  credentials = Object.fromEntries(Object.keys(AI_PROVIDERS).flatMap((provider) => {
    const value = session[credentialKey]?.[provider];
    return typeof value === "string" && value ? [[provider, value]] : [];
  }));
  $("provider").replaceChildren(...Object.entries(AI_PROVIDERS).map(([id, provider]) => new Option(provider.name, id)));
  $("provider").value = settings.provider;
  $("enabled").checked = settings.enabled;
  $("model").value = settings.model;
  $("key").value = credentials[settings.provider] ?? "";
  $("remember").checked = Boolean($("key").value);
  initialized = true;
  message();
  updateControls();
  if (!tabId) {
    $("target").textContent = "Open Generate answers from a detected application to choose a question.";
    return;
  }
  const [{ state }, selectedTab] = await Promise.all([loadState(), chrome.tabs.get(tabId)]);
  profile = state.profiles.find(({ id }) => id === (requestedProfile ?? state.activeProfileId));
  if (!profile) throw new Error("Choose an existing profile first.");
  tab = selectedTab;
  if (!tab?.url) throw new Error("Open the answer workspace from the application to grant access.");
  context = await send("job-context");
  $("target").textContent = "Drafts for " + profile.name + " · " + new URL(tab.url).hostname;
  if (!context?.questions?.length) {
    message("No draftable application questions were detected.");
    return;
  }
  $("resume-label").hidden = !profile.activeResumeId;
  facts = factList(profile);
  renderFacts();
  $("question").replaceChildren(...context.questions.map(({ key, label }) => new Option(label, key)));
  $("job-title").value = context.title ?? "";
  $("company").value = context.companyName ?? "";
  $("description").value = context.description ?? "";
  $("request-area").hidden = false;
  updateControls();
}

void initialize().catch((error) => message(error.message, true));
