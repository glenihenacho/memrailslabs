# @memrails/wizard

The guided on-ramp to **`@memrails/local`**. One command stands up governed
project memory and wires it into Claude Code:

```bash
npx @memrails/wizard my-project
```

| | `@memrails/local` | `@memrails/wizard` |
|---|---|---|
| What it is | the **runtime** — governed kernel + `memrails-mcp` server | the **on-ramp** — interactive scaffolder |
| You run it | every request (embedded, or via MCP) | once, at setup (re-runnable to reconfigure) |
| Output | `retrieve()` → context bundles | a working, MCP-wired `@memrails/local` project |

The wizard reimplements none of the runtime. It writes plain files you own,
adds the dependency, and hands off.

## What it creates

| Path | Purpose |
|---|---|
| `knowledge/` | canonical memory (optionally 3 starter memories) |
| `data/keys/artifact.key` | artifact encryption key — mode `0600`, gitignored, **never** regenerated |
| `.env` | runtime config (`MEMRAILS_AUTHORITY`, `MEMRAILS_PLANNER`) — no secrets |
| `.mcp.json` | registers the `memrails` stdio server with Claude Code — no secrets, no absolute paths, safe to commit |
| `.gitignore` | adds `data/` and `.env` (merged, never duplicated) |
| `package.json` | adds `@memrails/local` (merged into an existing manifest) |
| `MEMRAILS_SETUP.md` | what was created and how to use it |

Re-running is safe: existing plain files are kept (`--force` rewrites them),
structured files are merged, and invalid JSON is left untouched with a note.

## Options

```
  -y, --yes                     accept defaults for anything not given by flag
      --dir <path>              project directory (default: current directory)
      --authority <file|postgres>
      --seed / --no-seed        starter memories (default: seed)
      --planner <corpus|heuristic>
      --client <claude|none>    write .mcp.json (default: claude)
      --install / --no-install  run npm install (default: install)
      --local-package <path>    install @memrails/local from a local .tgz or directory
      --force                   overwrite existing plain files (never the artifact key)
```

Without a TTY (CI) the wizard never prompts: unset options take defaults.

## Then

Launch Claude Code **from the project directory**, approve the `memrails`
project server, and ask it to retrieve project memory. The server exposes
`memory_retrieve`, `memory_write`, `memory_inspect`, `memory_map`,
`memory_project`, and `memory_graph`. Self-hosted retrieval is unmetered.

## Verify (repository)

```bash
npm run wizard:verify   # pack @memrails/local, scaffold + install into a temp dir,
                        # complete a real MCP handshake against the installed server
```
