---
npm/@listmonk-ops/automation: minor (Changed)
npm/@listmonk-ops/cli: minor (Changed)
npm/@listmonk-ops/mcp: minor (Changed)
---

Upgrade the Postgres driver, postgres.js, from 3.4.9 to 4.2.0 for the Postgres sequence and webhook stores, the transactional claim store and the read-only reader behind `ops health` and sequence simulation. Connection strings now follow libpq more closely: the `host` and `port` query parameters choose the server (a directory host is a Unix socket, and a comma-separated `port` gives each of several hosts its own port); `sslmode`, `sslrootcert` (`system` for the system CAs), `sslcert` and `sslkey` configure TLS, and the certificate files are read when a store's client is created; `PGSSLMODE` applies when the URL sets no `sslmode`; and with no password in the URL or `PGPASSWORD`, a matching `~/.pgpass` (or `PGPASSFILE`) entry is used if only its owner can read the file. A user name, password or host that does not percent-decode is still rejected, so write a literal `%` as `%25`. `ops health` now reports the server's idle-in-transaction and transaction timeouts (SQLSTATE 25P03 and 25P04), and postgres.js's own `query_timeout` and `queue_timeout`, as `postgres_timeout`.
