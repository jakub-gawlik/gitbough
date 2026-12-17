import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

export interface PageOptions {
  /** Bundle in dist/webview to load. */
  readonly script: string;
  /** Custom element the bundle defines. */
  readonly element: string;
  /** Theme colour variable for the page background. */
  readonly background: string;
  readonly title: string;
}

const GRAPH_PAGE: PageOptions = {
  script: 'main.js',
  element: 'gitbough-app',
  background: '--vscode-editor-background',
  title: 'GitBough',
};

/** A webview document: a strict CSP, the codicon font and one UI bundle. */
export function renderHtml(
  webview: vscode.Webview,
  extensionUri: vscode.Uri,
  page: PageOptions = GRAPH_PAGE,
): string {
  const nonce = randomBytes(16).toString('base64');
  const asset = (file: string): vscode.Uri =>
    webview.asWebviewUri(vscode.Uri.joinPath(extensionUri, 'dist', 'webview', file));

  const csp = [
    `default-src 'none'`,
    `img-src ${webview.cspSource} data:`,
    `font-src ${webview.cspSource}`,
    `style-src ${webview.cspSource} 'nonce-${nonce}'`,
    `script-src 'nonce-${nonce}'`,
  ].join('; ');

  return /* html */ `<!doctype html>
<html lang="en">
  <head>
    <meta charset="utf-8" />
    <meta http-equiv="Content-Security-Policy" content="${csp}" />
    <meta name="viewport" content="width=device-width, initial-scale=1" />
    <title>${page.title}</title>
    <style nonce="${nonce}">
      @font-face {
        font-family: 'codicon';
        font-display: block;
        src: url('${asset('codicon.ttf')}') format('truetype');
      }
      html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }
      body { background: var(${page.background}); }
    </style>
  </head>
  <body>
    <${page.element}></${page.element}>
    <script type="module" nonce="${nonce}" src="${asset(page.script)}"></script>
  </body>
</html>`;
}
