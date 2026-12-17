/**
 * Builds the two bundles that make up the extension:
 *  - dist/extension.cjs  — the extension host (Node, CommonJS, `vscode` external)
 *  - dist/webview/       — the webview UIs (browser ESM): main.js for the panel,
 *                          sidebar.js for the Activity Bar view, plus the codicon font
 *
 * Usage: node scripts/build.ts [--watch] [--production]
 */
import { copyFile, mkdir, rm } from 'node:fs/promises';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = new Set(process.argv.slice(2));
const watch = args.has('--watch');
const production = args.has('--production');

const shared = {
  bundle: true,
  minify: production,
  sourcemap: production ? false : 'linked',
  logLevel: 'info',
  absWorkingDir: root,
} satisfies esbuild.BuildOptions;

const extension: esbuild.BuildOptions = {
  ...shared,
  entryPoints: ['src/extension/extension.ts'],
  outfile: 'dist/extension.cjs',
  platform: 'node',
  format: 'cjs',
  target: 'node20',
  external: ['vscode'],
};

const webview: esbuild.BuildOptions = {
  ...shared,
  entryPoints: { main: 'src/webview/main.ts', sidebar: 'src/webview/sidebar.ts' },
  outdir: 'dist/webview',
  platform: 'browser',
  format: 'esm',
  target: 'chrome120',
};

async function copyAssets(): Promise<void> {
  await mkdir(`${root}/dist/webview`, { recursive: true });
  await copyFile(
    `${root}/node_modules/@vscode/codicons/dist/codicon.ttf`,
    `${root}/dist/webview/codicon.ttf`,
  );
}

await rm(`${root}/dist`, { recursive: true, force: true });
await copyAssets();

if (watch) {
  const contexts = await Promise.all([esbuild.context(extension), esbuild.context(webview)]);
  await Promise.all(contexts.map((ctx) => ctx.watch()));
  console.log('[gitbough] watching for changes…');
} else {
  await Promise.all([esbuild.build(extension), esbuild.build(webview)]);
}
