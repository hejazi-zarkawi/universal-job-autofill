# Contributing

Start from the latest main branch and create a focused feature or fix branch. Check Git status before editing. Add or update a synthetic fixture when you change field detection, filling, migration, or packaging. Use example domains and generated documents for test data.

Use the Node version listed in **.node-version**, run **npm ci**, and install Chromium with **npx playwright install chromium**. Run **npm run lint**, **npm run test:unit**, **npm run test:integration**, and **npm run test:e2e**. **npm run package:extension** builds and verifies the release layout. After a build, **npm run test:native** checks unpacked installation in a compatible Chromium browser.

Review the diff for unintended changes and sensitive material before committing. Use Conventional Commits. A **fix:** commit produces a patch release, a **feat:** commit produces a minor release, and a breaking change produces a major release. Put a conventional breaking marker on a commit subject or include a **BREAKING CHANGE:** footer. When squash-merging, use the same format for the resulting commit. Use **docs:** for documentation-only changes.

Open a pull request targeting **main** and say what changed and which checks ran. Keep source changes and test fixtures in the repository. GitHub Actions builds and distributes release artifacts after validation.

See the [ATS adapter contract](docs/ats-contract.md) for field matching and write boundaries, and [SECURITY.md](SECURITY.md) for private vulnerability reporting.
