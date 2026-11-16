# Desktop architecture

The Electron main process creates a sandboxed window and a fixed asset allowlist on the `workspace://desktop` protocol. React renders the workspace over that protocol. A sandboxed preload exposes four typed operations and supplies no generic IPC interface. The main process verifies the sender, frame identity, and exact document URL before calling storage.

| Location | Responsibility |
| --- | --- |
| `apps/desktop/src/main` | Window lifecycle, application protocol, permissions and IPC |
| `apps/desktop/src/preload` | Narrow renderer bridge |
| `apps/desktop/src/renderer` | Setup wizard, project form, search and activity feed |
| `packages/branding` | Versioned palette and typography schema |
| `packages/domain` | Validated input schemas and the renderer API contract |
| `packages/storage` | SQLite schema, organization scoping, transactions and audit log |
| `packages/browser` | Isolated Chromium tabs, navigation, saved sessions, and download prompts |
| `packages/office` | Local library, document versions, LibreOffice launch and PDF conversion |
| `packages/media`, `python` | Native file selection and bounded offline media processing |
| `packages/ai` | Provider adapters, protected credentials, and request limits |
| `packages/sync`, `services/api` | Local project reconciliation and Worker routes for D1 and R2 |
| `packages/updates` | Stable and beta status, download, Authenticode verification, and explicit restart |
| `tests` | SQLite persistence, validation and schema compatibility tests |

## IPC contract

These methods return a snapshot with the installed version, the local organization, its projects, and up to 20 recent audit entries.

| Method | Input | Behavior |
| --- | --- | --- |
| `snapshot` | None | Read local state |
| `setup` | Organization, administrator, branding manifest | Initialize an empty profile |
| `addProject` | Title, objective, optional deadline, status | Create a project at version 1 |
| `editProject` | Project fields, ID and current version | Save if the record version still matches |
| `saveActivity` | Project ID, fields, checklist, and edit revision when applicable | Create or update a local activity |
| `addComment` | Activity ID and text | Append an audit entry and a comment |
| `saveCategories` | Unique list of labels | Save configured organization categories |

Setup and project mutations commit their audit record in the same SQLite transaction. A conflict rejects the update and keeps the existing record. The current profile has one organization and no remote authentication. The administrator fields are local profile metadata.

## Local data and build

Electron's `userData` path on Windows contains `workspace.sqlite`, browser state, provider and team configuration, and the document library. The database uses WAL mode and foreign keys. Schema 2 adds activity tables to existing version 1 workspaces. App startup refuses a newer schema. API and member keys use Windows credential encryption.

`scripts/build.mjs` produces the main, preload, and renderer bundles. The packaged `resources/runtimes` tree is assembled from `runtimes/windows-x64.json`. The development NSIS target has publication disabled. Main-process tool contracts live in `packages/domain/tools.ts`. The browser uses a separate Chromium session and grants no application bridge or device permissions to websites.
