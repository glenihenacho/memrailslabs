import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

/**
 * @memrails/local build (C7.1). Bundles the kernel contract surface from the
 * repository sources into a self-contained package: ESM + CJS + bundled
 * declarations. Real runtime dependencies (embedded Postgres, frontmatter
 * parsing) stay external and are declared in the package manifest.
 *
 * Two entries: `index` (the library) and `mcp` (the `memrails-mcp` bin — the
 * self-hosted MCP server). Declarations are emitted for the library only.
 */
const { version } = JSON.parse(readFileSync('packages/local/package.json', 'utf8')) as { version: string };

export default defineConfig({
  entry: {
    index: 'packages/local/src/index.ts',
    mcp: 'packages/local/src/mcp-bin.ts',
  },
  outDir: 'packages/local/dist',
  format: ['esm', 'cjs'],
  dts: { entry: { index: 'packages/local/src/index.ts' } },
  platform: 'node',
  target: 'node18',
  tsconfig: 'packages/local/tsconfig.build.json',
  external: ['@electric-sql/pglite', 'gray-matter'],
  define: { __MEMRAILS_LOCAL_VERSION__: JSON.stringify(version) },
  // The package manifest is `type: module`: `.js` must be ESM, `.cjs` CJS —
  // regardless of the repo root's CommonJS default that tsup would infer.
  outExtension: ({ format }) => ({ js: format === 'cjs' ? '.cjs' : '.js' }),
  sourcemap: false,
  clean: true,
});
