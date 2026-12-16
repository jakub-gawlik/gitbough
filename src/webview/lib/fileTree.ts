/**
 * Builds a folder tree from a flat list of changed files, compacting chains
 * of single-child folders (`src/auth` instead of `src` › `auth`), like
 * VS Code's explorer.
 */
import type { FileChange } from '../../shared/model.ts';

export interface FolderNode {
  readonly kind: 'folder';
  /** Display name, possibly several segments: `src/auth`. */
  readonly name: string;
  readonly path: string;
  readonly children: readonly TreeNode[];
}

export interface FileNode {
  readonly kind: 'file';
  readonly name: string;
  readonly file: FileChange;
}

export type TreeNode = FolderNode | FileNode;

interface MutableFolder {
  readonly folders: Map<string, MutableFolder>;
  readonly files: FileChange[];
}

export function buildFileTree(files: readonly FileChange[]): TreeNode[] {
  const root: MutableFolder = { folders: new Map(), files: [] };
  for (const file of files) {
    const segments = file.path.split('/');
    segments.pop();
    let folder = root;
    for (const segment of segments) {
      let next = folder.folders.get(segment);
      if (!next) {
        next = { folders: new Map(), files: [] };
        folder.folders.set(segment, next);
      }
      folder = next;
    }
    folder.files.push(file);
  }
  return toNodes(root, '');
}

function toNodes(folder: MutableFolder, prefix: string): TreeNode[] {
  const folders = [...folder.folders.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([name, child]): FolderNode => {
      // Compact: follow chains of folders that contain exactly one folder and no files.
      let label = name;
      let current = child;
      while (current.files.length === 0 && current.folders.size === 1) {
        const [nextName, next] = [...current.folders][0] as [string, MutableFolder];
        label = `${label}/${nextName}`;
        current = next;
      }
      const path = prefix ? `${prefix}/${label}` : label;
      return { kind: 'folder', name: label, path, children: toNodes(current, path) };
    });

  const files = [...folder.files]
    .sort((a, b) => a.path.localeCompare(b.path))
    .map(
      (file): FileNode => ({
        kind: 'file',
        name: file.path.slice(file.path.lastIndexOf('/') + 1),
        file,
      }),
    );

  return [...folders, ...files];
}
