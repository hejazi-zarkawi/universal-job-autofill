# Implementation and verification

## GitHub distribution checks

- The current suite passed 110 tests with zero failures and zero skips. The native Playwright Chromium smoke check independently loaded the built extension, opened the dashboard, and verified the update settings.
- Workflow syntax passed actionlint. An isolated release-preparation run verified that the next version is written to the package, lockfile, and archive manifest before generating the versioned ZIP and checksum.
- The distribution build verified all 223 runtime files. Two successive builds in different time zones produced identical ZIP bytes.
- The staged source and ZIP passed the prepublication scan for private file types and credential patterns. The runtime dependency audit reported zero known vulnerabilities.

## Original version 2.0.0 build checks

- **CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm test** passed 104 tests with zero failures and zero skips.
- **npm run package:extension** built the release. All 231 ZIP entries matched their extension files on readback, and the ZIP passed an independent integrity check.
- **npm run check:userscript** verified the standalone installer. **npm audit --omit=dev** reported zero known vulnerabilities in the production dependencies.

## Phase 1. Baseline and architecture

The Workday baseline uses intercepted application pages, Chromium, and Playwright. Popup and Tampermonkey tests simulate their host APIs while running the shipped scripts in the browser. The existing Workday Skills runner remains an independent application entry point.

| Files created or modified | Purpose |
| --- | --- |
| `docs/ats-contract.md` | Adapter, field discovery, driver, authorization, and navigation contracts. |
| `extension/profile/schema.mjs`, `extension/profile/migration.mjs` | Versioned profile validation and deterministic conversion from saved skill profiles. |
| `tests/fixtures/workday.cjs`, `tests/workday-core.test.cjs`, `tests/workday-popup.test.cjs` | 13 cases covering the original selection workflow, profile storage, popup reopen, cancellation, and bundled userscript. |
| `tests/profile-schema.test.mjs`, `tests/package.test.mjs` | Six profile and migration cases and two package checks. |
| `package.json`, `package-lock.json`, `.gitignore`, `build.mjs`, `README.md` | Reproducible test commands and installer checks. |

`CHROMIUM_EXECUTABLE_PATH=/usr/bin/chromium npm test` passed 21 tests, with zero failures and zero skips. `npm run check:userscript` passed, and the original extension ZIP passed its archive integrity check.

The managed browser has blocked unpacked extension installs. A native smoke check can be performed in a Chrome profile that permits them. Load the extension folder and use **Fill skills** on an authorized Workday Skills step. Check the selected chips and report, then try **Stop** during another lookup. Repeat with the standalone Tampermonkey menu to check saved-list behavior. Leave the application unsubmitted.

## Phase 2. Local resumes and professional profiles

| Files created or modified | Verification |
| --- | --- |
| **extension/profile/** schema, migration, defaults, store, documents, and editor assets | Preserved the legacy profile IDs, skills, and selection. Tested versioned storage, conflict detection, failed-save cleanup, resume storage in Chromium IndexedDB, and profile editing and switching. |
| **extension/resume/** index, formats, extract, and records modules | Tested local text PDF, DOCX, and TXT extraction, editable drafts, missing and ambiguous values, and bounded malformed input handling. |
| **tests/profile-schema.test.mjs**, **tests/profile-store.test.mjs**, **tests/profile-store-browser.test.mjs**, **tests/profile-editor.test.mjs**, **tests/resume.test.mjs** | 23 tests across schema, storage, editor, and resume extraction. The browser fixtures use real IndexedDB and simulate Chrome storage APIs. |

To verify manually, import a representative resume through **Manage profile → Resumes**. Confirm that the original file and parsed data stay local, edit a suggested value before saving, add a second resume version, and switch profiles and versions. Text extraction from scanned documents requires a manual review and entry.

## Phase 3. Universal form detection and supported controls

| Files created or modified | Verification |
| --- | --- |
| **extension/autofill/** discover, engine, matcher, and controls modules | Tested evidence scoring, preservation of existing values, approved writes, structured outcomes, cancellation, and verification after input and blur. |
| **tests/autofill-matcher.test.mjs**, **tests/autofill-controls.test.mjs**, **tests/autofill-frameworks.test.mjs**, and **tests/fixtures/framework-*.mjs** | 20 tests across matcher rules, controls, and real React 19 and Angular 20 fixtures. Each framework accepted all five expected values from an isolated Chromium world. |

Manually detect fields on a supported form, enter a value in one control, and fill the page. Check that the existing value is preserved, the application has retained the filled values, and the extension explains manual-review fields.

## Phase 4. ATS adapters and Workday Skills

| Files created or modified | Verification |
| --- | --- |
| **extension/adapters/registry.mjs**, **extension/core.js**, **extension/content.js**, **build.mjs**, and **Workday-Skills-Autofill.user.js** | Tested provider host and DOM signatures and added exact bound aliases for Workday Java and PostgreSQL. Preserved the existing launcher, reports, cancellation, saved state, and standalone Tampermonkey entry. |
| **tests/ats-workflows.test.mjs**, **tests/fixtures/ats-workflows.mjs**, **tests/workday-core.test.cjs**, and **tests/fixtures/workday.cjs** | The priority fixtures accepted every predeclared value. The Workday regression suite passed 14 cases, including the original popup and packaged userscript. |

| Priority ATS fixture | Accepted expected values |
| --- | ---: |
| Workday | 8 of 8 |
| Greenhouse | 9 of 9 |
| Lever | 9 of 9 |
| Ashby | 9 of 9 |
| **Total** | **35 of 35** |

The denominator was fixed before the run. The fixtures checked application state, with zero prohibited writes, outside requests, or submissions. The eight secondary ATS adapters have detection coverage and use shared control drivers. Field compatibility still depends on the employer's form.

Manually open an authorized Workday Skills step, select a professional profile, and run **Autofill skills only**. Check one exact match, an alias, an existing skill, and the report for skipped or unconfirmed skills.

## Phase 5. Dynamic controls, attachments, and multiple steps

| Files created or modified | Verification |
| --- | --- |
| **extension/autofill/** combobox, repeated, and page modules, **extension/background/** application and service modules | Tested bounded dropdown suggestions, native and ARIA multi-select, repeated work and education rows, same-origin frames, open shadow roots, route invalidation, and site-scoped automatic step opt-in. |
| **tests/ats-workflows.test.mjs**, **tests/autofill-controls.test.mjs**, **tests/application-scope.test.mjs**, and **tests/dashboard-workflows.test.mjs** | Dashboards and browser fixtures verified exact field and document approval, preserved prior values, and rejected a stale attachment confirmation. |

To verify manually, detect a form with repeated rows or a resume field. Use **Autofill current page** and review row alignment. Choose the file and confirm the destination before attaching. Advance to a new step manually, or opt into host-scoped new-step fills and check that changing jobs ends that application scope.

## Phase 6. Saved answers and optional providers

| Files created or modified | Verification |
| --- | --- |
| **extension/answers/** match, providers, answer workspace, and stylesheet | Tested matching, technology-specific experience, conflict and polarity checks, exact payload approval, provider responses restricted to approved facts, and an editable draft before insertion. |
| **tests/answers-match.test.mjs**, **tests/answers-providers.test.mjs**, and **tests/answers-ui.test.mjs** | Provider calls used mocks. The four provider adapters exercised their expected request and response formats without contacting an external service. |

To verify manually, save an answer for a known application question. Detect the form and check that the answer maps to that question. For optional generation, choose a provider and model, select facts, inspect the request preview, and approve it only if the intended data is present. Review the draft before inserting it.

## Phase 7. Dashboard, privacy, and release

| Files created or modified | Verification |
| --- | --- |
| **extension/dashboard.html**, **extension/dashboard.css**, **extension/dashboard.mjs**, and **extension/manifest.json** | Dashboard tests verified profile selection, Workday Skills Only, general autofill, progress, required attachment confirmation, and permission-bound automatic steps. |
| **extension/profile/privacy.html**, **extension/profile/privacy.css**, **extension/profile/privacy.mjs**, and **tests/profile-privacy.test.mjs** | Verified metadata and file opt-in backup, import preview, merge, confirmed replacement, optional permission revocation, and scoped deletion. |
| **scripts/build-extension.mjs**, **scripts/package-extension.mjs**, **package.json**, **package-lock.json**, **.gitignore**, and **README.md** | Bundled packaged PDF.js resources and pinned development dependencies. Release packaging reads all ZIP entries back and checks them against their source files. |

Try the popup and side panel where available. Verify an exported backup before using confirmed replacement or deletion on data you intend to keep.

The managed Cloud Chromium declined unpacked installation with **Loading of unpacked extensions is disabled by the administrator**. The browser tests exercised the packaged code through local fixtures and simulated Chrome extension APIs. Native installation and live employer compatibility remain unverified. No live applications were submitted.
