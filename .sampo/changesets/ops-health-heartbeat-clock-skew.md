---
npm/@listmonk-ops/automation: patch (Fixed)
---

`ops health` (CLI `listmonk-cli ops health`, MCP `listmonk_ops_health`) no longer raises a critical `due_without_worker` alarm for a live worker whose clock runs slightly ahead of the observer. Workers stamp heartbeats with their own clocks, so a heartbeat up to 5 s ahead of the observation clock (the exported `OPS_HEALTH_HEARTBEAT_CLOCK_SKEW_TOLERANCE_MS`) now counts as fresh. A heartbeat further ahead is still a `future_heartbeat` that cannot prove liveness. While a running worker record has one, due work without a fresh worker is reported as `due_without_worker` with `unknown` severity instead of `critical`, because that record may belong to a live worker. Stopped and failed records are never live, so a future timestamp on them leaves the alarm critical. This applies to file- and Postgres-backed sequence and webhook stores alike.
