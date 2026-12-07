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
