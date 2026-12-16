/**
 * Design tokens and shared styles. Everything is derived from the active
 * VS Code theme's variables, so the graph looks native in any theme —
 * light, dark or high contrast.
 */
import { css } from 'lit';

export const PALETTE_SIZE = 8;

export const tokens = css`
  :host {
    --gitbough-row: 30px;
    --gitbough-lane: 16px;
    --gitbough-radius: 8px;
    --gitbough-ease: cubic-bezier(0.2, 0.7, 0.2, 1);
    --gitbough-mono: var(--vscode-editor-font-family, ui-monospace, monospace);
    --gitbough-fg: var(--vscode-foreground);
    --gitbough-muted: var(--vscode-descriptionForeground);
    --gitbough-border: var(--vscode-panel-border, var(--vscode-widget-border, transparent));
    --gitbough-subtle: color-mix(in srgb, var(--vscode-foreground) 6%, transparent);
    --gitbough-hover: var(--vscode-list-hoverBackground);
    --gitbough-focus: var(--vscode-focusBorder);
    --gitbough-bg: var(--vscode-editor-background);
    --gitbough-added: var(--vscode-gitDecoration-addedResourceForeground, #81b88b);
    --gitbough-modified: var(--vscode-gitDecoration-modifiedResourceForeground, #e2c08d);
    --gitbough-deleted: var(--vscode-gitDecoration-deletedResourceForeground, #c74e39);
    --gitbough-renamed: var(--vscode-gitDecoration-renamedResourceForeground, #73c991);

    /* Surfaces: raised cards a few percent off the editor background. */
    --gitbough-accent: var(--vscode-focusBorder);
    --gitbough-selection: color-mix(in srgb, var(--gitbough-accent) 22%, transparent);
    --gitbough-selection-strong: color-mix(in srgb, var(--gitbough-accent) 32%, transparent);
    --gitbough-card: color-mix(in srgb, var(--gitbough-fg) 3.5%, var(--gitbough-bg));
    --gitbough-card-hover: color-mix(in srgb, var(--gitbough-fg) 6%, var(--gitbough-bg));
    --gitbough-card-border: color-mix(in srgb, var(--gitbough-fg) 10%, transparent);
    --gitbough-shadow: 0 1px 2px color-mix(in srgb, var(--vscode-widget-shadow, #0005) 60%, transparent),
      0 6px 20px -8px var(--vscode-widget-shadow, #0005);

    /* Lane colours: theme chart colours, which every theme tunes for contrast. */
    --gitbough-lane-0: var(--vscode-charts-blue, #3794ff);
    --gitbough-lane-1: var(--vscode-charts-purple, #b180d7);
    --gitbough-lane-2: var(--vscode-charts-green, #89d185);
    --gitbough-lane-3: var(--vscode-charts-orange, #d18616);
    --gitbough-lane-4: var(--vscode-scmGraph-foreground2, #dc267f);
    --gitbough-lane-5: var(--vscode-scmGraph-foreground4, #40b0a6);
    --gitbough-lane-6: var(--vscode-charts-yellow, #cca700);
    --gitbough-lane-7: var(--vscode-charts-red, #f14c4c);

    font-family: var(--vscode-font-family);
    font-size: var(--vscode-font-size, 13px);
    color: var(--gitbough-fg);
  }

  .c0 { --c: var(--gitbough-lane-0); }
  .c1 { --c: var(--gitbough-lane-1); }
  .c2 { --c: var(--gitbough-lane-2); }
  .c3 { --c: var(--gitbough-lane-3); }
  .c4 { --c: var(--gitbough-lane-4); }
  .c5 { --c: var(--gitbough-lane-5); }
  .c6 { --c: var(--gitbough-lane-6); }
  .c7 { --c: var(--gitbough-lane-7); }

  .codicon {
    font: normal normal normal 16px/1 codicon;
    display: inline-block;
    text-decoration: none;
    text-rendering: auto;
    text-align: center;
    -webkit-font-smoothing: antialiased;
    user-select: none;
    flex: none;
  }
  .codicon.small { font-size: 14px; }
  .codicon.spin { animation: spin 1.2s linear infinite; }
  @keyframes spin { to { transform: rotate(360deg); } }

  *, *::before, *::after { box-sizing: border-box; }

  button.icon {
    display: inline-grid;
    place-items: center;
    width: 26px;
    height: 26px;
    padding: 0;
    border: none;
    border-radius: 5px;
    background: transparent;
    color: var(--vscode-icon-foreground, var(--gitbough-fg));
    cursor: pointer;
  }
  button.icon:hover { background: var(--vscode-toolbar-hoverBackground); }
  button.icon:active { background: var(--vscode-toolbar-activeBackground); }
  button.icon:disabled { opacity: 0.4; cursor: default; background: transparent; }
  button:focus-visible, input:focus-visible, select:focus-visible, [tabindex]:focus-visible {
    outline: 1px solid var(--gitbough-focus);
    outline-offset: -1px;
  }

  .mono { font-family: var(--gitbough-mono); font-size: 0.95em; }

  .pill-button {
    display: inline-flex;
    align-items: center;
    gap: 6px;
    height: 26px;
    padding: 0 10px;
    border-radius: 7px;
    border: 1px solid var(--gitbough-card-border);
    background: var(--gitbough-card);
    color: var(--gitbough-fg);
    font: inherit;
    cursor: pointer;
    white-space: nowrap;
    transition: background-color 120ms ease, border-color 120ms ease;
  }
  .pill-button:hover { background: var(--gitbough-card-hover); border-color: color-mix(in srgb, var(--gitbough-fg) 18%, transparent); }
  .pill-button.primary {
    background: var(--vscode-button-background);
    color: var(--vscode-button-foreground);
    border-color: transparent;
  }
  .pill-button.primary:hover { background: var(--vscode-button-hoverBackground); }
  .pill-button.active {
    border-color: color-mix(in srgb, var(--gitbough-accent) 60%, transparent);
    background: color-mix(in srgb, var(--gitbough-accent) 14%, var(--gitbough-card));
  }

  @keyframes rise {
    from { opacity: 0; transform: translateY(6px); }
    to { opacity: 1; transform: none; }
  }
  @keyframes fade { from { opacity: 0; } to { opacity: 1; } }
  @media (prefers-reduced-motion: reduce) {
    *, *::before, *::after { animation-duration: 1ms !important; transition-duration: 1ms !important; }
  }
  .muted { color: var(--gitbough-muted); }

  .avatar {
    display: inline-grid;
    place-items: center;
    flex: none;
    width: 20px;
    height: 20px;
    border-radius: 50%;
    font-size: 9px;
    font-weight: 600;
    letter-spacing: 0.02em;
    color: var(--c);
    background: color-mix(in srgb, var(--c) 22%, transparent);
    box-shadow: inset 0 0 0 1px color-mix(in srgb, var(--c) 35%, transparent);
  }

  /* Shared chrome. A view overrides only the measurement that differs:
     graph padding, branches gap, and where File History places an empty state. */
  .toolbar {
    flex: none;
    display: flex;
    align-items: center;
    height: 44px;
    gap: 8px;
    padding: 0 16px;
  }
  .dim { opacity: 0.6; }
  .progress {
    width: 14px;
    height: 14px;
    border-radius: 50%;
    border: 2px solid color-mix(in srgb, var(--gitbough-accent) 25%, transparent);
    border-top-color: var(--gitbough-accent);
    animation: spin 0.8s linear infinite;
  }

  .empty {
    margin: auto;
    max-width: 360px;
    padding: 24px;
    text-align: center;
    color: var(--gitbough-muted);
  }
  .empty-icon {
    display: inline-grid;
    place-items: center;
    width: 56px;
    height: 56px;
    border-radius: 16px;
    margin-bottom: 12px;
    background: var(--gitbough-subtle);
  }
  .empty-icon .codicon { font-size: 26px; }
  .empty-icon.error { color: var(--vscode-errorForeground); }
  .empty h3 {
    position: static;
    margin: 0 0 6px;
    padding: 0;
    background: none;
    color: var(--gitbough-fg);
    font-size: 1.1em;
  }
  .empty p {
    margin: 0 0 16px;
    line-height: 1.5;
    overflow-wrap: anywhere;
  }
  .empty p:last-child { margin-bottom: 0; }
`;
