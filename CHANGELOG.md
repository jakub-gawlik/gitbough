# Changelog

## 0.4.0

- Cherry-pick a commit onto the current branch, or revert it with a new commit, from its context menu. For a merge commit, choose which parent to compare with.
- Reset the current branch to a commit: mixed, soft or hard. Before a hard reset, GitBough says how many files with uncommitted changes will be lost.
- A banner in the panel and the sidebar shows when a merge, rebase, cherry-pick or revert is unfinished, with Continue, Skip and Abort. It also appears for operations started in a terminal.
- Undo after deleting a local branch or a tag. A branch gets its upstream back too.
- Fixed: a merge that failed for another reason, such as commit signing, was reported as stopped with conflicts.

## 0.3.0

- Merge a local or remote branch into the current branch from its context menu. Choose a regular merge, a merge commit (`--no-ff`) or fast-forward only. If the merge stops on conflicts, open Source Control to resolve them, or abort the merge.

## 0.2.0

- The Activity Bar view now shows the Graph, Branches and File History buttons in one compact row. In a narrow sidebar they show icons only.
- Below the buttons, the view lists uncommitted changes as Staged Changes and Changes, as Source Control does. Click a file to open its diff.
- Stage or unstage a file from its row, or every file at once from the section header.
- Write a commit message and commit what is staged from the sidebar. Press Cmd+Enter (Ctrl+Enter on Windows and Linux) to commit from the message box. If a commit fails, the message is kept.
- Open diffs of staged files update when you stage or commit again.

## 0.1.0

- Commit graph with theme-coloured lanes, search, and a branch filter. More commits load as you scroll.
- Commit details with the message, a file tree or list, and diffs in VS Code's diff editor.
- Branches view: the current branch, cards with divergence from the default branch, merged and stale labels, and tags.
- File History: a timeline that follows the active editor unless you pin a file, and follows renames.
- Push a branch to several remotes at once. The one-click Push buttons still push to the upstream.
- Activity Bar icon that opens GitBough, with shortcuts to Branches and File History.
