import { discoverPage } from "./discover.mjs";
import { fillControl, readControl } from "./controls.mjs";
import { normalizeLabel, readProfileValue, valueForField } from "./matcher.mjs";
import { ensureRepeatedRows } from "./repeated.mjs";
export { projectProfile, readProfileValue } from "./matcher.mjs";

const statuses = ["ready", "needs-value", "review", "blocked", "filled", "existing", "skipped", "failed", "cancelled"];
const recordIdentity = { employment: ["company", "title"], education: ["institution", "degree"],
  languages: ["name"], certifications: ["name"] };

function questionText(label) {
  return label
    .replace(/\b[A-Z\d._%+-]+@[A-Z\d.-]+\.[A-Z]{2,}\b/gi, "[email]")
    .replace(/\b\d(?:[\s().+-]*\d){6,}\b/g, "[number]")
    .trim().slice(0, 280);
}

function answerFor(field, options) {
  if (!field.match.answerable || !Object.hasOwn(options.answerMatches ?? {}, field.key)) return undefined;
  const answer = options.answerMatches[field.key];
  if (typeof answer === "string" && answer.trim()) return answer;
  if (answer?.approved === true && typeof answer.value === "string" && answer.value.trim()) return answer.value;
  return undefined;
}

function attachmentFor(field, options) {
  if (!field.match.attachment || !Object.hasOwn(options.attachments ?? {}, field.key)) return undefined;
  const entry = options.attachments[field.key];
  if (entry?.approved !== true) return undefined;
  const File = field.element.ownerDocument.defaultView.File;
  if (entry.file instanceof File) return entry.file;
  if (!(entry.file instanceof globalThis.File)) return undefined;
  return new File([entry.file], entry.file.name, { type: entry.file.type, lastModified: entry.file.lastModified });
}

function approvedValue(field, profile, options) {
  if (field.match.blocked) return undefined;
  if (field.match.attachment) return attachmentFor(field, options);
  if (field.match.profileKey) return valueForField(field, field.match, profile);
  return answerFor(field, options);
}

function describeField(field, profile, options) {
  const match = field.match;
  const question = match.answerable ? questionText(field.label) : "";
  const reasons = [...match.reasons];
  let status = match.profileKey ? "needs-value" : "review";
  if (match.blocked) {
    status = "blocked";
  } else {
    const current = readControl(field.element, { kind: field.kind, group: field.radioScope });
    if (!current.empty && !options.overwrite && field.widget !== "multi-select") {
      status = "existing";
      reasons.push("preserved");
    } else if (approvedValue(field, profile, options) !== undefined) {
      status = "ready";
    } else if (match.attachment) {
      reasons.push("explicit-file-approval-required");
    } else if (match.requires?.length) {
      reasons.push("explicit-answer-and-matching-country-required");
    }
  }

  return {
    key: field.key,
    label: match.displayLabel || question || (match.blocked ? "Protected field" : "Application field"),
    profileKey: match.profileKey,
    widget: field.widget,
    status,
    confidence: match.confidence,
    reasons,
    ...(match.requires ? { requires: [...match.requires] } : {}),
    ...(match.attachment ? { attachment: match.attachment } : {}),
    ...(question ? { answerable: true, questionText: question } : {}),
  };
}

function summarize(report) {
  const counts = Object.fromEntries(statuses.map((key) => [key, 0]));
  for (const field of report.fields) counts[field.status]++;
  counts.total = report.fields.length;
  return { ...report, counts };
}

function describeGroups(form) {
  return (form?.groups ?? []).map((group) => ({
    key: group.key,
    type: group.type,
    rows: group.rows.length,
    canAdd: Boolean(group.addButton && group.rows.length &&
      group.rows.every(({ index }, offset) => index === offset) &&
      form.groups.filter(({ type, addButton }) => type === group.type && addButton).length === 1),
    template: form.fields.filter((field) => field.match.profileKey &&
      field.group?.element === group.rows[0]?.element)
      .map(({ match }) => ({ profileKey: match.profileKey })),
  }));
}

function describePage(snapshot, profile, options) {
  const fields = (snapshot.form?.fields ?? []).map((field) => describeField(field, profile, options));
  return {
    ats: snapshot.ats,
    formKey: snapshot.form?.key ?? null,
    phase: "scanned",
    fields,
    repeatGroups: describeGroups(snapshot.form),
    ...(snapshot.reason ? { reason: snapshot.reason } : {}),
  };
}

function matchesRun(candidate, original) {
  return candidate && !candidate.match.blocked &&
    candidate.match.profileKey === original.match.profileKey &&
    candidate.match.attachment === original.match.attachment &&
    Boolean(candidate.match.answerable) === Boolean(original.match.answerable) &&
    candidate.match.jurisdiction === original.match.jurisdiction &&
    candidate.kind === original.kind;
}

function findCurrent(snapshot, original, form) {
  if (snapshot.form?.key !== form.key || snapshot.form.context.document !== form.context.document) return null;
  const field = snapshot.form.fields.find(({ key }) => key === original.key);
  return matchesRun(field, original) ? field : null;
}

function sameRecordedValue(element, expected, kind) {
  const normalized = normalizeLabel(expected);
  if (kind === "select") {
    return [...element.selectedOptions].some((option) =>
      [option.value, option.label].some((entry) => normalizeLabel(entry) === normalized));
  }
  const { value } = readControl(element, { kind });
  return [value].flat().some((entry) => normalizeLabel(entry) === normalized);
}

function preservesRecord(form, field, profile) {
  if (!field.group) return true;
  return form.fields.filter((peer) => peer.group?.element === field.group.element &&
    recordIdentity[field.group.type].some((property) =>
      peer.match.profileKey === [field.group.type, field.group.index, property].join(".")))
    .every((peer) => {
      if (readControl(peer.element, { kind: peer.kind }).empty) return true;
      const expected = readProfileValue(profile, peer.match.profileKey);
      return expected != null && sameRecordedValue(peer.element, expected, peer.kind);
    });
}

function repeatTarget(group, profile) {
  const records = profile?.[group.type];
  if (!Array.isArray(records)) return group.rows;
  let count = group.rows;
  for (let index = group.rows; index < Math.min(records.length, group.rows + 5, 50); index++) {
    const hasIdentity = group.template.some(({ profileKey }) => {
      const parts = profileKey.split(".");
      if (!recordIdentity[group.type].includes(parts[2])) return false;
      const value = readProfileValue(profile, [parts[0], index, ...parts.slice(2)].join("."));
      return typeof value === "string" && Boolean(value.trim());
    });
    if (!hasIdentity) break;
    count = index + 1;
  }
  return count;
}

export function scanPage({ document, url = document.URL, profile, ...options }) {
  return createEngine({ document, url }).scan(profile, options);
}

export function createEngine({ document, url = document.URL, writer = fillControl, includeFrames = true } = {}) {
  const initialUrl = document.URL;
  const scanUrl = () => document.URL === initialUrl ? url : document.URL;
  const refresh = () => discoverPage({ document, url: scanUrl(), includeFrames });
  let active;
  let last;

  function publish(report, callback) {
    last = summarize(report);
    const copy = structuredClone(last);
    callback?.(copy);
    return copy;
  }

  function scan(profile, options = {}) {
    return publish(describePage(refresh(), profile, options));
  }

  async function fill(profile, options = {}) {
    if (active) return structuredClone(last);
    const first = refresh();
    const report = describePage(first, profile, options);
    if (!first.form) return publish({ ...report, phase: "done" }, options.onProgress);

    const controller = new AbortController();
    active = controller;
    const abort = () => controller.abort();
    const { signal } = controller;
    const documentOwner = first.form.context.document;
    const formUrl = documentOwner.URL;
    const pageUrl = document.URL;
    const requested = options.fieldKeys ? new Set(options.fieldKeys) : null;
    const formCanContinue = () => !signal.aborted && Boolean(documentOwner.defaultView) &&
      document.URL === pageUrl && documentOwner.URL === formUrl;
    let activeField;
    const stopOnInput = (event) => {
      const path = event.composedPath();
      if (!event.isTrusted || !path.includes(first.form.container)) return;
      const target = path[0];
      const initiated = activeField &&
        ((["checkbox", "combobox"].includes(activeField.kind) && target === activeField.element) ||
          (activeField.kind === "radio" && activeField.radioScope?.contains(target) &&
            target.type === "radio" && target.name === activeField.element.name));
      if (!initiated) abort();
    };
    options.signal?.addEventListener("abort", abort, { once: true });
    documentOwner.addEventListener("input", stopOnInput, true);
    if (options.signal?.aborted) abort();

    report.phase = "running";
    try {
      publish(report, options.onProgress);
      let originals = first.form.fields;
      if (!requested && formCanContinue()) {
        for (const group of report.repeatGroups) {
          if (!group.canAdd || !group.template.length || !formCanContinue()) continue;
          const targetCount = repeatTarget(group, profile);
          if (targetCount <= group.rows) continue;
          const readGroup = () => {
            const next = refresh().form;
            if (next?.key !== first.form.key || next.context.document !== documentOwner) return null;
            const matches = next.groups.filter(({ key }) => key === group.key);
            if (matches.length !== 1) return null;
            const selected = matches[0];
            return { key: selected.key, root: selected.element, rows: selected.rows, addButton: selected.addButton };
          };
          const outcome = await ensureRepeatedRows(readGroup, {
            targetCount, signal, documentGuard: formCanContinue, timeoutMs: options.timeoutMs,
          });
          report.repeatOperations ??= [];
          report.repeatOperations.push({ key: group.key, type: group.type, status: outcome.status,
            reason: outcome.reason, added: outcome.added });
          if (!outcome.added) continue;

          const next = refresh().form;
          if (next?.key !== first.form.key || next.context.document !== documentOwner) continue;
          const selected = next.groups.find(({ key }) => key === group.key);
          const before = new Set(originals.map(({ key }) => key));
          const newRows = selected?.rows.slice(group.rows, group.rows + outcome.added) ?? [];
          const permitted = group.template.map(({ profileKey }) => profileKey.split(".").slice(2).join("."));
          const newFields = next.fields.filter((field) => !before.has(field.key) &&
            newRows.some(({ element }) => element === field.group?.element) &&
            permitted.includes(field.match.profileKey?.split(".").slice(2).join(".")));
          originals = [...originals, ...newFields];
          report.fields.push(...newFields.map((field) => describeField(field, profile, options)));
          report.repeatGroups = describeGroups(next);
          publish(report, options.onProgress);
        }
      }
      for (const [index, original] of originals.entries()) {
        const row = report.fields[index];
        if (row.status !== "ready") continue;
        if (requested && !requested.has(row.key)) {
          row.status = "skipped";
          row.reasons.push("not-selected");
          continue;
        }
        if (!formCanContinue()) {
          row.status = "cancelled";
          row.reasons.push("operation-aborted");
          continue;
        }

        const currentPage = refresh();
        const alive = findCurrent(currentPage, original, first.form);
        const value = alive && approvedValue(alive, profile, options);
        if (!alive || value === undefined) {
          row.status = "review";
          row.reasons.push("field-changed");
          publish(report, options.onProgress);
          continue;
        }
        if (!preservesRecord(currentPage.form, alive, profile)) {
          row.status = "review";
          row.reasons.push("record-mismatch");
          publish(report, options.onProgress);
          continue;
        }

        function resolve() {
          if (!formCanContinue()) return null;
          if (alive.element.isConnected && first.form.container.contains(alive.element)) return alive.element;
          return findCurrent(refresh(), original, first.form)?.element ?? null;
        }

        try {
          activeField = alive;
          const result = await writer(alive.element, {
            value,
            overwrite: Boolean(options.overwrite),
            signal,
            timeoutMs: options.timeoutMs,
            resolve,
            kind: alive.kind,
            group: alive.radioScope,
            documentGuard: formCanContinue,
            fileApproved: Boolean(alive.match.attachment),
          });
          row.status = statuses.includes(result?.status) ? result.status : "failed";
          row.reasons.push(result?.reason ?? "driver-error");
        } catch {
          row.status = formCanContinue() ? "failed" : "cancelled";
          row.reasons.push(row.status === "failed" ? "driver-error" : "operation-aborted");
        } finally {
          activeField = undefined;
        }
        publish(report, options.onProgress);
      }
      report.phase = formCanContinue() ? "done" : "cancelled";
      return publish(report, options.onProgress);
    } finally {
      documentOwner.removeEventListener("input", stopOnInput, true);
      options.signal?.removeEventListener("abort", abort);
      active = undefined;
    }
  }

  return {
    scan,
    fill,
    stop: () => active?.abort(),
    getSnapshot: () => last && structuredClone(last),
  };
}
