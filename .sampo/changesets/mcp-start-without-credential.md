---
npm/@listmonk-ops/mcp: minor (Changed)
---

`listmonk-mcp` now starts without a usable Listmonk API credential and prints a warning on stderr, instead of exiting with "Missing required configuration" (or with an unhandled error when the configured token file was missing). `listmonk_status` then returns setup `next_actions`, and reports a token file that is missing, empty, or malformed, at startup or later, as `listmonk.credential_error` instead of failing the call. Every other tool that calls Listmonk fails before sending any request, with an error that names `LISTMONK_API_URL`, `LISTMONK_USERNAME`, and `LISTMONK_API_TOKEN` or `LISTMONK_API_TOKEN_FILE`. A token file is read again on every call, so creating it needs no restart. HTTP transport authentication (`MCP_HTTP_AUTH_TOKEN`) and the startup validation of the Listmonk URL, username, and profile are unchanged.
