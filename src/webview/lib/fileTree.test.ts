import { describe, expect, it } from 'vitest';
import type { FileChange } from '../../shared/model.ts';
import { buildFileTree, type TreeNode } from './fileTree.ts';

const f = (path: string): FileChange => ({ status: 'M', path });

/** Renders a tree as indented text for readable assertions. */
function outline(nodes: readonly TreeNode[], depth = 0): string[] {
  return nodes.flatMap((n) =>
    n.kind === 'folder'
      ? [`${'  '.repeat(depth)}${n.name}/`, ...outline(n.children, depth + 1)]
      : [`${'  '.repeat(depth)}${n.name}`],
  );
}

describe('buildFileTree', () => {
  it('nests files, sorts folders first and compacts single-child chains', () => {
    const tree = buildFileTree([
      f('README.md'),
      f('src/auth/oauth/google.ts'),
      f('src/auth/oauth/github.ts'),
      f('src/app.ts'),
      f('docs/guide/intro.md'),
    ]);

    expect(outline(tree)).toEqual([
      'docs/guide/',
      '  intro.md',
      'src/',
      '  auth/oauth/',
      '    github.ts',
      '    google.ts',
      '  app.ts',
      'README.md',
    ]);
  });

  it('keeps full folder paths for compacted nodes', () => {
    const [node] = buildFileTree([f('a/b/c/d.ts')]);
    expect(node).toMatchObject({ kind: 'folder', name: 'a/b/c', path: 'a/b/c' });
  });
});
