// ==UserScript==
// @name         Workday Skills Autofill
// @namespace    workday-skills-autofill
// @version      1.1.0
// @description  Select saved skills in Workday applications.
// @match        https://myworkdayjobs.com/*
// @match        https://*.myworkdayjobs.com/*
// @match        https://myworkdaysite.com/*
// @match        https://*.myworkdaysite.com/*
// @grant        GM_registerMenuCommand
// @grant        GM_getValue
// @grant        GM_setValue
// @run-at       document-idle
// @noframes
// ==/UserScript==

(() => {
globalThis.WorkdaySkills ??= (() => {
  const defaultSkills = [
    "Java", "Spring Boot", "Spring Cloud", "Spring Security", "Spring Data JPA",
    "Hibernate", "Microservices", "REST APIs", "PostgreSQL", "MongoDB", "Redis",
    "Apache Kafka", "Docker", "Kubernetes", "React.js", "Node.js", "JavaScript",
    "Git", "System Design",
  ];
  const aliases = [
    ["Java", "Java (Programming Language)"],
    ["REST APIs", "REST API", "RESTful APIs", "RESTful API"],
    ["PostgreSQL", "Postgres", "PostgreSQL Database"],
    ["Apache Kafka", "Kafka"],
    ["React.js", "React", "ReactJS"],
    ["Node.js", "NodeJS"],
  ];
  const resultLabels = {
    added: "Added",
    existing: "Already selected",
    unmatched: "No unique match",
    unconfirmed: "Selection unconfirmed",
  };

  const textInputs = 'input:not([type]), input[type="text" i], input[type="search" i]';
  const skillFields = [
    '[data-automation-id="formField-skills" i]',
    '[data-automation-id="skills" i]',
    '[data-automation-id="skillsInput" i]',
    '[id="skills" i]',
  ].join(", ");
  const fieldGroups = [
    '[data-automation-id="multiSelectContainer"]', '[role="group"]', 'fieldset',
  ].join(", ");
  const headings = 'label, legend, h1, h2, h3, h4, h5, h6, [role="heading"]';
  const skillLabel = /^(?:skills?|(?:type to add|add|search(?: for)?|select|enter) skills?)(?:\s*:|\s*\*|\s*\((?:optional|required)\))*$/i;
  const optionSelector = [
    '[role="option"]', '[data-automation-id="promptOption"]',
    '[data-automation-id="promptOptionButton"]',
  ].join(", ");
  const listSelector = [
    '[role="listbox"]', '[data-automation-id="promptOptions"]',
    '[data-automation-id="activeListContainer"]',
  ].join(", ");
  const chipSelector = [
    '[data-automation-id="selectedItem"]', '[data-automation-id="selectedItemLabel"]',
  ].join(", ");

  function isWorkdayUrl(url) {
    try {
      const { protocol, hostname } = new URL(url);
      return protocol === "https:" &&
        /(?:^|\.)(?:myworkdayjobs\.com|myworkdaysite\.com)$/.test(hostname);
    } catch {
      return false;
    }
  }

  function normalize(text) {
    return text.normalize("NFKC").trim().replace(/\s+/g, " ").toLowerCase();
  }

  function parseSkills(text) {
    const distinct = new Map();
    for (const line of text.split(/[\r\n,]+/)) {
      const skill = line.trim();
      const key = normalize(skill);
      if (key && !distinct.has(key)) distinct.set(key, skill);
    }
    return [...distinct.values()];
  }

  function acceptedLabels(skill) {
    const name = normalize(skill);
    const group = aliases.find((labels) => labels.some((label) => normalize(label) === name));
    return [skill, ...(group ?? []).filter((label) => normalize(label) !== name)];
  }

  function visible(element) {
    return element.isConnected && element.getClientRects().length > 0 &&
      getComputedStyle(element).visibility === "visible" &&
      !element.closest('[hidden], [aria-hidden="true"]');
  }

  function available(element) {
    return visible(element) && !element.matches(":disabled") &&
      !element.closest('[aria-disabled="true"]');
  }

  function referencedElements(element, attribute) {
    return (element.getAttribute(attribute) ?? "").trim().split(/\s+/)
      .map((id) => document.getElementById(id))
      .filter(Boolean);
  }

  function findSkillsField() {
    const candidates = [];
    for (const input of document.querySelectorAll(textInputs)) {
      if (!available(input) || input.readOnly) continue;
      const explicitField = input.closest(skillFields);
      const group = input.closest(fieldGroups);
      const directLabels = [
        input.getAttribute("aria-label"), input.placeholder,
        ...Array.from(input.labels ?? [], (label) => label.textContent),
        ...referencedElements(input, "aria-labelledby").map((label) => label.textContent),
      ];
      const directMatch = directLabels.some((label) => label && skillLabel.test(label.trim()));

      let scope = explicitField;
      if (scope === input) scope = group ?? input.parentElement;
      // For other layouts, require a nearby Skills label and a single visible text input.
      for (let parent = input.parentElement, depth = 0;
        !scope && parent && parent !== document.body && depth < 6;
        parent = parent.parentElement, depth++) {
        const labels = Array.from(parent.querySelectorAll(headings));
        if (!labels.some((label) => visible(label) && skillLabel.test(label.textContent.trim()))) {
          continue;
        }
        const inputs = Array.from(parent.querySelectorAll(textInputs)).filter(available);
        if (inputs.length === 1) scope = parent;
      }
      if (directMatch || scope) {
        candidates.push({
          input,
          scope: scope ?? group ?? input.parentElement,
          group,
          score: Number(Boolean(explicitField)) + Number(directMatch) + 1,
        });
      }
    }
    candidates.sort((first, second) => second.score - first.score);
    if (!candidates.length || candidates[0].score === candidates[1]?.score) return null;
    return candidates[0];
  }

  function outermost(elements) {
    const unique = [...new Set(elements)];
    return unique.filter((element) => !unique.some((parent) =>
      parent !== element && parent.contains(element)));
  }

  function elementsIn(root, selector) {
    return [
      ...(root.matches(selector) ? [root] : []),
      ...root.querySelectorAll(selector),
    ];
  }

  function optionsIn(roots) {
    return outermost(roots.flatMap((root) => elementsIn(root, optionSelector)).filter(available));
  }

  function optionElements(field) {
    const controls = [...new Set([
      field.input, field.input.closest('[role="combobox"]'), field.group, field.scope,
    ].filter(Boolean))];
    const linked = controls.flatMap((element) => [
      ...referencedElements(element, "aria-controls"),
      ...referencedElements(element, "aria-owns"),
    ]);
    if (linked.length) return optionsIn(linked);

    const scoped = optionsIn([field.scope, ...(field.group ? [field.group] : [])]);
    if (scoped.length) return scoped;

    // Some dropdowns mount beside the form. Require an expanded, focused Skills control.
    const expanded = controls.some((control) => control.getAttribute("aria-expanded") === "true");
    if (!expanded || document.activeElement !== field.input) return [];
    const lists = outermost([...document.querySelectorAll(listSelector)].filter(visible))
      .map((list) => optionsIn([list])).filter((options) => options.length);
    return lists.length === 1 ? lists[0] : [];
  }

  function optionText(option) {
    const label = option.querySelector(
      '[data-automation-id="promptOptionLabel"], [data-automation-id="promptOptionText"]',
    ) ?? option;
    return (label.innerText || label.getAttribute("aria-label") || "").trim();
  }

  function selectedLabels(field) {
    const labels = new Set();
    const roots = [field.scope, ...(field.group ? [field.group] : [])];
    for (const root of roots) {
      for (const chip of outermost(elementsIn(root, chipSelector).filter(visible))) {
        const label = chip.querySelector('[data-automation-id="selectedItemLabel"]');
        if (label) {
          labels.add(normalize(label.textContent));
          continue;
        }
        const content = chip.cloneNode(true);
        content.querySelectorAll('button, [role="button"], [aria-hidden="true"]')
          .forEach((control) => control.remove());
        const text = content.textContent.trim();
        if (text) labels.add(normalize(text));
      }
      for (const button of root.querySelectorAll('button[aria-label], [role="button"][aria-label]')) {
        if (!visible(button) || button.closest(optionSelector)) continue;
        const match = /^remove\s+(.+)$/i.exec(button.getAttribute("aria-label").trim());
        if (match) labels.add(normalize(match[1]));
      }
    }
    return labels;
  }

  function setQuery(input, value) {
    const valueSetter = Object.getOwnPropertyDescriptor(HTMLInputElement.prototype, "value").set;
    valueSetter.call(input, value);
    input.dispatchEvent(new Event("input", { bubbles: true, composed: true }));
  }

  function waitFor(check, timeout, signal) {
    return new Promise((resolve, reject) => {
      let observer;
      let interval;
      let deadline;
      function finish(result, error) {
        observer?.disconnect();
        clearInterval(interval);
        clearTimeout(deadline);
        signal?.removeEventListener("abort", abort);
        if (error) reject(error);
        else resolve(result);
      }
      function abort() {
        finish(null, signal.reason);
      }
      function inspect() {
        try {
          const result = check();
          if (result) finish(result);
        } catch (error) {
          finish(null, error);
        }
      }
      if (signal?.aborted) {
        abort();
        return;
      }
      signal?.addEventListener("abort", abort, { once: true });
      observer = new MutationObserver(inspect);
      observer.observe(document.body, {
        childList: true, subtree: true, attributes: true, characterData: true,
      });
      interval = setInterval(inspect, 100);
      deadline = setTimeout(() => finish(null), timeout);
      inspect();
    });
  }

  async function findMatchingOption(field, query, labels, signal, assertPage) {
    field.input.focus({ preventScroll: true });
    const previous = new Map(optionElements(field).map((option) => [option, optionText(option)]));
    setQuery(field.input, query);

    return waitFor(() => {
      assertPage();
      if (!field.input.isConnected || document.activeElement !== field.input ||
          field.input.value !== query || field.input.closest('[aria-busy="true"]')) return null;

      const options = optionElements(field);
      const exact = options.filter((option) => normalize(optionText(option)) === labels[0]);
      const matches = exact.length ? exact : options.filter((option) =>
        labels.includes(normalize(optionText(option))));

      if (matches.length !== 1) return null;
      const changed = options.length !== previous.size ||
        options.some((option) => previous.get(option) !== optionText(option));
      return changed ? matches[0] : null;
    }, 2500, signal);
  }

  function clickOption(option) {
    const buttonSelector = 'button, [data-automation-id="promptOptionButton"]';
    const buttons = option.matches(buttonSelector) ? [] :
      [...option.querySelectorAll(buttonSelector)];
    const target = buttons[0] ?? option;
    if (buttons.length > 1 || !available(target)) return false;
    target.click();
    return true;
  }

  function createRunner(onChange = () => {}) {
    let currentRun;
    let pageUrl;
    let state = { phase: "idle" };
    const getState = () => location.href === pageUrl ? structuredClone(state) : { phase: "idle" };
    const notify = () => onChange(getState());

    async function fill(skills, controller) {
      const { signal } = controller;
      const startUrl = pageUrl;
      let ownQuery;

      function assertPage() {
        if (location.href !== startUrl) throw new Error("The Workday page changed.");
      }

      function clearQuery() {
        if (ownQuery && location.href === startUrl) {
          const { input, value } = ownQuery;
          if (input.isConnected && input.value === value && document.activeElement === input) {
            setQuery(input, "");
          }
        }
        ownQuery = undefined;
      }

      function stopOnManualEdit(event) {
        if (event.isTrusted && event.target === ownQuery?.input) controller.abort();
      }

      document.addEventListener("input", stopOnManualEdit, true);
      try {
        for (const skill of skills) {
          signal.throwIfAborted();
          state.current = skill;
          notify();

          const field = await waitFor(() => {
            assertPage();
            return findSkillsField();
          }, 2000, signal);
          if (!field) throw new Error("Open the application step that shows one editable Skills field.");

          const labels = acceptedLabels(skill);
          const names = labels.map(normalize);
          const existing = selectedLabels(field);
          if (names.some((name) => existing.has(name))) {
            state.results.existing.push(skill);
            continue;
          }

          let option;
          for (const query of labels.slice(0, 2)) {
            ownQuery = { input: field.input, value: query };
            option = await findMatchingOption(field, query, names, signal, assertPage);
            if (option) break;
            if (!field.input.isConnected || document.activeElement !== field.input) {
              throw new Error("The Skills field lost focus. Open it again to continue.");
            }
            clearQuery();
          }
          signal.throwIfAborted();
          assertPage();

          if (!option) {
            state.results.unmatched.push(skill);
            continue;
          }
          const selected = option.matches('[aria-checked="true"]') ||
            option.querySelector('[aria-checked="true"], input[type="checkbox"]:checked') ||
            (option.getAttribute("aria-selected") === "true" &&
              option.closest('[role="listbox"][aria-multiselectable="true"]'));
          if (selected) {
            state.results.existing.push(skill);
            clearQuery();
            continue;
          }

          if (!option.isConnected || !names.includes(normalize(optionText(option))) ||
              !clickOption(option)) {
            state.results.unmatched.push(skill);
            clearQuery();
            continue;
          }
          let confirmed;
          try {
            confirmed = await waitFor(() => {
              assertPage();
              const updatedField = findSkillsField();
              if (!updatedField) return null;
              const selected = selectedLabels(updatedField);
              return names.some((name) => selected.has(name));
            }, 2200);
          } finally {
            (confirmed ? state.results.added : state.results.unconfirmed).push(skill);
          }
          clearQuery();
          if (!confirmed) {
            throw new Error("Check the Skills field before continuing. Workday did not show the selected skill.");
          }
        }
        state.phase = signal.aborted ? "stopped" : "done";
      } catch (error) {
        state.phase = signal.aborted ? "stopped" : "error";
        if (!signal.aborted) state.message = error.message;
      } finally {
        document.removeEventListener("input", stopOnManualEdit, true);
        clearQuery();
        state.current = "";
        currentRun = undefined;
        notify();
      }
    }

    return {
      getState,
      start(skills) {
        if (currentRun) return getState();
        pageUrl = location.href;
        state = {
          phase: "running", current: "", message: "", total: skills.length,
          results: { added: [], existing: [], unmatched: [], unconfirmed: [] },
        };
        currentRun = new AbortController();
        void fill(skills, currentRun);
        return getState();
      },
      stop() {
        currentRun?.abort();
        return getState();
      },
    };
  }

  return { defaultSkills, resultLabels, isWorkdayUrl, parseSkills, createRunner };
})();

(() => {
  const { createRunner, defaultSkills, parseSkills, resultLabels } = WorkdaySkills;
  const storageKey = "workday-skills-draft";
  let panel;
  let updatePanel;
  const runner = createRunner((state) => updatePanel?.(state));

  GM_registerMenuCommand("Open Workday Skills Autofill", () => {
    if (panel) {
      panel.hidden = false;
      return;
    }

    panel = document.createElement("div");
    const shadow = panel.attachShadow({ mode: "closed" });
    shadow.innerHTML = [
      '<style>',
      ':host { all: initial; position: fixed; z-index: 2147483646; top: 20px; right: 20px;',
      'color: #161f2e; font: 14px/1.5 system-ui; }',
      ':host([hidden]) { display: none; }',
      'aside { width: min(320px, calc(100vw - 64px)); max-height: 85vh; overflow: auto;',
      'padding: 16px; border: 1px solid #98a4b4; border-radius: 12px; background: white;',
      'box-shadow: 0 12px 30px #14294a33; }',
      'header, .actions { display: flex; align-items: center; justify-content: space-between; gap: 8px; }',
      'h2 { font-size: 16px; margin: 0; } p, ul { margin: 8px 0 0; }',
      'label { display: block; margin: 12px 0 6px; }',
      'textarea { box-sizing: border-box; width: 100%; padding: 8px; resize: vertical;',
      'border: 1px solid #98a4b4; border-radius: 6px; font: inherit; }',
      'button { cursor: pointer; padding: 6px 12px; border: 1px solid #98a4b4;',
      'border-radius: 6px; color: inherit; background: white; font: inherit; }',
      '#fill { color: white; background: #2449af; border-color: #2449af; }',
      'button:disabled { opacity: .65; cursor: default; }',
      '</style>',
      '<aside aria-labelledby="title">',
      '<header><h2 id="title">Workday Skills Autofill</h2><button id="close">Close</button></header>',
      '<label for="skills">Skills, one per line</label><textarea id="skills" rows="9"></textarea>',
      '<div class="actions"><button id="fill">Fill skills</button><button id="stop" hidden>Stop</button></div>',
      '<p id="status" role="status"></p><ul id="results" hidden></ul>',
      '</aside>',
    ].join("\n");
    document.body.append(panel);

    const input = shadow.getElementById("skills");
    const fill = shadow.getElementById("fill");
    const stop = shadow.getElementById("stop");
    const status = shadow.getElementById("status");
    const results = shadow.getElementById("results");
    input.value = GM_getValue(storageKey, defaultSkills.join("\n"));
    updatePanel = (state) => {
      const running = state.phase === "running";
      input.disabled = running;
      fill.disabled = running;
      stop.hidden = !running;
      status.textContent = state.message || {
        idle: "Open the application step that displays Skills.",
        running: state.current ? "Looking up " + state.current + "…" : "Starting…",
        stopped: "Stopped.",
        done: "Finished. Review the selections in Workday.",
      }[state.phase] || "";
      results.replaceChildren();
      for (const [key, label] of Object.entries(resultLabels)) {
        const skills = state.results?.[key];
        if (!skills?.length) continue;
        const row = document.createElement("li");
        row.textContent = label + " (" + skills.length + ") — " + skills.join(", ");
        results.append(row);
      }
      results.hidden = !results.children.length;
    };
    input.addEventListener("change", () => GM_setValue(storageKey, input.value));
    shadow.getElementById("close").addEventListener("click", () => { panel.hidden = true; });
    stop.addEventListener("click", runner.stop);
    fill.addEventListener("click", () => {
      const skills = parseSkills(input.value);
      if (skills.length) {
        GM_setValue(storageKey, input.value);
        runner.start(skills);
      } else {
        status.textContent = "Enter at least one skill.";
      }
    });
    updatePanel(runner.getState());
  });
})();

})();
