/**
 * Makes VS Code's native webview context menus work with shadow DOM.
 *
 * VS Code builds the menu context by walking up from the event target and
 * merging `data-vscode-context` attributes. Events leaving a shadow root are
 * retargeted to its host, so attributes on elements inside our components
 * would be invisible. Just before the menu opens we merge the attributes
 * along the composed path and place the result on the outermost element.
 */

let lastTop: HTMLElement | undefined;

function stage(event: Event): void {
  const path = event.composedPath();
  const top = path.findLast(
    (node): node is HTMLElement =>
      node instanceof HTMLElement && node.parentElement === document.body,
  );
  if (!top) return;
  if (lastTop && lastTop !== top) delete lastTop.dataset['vscodeContext'];
  lastTop = top;
  delete top.dataset['vscodeContext'];

  // Outermost first, so inner (more specific) elements win.
  const merged: Record<string, unknown> = {};
  for (const node of path.toReversed()) {
    const raw = node instanceof HTMLElement ? node.dataset['vscodeContext'] : undefined;
    if (!raw) continue;
    try {
      Object.assign(merged, JSON.parse(raw));
    } catch {
      // Ignore malformed context.
    }
  }
  top.dataset['vscodeContext'] = JSON.stringify({
    ...merged,
    preventDefaultContextMenuItems: true,
  });
}

export function installContextMenuBridge(): void {
  // Pointer-down happens before `contextmenu`, whichever order listeners
  // were registered in; the capture-phase `contextmenu` listener covers the
  // keyboard (Shift+F10 / Menu key).
  window.addEventListener(
    'pointerdown',
    (event) => {
      if (event.button === 2 || (event.button === 0 && event.ctrlKey)) stage(event);
    },
    { capture: true },
  );
  window.addEventListener('contextmenu', stage, { capture: true });
}
