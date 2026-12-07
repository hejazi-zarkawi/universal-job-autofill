# Security policy

Security fixes are made on the current release line. Install the latest stable release for those fixes.

Report suspected vulnerabilities through **Security → Report a vulnerability** in the GitHub repository. Include the extension version, affected code or permission, and a minimal synthetic reproduction. Keep real resumes, application answers, personal data, access tokens, and API keys out of public reports. If private reporting is unavailable, use a GitHub issue to request a private contact channel and share the technical details after one is established.

The extension uses current-tab access, optional origin grants, local profile storage, and explicit document or AI approvals. Reports about unexpected profile access, unauthorized form writes, unsafe archive contents, and bypasses of those approval boundaries are especially helpful.

The release workflow verifies the archive and publishes a matching SHA-256 checksum. Compare that checksum before loading an unpacked release.
