# GitBough

A beautiful, theme-aware Git graph for VS Code. Browse your history, inspect commits and manage branches and tags right from the graph, all in a UI that looks like it shipped with the editor.

GitBough has three views, switched from the panel header:

- **Graph:** the commit graph, with a details pane for the selected commit.
- **Branches:** the current branch up front, then every branch as a card showing how far it has drifted from the default branch, then tags.
- **File History:** a timeline of every change to a file, following renames. It tracks the active editor unless you pin a file.

![extension screenshot](./media/extension.jpg)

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

## Roadmap

Where GitBough is heading after 0.3.0. The order matters more than the version numbers, and anything here can change.

**Direction:** GitBough should be the calmest way to understand a repository's history and act on it without leaving VS Code. New features have to fit that: native menus and pickers, theme colours, no accounts, no telemetry.

Sizes are relative: **S** is contained in one or two files, **M** crosses the host and webview, **L** needs new UI or a design decision.

### 0.4: Act on commits safely

The commit menu can check out, branch, tag and copy. This release adds the everyday history operations, and first the safety net they need.

| Item                             | Size | Notes                                                                                                                                                                                 |
| -------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Operation in progress banner     | M    | Show when a merge, rebase, cherry-pick or revert is unfinished, with Continue and Abort. Today Abort is only offered in the conflict notification, so dismissing it loses the option. |
| Cherry-pick                      | M    | Onto the current branch. Conflicts are an outcome, as they already are for merge.                                                                                                     |
| Revert                           | M    | Merge commits need a choice of parent.                                                                                                                                                |
| Reset current branch to here     | M    | Soft, mixed or hard. Hard says how many files with uncommitted changes will be lost.                                                                                                  |
| Undo for branch and tag deletion | S    | Offer Undo after deleting, by recreating the ref at its old target.                                                                                                                   |

**Done when:** each operation can be started, stopped on a conflict, and then finished or aborted entirely from GitBough, with tests against a real temporary repository.

### 0.5: Find and compare

| Item                            | Size | Notes                                                                                                                                        |
| ------------------------------- | ---- | -------------------------------------------------------------------------------------------------------------------------------------------- |
| Search all history              | M    | Search covers loaded commits only. Add a "search all history" step using Git itself: message, author, and changes to a piece of text (`-S`). |
| Reach any commit                | M    | Jumping to a commit gives up without a message after about 12 pages. Load straight to it, or say why it can't be shown.                      |
| Incremental paging              | M    | Each "load more" reads and sends every commit again from the top. Fetch only the next page. Search and jumping to commits both benefit.      |
| Compare two commits or branches | L    | Select two commits, or choose "Compare with…" on a ref. Reuse the details pane's file tree and diffs.                                        |
| Compare with working tree       | S    | Follows from the item above.                                                                                                                 |

**Done when:** any commit in a repository with 100,000 commits can be found and opened, and scrolling stays smooth.

### 0.6: Stashes and the working copy

| Item                         | Size | Notes                                                                                        |
| ---------------------------- | ---- | -------------------------------------------------------------------------------------------- |
| Stashes in the graph         | M    | Show them attached to the commit they were made on, with Apply, Pop, Drop and Create Branch. |
| Stash from the sidebar       | S    | All changes or staged only, with an optional message.                                        |
| Amend last commit            | S    | A toggle beside Commit. Warn if the commit is already pushed.                                |
| Discard changes              | S    | Per file, with confirmation. Untracked files go to the trash.                                |
| Menu for the uncommitted row | S    | Right-clicking it currently offers no GitBough actions.                                      |

### 0.7: From a line of code to its story

| Item                              | Size | Notes                                                                                                                           |
| --------------------------------- | ---- | ------------------------------------------------------------------------------------------------------------------------------- |
| Line history                      | M    | Select lines, then "Show History for Selection" (`git log -L`), in the File History view.                                       |
| Folder history                    | S    | File History is limited to files today.                                                                                         |
| Reveal in graph from File History | S    | Jump from an entry to its commit.                                                                                               |
| Open on the web                   | M    | Open or copy the link for a commit, branch or file on GitHub, GitLab and Bitbucket, worked out from the remote URL. No sign-in. |
| Issue links                       | S    | Turn references such as `#123` in commit messages into links, with a configurable pattern.                                      |

### 0.8: Rebase

| Item                        | Size | Notes                                                                            |
| --------------------------- | ---- | -------------------------------------------------------------------------------- |
| Rebase current branch onto… | M    | Uses the 0.4 banner for conflicts.                                               |
| Interactive rebase          | L    | Reorder, squash, reword and drop in a GitBough view. Needs its own design first. |
| Force push with lease       | S    | Needed after a rebase. Never offer a plain force push.                           |

### 1.0: Ready for everyone

- **Accessibility:** test the graph, branches and sidebar with a screen reader and in high-contrast themes.
- **Performance budget:** a repeatable benchmark on a large repository, run in CI.
- **Localisation:** move interface text to `vscode.l10n`.
- **Stable settings:** no renames after 1.0 without migration.

### Alongside every release

Small work that doesn't need to wait for a theme.

- **CI:** run `npm run check` and a production build on every pull request, on macOS, Linux and Windows.
- **Smoke test in VS Code:** open the panel, switch views, run a command. Current tests don't launch the editor.
- **Image diffs:** historical files are served as text, so images probably don't display. Confirm, then serve bytes through a read-only file system provider.
- **Respect `.mailmap`:** so one person with two email addresses counts once among contributors.
- **Bulk branch clean-up:** delete several merged branches at once from the Branches view.
- **Default keyboard shortcut:** none is set for opening GitBough.

### Not planned

- **Pull request review and issue management.** Dedicated extensions do this well. GitBough links out.
- **Inline blame on every line.** It is noisy and well covered elsewhere. Line history answers the same question on demand.
- **A conflict editor.** VS Code has one, and GitBough should hand over to it.
- **Accounts, telemetry or a paid tier.**

## License

MIT
