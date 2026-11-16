# AI Workspace

AI Workspace is a Windows-first desktop workspace for organizations. Set up a local organization and its theme, organize projects and activities, and use the browser, office library, media tools, and optional assistant from the same workspace.

## Run locally

Install Node.js 24 with npm on Windows x64. Run these commands from the repository root.

```powershell
npm ci
npm run check
npm test
npm run build
npm run prepare:runtimes
npm start
```

The wizard asks for organization and administrator information and previews the workspace palette, appearance, and typeface. SQLite stores projects, activities, checklists, comments, and audit history locally. Office editing and media processing use local companion runtimes.

## Workspace tools

- **Browser** opens websites in a dedicated Chromium session with tabs, history, bookmarks, and download confirmation.
- **Office** imports local word-processing documents, spreadsheets, and presentations. Open a copy in LibreOffice, checkpoint a saved version, or export PDF.
- **Media tools** creates batch copies with resizing, cropping, conversion, compression, contrast, and sharpness options. FFmpeg converts supported video and audio files to MP4 or WAV.
- **Ask AI** accepts a provider account or a local Ollama endpoint. Configure the model and request limits, then choose whether to share the currently selected project's context.
- **Team sync** connects to a configured Worker for project sync and explicit document sharing. Review competing project changes before selecting a version. Shared documents open as separate local copies.
- **Settings → Updates** displays download and installation controls for signed-feed builds. It also exports verified SQLite backups.

## Build the Windows installer

```powershell
npm run package:windows
```

On success, the NSIS installer is written to `release/` with LibreOffice, Python, Pillow, and FFmpeg. Windows CI installs it in a disposable runner profile, checks the installed runtimes, and uploads the installer and SHA-256 checksum to the run. These are development builds with manual updates.

## Project documentation

- [Architecture and local API contracts](docs/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Security and local data](SECURITY.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Team sync, updates, and recovery](docs/operators.md)

Runtime branding import and custom installer branding, project and activity attachments, automatic activity sync, finer permission controls, AI action approval, and optional model packs are future milestones. Signed releases and public redistribution require maintainer approval.
