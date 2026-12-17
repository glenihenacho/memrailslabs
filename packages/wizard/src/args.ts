/**
 * Flag parsing — dependency-free. Every interactive prompt has a flag, so the
 * wizard runs unattended in CI (`--yes`) and in tests.
 */

import type { Authority, Planner } from './templates';

export type ParsedArgs = {
  help: boolean;
  version: boolean;
  yes: boolean;
  dir?: string;
  authority?: Authority;
  seed?: boolean;
  planner?: Planner;
  client?: 'claude' | 'none';
  install?: boolean;
  localPackage?: string;
  force: boolean;
};

export const USAGE = `memrails-wizard — set up governed project memory (@memrails/local) and wire it into Claude Code.

Usage:
  npx @memrails/wizard [dir] [options]

Options:
  -y, --yes                     accept defaults for anything not given by flag
      --dir <path>              project directory (default: current directory)
      --authority <file|postgres>
                                storage authority (default: file — zero dependencies)
      --seed / --no-seed        write 3 starter memories into knowledge/ (default: seed)
      --planner <corpus|heuristic>
                                default branch planner (default: corpus)
      --client <claude|none>    write .mcp.json for Claude Code (default: claude)
      --install / --no-install  run npm install after scaffolding (default: install)
      --local-package <path>    install @memrails/local from a local .tgz or directory
      --force                   overwrite existing plain files (never the artifact key)
  -h, --help                    show this help
  -v, --version                 show the wizard version

Re-running is safe: existing files are kept and structured files are merged.`;

export class ArgError extends Error {}

function oneOf<T extends string>(flag: string, value: string | undefined, allowed: readonly T[]): T {
  if (value === undefined || !(allowed as readonly string[]).includes(value)) {
    throw new ArgError(`${flag} expects one of: ${allowed.join(', ')}${value === undefined ? '' : ` (got "${value}")`}`);
  }
  return value as T;
}

export function parseArgs(argv: string[]): ParsedArgs {
  const out: ParsedArgs = { help: false, version: false, yes: false, force: false };
  const args = [...argv];

  while (args.length > 0) {
    const raw = args.shift() as string;
    const eq = raw.startsWith('--') ? raw.indexOf('=') : -1;
    const flag = eq > -1 ? raw.slice(0, eq) : raw;
    const inline = eq > -1 ? raw.slice(eq + 1) : undefined;
    const value = (): string | undefined => {
      if (inline !== undefined) return inline;
      const next = args[0];
      if (next === undefined || next.startsWith('-')) return undefined;
      return args.shift();
    };

    switch (flag) {
      case '-h':
      case '--help':
        out.help = true;
        break;
      case '-v':
      case '--version':
        out.version = true;
        break;
      case '-y':
      case '--yes':
        out.yes = true;
        break;
      case '--force':
        out.force = true;
        break;
      case '--seed':
        out.seed = true;
        break;
      case '--no-seed':
        out.seed = false;
        break;
      case '--install':
        out.install = true;
        break;
      case '--no-install':
        out.install = false;
        break;
      case '--dir': {
        const v = value();
        if (!v) throw new ArgError('--dir expects a path');
        out.dir = v;
        break;
      }
      case '--authority':
        out.authority = oneOf('--authority', value(), ['file', 'postgres'] as const);
        break;
      case '--planner':
        out.planner = oneOf('--planner', value(), ['corpus', 'heuristic'] as const);
        break;
      case '--client':
        out.client = oneOf('--client', value(), ['claude', 'none'] as const);
        break;
      case '--local-package': {
        const v = value();
        if (!v) throw new ArgError('--local-package expects a path to a .tgz or directory');
        out.localPackage = v;
        break;
      }
      default:
        if (flag.startsWith('-')) throw new ArgError(`unknown option: ${flag}`);
        if (out.dir !== undefined) throw new ArgError(`unexpected argument: ${flag}`);
        out.dir = flag; // positional project directory
    }
  }
  return out;
}
