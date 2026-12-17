/**
 * The scaffolder — pure file orchestration, no MemRails kernel code.
 *
 * Idempotent: re-running never clobbers user files. Plain files are skipped
 * when present unless `force`; structured files (`package.json`, `.mcp.json`,
 * `.gitignore`) are merged, preserving everything the user already has. One
 * rule overrides `force`: an existing artifact key is NEVER regenerated —
 * replacing it would make previously archived artifacts unrecoverable.
 */

import { randomBytes } from 'node:crypto';
import { chmodSync, existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { basename, dirname, join, resolve } from 'node:path';
import {
  GITIGNORE_LINES,
  LOCAL_PACKAGE_RANGE,
  envFile,
  mcpServerEntry,
  seedFiles,
  setupGuide,
  type Authority,
  type Planner,
} from './templates';

export type WizardOptions = {
  /** Project directory (resolved to absolute). */
  dir: string;
  authority: Authority;
  /** Write the starter corpus into knowledge/. */
  seed: boolean;
  planner: Planner;
  /** `claude` writes the project-scoped `.mcp.json`. */
  client: 'claude' | 'none';
  /**
   * Install `@memrails/local` from a local tarball or directory instead of
   * the registry (unpublished builds, CI). Becomes a `file:` dependency.
   */
  localPackage?: string;
  /** Overwrite plain files that already exist (never the artifact key). */
  force: boolean;
};

export type ScaffoldReport = {
  created: string[];
  updated: string[];
  skipped: string[];
  notes: string[];
};

function readJson(path: string): Record<string, unknown> | null {
  try {
    const parsed: unknown = JSON.parse(readFileSync(path, 'utf8'));
    return parsed && typeof parsed === 'object' && !Array.isArray(parsed) ? (parsed as Record<string, unknown>) : null;
  } catch {
    return null;
  }
}

const writeJson = (path: string, value: unknown): void =>
  writeFileSync(path, `${JSON.stringify(value, null, 2)}\n`, 'utf8');

/** The dependency spec the scaffold's package.json pins for the runtime. */
export function dependencySpec(localPackage?: string): string {
  return localPackage ? `file:${resolve(localPackage)}` : LOCAL_PACKAGE_RANGE;
}

export function scaffold(opts: WizardOptions): ScaffoldReport {
  const dir = resolve(opts.dir);
  const report: ScaffoldReport = { created: [], updated: [], skipped: [], notes: [] };
  mkdirSync(dir, { recursive: true });

  // Plain files: create, or skip when present unless `force`.
  const plain = (rel: string, content: string): void => {
    const abs = join(dir, rel);
    const existed = existsSync(abs);
    if (existed && !opts.force) {
      report.skipped.push(rel);
      return;
    }
    mkdirSync(dirname(abs), { recursive: true });
    writeFileSync(abs, content, 'utf8');
    (existed ? report.updated : report.created).push(rel);
  };

  // 1. Canonical corpus.
  mkdirSync(join(dir, 'knowledge'), { recursive: true });
  if (opts.seed) for (const f of seedFiles()) plain(f.path, f.content);

  // 2. Artifact key — where the runtime reads it, mode 0600; never replaced.
  const keyRel = 'data/keys/artifact.key';
  const keyAbs = join(dir, keyRel);
  if (existsSync(keyAbs)) {
    report.skipped.push(keyRel);
    if (opts.force) report.notes.push(`${keyRel} kept even with --force: replacing it would orphan archived artifacts.`);
  } else {
    mkdirSync(dirname(keyAbs), { recursive: true });
    writeFileSync(keyAbs, randomBytes(32).toString('hex'), { encoding: 'utf8', mode: 0o600 });
    chmodSync(keyAbs, 0o600); // mode on create is umask-filtered; make it exact
    report.created.push(keyRel);
  }

  // 3. Runtime config.
  plain('.env', envFile(opts.authority, opts.planner));

  // 4. MCP registration for Claude Code — merged, other servers preserved.
  if (opts.client === 'claude') {
    const rel = '.mcp.json';
    const abs = join(dir, rel);
    if (existsSync(abs)) {
      const current = readJson(abs);
      if (!current) {
        report.skipped.push(rel);
        report.notes.push(`${rel} is not valid JSON — left untouched; add the memrails server by hand.`);
      } else {
        const servers =
          current.mcpServers && typeof current.mcpServers === 'object'
            ? (current.mcpServers as Record<string, unknown>)
            : {};
        writeJson(abs, { ...current, mcpServers: { ...servers, memrails: mcpServerEntry(opts.authority, opts.planner) } });
        report.updated.push(rel);
      }
    } else {
      writeJson(abs, { mcpServers: { memrails: mcpServerEntry(opts.authority, opts.planner) } });
      report.created.push(rel);
    }
  }

  // 5. .gitignore — append only what's missing.
  {
    const rel = '.gitignore';
    const abs = join(dir, rel);
    const existed = existsSync(abs);
    const current = existed ? readFileSync(abs, 'utf8') : '';
    const have = new Set(current.split(/\r?\n/).map((l) => l.trim()));
    const missing = GITIGNORE_LINES.filter((l) => !have.has(l) && !have.has(`/${l}`));
    if (missing.length > 0) {
      const sep = current.length === 0 || current.endsWith('\n') ? '' : '\n';
      const header = existed ? '\n# MemRails runtime state\n' : '# MemRails runtime state\n';
      writeFileSync(abs, `${current}${sep}${header}${missing.join('\n')}\n`, 'utf8');
      (existed ? report.updated : report.created).push(rel);
    } else {
      report.skipped.push(rel);
    }
  }

  // 6. package.json — declare the runtime dependency, preserving the rest.
  {
    const rel = 'package.json';
    const abs = join(dir, rel);
    const spec = dependencySpec(opts.localPackage);
    if (existsSync(abs)) {
      const pkg = readJson(abs);
      if (!pkg) {
        report.skipped.push(rel);
        report.notes.push(`${rel} is not valid JSON — add "@memrails/local": "${spec}" by hand.`);
      } else {
        const deps =
          pkg.dependencies && typeof pkg.dependencies === 'object'
            ? (pkg.dependencies as Record<string, string>)
            : {};
        if (deps['@memrails/local'] && !opts.force && deps['@memrails/local'] !== spec) {
          report.skipped.push(rel);
          report.notes.push(`${rel} already pins @memrails/local@${deps['@memrails/local']} — kept (use --force to repin).`);
        } else if (deps['@memrails/local'] === spec) {
          report.skipped.push(rel);
        } else {
          writeJson(abs, { ...pkg, dependencies: { ...deps, '@memrails/local': spec } });
          report.updated.push(rel);
        }
      }
    } else {
      const name = basename(dir).toLowerCase().replace(/[^a-z0-9-_.]/g, '-').replace(/^[-_.]+/, '') || 'memrails-project';
      writeJson(abs, { name, private: true, type: 'module', dependencies: { '@memrails/local': spec } });
      report.created.push(rel);
    }
  }

  // 7. Human guide (not memory — lives outside knowledge/).
  plain('MEMRAILS_SETUP.md', setupGuide({ authority: opts.authority, planner: opts.planner, seeded: opts.seed, mcp: opts.client === 'claude' }));

  return report;
}
