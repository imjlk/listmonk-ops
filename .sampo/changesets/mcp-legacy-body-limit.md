---
npm/@listmonk-ops/mcp: patch (Fixed)
---

The legacy `POST /tools/list` and `POST /tools/call` HTTP endpoints now apply the same request body limit as `/mcp` (about 16 MiB, enough for the largest media upload). A larger body, declared or streamed, is refused with `413 Payload Too Large` and a short JSON `error` before it is buffered, instead of being read without a limit. Bearer authentication still answers first.
