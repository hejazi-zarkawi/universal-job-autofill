# Job Application Autofill

Extension for Chrome and Microsoft Edge that fills supported job application forms from a local professional profile. It builds on Workday Skills Autofill and retains **Autofill skills only** as a separate action.

The extension is free and open source under the [MIT License](LICENSE). Production builds are distributed through [GitHub Releases](https://github.com/hejazi-zarkawi/universal-job-autofill/releases/latest). There is no Chrome Web Store listing or project-hosted backend.

## Install or upgrade

1. Download the versioned ZIP from [the latest GitHub Release](https://github.com/hejazi-zarkawi/universal-job-autofill/releases/latest) and extract it to a folder. A matching SHA-256 checksum is available as a release asset.
2. Open **chrome://extensions** in Chrome or **edge://extensions** in Edge. Enable **Developer mode**, choose **Load unpacked**, and select the extracted folder containing **manifest.json**.
3. Pin the extension from the browser's Extensions menu. Open **Manage profile → Resumes**, import a resume, and review the extracted fields before saving.

To upgrade, copy the new ZIP's extracted files into the existing extension folder and select **Reload** on your browser's extensions page. Keeping the folder path preserves the extension ID and its local profiles, resumes, skills, and saved answers. **Manage profile → Extension updates** offers a manual check and optional once-daily checks when the extension opens.

The [standalone Tampermonkey script](Workday-Skills-Autofill.user.js) works independently. Create a script in Tampermonkey, replace the editor content with that file, and save it. On a supported Workday Skills step, use **Open Workday Skills Autofill** from the Tampermonkey menu.

## Fill an application

1. Open the extension and choose **Manage profile**. Create a role-specific profile or edit the starter profile. Use **Resumes** to import a PDF, DOCX, or TXT file. Review and edit the extracted fields before saving. Add explicit preferences for eligibility, compensation, and availability.
2. Open an application form and choose a profile in the extension. **Detect fields** shows what the extension can fill and what needs review. If a separate ATS host is embedded, use **Allow embedded form access** and review the permission prompt for that host. Choose **Autofill current page** for mapped fields. On a Workday Skills step, choose **Autofill skills only** to search and select the active profile's skills.
3. To attach a resume or cover letter, select the field and document and confirm the file and site displayed in the extension. Saved cover letter templates attach as TXT where the application accepts it. Use the site's file picker when the widget or required file type calls for it.
4. Review the report and the application's retained values. Use **Stop autofill** to cancel a run. Advance between steps and submit the application yourself. Enable **Fill new steps in this application** only when you want the extension to fill new steps for that identified job and have granted access to its host.
5. Use **Saved answers** in the profile editor for repeated questions. To draft an answer with AI, select **Generate answers**, configure a provider and model, choose source facts, and review the exact request before authorizing it. Review the editable draft before approving insertion. Current Chromium browsers expose the optional side panel. The popup is also available.

By default, current-page autofill preserves populated fields. The overwrite control applies to the current run. Legal declarations, consent, electronic signatures, verification challenges, and application submission are manual. Eligibility and protected details require explicitly entered profile values and a clear field match. Ambiguous fields and options appear in the report for review.

## Supported forms and limits

Workday, Greenhouse, Lever, and Ashby have dedicated detection rules and test fixtures. SmartRecruiters, iCIMS, Oracle Recruiting Cloud, SAP SuccessFactors, Taleo, Jobvite, BambooHR, and Recruitee have platform detection and use shared controls. Other HTTPS application forms use generic detection when a clear form and field context are available.

Supported controls include native text, select, radio, checkboxes, dates and months, scoped ARIA dropdowns and multi-selects, and explicitly approved file fields. Repeated records need a recognizable section, an existing row template, and a section-specific Add control. Autofill supports accessible same-origin frames, embedded ATS forms on authorized origins, and open shadow roots. Use manual entry for frames the browser restricts, closed shadow roots, proprietary widgets, and some employer-specific or localized fields. Workday Skills Only supports the existing Workday-hosted domains.

Resume extraction is local and heuristic. It supports text PDFs, DOCX, and TXT up to 20 MiB per file. Scanned PDFs require manual entry. Review partial and ambiguous dates, titles, contact details, and records. Structured profile data is in extension-local browser storage and resume files are in IndexedDB. Use **Privacy & storage** to back up profiles, optionally include files, preview a restore, revoke optional host access, or delete local data. JSON exports are unencrypted. Data is tied to the browser profile and extension ID.

The core autofill and parsing logic run locally without an AI account. Optional provider adapters support OpenAI, Gemini, Claude, and an Ollama server at **127.0.0.1:11434** that permits the extension origin. Each request is separately authorized. Drafts assemble approved facts and can ask for more information. Hosted access requires your account and model. Provider keys can be retained for the browser session, and profile backups exclude them.

## Build and verify

Use the Node version in **.node-version** for reproducible local builds. End users only need Chrome or Microsoft Edge and the extracted release ZIP.

- **npm ci** installs pinned dependencies. **npx playwright install chromium** installs the browser for fixture and native tests. To use a system Chromium for fixtures, set **CHROMIUM_EXECUTABLE_PATH**.
- **npm run lint**, **npm run test:unit**, **npm run test:integration**, and **npm run test:e2e** verify the source and browser workflows. **npm test** runs the full fixture suite.
- **npm run build:extension** creates the unpacked extension in **dist/extension/**. **npm run package:extension** builds, checks, and packages it under **dist/**. **npm run test:native** exercises installation from the built directory in a compatible Chromium profile.
- **npm run check:userscript** verifies the standalone Tampermonkey installer. Regenerate it with **npm run build:userscript** after editing its source.

The [CI workflow](.github/workflows/ci.yml) uploads a versioned ZIP and checksum on successful validation. On **main**, [the release workflow](.github/workflows/release.yml) applies Conventional Commits versioning and publishes the validated package. Maintainers can also run **Release** manually on **main**. The bootstrap mode is reserved for the first public release.

## Architecture and contributions

The Manifest V3 service worker coordinates tab access and fill runs. ATS adapters and isolated page scripts match and verify fields. The profile editor and resume parser keep data in browser storage and IndexedDB. The separate Workday Skills runner handles searchable skill selection. Optional provider and update requests have their own permission and approval boundaries.

Start with the [contribution guide](CONTRIBUTING.md), [privacy policy](PRIVACY.md), and [security policy](SECURITY.md). The [changelog](CHANGELOG.md) records release changes. The packaged PDF.js, fflate, and font files include their respective notices.

The [implementation and verification report](docs/implementation-report.md) records the phases, accepted values, and manual verification instructions. The [ATS adapter contract](docs/ats-contract.md) describes the form matching and write boundaries.
