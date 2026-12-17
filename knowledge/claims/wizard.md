---
id: clm_wizard_onramp
confidence: 0.92
tags: [onboarding, wizard, setup, mcp, claude-code]
aliases: [memrails wizard, setup wizard, on-ramp, scaffold project memory, local vs wizard]
index_path: /project/project_memrails/onboarding
memory_type: claim
summary: '@memrails/wizard is the on-ramp to the @memrails/local runtime: one npx command scaffolds project memory and wires the memrails MCP server into Claude Code.'
created_at: 2026-12-17
updated_at: 2026-12-17
---

# The on-ramp: @memrails/wizard

- **Two packages, two jobs.** `@memrails/local` is the runtime — the governed
  kernel, embeddable, plus the `memrails-mcp` stdio server. `@memrails/wizard`
  is the on-ramp that stands one up: `npx @memrails/wizard my-project`. The
  wizard reimplements none of the runtime and writes only plain files the
  user owns.
- **What it scaffolds**: a `knowledge/` corpus (optional starter memories),
  `.env` config, an encryption key at `data/keys/artifact.key` (mode 0600,
  gitignored, never regenerated — not even with `--force`), the
  `@memrails/local` dependency, and a project `.mcp.json` with no secrets and
  no absolute paths, safe to commit. Re-runs are idempotent; structured files
  are merged; invalid JSON is left untouched.
- **MCP that Claude Code can actually connect to**: the shared stdio transport
  (`src/lib/mcp/stdio.ts`) speaks JSON-RPC 2.0 with the `initialize`
  handshake, exposes Claude-safe names (`memory_retrieve`, not dotted) with
  `inputSchema`, and reports tool failures in-band. The self-hosted bin is
  unmetered; the in-repo server installs the meter at its entrypoint.
- **Verified from packed artifacts**: `npm run wizard:verify` packs the
  runtime, installs it into an isolated temp project via the wizard, launches
  the server exactly as `.mcp.json` says, and completes a real handshake —
  catching undeclared dependencies an in-repo smoke test would mask.
