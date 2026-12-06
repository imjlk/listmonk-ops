---
npm/@listmonk-ops/automation: minor (Changed)
npm/@listmonk-ops/cli: minor (Changed)
npm/@listmonk-ops/mcp: minor (Changed)
---

Upgrade the Postgres driver, postgres.js, from 3.4.9 to 4.2.0 for the Postgres sequence and webhook stores, the transactional claim store and the read-only reader behind `ops health` and sequence simulation. Connection strings now follow libpq more closely: the `host` and `port` query parameters choose the server (a directory host is a Unix socket, a comma-separated `port` lists one port for each of several hosts, and with `host` in the query the URL's port no longer applies); `sslmode`, `sslrootcert` (`system` trusts the JavaScript runtime's default CAs and forces `verify-full`), `sslcert` and `sslkey` configure TLS, and the certificate files are read when a store's client is created; `PGSSLMODE` applies when the URL sets no `sslmode`; and with no password in the URL or `PGPASSWORD`, a matching `~/.pgpass` (or `PGPASSFILE`) entry is used if the file grants no access to group or others. A user name, password or host that does not percent-decode is still rejected, so write a literal `%` as `%25`. `ops health` now reports the server's idle-in-transaction and transaction timeouts (SQLSTATE 25P03 and 25P04), and postgres.js's own `query_timeout` and `queue_timeout`, as `postgres_timeout`.
