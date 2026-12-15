---
npm/@listmonk-ops/cli: minor (Added)
---

`templates reconcile` manifests can load an entry's `body` or `body_source` from a file with `body_file` or `body_source_file`. Paths are relative to the manifest's directory, so the same manifest works from any working directory, and the file text is sent unchanged. Absolute paths, paths that leave the manifest directory through `..` or a symlink, missing or unreadable files, invalid UTF-8 and entries that set both the inline and the file field are rejected before Listmonk is contacted; errors name the entry and field without printing file contents. Referenced files may total at most 1 MiB, and the existing 500-entry and 1 MiB payload limits apply after expansion. Inline manifests, confirmation rules, summaries and the MCP tool are unchanged.
