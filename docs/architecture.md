# Desktop architecture

The Chromium preview runs an upstream browser with a workspace extension and a local Electron service. Project and file activity pages use native Chromium windows and tabs. The local service accepts workspace operations from the extension through authenticated loopback requests. The desktop compatibility build uses a fixed asset allowlist on `workspace://desktop` and a sandboxed, typed preload.

| Location | Responsibility |
| --- | --- |
| `apps/desktop/src/main` | Window lifecycle, application protocol, permissions and IPC |
| `apps/desktop/src/preload` | Narrow renderer bridge |
| `apps/desktop/src/renderer` | Project home, activity list, file tabs, and the browser Office editor |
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

The workspace snapshot includes the installed version, organization, projects, activities, and up to 20 recent audit entries.

| Method | Input | Behavior |
| --- | --- | --- |
| `snapshot` | None | Read local state |
| `setup` | Organization, administrator, branding manifest | Initialize an empty profile |
| `addProject` | Title, objective, optional deadline, status | Create a project at version 1 |
| `editProject` | Project fields, ID and current version | Save if the record version still matches |
| `saveActivity` | Project ID, fields, checklist, and edit revision when applicable | Create or update a local activity |
| `createFileActivity` | Project ID and file type, or a local file selected by the user | Create a file and register it as a project activity |
| `readActivityFile` | Project and activity IDs | Read the file and its content revision |
| `writeActivityFile` | Project and activity IDs, expected revision, updated bytes | Save the file atomically if its revision still matches |
| `addComment` | Activity ID and text | Append an audit entry and a comment |
| `saveCategories` | Unique list of labels | Save configured organization categories |

Setup and project mutations commit their audit record in the same SQLite transaction. A conflict rejects the update and keeps the existing record. The current profile has one organization and no remote authentication. The administrator fields are local profile metadata.

## Local data and build

Electron's `userData` path on Windows contains `workspace.sqlite`, browser state, provider and team configuration, and project folders. Schema 4 adds project parent IDs and a local history of opened files. Activity records may reference a parent activity in the same project. My files uses the organization's ID as a local storage location and is excluded from project sync. A file activity stores its data in `projects/<project-id>/files/<activity-id>/`. Back up those folders alongside the database. API and member keys use Windows credential encryption.

The LibreOffice browser runtime executes on an isolated loopback origin. The extension sends only the activity file to that frame and checks the frame and origin of the save response. The editor receives neither workspace credentials nor access to the application bridge.

`scripts/build.mjs` produces the main, preload, and renderer bundles. The packaged `resources/runtimes` tree is assembled from `runtimes/windows-x64.json`. The development NSIS target has publication disabled. Main-process tool contracts live in `packages/domain/tools.ts`. The browser uses a separate Chromium session and grants no application bridge or device permissions to websites.
