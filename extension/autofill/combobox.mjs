const normalized = (value) => String(value ?? "").normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
const result = (status, reason) => ({ status, reason });

function controlledPopup(target) {
  const root = target.getRootNode();
  const { CSS } = target.ownerDocument.defaultView;
  const references = ["aria-controls", "aria-owns"].flatMap((attribute) =>
    (target.getAttribute(attribute) ?? "").split(/\s+/).filter(Boolean));
  const popups = new Set();
  for (const id of references) {
    const selector = "#" + CSS.escape(id);
    const local = Array.from(root.querySelectorAll(selector));
    const linked = local.length || root === target.ownerDocument
      ? local : Array.from(target.ownerDocument.querySelectorAll(selector));
    if (linked.length !== 1) continue;
    if (linked[0].matches('[role="listbox"]')) popups.add(linked[0]);
  }
  if (!references.length) {
    for (const listbox of target.querySelectorAll('[role="listbox"]')) popups.add(listbox);
  }
  return popups.size === 1 ? [...popups][0] : null;
}

function optionLabel(option) {
  return option.innerText?.trim() || option.getAttribute("aria-label") || "";
}

function optionsIn(listbox) {
  return listbox ? Array.from(listbox.querySelectorAll('[role="option"]'))
    .filter((option) => option.closest('[role="listbox"]') === listbox) : [];
}

function selectedOptions(target) {
  return optionsIn(controlledPopup(target))
    .filter((option) => option.matches('[aria-selected="true"], [aria-checked="true"]'))
    .map(optionLabel).filter(Boolean);
}

function selectedMarkers(target) {
  const markers = [
    target.getAttribute("data-selected-value"),
    ...Array.from(target.querySelectorAll("[data-selected-value]"), (marker) =>
      marker.getAttribute("data-selected-value")),
    ...(isMultiCombobox(target) || target.getAttribute("aria-expanded") !== "true" ? selectedOptions(target) : []),
  ];
  return [...new Set(markers.filter(Boolean))];
}

function controlDisplay(target) {
  if (target.localName === "input") return target.value.trim();
  if (target.localName === "button") {
    const text = target.textContent.trim();
    return /^(?:(?:please\s+)?(?:select|choose|search)(?:\s+.+)?|[-–—]+)(?:\.*)?$/i.test(text)
      ? "" : text;
  }
  return "";
}

export function readCombobox(target) {
  const selections = selectedMarkers(target);
  if (selections.length) return { empty: false, value: selections };
  const display = controlDisplay(target);
  return { empty: !display, value: display || null };
}

export function isMultiCombobox(target) {
  return controlledPopup(target)?.getAttribute("aria-multiselectable") === "true";
}

function canOpenWithoutNavigating(target) {
  if (target.localName === "input") {
    return ["search", "text"].includes(target.type) &&
      !target.closest('a[href], button, [contenteditable="true"]');
  }
  return target.localName === "button" && target.type === "button" && !target.closest("a[href]");
}

function canChoose(option) {
  if (!option.getClientRects().length || option.closest('[hidden], [inert], [aria-hidden="true"], [aria-disabled="true"]') ||
      option.ownerDocument.defaultView.getComputedStyle(option).visibility !== "visible") return false;
  if (option.closest('a[href], [type="submit"], [type="reset"]') || option.matches(":disabled")) return false;
  if (option.matches("button") && option.type !== "button") return false;
  return !Array.from(option.querySelectorAll("a[href], button, input")).some((control) =>
    control.localName === "a" ||
      (["submit", "reset", "image"].includes(control.type)));
}

function queryTerm(wanted) {
  const characters = Array.from(wanted);
  return characters.length > 3 ? characters.slice(0, -1).join("") : wanted;
}

export async function writeCombobox(target, {
  value, current, guard, overwrite, signal, timeoutMs, cleanupCurrent, writeQuery, notifyBlur, waitFor, settled,
}) {
  if (!canOpenWithoutNavigating(target)) return result("review", "manual-combobox");

  const entries = Array.isArray(value) ? value : [value];
  if (!entries.length || entries.length > 12 || entries.some((entry) =>
    typeof entry !== "string" || !entry.trim() || entry.length > 200)) return result("review", "invalid-value");
  const wantedValues = [...new Map(entries.map((entry) => [normalized(entry), entry.trim()])).values()];
  const multi = isMultiCombobox(target);
  if (wantedValues.length > 1 && !multi) return result("review", "manual-multiselect");
  const deadline = Date.now() + timeoutMs;
  const wait = (scope, check) => waitFor(scope, check, { signal, timeoutMs: Math.max(0, deadline - Date.now()) });
  const searchInput = target.localName === "input";
  const observeScope = target.getRootNode() === target.ownerDocument
    ? target.ownerDocument.body : target.getRootNode();
  const initial = multi ? selectedMarkers(target).map(normalized) : [];
  const previousQueries = new Map();
  let ownQuery;
  let wrote = false;
  const releaseQuery = (event) => {
    if (event.isTrusted) ownQuery = undefined;
  };

  function cleanupQuery() {
    if (ownQuery === undefined || !target.isConnected || target.value !== ownQuery ||
        target.getRootNode().activeElement !== target) return;
    try {
      if (cleanupCurrent() === target) writeQuery(target, "");
    } catch {
      // Leave a user-edited or no-longer-authorized widget as it is.
    }
  }

  function acceptedSelection(updated, key, query) {
    if (!updated || updated.getAttribute("aria-invalid") === "true") return false;
    if (selectedMarkers(updated).some((entry) => normalized(entry) === key)) return true;
    const display = controlDisplay(updated);
    return !multi && normalized(display) === key && (searchInput
      ? display !== query && updated.getAttribute("aria-expanded") === "false"
      : updated.getAttribute("aria-expanded") !== "true");
  }

  target.addEventListener("input", releaseQuery, true);
  try {
    for (const wanted of wantedValues) {
      guard();
      if (current() !== target || Date.now() >= deadline) return result("failed", "control-changed");
      const key = normalized(wanted);
      if (selectedMarkers(target).some((entry) => normalized(entry) === key) ||
          (!searchInput && normalized(controlDisplay(target)) === key)) continue;

      if (!overwrite && !multi && !readCombobox(target).empty) return result("existing", "preserved");
      const previousOptions = new Map(optionsIn(controlledPopup(target)).filter(canChoose)
        .map((option) => [option, optionLabel(option)]));
      if (searchInput) {
        target.focus({ preventScroll: true });
        ownQuery = queryTerm(wanted);
        writeQuery(target, ownQuery);
        if (target.getAttribute("aria-expanded") !== "true") {
          const { KeyboardEvent } = target.ownerDocument.defaultView;
          target.dispatchEvent(new KeyboardEvent("keydown", { key: "ArrowDown", bubbles: true, composed: true }));
        }
      } else if (target.getAttribute("aria-expanded") !== "true") {
        target.click();
      }

      const match = await wait(observeScope, settled(() => {
        if (current() !== target || target.getAttribute("aria-expanded") === "false") return false;
        if (searchInput && (target.value !== ownQuery || target.getRootNode().activeElement !== target)) return false;
        const popup = controlledPopup(target);
        const options = optionsIn(popup).filter(canChoose);
        const changed = options.length !== previousOptions.size || options.some((option) =>
          previousOptions.get(option) !== optionLabel(option));
        return changed && options.filter((option) => normalized(optionLabel(option)) === key).length === 1;
      }, 70));
      if (!match) {
        return result(wrote ? "failed" : "review", wrote ? "partial-selection" : "no-unique-option");
      }

      const popup = controlledPopup(target);
      const choices = optionsIn(popup).filter((option) => canChoose(option) && normalized(optionLabel(option)) === key);
      if (current() !== target || choices.length !== 1) return result("review", "control-changed");
      const chosen = choices[0];
      if (multi && chosen.matches('[aria-selected="true"], [aria-checked="true"]')) continue;
      const queryBeforeClick = ownQuery;
      chosen.click();
      ownQuery = undefined;
      const accepted = await wait(observeScope, settled(() => acceptedSelection(current(), key, queryBeforeClick)));
      if (!accepted) return result("failed", "selection-unconfirmed");
      previousQueries.set(key, queryBeforeClick);
      wrote = true;
    }
    if (!wrote) return result("existing", "already-matches");
    const populated = current();
    if (populated) notifyBlur(populated);
    const expected = [...new Set([...initial, ...wantedValues.map(normalized)])];
    const verified = await wait(observeScope, settled(() => {
      const updated = current();
      return expected.every((key) => acceptedSelection(updated, key, previousQueries.get(key)));
    }));
    return verified ? result("filled", "accepted") : result("failed", "selection-unconfirmed");
  } finally {
    target.removeEventListener("input", releaseQuery, true);
    cleanupQuery();
  }
}
