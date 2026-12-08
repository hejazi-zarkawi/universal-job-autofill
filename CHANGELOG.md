## [2.0.1](https://github.com/hejazi-zarkawi/universal-job-autofill/compare/v2.0.0...v2.0.1) (2026-12-08)

### Bug Fixes

* preserve autofill routing for embedded applications ([e34e052](https://github.com/hejazi-zarkawi/universal-job-autofill/commit/e34e052a55c5ccbf6f8406fd6e3a9ff4ba064cf8))


Download the production extension ZIP from the assets below. You can compare its SHA-256 hash with the attached checksum.

1. Extract the ZIP to a folder.
2. Open chrome://extensions, enable **Developer mode**, and choose **Load unpacked**.
3. Select the folder containing **manifest.json** and pin the extension from Chrome’s Extensions menu.
4. Open **Manage profile → Resumes**, upload a resume, and review the imported details before saving.

For an update, copy the extracted files into the existing extension folder and choose **Reload** in Chrome. The same folder retains the installation’s local profiles and resumes. Core autofill runs without developer tools, API keys, or subscriptions.

# Changelog

## 2.0.0

- Expand Workday Skills Autofill into an application assistant with professional profiles, local PDF, DOCX, and TXT import, reusable answers, and optional AI drafts.
- Detect and fill supported controls for Workday, Greenhouse, Lever, Ashby, and other application forms. Keep Workday Skills Only as a separate action.
- Add profile backup and restore, document attachment confirmation, and local data controls.
- Add GitHub distribution, reproducible packages, release checksums, automated validation, and optional update notices.
