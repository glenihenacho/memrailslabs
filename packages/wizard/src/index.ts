#!/usr/bin/env node
/**
 * @memrails/wizard — the guided on-ramp to @memrails/local.
 *
 * `@memrails/local` is the runtime (the governed kernel, embeddable, plus the
 * `memrails-mcp` server). This wizard stands one up: a canonical `knowledge/`
 * corpus, runtime config, an artifact key, the dependency, and a project
 * `.mcp.json` so Claude Code sees the memory tools on next launch. It writes
 * only plain files the user owns and reimplements none of the runtime.
 */

import { spawnSync } from 'node:child_process';
import { relative, resolve } from 'node:path';
import { createInterface, type Interface } from 'node:readline/promises';
import { ArgError, USAGE, parseArgs, type ParsedArgs } from './args';
import { scaffold, type WizardOptions } from './scaffold';
import type { Authority } from './templates';

declare const __MEMRAILS_WIZARD_VERSION__: string | undefined;
const VERSION = typeof __MEMRAILS_WIZARD_VERSION__ === 'string' ? __MEMRAILS_WIZARD_VERSION__ : 'dev';

type Resolved = WizardOptions & { install: boolean };

async function choose<T extends string>(rl: Interface, label: string, options: Record<T, string>, def: T): Promise<T> {
  const keys = Object.keys(options) as T[];
  for (const k of keys) console.log(`    ${k.padEnd(10)} ${options[k]}`);
  for (;;) {
    const answer = (await rl.question(`  ${label} [${keys.join('/')}] (${def}): `)).trim();
    if (answer === '') return def;
    if ((keys as string[]).includes(answer)) return answer as T;
    console.log(`  Please answer one of: ${keys.join(', ')}`);
  }
}

async function confirm(rl: Interface, label: string, def: boolean): Promise<boolean> {
  for (;;) {
    const answer = (await rl.question(`  ${label} (${def ? 'Y/n' : 'y/N'}): `)).trim().toLowerCase();
    if (answer === '') return def;
    if (['y', 'yes'].includes(answer)) return true;
    if (['n', 'no'].includes(answer)) return false;
  }
}

async function resolveOptions(a: ParsedArgs): Promise<Resolved> {
  const base = {
    dir: resolve(a.dir ?? process.cwd()),
    authority: a.authority ?? 'file',
    seed: a.seed ?? true,
    planner: a.planner ?? 'corpus',
    client: a.client ?? 'claude',
    install: a.install ?? true,
    localPackage: a.localPackage,
    force: a.force,
  } satisfies Resolved;

  // Prompt only for what flags didn't settle, and only on a real terminal.
  const interactive = !a.yes && process.stdin.isTTY === true && process.stdout.isTTY === true;
  if (!interactive) return base;

  const rl = createInterface({ input: process.stdin, output: process.stdout });
  try {
    const dirAnswer = a.dir ?? ((await rl.question(`  Project directory (${base.dir}): `)).trim() || base.dir);
    return {
      ...base,
      dir: resolve(dirAnswer),
      authority:
        a.authority ??
        (await choose<Authority>(rl, 'Storage authority', { file: 'plain files — zero dependencies (recommended)', postgres: 'embedded Postgres (PGlite)' }, 'file')),
      seed: a.seed ?? (await confirm(rl, 'Seed knowledge/ with 3 starter memories?', true)),
      client: a.client ?? ((await confirm(rl, 'Register the memrails MCP server with Claude Code (.mcp.json)?', true)) ? 'claude' : 'none'),
      install: a.install ?? (await confirm(rl, 'Install @memrails/local now (npm install)?', true)),
    };
  } finally {
    rl.close();
  }
}

function npmInstall(dir: string): boolean {
  const res = spawnSync('npm', ['install', '--no-audit', '--no-fund'], {
    cwd: dir,
    stdio: 'inherit',
    shell: process.platform === 'win32', // npm is npm.cmd on Windows
  });
  return res.status === 0;
}

async function main(): Promise<number> {
  let parsed: ParsedArgs;
  try {
    parsed = parseArgs(process.argv.slice(2));
  } catch (err) {
    if (err instanceof ArgError) {
      console.error(`memrails-wizard: ${err.message}\n\n${USAGE}`);
      return 1;
    }
    throw err;
  }
  if (parsed.help) {
    console.log(USAGE);
    return 0;
  }
  if (parsed.version) {
    console.log(VERSION);
    return 0;
  }

  console.log(`\nMemRails wizard ${VERSION} — governed project memory for Claude Code`);
  const opts = await resolveOptions(parsed);
  const report = scaffold(opts);

  console.log('');
  for (const f of report.created) console.log(`  created  ${f}`);
  for (const f of report.updated) console.log(`  updated  ${f}`);
  for (const f of report.skipped) console.log(`  kept     ${f}`);
  for (const n of report.notes) console.log(`  note     ${n}`);

  if (opts.install) {
    console.log('\nInstalling @memrails/local …\n');
    if (!npmInstall(opts.dir)) {
      console.error(
        '\nnpm install failed. If @memrails/local is not published to your registry yet,\n' +
          're-run with --local-package <path-to-memrails-local.tgz>, or install it yourself and\n' +
          're-run with --no-install. Everything else is already in place.',
      );
      return 1;
    }
  }

  // A relative path that climbs out of the cwd reads worse than the absolute one.
  const rel = relative(process.cwd(), opts.dir);
  const where = rel.startsWith('..') ? opts.dir : rel;
  console.log('\nDone. Next:');
  if (where) console.log(`  cd ${where}`);
  if (!opts.install) console.log('  npm install');
  if (opts.client === 'claude') {
    console.log('  claude    # approve the "memrails" project server, then ask it to retrieve project memory');
  } else {
    console.log("  import { retrieve } from '@memrails/local'   # embed governed retrieval in your agent");
  }
  console.log('  See MEMRAILS_SETUP.md for what was created.\n');
  return 0;
}

main().then(
  (code) => process.exit(code),
  (err: unknown) => {
    console.error(`memrails-wizard: ${(err as Error).message ?? String(err)}`);
    process.exit(1);
  },
);
