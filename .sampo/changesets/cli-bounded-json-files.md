---
npm/@listmonk-ops/cli: patch (Fixed)
---

`templates reconcile`, `templates check` and `user-roles reconcile` (`--manifest-file`) and `templates resolve` (`--map-file`) now read their JSON file through one shared bounded reader. The size limit is enforced on the bytes actually read, so a file that grows after the size check is rejected instead of being read past the limit; a FIFO, device or directory is rejected as "must be a regular file" instead of blocking or failing later; and invalid UTF-8 is reported as such instead of being replaced and parsed. Existing messages ("File not found", "exceeds the N-byte limit", "Invalid JSON for ...") are unchanged, and errors never include file contents. Template `body_file` reads use the same reader with their existing rules.
