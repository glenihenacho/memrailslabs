/**
 * @memrails/wizard — the scaffolder and its flags.
 *
 * Fast, in-suite guarantees: what gets written, that re-runs are idempotent
 * and never clobber user files, that structured files merge, that the
 * artifact key is never regenerated or leaked into a committable file, and
 * that the starter corpus is valid memory for the real kernel loader. The
 * install + MCP-handshake path is exercised end-to-end by `npm run wizard:verify`.
 */
import { afterEach, beforeEach, describe, it, expect } from 'vitest';
import { mkdtempSync, mkdirSync, readFileSync, rmSync, statSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import matter from 'gray-matter';
import { scaffold, dependencySpec, type WizardOptions } from '../../packages/wizard/src/scaffold';
import { parseArgs, ArgError } from '../../packages/wizard/src/args';
import { MCP_BIN_PATH, LOCAL_PACKAGE_RANGE } from '../../packages/wizard/src/templates';
import { loadCorpus } from '@/lib/memory/corpus';
import { invalidateRegistry } from '@/lib/memory/registry';
import { retrieve } from '@/lib/memory/retrieve';

let dir: string;
const opts = (over: Partial<WizardOptions> = {}): WizardOptions => ({
  dir,
  authority: 'file',
  seed: true,
  planner: 'corpus',
  client: 'claude',
  force: false,
  ...over,
});
const read = (rel: string) => readFileSync(join(dir, rel), 'utf8');
const json = (rel: string) => JSON.parse(read(rel));

beforeEach(() => {
  dir = mkdtempSync(join(tmpdir(), 'memrails-wizard-'));
});
afterEach(() => {
  rmSync(dir, { recursive: true, force: true });
});

describe('scaffold — fresh project', () => {
  it('writes the corpus, config, MCP registration, dependency, and key', () => {
    const report = scaffold(opts());
    expect(report.created).toEqual(
      expect.arrayContaining([
        'knowledge/getting-started.md',
        'data/keys/artifact.key',
        '.env',
        '.mcp.json',
        '.gitignore',
        'package.json',
        'MEMRAILS_SETUP.md',
      ]),
    );
    expect(report.skipped).toEqual([]);

    // Key: 32 bytes hex, owner-only.
    const key = read('data/keys/artifact.key');
    expect(key).toMatch(/^[0-9a-f]{64}$/);
    expect(statSync(join(dir, 'data/keys/artifact.key')).mode & 0o777).toBe(0o600);

    // MCP entry: relative bin path, config env, nothing machine- or secret-specific.
    const server = json('.mcp.json').mcpServers.memrails;
    expect(server).toMatchObject({ type: 'stdio', command: 'node', args: [MCP_BIN_PATH] });
    expect(server.env).toEqual({ MEMRAILS_AUTHORITY: 'file', MEMRAILS_PLANNER: 'corpus' });
    for (const committable of ['.mcp.json', '.env', 'MEMRAILS_SETUP.md', 'package.json']) {
      expect(read(committable)).not.toContain(key);
      expect(read(committable)).not.toContain(dir); // portable: no absolute paths
    }

    expect(json('package.json').dependencies['@memrails/local']).toBe(LOCAL_PACKAGE_RANGE);
    expect(read('.gitignore').split('\n')).toEqual(expect.arrayContaining(['data/', '.env']));
  });

  it('seeds are valid memory for the real kernel corpus loader', () => {
    scaffold(opts());
    for (const rel of [
      'knowledge/getting-started.md',
      'knowledge/decisions/record-decisions-as-memory.md',
      'knowledge/constraints/memory-is-file-canonical.md',
    ]) {
      const fm = matter(read(rel)).data;
      expect(fm.id, rel).toMatch(/^clm_/);
      expect(fm.summary, rel).toBeTruthy();
      expect(['note', 'decision', 'constraint']).toContain(fm.memory_type);
      // At or above the §5.5 evidence floor, so seeds also project into memrails.md.
      expect(fm.confidence, rel).toBeGreaterThanOrEqual(0.75);
    }

    const prev = process.env.MEMRAILS_KNOWLEDGE_DIR;
    process.env.MEMRAILS_KNOWLEDGE_DIR = join(dir, 'knowledge');
    try {
      const ids = loadCorpus({ force: true }).map((e) => e.claim.id).sort();
      expect(ids).toEqual(['clm_file_canonical', 'clm_getting_started', 'clm_record_decisions']);

      // First-run experience: onboarding questions must be answered by the
      // onboarding memory on *relevance* — not by a tie that length or
      // confidence happens to break (the original seed won the documented
      // prompt by 0.011 on a relevance tie, and lost the natural phrasing).
      invalidateRegistry();
      for (const q of ['retrieve project memory about getting started', 'getting started how does project memory work']) {
        const scoring = [...(retrieve({ task_context: q, retrieval_mode: 'debug' }).retrieval_trace.scoring ?? [])].sort(
          (a, b) => b.final_score - a.final_score,
        );
        expect(scoring[0]?.memory_id, q).toBe('clm_getting_started');
        expect(scoring[0].relevance, q).toBeGreaterThan(scoring[1].relevance);
      }
    } finally {
      if (prev === undefined) delete process.env.MEMRAILS_KNOWLEDGE_DIR;
      else process.env.MEMRAILS_KNOWLEDGE_DIR = prev;
      loadCorpus({ force: true }); // restore the caches to the real corpus
      invalidateRegistry();
    }
  });

  it('honors --no-seed, --client none, postgres, and a local package', () => {
    const pkg = join(dir, 'memrails-local-0.1.1.tgz');
    scaffold(opts({ seed: false, client: 'none', authority: 'postgres', localPackage: pkg }));
    expect(() => read('knowledge/getting-started.md')).toThrow();
    expect(() => read('.mcp.json')).toThrow();
    expect(read('.env')).toContain('MEMRAILS_AUTHORITY=postgres');
    expect(json('package.json').dependencies['@memrails/local']).toBe(`file:${resolve(pkg)}`);
    expect(dependencySpec(undefined)).toBe(LOCAL_PACKAGE_RANGE);
  });
});

describe('scaffold — re-runs and existing projects', () => {
  it('is idempotent and never regenerates the key', () => {
    scaffold(opts());
    const key = read('data/keys/artifact.key');
    const gitignore = read('.gitignore');

    const again = scaffold(opts());
    expect(again.created).toEqual([]);
    expect(again.skipped).toEqual(expect.arrayContaining(['knowledge/getting-started.md', 'data/keys/artifact.key', '.gitignore']));
    expect(read('data/keys/artifact.key')).toBe(key);
    expect(read('.gitignore')).toBe(gitignore); // no duplicated lines
  });

  it('--force rewrites plain files but keeps the key, and says so', () => {
    scaffold(opts());
    const key = read('data/keys/artifact.key');
    const forced = scaffold(opts({ force: true, authority: 'postgres' }));
    expect(forced.updated).toContain('.env');
    expect(read('.env')).toContain('MEMRAILS_AUTHORITY=postgres');
    expect(read('data/keys/artifact.key')).toBe(key);
    expect(forced.notes.join(' ')).toContain('artifact.key kept');
  });

  it('merges into existing package.json, .mcp.json, and .gitignore', () => {
    mkdirSync(dir, { recursive: true });
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ name: 'app', scripts: { dev: 'next dev' }, dependencies: { next: '14.0.0' } }));
    writeFileSync(join(dir, '.mcp.json'), JSON.stringify({ mcpServers: { other: { command: 'other-server' } } }));
    writeFileSync(join(dir, '.gitignore'), 'node_modules/\n.env');

    const report = scaffold(opts());
    expect(report.updated).toEqual(expect.arrayContaining(['package.json', '.mcp.json', '.gitignore']));

    const pkg = json('package.json');
    expect(pkg.scripts).toEqual({ dev: 'next dev' });
    expect(pkg.dependencies).toEqual({ next: '14.0.0', '@memrails/local': LOCAL_PACKAGE_RANGE });
    expect(Object.keys(json('.mcp.json').mcpServers).sort()).toEqual(['memrails', 'other']);

    const lines = read('.gitignore').split('\n');
    expect(lines.filter((l) => l === '.env')).toHaveLength(1); // already present: not duplicated
    expect(lines).toEqual(expect.arrayContaining(['node_modules/', 'data/']));
  });

  it('leaves unparseable JSON untouched and explains why', () => {
    writeFileSync(join(dir, '.mcp.json'), '{ broken');
    writeFileSync(join(dir, 'package.json'), 'not json');
    const report = scaffold(opts());
    expect(read('.mcp.json')).toBe('{ broken');
    expect(read('package.json')).toBe('not json');
    expect(report.notes.join(' ')).toMatch(/\.mcp\.json is not valid JSON/);
    expect(report.notes.join(' ')).toMatch(/package\.json is not valid JSON/);
  });

  it('keeps a differing @memrails/local pin unless --force', () => {
    writeFileSync(join(dir, 'package.json'), JSON.stringify({ dependencies: { '@memrails/local': '0.0.9' } }));
    expect(scaffold(opts()).notes.join(' ')).toContain('already pins @memrails/local@0.0.9');
    expect(json('package.json').dependencies['@memrails/local']).toBe('0.0.9');
    scaffold(opts({ force: true }));
    expect(json('package.json').dependencies['@memrails/local']).toBe(LOCAL_PACKAGE_RANGE);
  });
});

describe('wizard flags', () => {
  it('parses positional dir, inline values, and negations', () => {
    expect(parseArgs(['my-app', '--authority=postgres', '--no-seed', '-y', '--local-package', 'x.tgz'])).toMatchObject({
      dir: 'my-app',
      authority: 'postgres',
      seed: false,
      yes: true,
      localPackage: 'x.tgz',
    });
    expect(parseArgs(['--client', 'none', '--no-install', '--force'])).toMatchObject({ client: 'none', install: false, force: true });
  });

  it('rejects invalid input with a clear message', () => {
    expect(() => parseArgs(['--authority', 'mongo'])).toThrow(ArgError);
    expect(() => parseArgs(['--planner'])).toThrow(/expects one of/);
    expect(() => parseArgs(['--bogus'])).toThrow(/unknown option/);
    expect(() => parseArgs(['a', 'b'])).toThrow(/unexpected argument/);
    expect(() => parseArgs(['--dir'])).toThrow(/expects a path/);
  });
});
