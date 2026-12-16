# GitBough

A beautiful, theme-aware Git graph for VS Code. Browse your history, inspect commits and manage branches and tags right from the graph, all in a UI that looks like it shipped with the editor.

GitBough has three views, switched from the panel header:

- **Graph:** the commit graph, with a details pane for the selected commit.
- **Branches:** the current branch up front, then every branch as a card showing how far it has drifted from the default branch, then tags.
- **File History:** a timeline of every change to a file, following renames. It tracks the active editor unless you pin a file.

## Graph

- **A clear commit graph.** Smooth lanes in your theme's own chart colours, with distinct markers for `HEAD`, merges and uncommitted changes.
- **Readable refs.** Branch, remote and tag badges take the colour of their lane. When a remote branch is in sync with your local one, it shows as a small cloud on the local badge instead of a second badge.
- **Commit details.** Click a commit to see its full message, author, parents and changed files with line stats. Files can be a compact folder tree or a list. Click a file to open VS Code's diff editor.
- **Native context menus.** Right-click a commit or a badge to check it out, create a branch or tag, rename, delete, push, pull or copy.
- **Search as you type.** Find commits by message, author, hash or ref. Use <kbd>Enter</kbd> and <kbd>Shift</kbd>+<kbd>Enter</kbd> to move between matches.
- **Branch filter.** Show only the branches you choose, picked in a native multi-select.
- **Fast on big repos.** The list is virtualised, and more commits load as you scroll.
- **Keyboard friendly.** <kbd>↑</kbd>/<kbd>↓</kbd>, <kbd>PgUp</kbd>/<kbd>PgDn</kbd>, <kbd>Home</kbd>/<kbd>End</kbd>, <kbd>Enter</kbd> to toggle details, <kbd>Esc</kbd> to close, <kbd>⌘F</kbd>/<kbd>Ctrl+F</kbd> to search.
- **Live.** The graph refreshes when the repository changes.

## Branches

- **Current-branch summary:** sync status with its upstream, with Pull, Push or Publish one click away.
- **Branch cards:** last commit, author, merged and stale labels, and a divergence bar. Commits behind the default branch grow left; commits ahead grow right.
- Click a card to find its tip in the graph, double-click to check it out, or hover for quick actions. Right-click for the full menu.
- Filter by text, or show only active, stale (no commits in 90 days) or merged branches.

## File History

- A timeline grouped into Today, Yesterday, This week, then by month.
- A summary card with the commit count, contributors, creation date and an activity chart.
- Click an entry to see that change as a diff. Renames are labelled.
- Opens from the editor tab, editor or Explorer context menu (**Show File History**), or from the panel.

## Opening GitBough

Open it from the **GitBough** icon in the Activity Bar, from the **Source Control** title bar or its `…` menu, or from the Command Palette: **GitBough: Show GitBough**, **Show Branches**, or **Show File History**.

The Activity Bar entry also offers shortcuts to Branches and File History. Clicking the icon opens GitBough when a repository is open. Turn that off with `gitbough.openGraphFromActivityBar`.

## Settings

| Setting                             | Default    | Description                              |
| ----------------------------------- | ---------- | ---------------------------------------- |
| `gitbough.pageSize`                 | `400`      | Commits loaded at a time                 |
| `gitbough.showRemoteBranches`       | `true`     | Include remote-tracking branches         |
| `gitbough.showTags`                 | `true`     | Show tags                                |
| `gitbough.showUncommittedChanges`   | `true`     | Show the uncommitted-changes row         |
| `gitbough.dateFormat`               | `relative` | `relative` or `absolute` dates           |
| `gitbough.openGraphFromActivityBar` | `true`     | Open GitBough from the Activity Bar icon |

### Architecture

```
src/
  shared/               Runs on both sides; no DOM, no Node, no vscode
    model.ts            Domain types that cross the postMessage boundary
    protocol.ts         The typed contract: requests and notifications
    rpc.ts              A small, fully typed request/notify channel
    graph/layout.ts     Lane layout: commits in, independently drawable rows out
  extension/            The extension host (Node)
    git/                Git CLI wrapper, parsers, Repository, GitService (vscode.git API)
    panel/              Webview panel, CSP'd HTML, `gitbough:` revision documents
    actions.ts          Everything the user can do (checkout, branch, tag, push…)
    commands.ts         Command and context-menu registrations
  webview/              The UI (Lit web components, browser)
    components/         gitbough-app (header + view switcher), gitbough-graph-list, gitbough-commit-details, gitbough-search-field
      views/            gitbough-graph-view, gitbough-branches-view, gitbough-history-view (all extend RepoView)
    lib/                Host connection, row model, file tree, periods, formatting, styles, icons
scripts/
  build.ts              esbuild: dist/extension.cjs + dist/webview/
  preview.ts            Browser preview server
```

Design notes:

- **Read with the CLI, write through VS Code.** History is read with `git log`/`for-each-ref` in a machine-readable format, which is fast and fully under our control. Network operations go through the built-in Git extension's API, so VS Code's credential prompts work. Arguments are always passed as arrays, never through a shell, and only verified ref names reach `git log`.
- **One contract.** `protocol.ts` types every message, and both ends are checked against it at compile time.
- **Rows are self-contained.** The layout produces, for each row, the lines that pass through it, enter its node and leave it. Each row draws its own small SVG, which is what makes virtualisation easy.
- **Native first.** Colours come from theme variables, menus are VS Code's own `webview/context` menus, and pickers, confirmations and diffs are native. A small bridge (`lib/contextMenu.ts`) makes `data-vscode-context` work inside shadow DOM.
- **Strict TypeScript.** TypeScript 7 with `strict`, `exactOptionalPropertyTypes`, `noUncheckedIndexedAccess` and `erasableSyntaxOnly`, so Node can run the scripts directly. Linting and formatting use Biome.

## License

MIT
