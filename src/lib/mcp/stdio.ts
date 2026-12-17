/**
 * MCP stdio protocol — JSON-RPC 2.0 over newline-delimited stdin/stdout.
 *
 * One spec-compliant transport shared by every MemRails MCP entrypoint: the
 * in-repo server (`scripts/mcp-server.ts`, metered) and the embeddable
 * `memrails-mcp` bin shipped in `@memrails/local` (unmetered, self-host).
 *
 * It adapts the internal tool surface (`./tools.ts`) to what MCP clients such
 * as Claude Code require, without renaming anything internally:
 *
 *   - lifecycle: `initialize` (protocol-version negotiation) →
 *     `notifications/initialized`; `ping`.
 *   - names:  `memrails.memory.retrieve` → `memory_retrieve`. Client tool names
 *     must match `^[a-zA-Z0-9_-]{1,64}$` — dots are rejected. Internal dotted
 *     names are still accepted on `tools/call` for backward compatibility.
 *   - schema: `input_schema` → `inputSchema`.
 *   - results: tool output becomes a text content block; a tool failure is
 *     reported in-band (`isError: true`) so the model can see and recover,
 *     while protocol faults use JSON-RPC error codes.
 *
 * Stdout is reserved for protocol frames — callers must keep logs on stderr.
 */

import { createInterface } from 'node:readline';
import { MCP_TOOLS, dispatchTool } from './tools';

/** Protocol revisions this server speaks, newest first. */
export const MCP_PROTOCOL_VERSIONS = ['2025-06-18', '2025-03-26', '2024-11-05'] as const;
export const LATEST_PROTOCOL_VERSION: string = MCP_PROTOCOL_VERSIONS[0];

export type McpServerInfo = { name: string; version: string };

type JsonRpcId = string | number | null;
type JsonRpcResponse =
  | { jsonrpc: '2.0'; id: JsonRpcId; result: unknown }
  | { jsonrpc: '2.0'; id: JsonRpcId; error: { code: number; message: string } };

/** JSON-RPC 2.0 error codes (spec §5.1). */
const PARSE_ERROR = -32700;
const INVALID_REQUEST = -32600;
const METHOD_NOT_FOUND = -32601;
const INVALID_PARAMS = -32602;
const INTERNAL_ERROR = -32603;

const INTERNAL_PREFIX = 'memrails.memory.';

/** Client-safe tool name for an internal one (`memrails.memory.x` → `memory_x`). */
export function externalToolName(internal: string): string {
  return internal.startsWith(INTERNAL_PREFIX)
    ? `memory_${internal.slice(INTERNAL_PREFIX.length)}`
    : internal.replace(/[^a-zA-Z0-9_-]/g, '_');
}

const toolByName = new Map<string, string>();
for (const t of MCP_TOOLS) {
  toolByName.set(externalToolName(t.name), t.name);
  toolByName.set(t.name, t.name); // back-compat: dotted internal names
}

/** `tools/list` payload in MCP shape. */
export function listTools(): Array<{ name: string; description: string; inputSchema: Record<string, unknown> }> {
  return MCP_TOOLS.map((t) => ({
    name: externalToolName(t.name),
    description: t.description,
    inputSchema: t.input_schema,
  }));
}

function ok(id: JsonRpcId, result: unknown): JsonRpcResponse {
  return { jsonrpc: '2.0', id, result };
}

function fail(id: JsonRpcId, code: number, message: string): JsonRpcResponse {
  return { jsonrpc: '2.0', id, error: { code, message } };
}

/**
 * Handle one inbound frame. Resolves to the response to send, or `null` when
 * nothing must be sent (notifications). Never rejects.
 */
export async function handleMcpMessage(raw: string, info: McpServerInfo): Promise<JsonRpcResponse | null> {
  let msg: unknown;
  try {
    msg = JSON.parse(raw);
  } catch {
    return fail(null, PARSE_ERROR, 'Parse error');
  }
  if (!msg || typeof msg !== 'object' || Array.isArray(msg)) {
    // MCP 2025-06-18 removed JSON-RPC batching; anything but an object is invalid.
    return fail(null, INVALID_REQUEST, 'Invalid Request');
  }

  const { id, method, params } = msg as { id?: JsonRpcId; method?: unknown; params?: Record<string, unknown> };
  const isNotification = id === undefined;
  if (typeof method !== 'string') {
    return isNotification ? null : fail(id ?? null, INVALID_REQUEST, 'Invalid Request');
  }
  // Notifications (`notifications/initialized`, `notifications/cancelled`, …)
  // never get a response, known or not.
  if (isNotification) return null;

  try {
    switch (method) {
      case 'initialize': {
        const requested = params?.protocolVersion;
        const protocolVersion =
          typeof requested === 'string' && (MCP_PROTOCOL_VERSIONS as readonly string[]).includes(requested)
            ? requested
            : LATEST_PROTOCOL_VERSION;
        return ok(id, {
          protocolVersion,
          capabilities: { tools: { listChanged: false } },
          serverInfo: info,
          instructions:
            'Governed project memory. Call memory_retrieve with the task at hand before acting; ' +
            'every bundle explains what was selected, what was omitted, and why. ' +
            'Use memory_write to record decisions — writes are governed, never silent rewrites.',
        });
      }
      case 'ping':
        return ok(id, {});
      case 'tools/list':
        return ok(id, { tools: listTools() });
      case 'tools/call': {
        const name = typeof params?.name === 'string' ? params.name : '';
        const internal = toolByName.get(name);
        if (!internal) return fail(id, INVALID_PARAMS, `Unknown tool: ${name}`);
        const args =
          params?.arguments && typeof params.arguments === 'object'
            ? (params.arguments as Record<string, unknown>)
            : {};
        try {
          const out = await dispatchTool(internal, args);
          return ok(id, { content: [{ type: 'text', text: JSON.stringify(out, null, 2) }], isError: false });
        } catch (err) {
          // Tool-level failure: in-band, so the model sees it and can recover.
          return ok(id, { content: [{ type: 'text', text: `Error: ${(err as Error).message}` }], isError: true });
        }
      }
      default:
        return fail(id, METHOD_NOT_FOUND, `Method not found: ${method}`);
    }
  } catch (err) {
    return fail(id, INTERNAL_ERROR, (err as Error).message);
  }
}

/**
 * Serve MCP over newline-delimited stdio. Frames are processed strictly in
 * arrival order (writes stay ordered against the authority journal); `onClose`
 * runs after the last in-flight frame once input ends.
 */
export function serveMcpStdio(opts: {
  info: McpServerInfo;
  input?: NodeJS.ReadableStream;
  output?: NodeJS.WritableStream;
  onClose?: () => Promise<void> | void;
}): Promise<void> {
  const input = opts.input ?? process.stdin;
  const output = opts.output ?? process.stdout;
  const rl = createInterface({ input, crlfDelay: Infinity });
  let chain: Promise<void> = Promise.resolve();

  rl.on('line', (line) => {
    if (!line.trim()) return;
    chain = chain.then(async () => {
      const res = await handleMcpMessage(line, opts.info);
      if (res) output.write(`${JSON.stringify(res)}\n`);
    });
  });

  return new Promise((resolve) => {
    rl.on('close', () => {
      chain = chain.then(async () => {
        await opts.onClose?.();
        resolve();
      });
    });
  });
}
