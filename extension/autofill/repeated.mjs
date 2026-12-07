import { availableControl, waitForControl } from "./controls.mjs";

const result = (status, reason, added, rows) => ({ status, reason, added, rows });

function readRows(group) {
  if (!group?.root?.isConnected || !Array.isArray(group.rows)) return null;
  const rows = group.rows;
  const elements = rows.map((row) => row.element);
  const keys = rows.map((row) => row.key ?? row.element);
  if (rows.some((row) => !row.element?.isConnected || row.element === group.root ||
      !group.root.contains(row.element)) ||
      new Set(elements).size !== elements.length || new Set(keys).size !== keys.length) return null;
  return { rows, keys };
}

function permittedAdd({ root, addButton }) {
  if (!availableControl(addButton) || !root.contains(addButton) ||
      !["button", "input"].includes(addButton.localName) || addButton.type !== "button" ||
      addButton.closest("a[href]")) return false;
  const name = [addButton.getAttribute("aria-label"), addButton.getAttribute("title"),
    addButton.dataset.automationId, addButton.value, addButton.innerText].filter(Boolean).join(" ")
    .replace(/([a-z])([A-Z])/g, "$1 $2").replace(/[_-]/g, " ");
  return /\b(?:add|new)\b/i.test(name);
}

/** Add only rows confirmed by an approved, adapter-scoped control. */
export async function ensureRepeatedRows(readGroup, {
  targetCount, signal, documentGuard, timeoutMs = 1500, maxAdditions = 5,
} = {}) {
  const cap = Number.isInteger(maxAdditions) ? Math.max(0, Math.min(10, maxAdditions)) : 5;
  const timeout = Number.isFinite(timeoutMs) ? Math.max(160, Math.min(timeoutMs, 4000)) : 1500;
  if (!Number.isSafeInteger(targetCount) || targetCount < 0) return result("review", "invalid-row-count", 0, []);
  let added = 0;
  let latest = [];
  const check = () => {
    if (signal?.aborted) throw signal.reason ?? new DOMException("Aborted", "AbortError");
    if (documentGuard?.() === false) throw new DOMException("Document changed", "AbortError");
  };

  try {
    check();
    const initialGroup = readGroup();
    const initial = readRows(initialGroup);
    if (!initial) return result("review", "row-scope-unavailable", added, latest);
    const document = initialGroup.root.ownerDocument;
    latest = initial.rows;
    if (targetCount - initial.rows.length > cap) return result("review", "row-limit", added, latest);

    while (latest.length < targetCount && added < cap) {
      check();
      const group = readGroup();
      const before = readRows(group);
      if (!before || group.root.ownerDocument !== document || before.rows.length !== latest.length ||
          !permittedAdd(group)) return result("review", "unconfirmed-add-control", added, latest);
      const scopeKey = group.key ?? group.root;
      group.addButton.click();

      let stableAt;
      let keysLastSeen;
      const verified = await waitForControl(group.root, () => {
        check();
        const updatedGroup = readGroup();
        const updated = readRows(updatedGroup);
        if (!updated || updatedGroup.root.ownerDocument !== document ||
            (updatedGroup.key ?? updatedGroup.root) !== scopeKey ||
            updated.rows.length !== before.rows.length + 1 ||
            !before.keys.every((key, index) => key === updated.keys[index])) {
          stableAt = undefined;
          return null;
        }
        const now = Date.now();
        if (!keysLastSeen?.every((key, index) => key === updated.keys[index])) stableAt = undefined;
        keysLastSeen = updated.keys;
        stableAt ??= now;
        return now - stableAt >= 95 ? updated.rows : null;
      }, { signal, timeoutMs: timeout });
      if (!verified) return result("failed", "added-row-unconfirmed", added, latest);
      latest = verified;
      added++;
    }

    return result(added ? "filled" : "existing", added ? "rows-added" : "rows-present", added, latest);
  } catch (error) {
    return signal?.aborted || error?.name === "AbortError"
      ? result("cancelled", "operation-aborted", added, latest)
      : result("failed", "row-control-error", added, latest);
  }
}
