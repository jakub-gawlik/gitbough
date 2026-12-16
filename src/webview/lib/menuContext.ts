/**
 * Context objects for native webview menus.
 *
 * VS Code merges `data-vscode-context` from the clicked element up through
 * its ancestors. `menuContext` is what an element writes. `commandContext`
 * is what a one-click button sends to `command/run`.
 *
 * An uncommitted row is only `{ webviewSection: 'uncommitted' }`, so the
 * commit menu stays hidden. A local branch always sets `isCurrentBranch`
 * and `hasUpstream`, which the menu `when` clauses read. Optional strings
 * are left out rather than set to undefined.
 */
import type { CommandContext } from '../../shared/protocol.ts';

export type MenuSection = 'commit' | 'uncommitted' | 'branch' | 'remoteBranch' | 'tag';

export interface MenuTarget {
  readonly section: MenuSection;
  readonly repo?: string;
  readonly hash?: string;
  readonly subject?: string;
  readonly refName?: string;
  readonly upstream?: string;
  /** Checked-out local branch. Used only when `section` is `branch`. */
  readonly current?: boolean;
}

/** A `data-vscode-context` payload. HEAD badges stay `{}` and do not use this. */
export interface MenuContextRecord {
  readonly webviewSection: MenuSection;
  readonly repo?: string;
  readonly hash?: string;
  readonly subject?: string;
  readonly refName?: string;
  readonly upstream?: string;
  readonly isCurrentBranch?: boolean;
  readonly hasUpstream?: boolean;
}

export interface CommandTarget {
  readonly repo: string;
  readonly hash: string;
  readonly subject?: string;
  readonly refName?: string;
  readonly upstream?: string;
}

export function menuContext(target: MenuTarget): MenuContextRecord {
  if (target.section === 'uncommitted') return { webviewSection: 'uncommitted' };
  return {
    webviewSection: target.section,
    ...(target.repo !== undefined && { repo: target.repo }),
    ...(target.hash !== undefined && { hash: target.hash }),
    ...(target.subject !== undefined && { subject: target.subject }),
    ...(target.refName !== undefined && { refName: target.refName }),
    ...(target.upstream !== undefined && { upstream: target.upstream }),
    ...(target.section === 'branch' && {
      isCurrentBranch: target.current === true,
      hasUpstream: target.upstream !== undefined,
    }),
  };
}

export function commandContext(target: CommandTarget, quick = false): CommandContext {
  return {
    repo: target.repo,
    hash: target.hash,
    ...(target.subject !== undefined && { subject: target.subject }),
    ...(target.refName !== undefined && { refName: target.refName }),
    ...(target.upstream !== undefined && { upstream: target.upstream }),
    ...(quick && { quick: true }),
  };
}
