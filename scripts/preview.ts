/**
 * Runs the webview in a normal browser against a real repository, with a
 * stand-in for the extension host and VS Code's theme variables.
 * Great for iterating on the UI without launching an Extension Host.
 *
 * Usage: node scripts/preview.ts [path/to/repo] [--port 5173]
 * Then open http://localhost:5173. Query options: ?theme=light, ?view=branches|history,
 * ?file=path/in/repo (the "active editor" for File History).
 */
import { readFile } from 'node:fs/promises';
import { createServer } from 'node:http';
import { basename, resolve } from 'node:path';
import { fileURLToPath } from 'node:url';
import * as esbuild from 'esbuild';
import type { GitRepository } from '../src/extension/git/gitApi.ts';
import { Repository } from '../src/extension/git/repository.ts';
import type { ViewSettings } from '../src/shared/model.ts';
import type { HostRequests } from '../src/shared/protocol.ts';
import { THEMES } from './previewThemes.ts';

const root = fileURLToPath(new URL('..', import.meta.url));
const args = process.argv.slice(2);
const portFlag = args.indexOf('--port');
const port = portFlag === -1 ? 5173 : Number(args[portFlag + 1]);
const repoPath = resolve(
  args.find((a, i) => !a.startsWith('--') && args[i - 1] !== '--port') ?? root,
);

const repo = new Repository({ rootUri: { fsPath: repoPath } } as unknown as GitRepository, 'git');
const settings: ViewSettings = {
  pageSize: 400,
  dateFormat: 'relative',
  showUncommittedChanges: true,
};
const options = { showRemoteBranches: true, showTags: true, showUncommittedChanges: true };

const handlers: { [M in keyof HostRequests]: (params: HostRequests[M]['params']) => unknown } = {
  'graph/load': (query) => repo.loadGraph(query, options),
  'commit/details': ({ hash }) => repo.details(hash),
  'branches/pick': () => null,
  'ref/checkout': ({ ref }) => console.log(`[preview] checkout ${ref.name}`),
  'repo/fetch': () => new Promise((r) => setTimeout(r, 800)),
  'branches/overview': () => repo.branchOverview(),
  'file/history': ({ path, limit }) => repo.fileHistory(path, limit),
  'file/pick': async () => (await repo.trackedFiles())[0] ?? null,
  'repo/operation': async () => (await repo.operation()) ?? null,
  'operation/run': ({ action }) => console.log(`[preview] operation ${action}`),
  'command/run': ({ command, context }) => console.log(`[preview] ${command}`, context),
};

const build = await esbuild.context({
  entryPoints: ['src/webview/main.ts'],
  absWorkingDir: root,
  bundle: true,
  format: 'esm',
  target: 'chrome120',
  outfile: 'dist/preview/main.js',
  sourcemap: 'inline',
  logLevel: 'info',
});
await build.watch();

const page = (theme: string): string => `<!doctype html>
<html lang="en"><head><meta charset="utf-8"><title>GitBough preview</title>
<style>
  @font-face { font-family: codicon; src: url(/codicon.ttf) format('truetype'); }
  html { ${THEMES[theme] ?? THEMES['dark']} }
  html, body { margin: 0; height: 100%; overflow: hidden; }
  body { background: var(--vscode-editor-background); }
</style>
<script>
  const state = () => { try { return JSON.parse(sessionStorage.getItem('state')); } catch { return undefined; } };
  window.acquireVsCodeApi = () => ({
    getState: state,
    setState: (s) => sessionStorage.setItem('state', JSON.stringify(s)),
    async postMessage(message) {
      if (message.kind === 'request') {
        const reply = await fetch('/rpc', { method: 'POST', body: JSON.stringify(message) }).then((r) => r.json());
        window.postMessage(reply, '*');
      } else if (message.method === 'ready') {
        const params = await fetch('/init' + location.search).then((r) => r.json());
        window.postMessage({ kind: 'notify', method: 'init', params }, '*');
      } else {
        console.info('[host]', message.method, message.params);
      }
    },
  });
</script>
</head><body><gitbough-app></gitbough-app><script type="module" src="/main.js"></script></body></html>`;

createServer(async (req, res) => {
  const url = new URL(req.url ?? '/', 'http://localhost');
  try {
    if (url.pathname === '/') {
      res.setHeader('content-type', 'text/html').end(page(url.searchParams.get('theme') ?? 'dark'));
    } else if (url.pathname === '/main.js') {
      res.setHeader('content-type', 'text/javascript');
      res.end(await readFile(`${root}/dist/preview/main.js`));
    } else if (url.pathname === '/codicon.ttf') {
      res.setHeader('content-type', 'font/ttf');
      res.end(await readFile(`${root}/node_modules/@vscode/codicons/dist/codicon.ttf`));
    } else if (url.pathname === '/init') {
      res.setHeader('content-type', 'application/json');
      const file = url.searchParams.get('file') ?? (await repo.trackedFiles())[0];
      const view = url.searchParams.get('view');
      res.end(
        JSON.stringify({
          repos: [{ root: repoPath, name: basename(repoPath) }],
          activeRepo: repoPath,
          settings,
          ...(view && { view }),
          ...(file && { activeFile: { repo: repoPath, path: file } }),
        }),
      );
    } else if (url.pathname === '/rpc') {
      let body = '';
      for await (const chunk of req) body += chunk;
      const { id, method, params } = JSON.parse(body) as {
        id: number;
        method: keyof HostRequests;
        params: never;
      };
      res.setHeader('content-type', 'application/json');
      try {
        const result = await handlers[method](params);
        res.end(JSON.stringify({ kind: 'result', id, result: result ?? null }));
      } catch (error) {
        res.end(JSON.stringify({ kind: 'error', id, message: (error as Error).message }));
      }
    } else {
      res.writeHead(404).end();
    }
  } catch (error) {
    res.writeHead(500).end(String(error));
  }
}).listen(port, () => console.log(`[preview] ${repoPath} → http://localhost:${port}`));
