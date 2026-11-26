# Team sync, updates, and recovery

## Cloudflare team service

Prepare a dedicated Worker, D1 database, and R2 bucket. Use a maintainer's scoped Cloudflare credential for provisioning. Initialize D1 with `services/api/schema.sql` and copy `services/api/wrangler.example.toml` to a local configuration with the actual resource bindings. Run Wrangler with that configuration from an authenticated maintainer session.

Each member receives a random 32-byte base64url token through a private channel. Insert only its SHA-256 hex digest in D1's `member` table with the team slug and a `read` or `write` role. Admin credentials stay outside the desktop app. To revoke access, remove that digest from the team. Team members use **Team sync** to enter the Worker HTTPS address, team slug, and member token.

- `GET /v1/:team/projects` lists current D1 project revisions.
- `PUT /v1/:team/projects/:id` takes a project and its expected `baseRevision`. A write against an older revision returns the competing project with HTTP 409.
- `GET /v1/:team/files` lists supported document versions.
- `PUT /v1/:team/files/:sha256` accepts up to 20 MiB and an encoded `x-document-name` header. The server verifies the digest and stores the bytes under a team-scoped immutable R2 key.
- `GET /v1/:team/files/:sha256` retrieves a version. The desktop verifies size and checksum before saving a new local copy.

Local project edits stay in SQLite during outages. Sync compares each local project and team revision to the last verified baseline, retries with backoff, and stops on competing edits. Office sharing is explicit and copies are imported independently. Activity records and comments are local in this milestone.

### Collaborative Office tabs

Apply `schema.sql` to the team's D1 database before upgrading the Worker. The statements add the project document, revision, and editor-session tables. Retain the existing database and R2 bindings.

Host Collabora Online on HTTPS and allow requests to the Worker's HTTPS origin in Collabora's WOPI host configuration. Set the Worker's `COLLABORA_EDITOR_URL` variable to the HTTPS edit URL from Collabora's `/hosting/discovery`, without the query string. The current integration expects an action at `/browser/<build>/cool.html`. Update the action URL after a Collabora upgrade.

Sync a project before publishing a document in the Chromium preview. Each tab gets a time-limited token for its document. The Worker checks the member's current team role on each WOPI request. Document bytes are stored in immutable R2 objects. D1 records the current version and save history in one transaction. Give all participants the same editor service and validate concurrent editing from two separate member sessions before enabling it for a team.

Keep a ZIP-compatible local copy of work that has yet to be published. Saving a shared editor tab creates a server-side version. Local project files and the older snapshot sharing flow have independent copies.

## Development installers and updates

Run `npm run package:windows` on Windows x64. It verifies every companion download with the SHA-256 value in `runtimes/windows-x64.json`. The CI installer is private to the repository's Actions run and can be installed manually.

The `package:signed` target expects `AIWS_UPDATE_REPOSITORY` (a GitHub repository with publicly readable release assets), `AIWS_UPDATE_PUBLISHER` (certificate distinguished name), `AIWS_UPDATE_THUMBPRINT`, `CSC_LINK`, and `CSC_KEY_PASSWORD`. Store secrets in the build environment. Use an approved versioned release process and check the NSIS signature, update YAML, block map, and checksums before attaching assets. Stable builds use `latest.yml`. Prereleases use the beta channel. Staged builds leave signing and publishing to the maintainer.

The Windows updater downloads only on explicit request and checks Authenticode and the configured signer thumbprint. Install and restart is separate and creates a verified SQLite backup first. Before releasing to either channel, test a signed upgrade from the prior supported version and test manually upgrading and recovering after a simulated failure. The unsigned developer workflow exercises the manual installation path.

## Local recovery

Use **Settings → Local database backup** to export an integrity-checked SQLite copy. Back up the document library separately. To restore a database, exit both AI Workspace and LibreOffice, preserve the existing `workspace.sqlite` and its `-wal` and `-shm` files as a set, then place the verified backup at `workspace.sqlite` in Electron's user-data directory. Keep other application data and the document library in place. Restart and verify the organization, projects, and activities before re-enabling team sync. A previous executable may require a matching schema backup.
