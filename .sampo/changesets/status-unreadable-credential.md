---
npm/@listmonk-ops/common: minor (Added)
npm/@listmonk-ops/operations: minor (Added)
npm/@listmonk-ops/cli: patch (Fixed)
---

`listmonk-cli status` now prints its JSON report when the configured API token cannot be used, for example when `LISTMONK_API_TOKEN_FILE` points at a missing or empty file, instead of exiting with an error before any report. The report sets `listmonk.credentials_configured` to false, explains why in the new optional `listmonk.credential_error` field, and lists setup `next_actions`. Status then sends no credential and checks only public health. The default exit stays 0, and `--check` exits nonzero. The reason names the setting, plus the errno code when a file cannot be opened or read, for example `The token file set by LISTMONK_API_TOKEN_FILE could not be opened (ENOENT: file does not exist)`, and never the file path, token, or file contents. `@listmonk-ops/common` adds `ListmonkCredentialError` and `describeListmonkCredentialError` for that reason, and `@listmonk-ops/operations` adds the `target.credentialError` status input and `describeListmonkCredentialSetup` for shared setup guidance.
