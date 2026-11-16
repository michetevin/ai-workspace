# AI Workspace

AI Workspace is a Windows-first desktop workspace for organizations. The current milestone provides a single local organization, a first-run setup wizard with a live theme preview, and SQLite-backed project creation, editing, search, and recent activity.

## Run locally

Install Node.js 24 with npm on Windows x64. Run these commands from the repository root.

```powershell
npm ci
npm run check
npm test
npm run build
npm start
```

The wizard asks for organization and administrator information and then previews the workspace palette, appearance, and typeface. Project changes save locally. The organization profile and project features work offline after dependency installation.

## Build the Windows installer

```powershell
npm run package:windows
```

On success, the NSIS artifact is written to `release/`. This development build has no release feed. Installer validation, production signing, and update eligibility are pending.

## Project documentation

- [Architecture and local API contracts](docs/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Security and local data](SECURITY.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)

The Chromium browsing module, activity management, bundled LibreOffice and media runtimes, team synchronization, optional AI providers, and in-app updates are future milestones. Redistribution terms and third-party notices require review before public distribution.
