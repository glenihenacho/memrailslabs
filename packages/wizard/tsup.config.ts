import { readFileSync } from 'node:fs';
import { defineConfig } from 'tsup';

/**
 * @memrails/wizard build. A single ESM bin with no runtime dependencies —
 * Node built-ins only — so `npx @memrails/wizard` starts fast. The runtime
 * version it pins for scaffolds is read from @memrails/local's own manifest,
 * so the two packages can never drift apart.
 */
const read = (p: string) => JSON.parse(readFileSync(p, 'utf8')) as { version: string };

export default defineConfig({
  entry: { index: 'packages/wizard/src/index.ts' },
  outDir: 'packages/wizard/dist',
  format: ['esm'],
  dts: false,
  platform: 'node',
  target: 'node18',
  tsconfig: 'packages/wizard/tsconfig.build.json',
  define: {
    __MEMRAILS_WIZARD_VERSION__: JSON.stringify(read('packages/wizard/package.json').version),
    __MEMRAILS_LOCAL_VERSION__: JSON.stringify(read('packages/local/package.json').version),
  },
  // The manifest is `type: module`; emit `.js` regardless of the repo root's
  // CommonJS default that tsup would otherwise infer (`.mjs`).
  outExtension: () => ({ js: '.js' }),
  sourcemap: false,
  clean: true,
});
