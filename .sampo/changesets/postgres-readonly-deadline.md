---
npm/@listmonk-ops/automation: patch (Fixed)
---

The read-only Postgres reader behind `ops health` and Postgres-backed `sequences simulate` now bounds each read with an overall deadline: 30 s by default, and library callers can set `deadlineMs` up to 60 s. Before, a connection that stopped responding after login could hang a read forever, because statement and lock timeouts only help while the server still answers. When the deadline passes, the connection is force-closed and the read fails with `postgres_timeout`, which ops health reports as unknown; a later read on the same client fails the same way at once. For a connection string with a single host, the CLI also exits once it has printed its result instead of waiting on the closed connection's socket; connection strings with several hosts or a Unix socket still use the driver's own sockets. A forced close no longer crashes the process with an unhandled rejection that named the host and port.
