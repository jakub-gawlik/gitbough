import * as path from 'node:path';
import * as vscode from 'vscode';
import type { ActiveFile } from '../../shared/model.ts';
import type { GitAPI, GitRepository } from './gitApi.ts';
import { Repository } from './repository.ts';

/**
 * Tracks the workspace's Git repositories through the built-in Git API and
 * reports when the set of repositories, or anything inside one, changes.
 */
export class GitService implements vscode.Disposable {
  readonly #repos = new Map<string, Repository>();
  readonly #subscriptions = new Map<string, vscode.Disposable>();
  readonly #disposables: vscode.Disposable[] = [];

  readonly #onDidChangeRepositories = new vscode.EventEmitter<void>();
  /** Fired when a repository is opened or closed. */
  readonly onDidChangeRepositories = this.#onDidChangeRepositories.event;

  readonly #onDidChangeRepository = new vscode.EventEmitter<Repository>();
  /** Fired when refs, HEAD or the working tree of a repository change. */
  readonly onDidChangeRepository = this.#onDidChangeRepository.event;

  private readonly api: GitAPI;

  readonly #onDidChangeActiveFile = new vscode.EventEmitter<ActiveFile>();
  /** Fired when the user switches to an editor for a file inside a repository. */
  readonly onDidChangeActiveFile = this.#onDidChangeActiveFile.event;
  #activeFile: ActiveFile | undefined;

  constructor(api: GitAPI) {
    this.api = api;
    for (const repo of api.repositories) this.#add(repo);
    this.#trackEditor(vscode.window.activeTextEditor);
    this.#disposables.push(
      this.#onDidChangeActiveFile,
      vscode.window.onDidChangeActiveTextEditor((editor) => this.#trackEditor(editor)),
      this.#onDidChangeRepositories,
      this.#onDidChangeRepository,
      api.onDidOpenRepository((repo) => {
        this.#add(repo);
        this.#onDidChangeRepositories.fire();
      }),
      api.onDidCloseRepository((repo) => {
        const root = repo.rootUri.fsPath;
        this.#repos.delete(root);
        this.#subscriptions.get(root)?.dispose();
        this.#subscriptions.delete(root);
        this.#onDidChangeRepositories.fire();
      }),
    );
  }

  get repositories(): readonly Repository[] {
    return [...this.#repos.values()].sort((a, b) => a.info.name.localeCompare(b.info.name));
  }

  get(root: string): Repository | undefined {
    return this.#repos.get(root);
  }

  /** Repository for a context-menu argument, or an error the user will see. */
  require(root: string): Repository {
    const repo = this.#repos.get(root);
    if (!repo) throw new Error(`Repository is no longer open: ${root}`);
    return repo;
  }

  /** The last file-system file the user had open in an editor, within a repository. */
  get activeFile(): ActiveFile | undefined {
    return this.#activeFile;
  }

  /** Repository-relative path of a file, if it lies in an open repository. */
  fileFor(uri: vscode.Uri): ActiveFile | undefined {
    if (uri.scheme !== 'file') return undefined;
    const repo = this.api.getRepository(uri);
    if (!repo || !this.#repos.has(repo.rootUri.fsPath)) return undefined;
    const relative = path.relative(repo.rootUri.fsPath, uri.fsPath).split(path.sep).join('/');
    return relative && !relative.startsWith('..')
      ? { repo: repo.rootUri.fsPath, path: relative }
      : undefined;
  }

  /** The repository that best matches what the user is looking at. */
  preferred(): Repository | undefined {
    const uri = vscode.window.activeTextEditor?.document.uri;
    const fromEditor = uri && this.api.getRepository(uri);
    return (fromEditor && this.#repos.get(fromEditor.rootUri.fsPath)) ?? this.repositories[0];
  }

  dispose(): void {
    for (const d of this.#subscriptions.values()) d.dispose();
    for (const d of this.#disposables) d.dispose();
  }

  #trackEditor(editor: vscode.TextEditor | undefined): void {
    // Diff and revision editors (other schemes) keep the current file.
    const file = editor && this.fileFor(editor.document.uri);
    if (!file || (file.repo === this.#activeFile?.repo && file.path === this.#activeFile.path))
      return;
    this.#activeFile = file;
    this.#onDidChangeActiveFile.fire(file);
  }

  #add(api: GitRepository): void {
    const repo = new Repository(api, this.api.git.path);
    this.#repos.set(repo.root, repo);
    this.#subscriptions.get(repo.root)?.dispose();
    this.#subscriptions.set(
      repo.root,
      api.state.onDidChange(() => this.#onDidChangeRepository.fire(repo)),
    );
  }
}
