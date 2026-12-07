import { isMultiCombobox, readCombobox, writeCombobox } from "./combobox.mjs";

const inputTypes = new Set(["text", "search", "email", "tel", "url", "number"]);
const nativeKinds = new Set(["select", "radio", "checkbox", "date", "month", "file"]);

export function classifyControl(element) {
  if (element?.getAttribute("role") === "combobox" && element.localName !== "select") return "combobox";
  if (element?.localName === "select") return "select";
  if (element?.localName === "textarea") return "text";
  if (element?.localName !== "input") return null;
  if (inputTypes.has(element.type)) return "text";
  return nativeKinds.has(element.type) && element.type !== "select" ? element.type : null;
}

function composedAncestors(element) {
  const ancestors = [];
  for (let node = element; node; node = node.parentElement ?? node.getRootNode().host) {
    ancestors.push(node);
  }
  return ancestors;
}

export function availableControl(element) {
  if (!element?.isConnected || element.matches(":disabled") || element.readOnly ||
      !element.getClientRects().length) return false;
  return element.ownerDocument.defaultView.getComputedStyle(element).visibility === "visible" &&
    !composedAncestors(element).some((node) =>
      node.matches('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]'));
}

export function normalizeOption(value) {
  return String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
}

function optionLabels(element) {
  const labels = Array.from(element.labels ?? [], (label) => label.textContent);
  const linked = (element.getAttribute("aria-labelledby") ?? "").split(/\s+/)
    .filter(Boolean).map((id) => element.getRootNode().getElementById(id)?.textContent);
  return [element.value, element.getAttribute("aria-label"), ...labels, ...linked]
    .filter((label) => normalizeOption(label));
}

function chooseUnique(candidates, value, labels) {
  const query = normalizeOption(value);
  if (!query) return null;
  const matches = candidates.filter((candidate) =>
    labels(candidate).some((label) => normalizeOption(label) === query));
  return matches.length === 1 ? matches[0] : null;
}

function radioGroup(target, group) {
  if (!target.name) return [target];
  const candidates = Array.from(target.getRootNode().querySelectorAll('input[type="radio"]'))
    .filter((radio) => radio.name === target.name && radio.form === target.form && (!group || group.contains(radio)));
  return candidates.includes(target) ? candidates : [];
}

function placeholderOption(option) {
  return !option.value || (option.disabled &&
    /^(?:(?:please\s+)?(?:select|choose)(?:\s+(?:an?\s+)?(?:option|value))?|[-–—]+)(?:\.*)?$/i
      .test(option.label.trim()));
}

function nativeOptions(target) {
  return Array.from(target.options).filter((option) =>
    !option.matches(":disabled") && !option.hidden && !placeholderOption(option));
}

function selectedOptions(target) {
  return Array.from(target.selectedOptions).filter((option) => !placeholderOption(option));
}

export function readControl(target, { kind = classifyControl(target), group } = {}) {
  if (!target) return { empty: true, value: null };
  switch (kind) {
    case "select": {
      const values = selectedOptions(target).map((option) => option.value);
      return { empty: !values.length, value: target.multiple ? values : (values[0] ?? null) };
    }
    case "radio": {
      const selected = radioGroup(target, group).find((radio) => radio.checked);
      return { empty: !selected, value: selected?.value ?? null };
    }
    case "checkbox":
      return { empty: !target.checked, value: target.checked };
    case "file": {
      const files = Array.from(target.files ?? []);
      return { empty: !files.length, value: files };
    }
    case "combobox":
      return readCombobox(target);
    default:
      return { empty: !target.value?.trim(), value: target.value ?? null };
  }
}

const reason = (status, detail) => ({ status, reason: detail });

function setNative(target, property, value, inputType, emitChange = true) {
  const view = target.ownerDocument.defaultView;
  const prototype = {
    input: view.HTMLInputElement.prototype,
    select: view.HTMLSelectElement.prototype,
    textarea: view.HTMLTextAreaElement.prototype,
  }[target.localName];
  const { set } = Object.getOwnPropertyDescriptor(prototype, property);
  set.call(target, value);
  const inputEvent = inputType && view.InputEvent
    ? new view.InputEvent("input", { bubbles: true, composed: true, inputType, data: value })
    : new view.Event("input", { bubbles: true, composed: true });
  target.dispatchEvent(inputEvent);
  if (emitChange) target.dispatchEvent(new view.Event("change", { bubbles: true }));
}

function notifyBlur(target) {
  if (!target.isConnected) return;
  const { FocusEvent } = target.ownerDocument.defaultView;
  const root = target.getRootNode();
  if (root.activeElement === target) {
    target.blur();
  } else {
    target.dispatchEvent(new FocusEvent("blur", { composed: true }));
    target.dispatchEvent(new FocusEvent("focusout", { bubbles: true, composed: true }));
  }
}

function isoDate(value, monthOnly) {
  let year;
  let month;
  let day;
  if (typeof value === "string") {
    const parts = (monthOnly ? /^(\d{4})-(\d{2})$/ : /^(\d{4})-(\d{2})-(\d{2})$/).exec(value);
    if (!parts) return null;
    [, year, month, day] = parts.map(Number);
  } else if (value && typeof value === "object") {
    ({ year, month, day } = value);
  }
  if (!Number.isInteger(year) || year < 1 || year > 9999 ||
      !Number.isInteger(month) || month < 1 || month > 12) return null;
  const yearMonth = String(year).padStart(4, "0") + "-" + String(month).padStart(2, "0");
  if (monthOnly) return yearMonth;
  if (!Number.isInteger(day) || day < 1 || day > 31) return null;
  const date = yearMonth + "-" + String(day).padStart(2, "0");
  const timestamp = Date.parse(date + "T00:00:00Z");
  return Number.isFinite(timestamp) && new Date(timestamp).toISOString().startsWith(date) ? date : null;
}

function scalar(value, target, kind) {
  if (kind === "date" || kind === "month") return isoDate(value, kind === "month");
  if (target.type === "number") {
    if (typeof value !== "number" &&
        (typeof value !== "string" || !/^-?(?:\d+\.?\d*|\.\d+)(?:e[+-]?\d+)?$/i.test(value))) return null;
    return Number.isFinite(Number(value)) ? String(Number(value)) : null;
  }
  if (!["string", "number"].includes(typeof value) || !String(value).trim()) return null;
  return String(value);
}

function matchesScalar(target, expected) {
  if (target.validity && !target.validity.valid) return false;
  const value = target.value ?? "";
  if (target.type === "number") return value !== "" && Number(value) === Number(expected);
  if (target.type === "tel" && /^[+\d\s().-]+$/.test(value) && /^[+\d\s().-]+$/.test(expected)) {
    return value.replace(/\D/g, "") === expected.replace(/\D/g, "");
  }
  return value === expected || value.trim() === expected.trim();
}

function matchingFile(target, file) {
  const files = Array.from(target.files ?? []);
  return files.length === 1 && files[0].name === file.name && files[0].size === file.size &&
    files[0].type === file.type && files[0].lastModified === file.lastModified;
}

/** A bounded observer with a polling fallback for property-only updates and detached widgets. */
export function waitForControl(scope, check, { signal, timeoutMs }) {
  return new Promise((resolve, reject) => {
    let observer;
    let timer;
    let deadline;
    const finish = (value, error) => {
      observer?.disconnect();
      clearInterval(timer);
      clearTimeout(deadline);
      signal?.removeEventListener("abort", abort);
      if (error) reject(error);
      else resolve(value);
    };
    const abort = () => finish(null, signal.reason ?? new DOMException("Aborted", "AbortError"));
    const inspect = () => {
      try {
        const result = check();
        if (result) finish(result);
      } catch (error) {
        finish(null, error);
      }
    };
    if (signal?.aborted) {
      abort();
      return;
    }
    signal?.addEventListener("abort", abort, { once: true });
    if (scope) {
      const view = (scope.ownerDocument ?? scope).defaultView;
      observer = new view.MutationObserver(inspect);
      observer.observe(scope, { subtree: true, childList: true, attributes: true, characterData: true });
    }
    timer = setInterval(inspect, 40);
    deadline = setTimeout(() => finish(null), timeoutMs);
    inspect();
  });
}

function settled(check, duration = 110) {
  let stableAt;
  return () => {
    if (!check()) {
      stableAt = undefined;
      return false;
    }
    const now = Date.now();
    stableAt ??= now;
    return now - stableAt >= duration;
  };
}

function eventScope(target) {
  const root = target.getRootNode();
  return root === target.ownerDocument ? target.form ?? target.parentElement : root;
}

function prepareNative(target, value, operation) {
  const { kind, group, overwrite, fileApproved } = operation;
  switch (kind) {
    case "select": {
      const values = Array.isArray(value) && target.multiple ? value : [value];
      if (!values.length || values.some((entry) => !["string", "number"].includes(typeof entry))) {
        return reason("review", "invalid-value");
      }
      const options = nativeOptions(target);
      const choices = values.map((entry) => chooseUnique(options, entry, (option) => [option.label, option.value]));
      if (choices.some((option) => !option)) return reason("review", "no-unique-option");
      const desired = new Set(choices);
      if (target.multiple && !overwrite) selectedOptions(target).forEach((option) => desired.add(option));
      const identifiers = Array.from(target.options).filter((option) => desired.has(option))
        .map((option) => [option.value, option.label]);
      return {
        write(element) {
          if (element.multiple) {
            const setter = Object.getOwnPropertyDescriptor(element.ownerDocument.defaultView.HTMLOptionElement.prototype,
              "selected").set;
            for (const option of element.options) setter.call(option, desired.has(option));
            const { Event } = element.ownerDocument.defaultView;
            element.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
            element.dispatchEvent(new Event("change", { bubbles: true }));
          } else {
            const index = Array.from(element.options).indexOf(choices[0]);
            setNative(element, "selectedIndex", index);
          }
        },
        accepted(element) {
          const actual = selectedOptions(element).map((option) => [option.value, option.label]);
          return (!element.validity || element.validity.valid) &&
            actual.length === identifiers.length && actual.every(([value, label], index) =>
              value === identifiers[index][0] && label === identifiers[index][1]);
        },
      };
    }
    case "radio": {
      const options = radioGroup(target, group).filter(availableControl);
      if (group && radioGroup(target).some((radio) => radio.checked && !group.contains(radio))) {
        return reason("review", "radio-scope-conflict");
      }
      const text = typeof value === "boolean" ? (value ? "yes" : "no") : value;
      const selected = chooseUnique(options, text, optionLabels);
      if (!selected) return reason("review", "no-unique-option");
      return {
        write() {
          if (availableControl(selected) && !selected.checked) selected.click();
        },
        accepted(element) {
          const checked = radioGroup(element, group).find((radio) => radio.checked);
          return Boolean(checked && chooseUnique(radioGroup(element, group), text, optionLabels) === checked);
        },
      };
    }
    case "checkbox":
      if (typeof value !== "boolean") return reason("review", "invalid-value");
      return {
        write(element) {
          if (element.checked !== value) element.click();
        },
        accepted: (element) => element.checked === value && element.validity.valid,
      };
    case "file": {
      const { File, DataTransfer } = target.ownerDocument.defaultView;
      if (fileApproved !== true || !(value instanceof File) || typeof DataTransfer !== "function") {
        return reason("review", "manual-file-selection");
      }
      const extensions = target.accept.split(",").map((part) => part.trim().toLowerCase()).filter(Boolean);
      const type = value.type.toLowerCase();
      if (extensions.length && !extensions.some((extension) => extension.startsWith(".")
        ? value.name.toLowerCase().endsWith(extension)
        : extension.endsWith("/*") ? type.startsWith(extension.slice(0, -1)) : type === extension)) {
        return reason("review", "file-type-not-accepted");
      }
      return {
        write(element) {
          const transfer = new DataTransfer();
          transfer.items.add(value);
          setNative(element, "files", transfer.files);
        },
        accepted: (element) => matchingFile(element, value),
      };
    }
    default: {
      const expected = scalar(value, target, kind);
      if (expected === null) return reason("review", "invalid-value");
      const sample = target.cloneNode(false);
      sample.value = expected;
      if (sample.value !== expected || !sample.validity.valid ||
          (sample.maxLength >= 0 && expected.length > sample.maxLength) ||
          (sample.minLength > 0 && expected.length < sample.minLength)) {
        return reason("review", "value-not-accepted");
      }
      return {
        write: (element) => setNative(element, "value", expected, "insertReplacementText"),
        accepted: (element) => matchesScalar(element, expected),
      };
    }
  }
}

function emptyForWrite(target, operation) {
  return readControl(target, operation).empty || (operation.kind === "select" && target.multiple) ||
    (operation.kind === "combobox" && isMultiCombobox(target));
}

export async function fillControl(target, {
  value, overwrite = false, signal, timeoutMs = 1800, resolve, kind = classifyControl(target),
  group, documentGuard, fileApproved = false,
} = {}) {
  if (!kind || !target || classifyControl(target) !== kind) return reason("review", "unsupported-control");
  const document = target.ownerDocument;
  const guard = () => {
    if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
    if (documentGuard?.() === false) throw new DOMException("Document changed", "AbortError");
  };
  const resolved = () => {
    const element = resolve ? resolve() : target;
    return element?.ownerDocument === document && classifyControl(element) === kind &&
      availableControl(element) ? element : null;
  };
  const current = () => {
    guard();
    return resolved();
  };
  const waitMs = Number.isFinite(timeoutMs) ? Math.max(160, Math.min(timeoutMs, 5000)) : 1800;
  const operation = { kind, group, overwrite, fileApproved };
  try {
    const element = current();
    if (!element) return reason("review", "control-unavailable");
    if (!overwrite && !emptyForWrite(element, operation)) return reason("existing", "preserved");
    if (kind === "combobox") {
      return await writeCombobox(element, { value, current, guard, overwrite, signal, timeoutMs: waitMs,
        cleanupCurrent: () => documentGuard?.() === false ? null : resolved(),
        writeQuery: (input, text) => setNative(input, "value", text, "insertReplacementText", false),
        notifyBlur, waitFor: waitForControl, settled });
    }
    const prepared = prepareNative(element, value, operation);
    if (!prepared.write) return prepared;
    if (prepared.accepted(element)) return reason("existing", "already-matches");
    if (current() !== element) return reason("review", "control-changed");
    prepared.write(element);
    if (kind !== "file") notifyBlur(element);
    const verified = await waitForControl(eventScope(element), settled(() => {
      const updated = current();
      return Boolean(updated && prepared.accepted(updated) && updated.getAttribute("aria-invalid") !== "true");
    }), { signal, timeoutMs: waitMs });
    return verified ? reason("filled", "accepted") : reason("failed", "value-unconfirmed");
  } catch (error) {
    if (signal?.aborted || error?.name === "AbortError") return reason("cancelled", "operation-aborted");
    return kind === "file" ? reason("review", "manual-file-selection") : reason("failed", "control-error");
  }
}
