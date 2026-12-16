import { randomBytes } from 'node:crypto';
import * as vscode from 'vscode';

/** The webview document: a strict CSP, the codicon font and the UI bundle. */
export function renderHtml(webview: vscode.Webview, extensionUri: vscode.Uri): string {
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
    <title>GitBough</title>
    <style nonce="${nonce}">
      @font-face {
        font-family: 'codicon';
        font-display: block;
        src: url('${asset('codicon.ttf')}') format('truetype');
      }
      html, body { margin: 0; padding: 0; height: 100%; overflow: hidden; }
      body { background: var(--vscode-editor-background); }
    </style>
  </head>
  <body>
    <gitbough-app></gitbough-app>
    <script type="module" nonce="${nonce}" src="${asset('main.js')}"></script>
  </body>
</html>`;
}
