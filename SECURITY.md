# Security

Use GitHub's private vulnerability reporting when it is enabled. Otherwise contact the repository maintainer privately before posting any exploit details. Share only the version, affected behavior, reproduction steps, and relevant redacted logs.

The desktop renderer runs with Chromium sandboxing and context isolation. Node integration is disabled. The main process denies navigation, new windows, guest webviews, and browser permission requests in the application renderer. The preload restricts IPC to named workspace actions.

Local SQLite records are accessible to the Windows user running the application. Protect the Windows account and its backups like other local files. The local audit feed records application changes and does not provide tamper-resistant compliance evidence.
