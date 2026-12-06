---
npm/@listmonk-ops/cli: patch (Fixed)
---

`ops campaign-review --snapshot-output` now checks the destination before reading anything from Listmonk. If the path already exists (including a symlink) or its directory is missing or not a directory, the command fails at once with a clear message instead of failing after the whole review and discarding it. This includes the compare-then-refresh call `--compare review.json --snapshot-output review.json`; snapshots are still never overwritten, so write the refreshed snapshot to a new path. Write errors now name the chosen destination instead of the hidden `.campaign-review-*` staging path, and the staged snapshot is flushed to disk (fsync) before it is linked into place, so a crash or power loss can no longer leave an empty snapshot file that blocks retries.
