import { createEngine } from "./engine.mjs";

const channel = "job-application-autofill";
const maxAttachmentBytes = 20 * 1024 * 1024;
const successfulRun = new Set(["done", "stopped", "error"]);

const inheritedOrigin = location.protocol === "about:" && /^https:\/\//.test(globalThis.origin)
  ? globalThis.origin : null;
if (!globalThis.jobApplicationAutofillInstalled && (location.protocol === "https:" || inheritedOrigin)) {
  globalThis.jobApplicationAutofillInstalled = true;
  install();
}

function install() {
  const documentKey = crypto.randomUUID();
  let engine;
  let engineUrl;
  let run;
  let controller;
  let watcher;
  let timer;
  let lastStep;

  function currentEngine() {
    if (!engine || engineUrl !== location.href) {
      engineUrl = location.href;
      engine = createEngine({ document, url: inheritedOrigin || engineUrl, includeFrames: false });
    }
    return engine;
  }

  function scan(profile, options) {
    return currentEngine().scan(profile, options);
  }

  function snapshot() {
    if (!run || run.url !== location.href) return { phase: "idle", documentKey };
    const result = { ...run, documentKey };
    delete result.url;
    return result;
  }

  function fileAttachments(payload) {
    if (!payload) return undefined;
    const { fieldKey, name, type, encoded } = payload;
    if (typeof fieldKey !== "string" || typeof name !== "string" || typeof type !== "string" ||
        typeof encoded !== "string" || encoded.length > Math.ceil(maxAttachmentBytes / 3) * 4) {
      throw new TypeError("Invalid application attachment.");
    }
    const data = atob(encoded);
    if (data.length > maxAttachmentBytes) throw new RangeError("Application attachment is too large.");
    const bytes = new Uint8Array(data.length);
    for (let index = 0; index < data.length; index++) bytes[index] = data.charCodeAt(index);
    const file = new File([bytes], name, { type });
    return { [fieldKey]: { file, approved: true } };
  }

  function start(request) {
    if (controller) return snapshot();
    const targetEngine = currentEngine();
    const profile = request.profile;
    const options = {
      answerMatches: request.answerMatches,
      attachments: fileAttachments(request.attachment),
    };
    const currentReport = targetEngine.scan(profile, options);
    if (request.formKey !== currentReport.formKey) {
      return { phase: "error", errorCode: "stale-form", message: "The application form changed. Detect its fields again.", documentKey };
    }

    controller = new AbortController();
    const signal = controller.signal;
    run = { id: crypto.randomUUID(), phase: "running", report: currentReport, url: location.href };
    const currentRun = run;
    void targetEngine.fill(profile, {
      ...options,
      signal,
      fieldKeys: request.fieldKeys,
      overwrite: request.overwrite === true,
      onProgress(report) { currentRun.report = report; },
    }).then((report) => {
      currentRun.report = report;
      currentRun.phase = signal.aborted ? "stopped" : "done";
    }, () => {
      currentRun.phase = signal.aborted ? "stopped" : "error";
      if (!signal.aborted) currentRun.message = "The page changed or a control stopped responding.";
    }).finally(() => {
      controller = undefined;
      if (successfulRun.has(currentRun.phase)) {
        chrome.runtime.sendMessage({ channel, type: "run-summary", run: snapshot() }).catch(() => {});
      }
    });
    return snapshot();
  }

  function stepKey(report) {
    if (!report.formKey) return "";
    const fieldKeys = report.fields.map(({ key }) => key).sort();
    return JSON.stringify([location.href, report.formKey, fieldKeys]);
  }

  function watch(enabled) {
    if (!enabled) {
      watcher?.disconnect();
      watcher = undefined;
      clearTimeout(timer);
      return;
    }
    if (watcher) return;
    lastStep = stepKey(scan());
    watcher = new MutationObserver(() => {
      clearTimeout(timer);
      timer = setTimeout(() => {
        if (controller) return;
        const next = stepKey(scan());
        if (!next || lastStep === next) return;
        lastStep = next;
        chrome.runtime.sendMessage({ channel, type: "step-detected", documentKey }).catch(() => {});
      }, 300);
    });
    watcher.observe(document.documentElement, { childList: true, subtree: true });
  }

  function jobContext() {
    const heading = document.querySelector("[data-automation-id=jobPostingHeader], [itemprop=title], main h1, h1");
    const description = document.querySelector(
      '[data-automation-id="jobPostingDescription"], [itemprop="description"], #job-description, .job-description, .posting-page .section-wrapper',
    );
    return {
      title: heading?.textContent?.trim().slice(0, 160) ?? "",
      description: description?.textContent?.trim().slice(0, 8000) ?? "",
    };
  }

  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (sender.id !== chrome.runtime.id || request?.channel !== channel) return;
    if ((request.expectedUrl && request.expectedUrl !== location.href) ||
        (request.documentKey && request.documentKey !== documentKey)) {
      respond({ phase: "error", errorCode: "stale-frame",
        message: "The application frame changed. Detect fields again before filling.", documentKey });
      return;
    }
    try {
      switch (request.type) {
        case "scan":
          respond({ report: scan(request.profile, { answerMatches: request.answerMatches }), documentKey });
          break;
        case "status":
          respond(snapshot());
          break;
        case "start":
          respond(start(request));
          break;
        case "stop":
          controller?.abort();
          respond(snapshot());
          break;
        case "watch":
          watch(request.enabled === true);
          respond({ documentKey });
          break;
        case "job-context":
          respond({ ...jobContext(), documentKey });
          break;
      }
    } catch {
      respond({ phase: "error", errorCode: "inspection-failed", message: "This application form could not be inspected.", documentKey });
    }
  });
}
