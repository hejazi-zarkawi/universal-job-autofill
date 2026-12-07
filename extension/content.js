(() => {
  const { createRunner, parseSkills, isWorkdayUrl } = WorkdaySkills;
  if (globalThis.workdaySkillsContentInstalled || !isWorkdayUrl(location.href)) return;

  globalThis.workdaySkillsContentInstalled = true;
  const runner = createRunner();
  chrome.runtime.onMessage.addListener((request, sender, respond) => {
    if (sender.id !== chrome.runtime.id || request?.channel !== "workday-skills") return;
    if (request.expectedUrl && request.expectedUrl !== location.href) {
      respond({ phase: "error", message: "The Workday page changed." });
      return;
    }
    switch (request.type) {
      case "status":
        respond(runner.getState());
        break;
      case "fill": {
        const skills = typeof request.text === "string" ? parseSkills(request.text) : [];
        respond(skills.length ? runner.start(skills) : runner.getState());
        break;
      }
      case "stop":
        respond(runner.stop());
        break;
    }
  });
})();
