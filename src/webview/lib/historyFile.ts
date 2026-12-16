/**
 * Which file File History shows. A command can ask for a file that is not
 * the one in the editor; while following, that request wins until the editor
 * moves on. Pinning keeps the chosen file.
 */
import type { ActiveFile } from '../../shared/model.ts';

export interface HistorySelection {
  readonly follow: boolean;
  readonly requested?: ActiveFile;
}

export function historyTarget(
  repo: string,
  selection: HistorySelection,
  file: ActiveFile | undefined,
  activeFile: ActiveFile | undefined,
): ActiveFile | undefined {
  const candidate = selection.follow
    ? (selection.requested ?? activeFile ?? file)
    : (file ?? activeFile);
  if (!candidate || candidate.repo !== repo) return undefined;
  return candidate;
}

/**
 * Applies a change of the explicitly chosen file.
 * `pin` marks an echo of the pin control or the file picker, which must not
 * resume following. A command (pin false) shows that file and follows again.
 */
export function applyHistoryFile(
  selection: HistorySelection,
  file: ActiveFile | undefined,
  previous: ActiveFile | undefined,
  activeFile: ActiveFile | undefined,
  pin: boolean,
): HistorySelection {
  if (!file) return selection;
  if (pin) return { follow: false };
  const changed = previous !== undefined;
  const differs = !activeFile || file.repo !== activeFile.repo || file.path !== activeFile.path;
  if (!changed && !differs) return selection;
  return { follow: true, requested: file };
}

/** Clears a pending request once the editor moves to a different file. */
export function applyActiveEditor(
  selection: HistorySelection,
  activeFile: ActiveFile | undefined,
  previous: ActiveFile | undefined,
): HistorySelection {
  if (!selection.follow || !selection.requested || previous === undefined || !activeFile) {
    return selection;
  }
  if (
    activeFile.repo === selection.requested.repo &&
    activeFile.path === selection.requested.path
  ) {
    return selection;
  }
  return { follow: selection.follow };
}
