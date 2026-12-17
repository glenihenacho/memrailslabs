/**
 * MCP stdio protocol — the transport every MemRails MCP entrypoint shares
 * (`scripts/mcp-server.ts`, and `memrails-mcp` in `@memrails/local`).
 *
 * Guards what an MCP client such as Claude Code needs to connect and call
 * tools: the initialize handshake with version negotiation, JSON-RPC 2.0
 * framing, client-safe tool names, `inputSchema`, content-block results, and
 * the split between in-band tool errors and protocol errors.
 */
import { beforeEach, describe, it, expect } from 'vitest';
import { PassThrough } from 'node:stream';
import { resetData } from '../conformance/helpers';
import {
  handleMcpMessage,
  listTools,
  serveMcpStdio,
  LATEST_PROTOCOL_VERSION,
} from '@/lib/mcp/stdio';

const INFO = { name: 'memrails', version: 'test' };
const frame = (o: unknown) => JSON.stringify(o);
type Res = { jsonrpc: string; id: unknown; result?: any; error?: { code: number; message: string } };
const call = async (o: unknown) => (await handleMcpMessage(frame(o), INFO)) as Res;

describe('MCP lifecycle', () => {
  it('answers initialize with a negotiated version, tools capability, and server info', async () => {
    const res = await call({
      jsonrpc: '2.0',
      id: 1,
      method: 'initialize',
      params: { protocolVersion: '2025-03-26', capabilities: {}, clientInfo: { name: 'claude-code', version: '1' } },
    });
    expect(res.jsonrpc).toBe('2.0');
    expect(res.id).toBe(1);
    expect(res.result.protocolVersion).toBe('2025-03-26'); // a supported request is echoed
    expect(res.result.capabilities.tools).toBeDefined();
    expect(res.result.serverInfo).toEqual(INFO);

    const unknown = await call({ jsonrpc: '2.0', id: 2, method: 'initialize', params: { protocolVersion: '1999-01-01' } });
    expect(unknown.result.protocolVersion).toBe(LATEST_PROTOCOL_VERSION); // otherwise: our latest
  });

  it('never responds to notifications, and answers ping', async () => {
    expect(await handleMcpMessage(frame({ jsonrpc: '2.0', method: 'notifications/initialized' }), INFO)).toBeNull();
    expect(await handleMcpMessage(frame({ jsonrpc: '2.0', method: 'notifications/whatever' }), INFO)).toBeNull();
    expect((await call({ jsonrpc: '2.0', id: 'p', method: 'ping' })).result).toEqual({});
  });

  it('uses JSON-RPC error codes for protocol faults', async () => {
    const parse = (await handleMcpMessage('{not json', INFO)) as Res;
    expect(parse.error?.code).toBe(-32700);
    expect(parse.id).toBeNull();
    expect((await handleMcpMessage('[1,2]', INFO)) as Res).toMatchObject({ error: { code: -32600 } }); // no batching
    expect((await call({ jsonrpc: '2.0', id: 3, method: 'resources/list' })).error?.code).toBe(-32601);
    expect((await call({ jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'nope' } })).error?.code).toBe(-32602);
  });
});

describe('MCP tools', () => {
  beforeEach(resetData);

  it('lists client-safe names with inputSchema', () => {
    const tools = listTools();
    expect(tools.map((t) => t.name)).toContain('memory_retrieve');
    for (const t of tools) {
      // Claude Code / Anthropic tool-name rule: no dots.
      expect(t.name).toMatch(/^[a-zA-Z0-9_-]{1,64}$/);
      expect(t.inputSchema).toMatchObject({ type: 'object' });
      expect(t.description.length).toBeGreaterThan(0);
    }
  });

  it('round-trips write → retrieve as text content blocks', async () => {
    const w = await call({
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: { name: 'memory_write', arguments: { content: 'MCP stdio: the handshake decision we made.', tags: ['mcp'], confidence: 0.9 } },
    });
    expect(w.result.isError).toBe(false);
    expect(w.result.content[0].type).toBe('text');
    const written = JSON.parse(w.result.content[0].text);
    expect(written.memory_id).toMatch(/^mem_/);

    const r = await call({
      jsonrpc: '2.0',
      id: 11,
      method: 'tools/call',
      params: { name: 'memory_retrieve', arguments: { task_context: 'mcp stdio handshake decision' } },
    });
    const bundle = JSON.parse(r.result.content[0].text);
    expect(bundle.memories.map((m: { memory_id: string }) => m.memory_id)).toContain(written.memory_id);
    expect(bundle.retrieval_trace.planner).toBeTruthy(); // §9 v0.1.1 rides through MCP

    // Back-compat: the internal dotted name still dispatches.
    const legacy = await call({
      jsonrpc: '2.0',
      id: 12,
      method: 'tools/call',
      params: { name: 'memrails.memory.retrieve', arguments: { task_context: 'mcp stdio handshake decision' } },
    });
    expect(legacy.result.isError).toBe(false);
  });

  it('reports a failing tool in-band, not as a protocol error', async () => {
    const res = await call({
      jsonrpc: '2.0',
      id: 20,
      method: 'tools/call',
      params: { name: 'memory_inspect', arguments: { retrieval_id: 'ret_does_not_exist' } },
    });
    expect(res.error).toBeUndefined();
    expect(res.result.isError).toBe(true);
    expect(res.result.content[0].text).toContain('retrieval_not_found');
  });
});

describe('MCP stdio transport', () => {
  beforeEach(resetData);

  it('emits only ordered JSON-RPC frames on stdout and runs onClose after the last frame', async () => {
    const input = new PassThrough();
    const output = new PassThrough();
    const chunks: string[] = [];
    output.on('data', (c) => chunks.push(String(c)));
    let closed = false;

    const done = serveMcpStdio({ info: INFO, input, output, onClose: () => void (closed = true) });
    input.write(`${frame({ jsonrpc: '2.0', id: 1, method: 'initialize', params: { protocolVersion: LATEST_PROTOCOL_VERSION } })}\n`);
    input.write(`${frame({ jsonrpc: '2.0', method: 'notifications/initialized' })}\n`);
    input.write('\n'); // blank lines are ignored
    input.write(`${frame({ jsonrpc: '2.0', id: 2, method: 'tools/list' })}\n`);
    input.write(`${frame({ jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'memory_map', arguments: {} } })}\n`);
    input.end();
    await done;

    const lines = chunks.join('').split('\n').filter(Boolean);
    const frames = lines.map((l) => JSON.parse(l) as Res); // every stdout line is a JSON-RPC frame
    expect(frames.map((f) => f.id)).toEqual([1, 2, 3]); // in order; the notification got no reply
    expect(frames.every((f) => f.jsonrpc === '2.0')).toBe(true);
    expect(closed).toBe(true);
  });
});
