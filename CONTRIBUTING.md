# Contributing

Use Node.js 24 and npm. Install the lockfile with `npm ci`, then run `npm run check`, `npm test`, and `npm run build` before opening a pull request. On Windows, run `npm run smoke` against the built app to exercise setup and project creation with a temporary profile. Check any other UI paths you changed.

Keep application privileges in the Electron main process. Define new operations in the domain contract and validate data again at the privileged boundary. Pair changes to persistent records with schema compatibility and failure-path tests.

For Windows packaging, run `npm run package:windows`. Release publication requires an approved versioned release process.
