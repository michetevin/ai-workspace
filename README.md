# AI Workspace

AI Workspace is a Windows-first desktop workspace for organizations. Set up a local organization and its theme, organize projects and activities, and use the browser, office library, media tools, and optional assistant from the same workspace.

Home opens on every new Chromium tab. Start a Writer document, spreadsheet, or presentation in My files, or open a project and create it inside an activity. Projects can contain subprojects. Activity details include a location selector for organizing files and tasks. The editors run LibreOffice locally and offer a compact toolbar with access to the full Office controls.

On Home, select Overdue, Next 7 days (including today), or Unassigned to review open tasks across projects and subprojects. Select a task to change its owner, deadline, or status. Unassigned tasks can also appear in a deadline list. Progress on each project counts its direct tasks, excluding files.

Use Ctrl+K in the workspace to search. Enter a URL, a project or file name, or a question. Suggestions show where Enter will take you. Use `find:`, `google:`, or `ai:` to choose a destination explicitly. From a website, type `ws` in the Chromium address bar and press Tab to enter a workspace query.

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

For the Chromium preview, run `npm run prepare:browser-office` and set `AIWS_ZETA_DIR` to the resulting directory. Set `AIWS_CHROMIUM_EXECUTABLE` to the full path to an upstream Windows Chromium executable before running `npm start`. The workspace uses a dedicated Chromium profile. New Tab is provided by an unpacked extension that ships with the preview.

## Workspace tools

- **Browser** opens websites in a dedicated Chromium session with tabs, history, bookmarks, and download confirmation.
- **Office** imports local word-processing documents, spreadsheets, and presentations. Open a copy in LibreOffice, checkpoint a saved version, or export PDF.
- **Media tools** creates batch copies with resizing, cropping, conversion, compression, contrast, and sharpness options. FFmpeg converts supported video and audio files to MP4 or WAV.
- **Ask AI** accepts a provider account or a local Ollama endpoint. Gemini is the initial provider selection. Choose a project to include its objective, activities, and excerpts from local text, Markdown, and CSV files.
- **Team sync** connects to a configured Worker for project sync and document sharing. Local file activity editing runs independently of team sync.
- **Settings → Updates** displays download and installation controls for signed-feed builds. It also exports verified SQLite backups.

## Build the Windows installer

```powershell
npm run package:windows
```

On success, the NSIS installer is written to `release/` with LibreOffice, Python, Pillow, and FFmpeg. Windows CI installs it in a disposable runner profile, checks the installed runtimes, and uploads the installer and SHA-256 checksum to the run. These are development builds with manual updates.

To make a side-by-side Chromium preview installer, set `AIWS_CHROMIUM_DIR` to the Chromium distribution directory containing `chrome.exe` and `LICENSE.chromium.txt`. Set `AIWS_RUNTIMES_DIR` and `AIWS_ZETA_DIR` to the prepared runtime directories. Run `npm run package:chromium-preview`. The preview has its own workspace profile and package identity.

## Project documentation

- [Architecture and local API contracts](docs/architecture.md)
- [Contributing](CONTRIBUTING.md)
- [Security and local data](SECURITY.md)
- [Third-party notices](THIRD_PARTY_NOTICES.md)
- [Team sync, updates, and recovery](docs/operators.md)

Runtime branding import and custom installer branding, project and activity attachments, automatic activity sync, finer permission controls, AI action approval, and optional model packs are future milestones. Signed releases and public redistribution require maintainer approval.
