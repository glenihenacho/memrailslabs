/**
 * @memrails/wizard end-to-end verification.
 *
 * Proves the on-ramp delivers a working, MCP-wired project from the *packed*
 * artifacts — not the repo sources. Stricter than package:verify by design:
 * running a dist inside the repo lets Node resolve undeclared dependencies
 * from the repo's own node_modules; this installs a real tarball into an
 * isolated temp project, so a missing dependency fails here.
 *
 *   1. build @memrails/local and @memrails/wizard; npm pack the runtime
 *   2. run the wizard (--yes, seeded, Claude client, --local-package <tgz>,
 *      --install) into an empty temp directory
 *   3. launch the MCP server exactly as the scaffolded .mcp.json says (no
 *      inherited MEMRAILS_* env) and complete a real handshake: initialize →
 *      tools/list → tools/call; every stdout line must be a JSON-RPC frame
 *   4. import the installed package standalone, in file and embedded-Postgres
 *      modes; a memory written over MCP must be retrievable from the library
 *
 *   npm run wizard:verify
 */
import { execFileSync, spawn, spawnSync } from 'node:child_process';
import { existsSync, lstatSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { createInterface } from 'node:readline';

const root = resolve(__dirname, '..');
const npm = process.platform === 'win32' ? 'npm.cmd' : 'npm';

// Subprocesses must see only what the scaffold configures.
const cleanEnv = Object.fromEntries(
  Object.entries(process.env).filter(([k]) => !k.startsWith('MEMRAILS_') && k !== 'NODE_PATH'),
) as NodeJS.ProcessEnv;

function check(cond: unknown, msg: string): asserts cond {
  if (!cond) throw new Error(`✗ ${msg}`);
  console.log(`  ✓ ${msg}`);
}

type Frame = { jsonrpc?: string; id?: number; result?: any; error?: { code: number; message: string } };

function mcpSession(entry: { command: string; args: string[]; env?: Record<string, string> }, cwd: string) {
  const child = spawn(entry.command, entry.args, { cwd, env: { ...cleanEnv, ...entry.env }, stdio: ['pipe', 'pipe', 'pipe'] });
  const pending = new Map<number, (f: Frame) => void>();
  const stray: string[] = [];
  let stderr = '';
  child.stderr.on('data', (d) => (stderr += String(d)));
  createInterface({ input: child.stdout }).on('line', (line) => {
    let f: Frame;
    try {
      f = JSON.parse(line) as Frame;
    } catch {
      stray.push(line); // anything non-JSON on stdout corrupts a real client
      return;
    }
    if (f.jsonrpc !== '2.0') stray.push(line);
    if (typeof f.id === 'number') {
      pending.get(f.id)?.(f);
      pending.delete(f.id);
    }
  });

  let nextId = 1;
  const request = (method: string, params?: unknown) =>
    new Promise<Frame>((res, rej) => {
      const id = nextId++;
      const timer = setTimeout(() => rej(new Error(`timeout on ${method}\nstderr:\n${stderr}`)), 90_000);
      pending.set(id, (f) => {
        clearTimeout(timer);
        res(f);
      });
      child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', id, method, params })}\n`);
    });
  const notify = (method: string) => child.stdin.write(`${JSON.stringify({ jsonrpc: '2.0', method })}\n`);
  const close = () =>
    new Promise<number | null>((res, rej) => {
      const timer = setTimeout(() => rej(new Error('server did not exit after stdin closed')), 30_000);
      child.on('exit', (code) => {
        clearTimeout(timer);
        res(code);
      });
      child.stdin.end();
    });
  const toolJson = async (name: string, args: Record<string, unknown>) => {
    const f = await request('tools/call', { name, arguments: args });
    if (f.error || f.result?.isError) throw new Error(`${name} failed: ${JSON.stringify(f.error ?? f.result)}`);
    return JSON.parse(f.result.content[0].text);
  };
  return { request, notify, close, toolJson, stray, stderr: () => stderr };
}

async function main(): Promise<void> {
  const work = mkdtempSync(join(tmpdir(), 'memrails-wizard-verify-'));
  const project = join(work, 'my-project');
  try {
    console.log('▸ building @memrails/local and @memrails/wizard …');
    execFileSync('npx', ['tsup', '--config', 'packages/local/tsup.config.ts'], { cwd: root, stdio: 'ignore' });
    execFileSync('npx', ['tsup', '--config', 'packages/wizard/tsup.config.ts'], { cwd: root, stdio: 'ignore' });

    console.log('▸ packing @memrails/local …');
    const packed = JSON.parse(
      execFileSync(npm, ['pack', '--json', '--pack-destination', work], { cwd: join(root, 'packages', 'local'), encoding: 'utf8' }),
    ) as Array<{ filename: string }>;
    const tgz = join(work, packed[0].filename);
    check(existsSync(tgz), `packed ${packed[0].filename}`);

    console.log('▸ running the wizard into an empty directory (with install) …');
    const wiz = spawnSync(
      process.execPath,
      [join(root, 'packages', 'wizard', 'dist', 'index.js'), project, '--yes', '--seed', '--client', 'claude', '--local-package', tgz, '--install'],
      { cwd: work, env: cleanEnv, encoding: 'utf8' },
    );
    if (wiz.status !== 0) throw new Error(`wizard failed (${wiz.status}):\n${wiz.stdout}\n${wiz.stderr}`);
    check(true, 'wizard exited 0');

    const mcp = JSON.parse(readFileSync(join(project, '.mcp.json'), 'utf8')) as {
      mcpServers: Record<string, { command: string; args: string[]; env?: Record<string, string> }>;
    };
    const entry = mcp.mcpServers.memrails;
    check(entry?.command === 'node', '.mcp.json registers the memrails stdio server');
    const installed = join(project, 'node_modules', '@memrails', 'local');
    check(existsSync(join(installed, 'dist', 'mcp.js')), 'memrails-mcp is installed where .mcp.json points');
    check(!lstatSync(installed).isSymbolicLink(), 'runtime is a real install from the tarball (not a link to the repo)');

    console.log('▸ MCP handshake against the installed server, launched exactly as .mcp.json says …');
    const s = mcpSession(entry, project);
    const init = await s.request('initialize', {
      protocolVersion: '2025-06-18',
      capabilities: {},
      clientInfo: { name: 'wizard-verify', version: '0' },
    });
    check(init.result?.protocolVersion === '2025-06-18', 'initialize negotiated protocol 2025-06-18');
    check(init.result?.serverInfo?.name === 'memrails' && /^\d+\.\d+\.\d+$/.test(init.result.serverInfo.version), `serverInfo ${init.result?.serverInfo?.name}@${init.result?.serverInfo?.version}`);
    s.notify('notifications/initialized');

    const list = await s.request('tools/list');
    const names: string[] = list.result.tools.map((t: { name: string }) => t.name);
    check(names.includes('memory_retrieve') && names.includes('memory_write'), `tools/list → ${names.join(', ')}`);
    check(names.every((n) => /^[a-zA-Z0-9_-]{1,64}$/.test(n)), 'every tool name is Claude-safe (no dots)');
    check(list.result.tools.every((t: { inputSchema?: unknown }) => t.inputSchema), 'every tool declares inputSchema');

    // The exact first prompt MEMRAILS_SETUP.md tells a new user to try.
    const bundle = await s.toolJson('memory_retrieve', { task_context: 'retrieve project memory about getting started' });
    check(bundle.memories[0]?.memory_id === 'clm_getting_started', `the documented first prompt is answered by the onboarding memory (${bundle.memories[0]?.memory_id})`);
    check(bundle.retrieval_trace?.planner === 'corpus@v1', `trace names its planner (${bundle.retrieval_trace?.planner})`);
    check(bundle.usage?.billable_retrievals === 0, 'self-hosted retrieval is unmetered (billable_retrievals = 0)');

    const written = await s.toolJson('memory_write', {
      content: 'Wizard verify: we chose the file authority for this project over MCP.',
      memory_type: 'decision',
      confidence: 0.9,
      tags: ['verify'],
    });
    check(/^mem_/.test(written.memory_id), `memory_write over MCP → ${written.memory_id}`);

    const projected = await s.toolJson('memory_project', {});
    check(String(projected.markdown).includes('DERIVED ARTIFACT'), 'memory_project renders the derived memrails.md');

    const code = await s.close();
    check(code === 0, 'server exits 0 when the client closes stdin');
    check(s.stray.length === 0, `stdout carried only JSON-RPC frames${s.stray.length ? `: ${s.stray[0]}` : ''}`);
    check(existsSync(join(project, 'data')), 'runtime state lives in the project (cwd-relative defaults)');

    console.log('▸ importing the installed @memrails/local standalone …');
    writeFileSync(
      join(project, 'embed.mjs'),
      // Mirrors the documented quickstart exactly, including hydration.
      `import { ensureAuthorityReady, retrieve, write, flushAuthority, closeDb, authorityMode } from '@memrails/local';
await ensureAuthorityReady();
const fromMcp = retrieve({ task_context: 'wizard verify file authority decision over mcp' });
const sawMcpWrite = fromMcp.memories.some((m) => m.memory_id === ${JSON.stringify(written.memory_id)});
const w = write({ content: 'Embedded verify: library write in ' + authorityMode() + ' mode.', confidence: 0.9 });
const again = retrieve({ task_context: 'embedded verify library write mode' });
await flushAuthority();
await closeDb();
console.log(JSON.stringify({ mode: authorityMode(), sawMcpWrite, wrote: again.memories.some((m) => m.memory_id === w.memory_id) }));
`,
      'utf8',
    );
    const runEmbed = (env: Record<string, string>) => {
      const r = spawnSync(process.execPath, ['embed.mjs'], { cwd: project, env: { ...cleanEnv, ...env }, encoding: 'utf8' });
      if (r.status !== 0) throw new Error(`embedded run failed:\n${r.stderr}`);
      return JSON.parse(r.stdout.trim().split('\n').pop() as string) as { mode: string; sawMcpWrite: boolean; wrote: boolean };
    };

    const file = runEmbed({ MEMRAILS_AUTHORITY: 'file' });
    check(file.mode === 'file' && file.wrote, 'library write → retrieve works standalone (file authority)');
    check(file.sawMcpWrite, 'the memory written over MCP is retrievable from the library (one governed store)');

    const pg = runEmbed({ MEMRAILS_AUTHORITY: 'postgres', MEMRAILS_PG_DIR: join(work, 'pg') });
    check(pg.mode === 'postgres' && pg.wrote, 'embedded Postgres (PGlite) runs from the standalone install');

    console.log('\n✓ @memrails/wizard verified: scaffold → install → MCP handshake → embedded runtime, from packed artifacts');
  } finally {
    rmSync(work, { recursive: true, force: true });
  }
}

main().catch((err: unknown) => {
  console.error(`\n${(err as Error).message}`);
  console.error('✗ @memrails/wizard verification FAILED');
  process.exit(1);
});
