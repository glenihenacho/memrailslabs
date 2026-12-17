/**
 * Scaffold templates. Everything the wizard writes is plain text the user
 * owns and can read, edit, commit, or delete — no opaque state (no lock-in).
 */

export type Authority = 'file' | 'postgres';
export type Planner = 'corpus' | 'heuristic';

declare const __MEMRAILS_LOCAL_VERSION__: string | undefined;

/** Semver range of the runtime the scaffold depends on (injected at build). */
export const LOCAL_PACKAGE_RANGE = `^${
  typeof __MEMRAILS_LOCAL_VERSION__ === 'string' ? __MEMRAILS_LOCAL_VERSION__ : '0.1.1'
}`;

/** Where the MCP bin lands after install — launched with cwd = project root. */
export const MCP_BIN_PATH = 'node_modules/@memrails/local/dist/mcp.js';

export const GITIGNORE_LINES = ['data/', '.env'];

export function envFile(authority: Authority, planner: Planner): string {
  return [
    '# MemRails runtime config — read by @memrails/local (library and CLI);',
    '# mirrored into .mcp.json for the MCP server. Load it in your own scripts',
    '# with `node --env-file=.env`. Never put secrets here: the artifact',
    '# encryption key lives in data/keys/artifact.key (gitignored).',
    `MEMRAILS_AUTHORITY=${authority}`,
    `MEMRAILS_PLANNER=${planner}`,
    '# Paths default to ./data and ./knowledge relative to the project root:',
    '# MEMRAILS_DATA_DIR=./data',
    '# MEMRAILS_KNOWLEDGE_DIR=./knowledge',
    ...(authority === 'postgres'
      ? ['# Embedded Postgres (PGlite) persists under ./data/authority by default:', '# MEMRAILS_PG_DIR=./data/authority']
      : []),
    '',
  ].join('\n');
}

/** The `memrails` server entry for Claude Code's project-scoped `.mcp.json`. */
export function mcpServerEntry(authority: Authority, planner: Planner): Record<string, unknown> {
  return {
    type: 'stdio',
    command: 'node',
    // Relative to the project root, where Claude Code launches project servers.
    // No absolute paths and no secrets: safe to commit and share with a team.
    args: [MCP_BIN_PATH],
    env: { MEMRAILS_AUTHORITY: authority, MEMRAILS_PLANNER: planner },
  };
}

const today = (): string => new Date().toISOString().slice(0, 10);

/** Starter corpus: memories about using memory — the first thing retrieval finds. */
export function seedFiles(): Array<{ path: string; content: string }> {
  const d = today();
  return [
    {
      path: 'knowledge/getting-started.md',
      content: `---
id: clm_getting_started
confidence: 0.9
tags: [memrails, setup, onboarding]
aliases: [getting started, how project memory works, memrails setup]
memory_type: note
summary: Getting started with project memory — markdown under knowledge/ is canonical, agents retrieve governed context before acting, and every bundle explains what it selected, what it omitted, and why.
created_at: ${d}
updated_at: ${d}
---

# Getting started with project memory

- **Canonical memory is plain markdown** under \`knowledge/\` — Git-versioned,
  human-readable, and yours. One memory per file, with frontmatter
  (\`id\`, \`confidence\`, \`memory_type\`, \`summary\`, \`tags\`).
- **Agents retrieve before acting** with the \`memory_retrieve\` MCP tool (or
  \`retrieve()\` from \`@memrails/local\`). Every context bundle carries
  \`reason_selected\`, \`omitted[]\` with reasons, and a \`retrieval_trace\`.
- **Writes are governed** via \`memory_write\`: deduplicated,
  contradiction-checked, and versioned — never a silent rewrite.
- **Project a briefing** with \`memory_project\` to get a derived
  \`memrails.md\` any agent can read.
- Replace these starter memories with your project's real decisions and
  constraints.
`,
    },
    {
      path: 'knowledge/decisions/record-decisions-as-memory.md',
      content: `---
id: clm_record_decisions
confidence: 0.85
tags: [decision, process, memory]
aliases: [architecture decisions, decision records, adr]
memory_type: decision
summary: Record each significant technical decision as its own memory file with a confidence and a one-line summary, so agents retrieve the decision and its rationale instead of re-deriving or contradicting it.
created_at: ${d}
updated_at: ${d}
---

# Decision: record decisions as memory

Each significant technical decision gets one file under \`knowledge/decisions/\`
with what was decided, why, and what was rejected. When a decision changes,
supersede it (\`memory_write\` a correction) rather than editing history —
the superseded record stays inspectable and is explained in \`omitted[]\`.
`,
    },
    {
      path: 'knowledge/constraints/memory-is-file-canonical.md',
      content: `---
id: clm_file_canonical
confidence: 0.9
tags: [constraint, memory, storage]
aliases: [source of truth, canonical memory, knowledge directory]
memory_type: constraint
summary: knowledge/ is the source of truth for project memory; data/ holds derived and governance state and must never be hand-edited.
created_at: ${d}
updated_at: ${d}
---

# Constraint: memory is file-canonical

\`knowledge/\` holds canonical memory and is committed to Git. \`data/\` holds
governance overlays, ledgers, and caches derived by the runtime — it is
gitignored, rebuildable, and never hand-edited. Export everything at any time
with \`exportRecords()\` from \`@memrails/local\` (portable JSONL).
`,
    },
  ];
}

export function setupGuide(opts: { authority: Authority; planner: Planner; seeded: boolean; mcp: boolean }): string {
  return `# MemRails setup

Generated by \`@memrails/wizard\` — re-run it any time to reconfigure. This file
is a guide, not memory: canonical memory lives under \`knowledge/\`.

## What's here

| Path | What it is |
|---|---|
| \`knowledge/\` | canonical memory — markdown, committed to Git${opts.seeded ? ' (3 starter memories)' : ''} |
| \`data/\` | runtime state: governance overlay, ledger, artifacts (gitignored) |
| \`data/keys/artifact.key\` | artifact encryption key — **back it up**; losing it makes archived artifacts unrecoverable |
| \`.env\` | runtime config (authority: \`${opts.authority}\`, planner: \`${opts.planner}\`) |
${opts.mcp ? '| `.mcp.json` | registers the `memrails` MCP server with Claude Code |\n' : ''}
## Use it
${
  opts.mcp
    ? `
1. Launch Claude Code **from this directory** and approve the \`memrails\`
   project server when prompted.
2. Ask: *"retrieve project memory about getting started"* — Claude calls
   \`memory_retrieve\` and gets a governed context bundle.
3. Record decisions with \`memory_write\`; get a briefing with \`memory_project\`.
`
    : `
Embed the runtime in your agent:

\`\`\`ts
import { ensureAuthorityReady, retrieve, flushAuthority, closeDb } from '@memrails/local';

await ensureAuthorityReady(); // required for postgres, no-op for file
const bundle = retrieve({ task_context: 'how does project memory work?' });
await flushAuthority(); // durable before exit
await closeDb();
\`\`\`
`
}
## Your memory is yours

Plain markdown and JSONL, Git-versioned, exportable at any time. Self-hosted
\`@memrails/local\` is unmetered — no usage is billed.
`;
}
