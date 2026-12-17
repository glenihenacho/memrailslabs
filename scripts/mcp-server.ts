#!/usr/bin/env tsx
/**
 * MemRails MCP server (in-repo, metered).
 *
 * Spec-compliant MCP over stdio — JSON-RPC 2.0, newline-delimited — via the
 * shared transport in `src/lib/mcp/stdio.ts` (initialize handshake, tools/list
 * with `inputSchema`, tools/call → content blocks). The self-hosted
 * counterpart is the `memrails-mcp` bin in `@memrails/local`, which is
 * unmetered; this entrypoint installs the billing meter, so retrievals through
 * it are billed like the API's.
 *
 * Wire it into Claude Code from the repo root:
 *   claude mcp add memrails -- npx tsx scripts/mcp-server.ts
 *
 * Or poke it by hand:
 *   printf '%s\n' \
 *     '{"jsonrpc":"2.0","id":1,"method":"initialize","params":{"protocolVersion":"2025-06-18","capabilities":{},"clientInfo":{"name":"cli","version":"0"}}}' \
 *     '{"jsonrpc":"2.0","method":"notifications/initialized"}' \
 *     '{"jsonrpc":"2.0","id":2,"method":"tools/list"}' \
 *     | npm run -s mcp:server
 */
// Side-effect import: installs the billing meter for the managed path.
import '@/lib/billing/meter';
import { serveMcpStdio } from '@/lib/mcp/stdio';
import { flushAuthority, closeDb } from '@/lib/memory/authority';

void serveMcpStdio({
  info: { name: 'memrails', version: 'dev' },
  onClose: async () => {
    await flushAuthority();
    await closeDb();
  },
});
