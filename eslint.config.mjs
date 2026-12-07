import js from "@eslint/js";
import globals from "globals";

export default [
  { ignores: ["dist/**", "extension/vendor/**", "extension/**/*.bundle.*", "Workday-Skills-Autofill.user.js"] },
  js.configs.recommended,
  {
    files: ["**/*.{js,mjs,cjs}"],
    languageOptions: { globals: { ...globals.browser, ...globals.node, chrome: "readonly" } },
    rules: {
      "no-unused-vars": ["error", { argsIgnorePattern: "^_", caughtErrors: "none" }],
    },
  },
  {
    files: ["extension/content.js", "extension/popup.js", "tampermonkey/entry.js", "tests/workday-core.test.cjs"],
    languageOptions: {
      globals: { WorkdaySkills: "readonly", GM_getValue: "readonly", GM_setValue: "readonly",
        GM_registerMenuCommand: "readonly" },
    },
  },
  {
    files: ["tests/ats-workflows.test.mjs"],
    languageOptions: { globals: { WorkflowEngine: "readonly" } },
  },
];
