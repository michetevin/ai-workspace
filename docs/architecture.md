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
| `tests` | SQLite persistence, validation and schema compatibility tests |

## IPC contract

These methods return a snapshot with the installed version, the local organization, its projects, and up to 20 recent audit entries.

| Method | Input | Behavior |
| --- | --- | --- |
| `snapshot` | None | Read local state |
| `setup` | Organization, administrator, branding manifest | Initialize an empty profile |
| `addProject` | Title, objective, optional deadline, status | Create a project at version 1 |
| `editProject` | Project fields, ID and current version | Save if the record version still matches |

Setup and project mutations commit their audit record in the same SQLite transaction. A conflict rejects the update and keeps the existing record. The current profile has one organization and no remote authentication. The administrator fields are local profile metadata.

## Local data and build

Electron's `userData` path on Windows contains `workspace.sqlite`. The database uses WAL mode and foreign keys. App startup refuses schemas newer than it supports. Schema version 1 initializes an empty database. Future schema changes must include a verified backup and migration path.

`scripts/build.mjs` produces the main, preload, and renderer bundles. The electron-builder configuration in `package.json` packages those bundles with an x64 NSIS installer. Development packaging has publication disabled.
