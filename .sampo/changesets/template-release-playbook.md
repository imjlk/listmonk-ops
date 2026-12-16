---
npm/@listmonk-ops/operations: minor (Added)
---

Added the typed playbook `template.release`, which agents and MCP discovery (`playbooks.list`, `playbooks.get`) can find. It follows the template release guide: check the manifest for drift, render it locally with `test:tx-template`, plan and apply it with human approval, verify that no drift remains, and resolve the per-environment template IDs for a `defineTransactionalTemplate` sender. The template release guide links it in English and Korean.
