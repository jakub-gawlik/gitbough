import * as path from 'node:path';
import * as vscode from 'vscode';
import type { GitService } from '../git/gitService.ts';

export const REVISION_SCHEME = 'gitbough';

/** Revision for the staged version of a file: `git show :0:<file>`. */
export const INDEX_REF = ':0';

/** Revisions whose content moves as you stage, commit or check out. */
const MOVING_REFS = new Set([INDEX_REF, 'HEAD']);

interface RevisionQuery {
  readonly repo: string;
  /** Revision to read; an empty string means "file does not exist". */
  readonly ref: string;
  readonly file: string;
}

/**
 * Read-only URI for a file at a revision. The path mirrors the real file so
 * editors pick the right language and show a familiar name in the tab.
 */
export function revisionUri(repo: string, ref: string, file: string): vscode.Uri {
  const query: RevisionQuery = { repo, ref, file };
  return vscode.Uri.file(path.join(repo, file)).with({
    scheme: REVISION_SCHEME,
    query: JSON.stringify(query),
  });
}

/**
 * Serves `gitbough:` URIs with `git show <ref>:<file>`. Open documents for the
 * index or HEAD are reloaded when their repository changes; commits never change.
 */
export class RevisionContentProvider
  implements vscode.TextDocumentContentProvider, vscode.Disposable
{
  readonly #git: GitService;
  readonly #onDidChange = new vscode.EventEmitter<vscode.Uri>();
  readonly onDidChange = this.#onDidChange.event;
  readonly #subscription: vscode.Disposable;

  constructor(git: GitService) {
    this.#git = git;
    this.#subscription = git.onDidChangeRepository((repo) => {
      for (const document of vscode.workspace.textDocuments) {
        if (document.uri.scheme !== REVISION_SCHEME) continue;
        const query = parseQuery(document.uri.query);
        if (query?.repo === repo.root && MOVING_REFS.has(query.ref)) {
          this.#onDidChange.fire(document.uri);
        }
      }
    });
  }

  dispose(): void {
    this.#subscription.dispose();
    this.#onDidChange.dispose();
  }

  async provideTextDocumentContent(uri: vscode.Uri): Promise<string> {
    const query = parseQuery(uri.query);
    if (!query?.ref) return '';
    const repo = this.#git.get(query.repo);
    return (await repo?.show(query.ref, query.file)) ?? '';
  }
}

function parseQuery(raw: string): RevisionQuery | undefined {
  try {
    const value: unknown = JSON.parse(raw);
    if (
      typeof value === 'object' &&
      value !== null &&
      'repo' in value &&
      'ref' in value &&
      'file' in value &&
      typeof value.repo === 'string' &&
      typeof value.ref === 'string' &&
      typeof value.file === 'string'
    ) {
      return { repo: value.repo, ref: value.ref, file: value.file };
    }
  } catch {
    // fall through
  }
  return undefined;
}
