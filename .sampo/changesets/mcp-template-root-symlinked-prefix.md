---
npm/@listmonk-ops/mcp: patch (Fixed)
---

The MCP template manifest tools now accept an absolute `body_file` or `body_source_file` written under the template root as it was configured, when that path runs through a symlink. Before, a root configured as `/tmp/templates` on macOS, where `/tmp` links to `/private/tmp`, rejected `/tmp/templates/welcome.html` with "must stay inside the MCP template root". The same happened with a root under a deploy symlink. An absolute path may now be written under the configured root or under its real path, and its `realpath` must still resolve inside the real path resolved at startup. Other absolute paths are still rejected without being looked up, and `..` escapes, symlink escapes, Windows-absolute paths and the check for a root moved after startup are unchanged.
