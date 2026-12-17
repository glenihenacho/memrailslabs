#!/usr/bin/env node
/**
 * memrails-mcp — the self-hosted MemRails MCP server (`@memrails/local`).
 *
 * Spec-compliant MCP over stdio (JSON-RPC 2.0, newline-delimited) via the
 * shared transport in `src/lib/mcp/stdio.ts`, running the governed kernel
 * in-process against this project's own corpus and data directory.
 * Unmetered by default (contract §5.8): no billing meter is installed here.
 *
 * Configuration is the same env contract as the library:
 *   MEMRAILS_DATA_DIR       writable store (default `<cwd>/data`)
 *   MEMRAILS_KNOWLEDGE_DIR  canonical markdown corpus (default `<cwd>/knowledge`)
 *   MEMRAILS_AUTHORITY      file | postgres | dual (default file)
 *   MEMRAILS_PLANNER        heuristic | corpus | <registered>
 *
 * Usually launched by an MCP client from the project root — see the
 * `.mcp.json` that `@memrails/wizard` scaffolds.
 */
import './stdout-guard';
import { serveMcpStdio } from '@/lib/mcp/stdio';
import { flushAuthority, closeDb } from '@/lib/memory/authority';

declare const __MEMRAILS_LOCAL_VERSION__: string;

let shuttingDown: Promise<void> | null = null;
function shutdown(): Promise<void> {
  shuttingDown ??= (async () => {
    try {
      await flushAuthority();
    } finally {
      await closeDb();
    }
  })();
  return shuttingDown;
}

void serveMcpStdio({
  info: { name: 'memrails', version: __MEMRAILS_LOCAL_VERSION__ },
  onClose: shutdown,
});

// Clients stop stdio servers by closing stdin or signalling; flush either way.
for (const signal of ['SIGINT', 'SIGTERM'] as const) {
  process.once(signal, () => {
    void shutdown().finally(() => process.exit(0));
  });
}
