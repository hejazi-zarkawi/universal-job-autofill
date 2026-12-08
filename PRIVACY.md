# Privacy

Professional profiles, skills, saved answers, and preferences are stored in the current browser profile. Resume files are stored in extension-local IndexedDB. Resume parsing runs locally. Core autofill requires neither an account nor an external API.

When you fill a field or approve a file attachment, the selected application website receives the data you choose to send it. Optional AI providers receive the request you explicitly review and approve. Provider credentials can be kept for your browser session and are excluded from profile backups.

The browser's navigation permission lets the extension identify the form's frame in the application tab. A cross-origin embedded form additionally needs access to its own site. The browser asks separately for that host, and you can revoke access in **Privacy & storage**.

Automatic GitHub update checks are off by default. When you request a check or enable it, the extension requests the latest public release metadata from GitHub. The request has no profile, resume, answer, provider credential, or application URL. GitHub handles the ordinary network information associated with that request.

Use **Privacy & storage** to export, restore, or delete profile data and review optional origin access. An export is an unencrypted JSON file, and including resume files is optional. Store exports somewhere private. Updating files in the same unpacked folder and reloading retains the browser extension ID and storage.
