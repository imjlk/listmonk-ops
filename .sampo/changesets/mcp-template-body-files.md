---
npm/@listmonk-ops/mcp: minor (Added)
npm/@listmonk-ops/cli: patch (Changed)
---

The MCP template manifest tools `listmonk_reconcile_template_manifest` and `listmonk_check_template_manifest` can load `body_file` and `body_source_file` entries, like the CLI. This is disabled by default, because the MCP server may run on a different machine from the files: such a manifest then fails before Listmonk is contacted with a typed `[template_files_disabled]` error that explains how to enable it. The operator enables it by naming a directory on the server with `LISTMONK_MCP_TEMPLATE_ROOT`, `listmonk-mcp --template-root <dir>`, or the `templateRoot` server option; a configured root that is not an existing directory stops startup. Relative paths resolve against that root, and absolute paths are accepted only inside it. Paths that leave the root through `..` or a symlink (checked with `realpath`), non-regular files, invalid UTF-8, files over the 1 MiB total limit and entries that set both the inline and the file field are rejected with `[template_file_rejected]`. `listmonk_resolve_template_map` takes template names, not bodies, and is unchanged.
