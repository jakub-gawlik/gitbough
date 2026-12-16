/**
 * A subset of VS Code's Dark Modern and Light Modern theme variables, enough
 * for the preview server to render the webview the way VS Code would.
 */
const shared = `
  --vscode-font-family: -apple-system, BlinkMacSystemFont, "Segoe UI", system-ui, Ubuntu, sans-serif;
  --vscode-font-size: 13px;
  --vscode-editor-font-family: Menlo, Monaco, "Cascadia Code", Consolas, "DejaVu Sans Mono", monospace;
  --vscode-scmGraph-foreground2: #dc267f;
  --vscode-scmGraph-foreground4: #40b0a6;
`;

export const THEMES: Record<string, string> = {
  dark: `${shared}
    color-scheme: dark;
    --vscode-editor-background: #1f1f1f;
    --vscode-sideBar-background: #181818;
    --vscode-foreground: #cccccc;
    --vscode-descriptionForeground: #9d9d9d;
    --vscode-icon-foreground: #cccccc;
    --vscode-panel-border: #2b2b2b;
    --vscode-widget-border: #313131;
    --vscode-focusBorder: #0078d4;
    --vscode-list-hoverBackground: #2a2d2e;
    --vscode-list-activeSelectionBackground: #04395e;
    --vscode-list-activeSelectionForeground: #ffffff;
    --vscode-list-inactiveSelectionBackground: #37373d;
    --vscode-list-focusOutline: #0078d4;
    --vscode-toolbar-hoverBackground: rgba(90, 93, 94, 0.31);
    --vscode-toolbar-activeBackground: rgba(99, 102, 103, 0.31);
    --vscode-badge-background: #616161;
    --vscode-badge-foreground: #f8f8f8;
    --vscode-errorForeground: #f85149;
    --vscode-dropdown-background: #313131;
    --vscode-dropdown-border: #3c3c3c;
    --vscode-dropdown-foreground: #cccccc;
    --vscode-input-background: #313131;
    --vscode-input-border: #3c3c3c;
    --vscode-input-foreground: #cccccc;
    --vscode-input-placeholderForeground: #989898;
    --vscode-button-background: #0078d4;
    --vscode-button-foreground: #ffffff;
    --vscode-button-hoverBackground: #026ec1;
    --vscode-sash-hoverBorder: #0078d4;
    --vscode-editor-findMatchHighlightBackground: rgba(234, 92, 0, 0.33);
    --vscode-charts-blue: #3794ff;
    --vscode-charts-purple: #b180d7;
    --vscode-charts-green: #89d185;
    --vscode-charts-orange: #d18616;
    --vscode-charts-yellow: #cca700;
    --vscode-charts-red: #f14c4c;
    --vscode-gitDecoration-addedResourceForeground: #81b88b;
    --vscode-gitDecoration-modifiedResourceForeground: #e2c08d;
    --vscode-gitDecoration-deletedResourceForeground: #c74e39;
    --vscode-gitDecoration-renamedResourceForeground: #73c991;
  `,
  light: `${shared}
    color-scheme: light;
    --vscode-editor-background: #ffffff;
    --vscode-sideBar-background: #f8f8f8;
    --vscode-foreground: #3b3b3b;
    --vscode-descriptionForeground: #6f6f6f;
    --vscode-icon-foreground: #3b3b3b;
    --vscode-panel-border: #e5e5e5;
    --vscode-widget-border: #e5e5e5;
    --vscode-focusBorder: #005fb8;
    --vscode-list-hoverBackground: #f2f2f2;
    --vscode-list-activeSelectionBackground: #e8e8e8;
    --vscode-list-activeSelectionForeground: #000000;
    --vscode-list-inactiveSelectionBackground: #e4e6f1;
    --vscode-list-focusOutline: #005fb8;
    --vscode-toolbar-hoverBackground: rgba(184, 184, 184, 0.31);
    --vscode-toolbar-activeBackground: rgba(166, 166, 166, 0.31);
    --vscode-badge-background: #cccccc;
    --vscode-badge-foreground: #3b3b3b;
    --vscode-errorForeground: #f85149;
    --vscode-dropdown-background: #ffffff;
    --vscode-dropdown-border: #cecece;
    --vscode-dropdown-foreground: #3b3b3b;
    --vscode-input-background: #ffffff;
    --vscode-input-border: #cecece;
    --vscode-input-foreground: #3b3b3b;
    --vscode-input-placeholderForeground: #767676;
    --vscode-button-background: #005fb8;
    --vscode-button-foreground: #ffffff;
    --vscode-button-hoverBackground: #0258a8;
    --vscode-sash-hoverBorder: #005fb8;
    --vscode-editor-findMatchHighlightBackground: rgba(234, 92, 0, 0.33);
    --vscode-charts-blue: #1a85ff;
    --vscode-charts-purple: #652d90;
    --vscode-charts-green: #388a34;
    --vscode-charts-orange: #d18616;
    --vscode-charts-yellow: #bf8803;
    --vscode-charts-red: #e51400;
    --vscode-gitDecoration-addedResourceForeground: #587c0c;
    --vscode-gitDecoration-modifiedResourceForeground: #895503;
    --vscode-gitDecoration-deletedResourceForeground: #ad0707;
    --vscode-gitDecoration-renamedResourceForeground: #007100;
  `,
};
