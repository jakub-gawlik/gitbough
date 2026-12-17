/**
 * Runs the repository layer against a real, throwaway Git repository.
 * Read-only tests share one seed. Tests that write get their own copy,
 * so a failure cannot leak branches or dirty files into the next test.
 */
import { execFileSync } from 'node:child_process';
import { mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join } from 'node:path';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { UNCOMMITTED } from '../../shared/model.ts';
import type { GitRepository } from './gitApi.ts';
import { Repository } from './repository.ts';

const options = { showRemoteBranches: true, showTags: true, showUncommittedChanges: true };

interface Fixture {
  readonly dir: string;
  readonly repo: Repository;
  readonly git: (...args: string[]) => string;
  readonly commit: (file: string, content: string, message: string) => void;
}

function createFixture(): Fixture {
  const dir = mkdtempSync(join(tmpdir(), 'gitbough-'));
  const git = (...args: string[]): string =>
    execFileSync('git', ['-c', 'commit.gpgsign=false', '-c', 'tag.gpgsign=false', ...args], {
      cwd: dir,
      encoding: 'utf8',
      env: {
        ...process.env,
        GIT_AUTHOR_NAME: 'Ada',
        GIT_AUTHOR_EMAIL: 'ada@example.com',
        GIT_COMMITTER_NAME: 'Ada',
        GIT_COMMITTER_EMAIL: 'ada@example.com',
      },
    }).trim();

  const commit = (file: string, content: string, message: string): void => {
    writeFileSync(join(dir, file), content);
    git('add', file);
    git('commit', '-q', '-m', message);
  };

  try {
    git('init', '-q', '-b', 'main');
    commit('readme.md', '# Hello\n', 'Initial commit');
    git('switch', '-q', '-c', 'feature');
    commit('feature.ts', 'export const x = 1;\n', 'Add feature');
    git('switch', '-q', 'main');
    commit('readme.md', '# Hello\n\nMore.\n', 'Update readme');
    git('merge', '-q', '--no-ff', '-m', "Merge branch 'feature'", 'feature');
    git('tag', '-a', 'v1.0.0', '-m', 'First release');
  } catch (error) {
    rmSync(dir, { recursive: true, force: true });
    throw error;
  }

  const api = { rootUri: { fsPath: dir } } as unknown as GitRepository;
  return { dir, repo: new Repository(api, 'git'), git, commit };
}

/** Each call is a fresh repository with the shared seed history. */
async function withFixture(run: (fx: Fixture) => Promise<void>): Promise<void> {
  const fx = createFixture();
  try {
    await run(fx);
  } finally {
    rmSync(fx.dir, { recursive: true, force: true });
  }
}

let shared: Fixture;

beforeAll(() => {
  shared = createFixture();
});

afterAll(() => {
  rmSync(shared.dir, { recursive: true, force: true });
});

describe('Repository (real git)', () => {
  it('loads commits newest first with branches and peeled tags', async () => {
    const graph = await shared.repo.loadGraph(
      { repo: shared.dir, limit: 100, branches: [] },
      options,
    );
    const head = shared.git('rev-parse', 'HEAD');

    expect(graph.commits.map((c) => c.subject)).toEqual([
      "Merge branch 'feature'",
      'Update readme',
      'Add feature',
      'Initial commit',
    ]);
    expect(graph.commits[0]?.parents).toHaveLength(2);
    expect(graph.head).toEqual({ hash: head, branch: 'main' });
    expect(graph.refs).toContainEqual({ kind: 'tag', name: 'v1.0.0', hash: head });
    expect(graph.hasMore).toBe(false);
    expect(graph.uncommitted).toBe(0);
    expect(graph.branches).toEqual([]);
  });

  it('pages with hasMore', async () => {
    const graph = await shared.repo.loadGraph(
      { repo: shared.dir, limit: 2, branches: [] },
      options,
    );
    expect(graph.commits).toHaveLength(2);
    expect(graph.hasMore).toBe(true);
  });

  it('filters to selected branches', async () => {
    const graph = await shared.repo.loadGraph(
      { repo: shared.dir, limit: 100, branches: ['refs/heads/feature', '--output=/tmp/evil'] },
      options,
    );
    expect(graph.commits.map((c) => c.subject)).toEqual(['Add feature', 'Initial commit']);
    expect(graph.branches).toEqual(['refs/heads/feature']);
  });

  it('drops a branch filter that no longer exists', async () => {
    const graph = await shared.repo.loadGraph(
      { repo: shared.dir, limit: 100, branches: ['refs/heads/does-not-exist'] },
      options,
    );
    expect(graph.commits.length).toBeGreaterThan(0);
    expect(graph.branches).toEqual([]);
  });

  it('keeps the known names in a mixed branch filter', async () => {
    const graph = await shared.repo.loadGraph(
      { repo: shared.dir, limit: 100, branches: ['refs/heads/feature', 'refs/heads/nope'] },
      options,
    );
    expect(graph.branches).toEqual(['refs/heads/feature']);
    expect(graph.commits.map((c) => c.subject)).toEqual(['Add feature', 'Initial commit']);
  });

  it('describes a commit and its changed files', async () => {
    const hash = shared.git('rev-parse', 'HEAD~1');
    const details = await shared.repo.details(hash);

    expect(details.message).toBe('Update readme');
    expect(details.files).toEqual([{ status: 'M', path: 'readme.md', additions: 2, deletions: 0 }]);
  });

  it('diffs a root commit against the empty tree', async () => {
    const root = shared.git('rev-list', '--max-parents=0', 'HEAD');
    const details = await shared.repo.details(root);

    expect(details.baseRef).toBe('4b825dc642cb6eb9a060e54bf8d69288fbee4904');
    expect(details.files).toEqual([{ status: 'A', path: 'readme.md', additions: 1, deletions: 0 }]);
  });

  it('reports uncommitted changes including untracked files', async () => {
    await withFixture(async ({ dir, repo, git }) => {
      writeFileSync(join(dir, 'readme.md'), 'changed\n');
      writeFileSync(join(dir, 'new.txt'), 'hi\n');
      try {
        const graph = await repo.loadGraph({ repo: dir, limit: 10, branches: [] }, options);
        const details = await repo.details(UNCOMMITTED);

        expect(graph.uncommitted).toBe(2);
        expect(details.files.map((f) => `${f.status} ${f.path}`)).toEqual([
          'M readme.md',
          'A new.txt',
        ]);
      } finally {
        git('checkout', '--', 'readme.md');
        rmSync(join(dir, 'new.txt'));
      }
    });
  });

  it('includes an old HEAD when uncommitted changes are past the first page', async () => {
    await withFixture(async ({ dir, repo, git, commit }) => {
      const original = git('rev-parse', 'HEAD');
      git('switch', '-q', '-c', 'recent');
      try {
        for (let i = 0; i < 4; i++) commit(`recent-${i}.txt`, `${i}\n`, `Recent ${i}`);
        git('switch', '-q', '--detach', original);
        writeFileSync(join(dir, 'readme.md'), 'dirty\n');
        const graph = await repo.loadGraph({ repo: dir, limit: 2, branches: [] }, options);
        expect(graph.uncommitted).toBeGreaterThan(0);
        expect(graph.hasMore).toBe(true);
        expect(graph.commits.map((c) => c.hash)).toContain(original);
      } finally {
        git('checkout', '--', 'readme.md');
        git('switch', '-q', 'main');
        git('branch', '-q', '-D', 'recent');
      }
    });
  });

  it('reads file contents at a revision', async () => {
    expect(await shared.repo.show('HEAD~1', 'readme.md')).toBe('# Hello\n\nMore.\n');
    expect(await shared.repo.show('HEAD', 'missing.txt')).toBeUndefined();
  });

  it('validates ref names', async () => {
    await expect(shared.repo.isValidRefName('feature/login', 'branch')).resolves.toBe(true);
    await expect(shared.repo.isValidRefName('bad..name', 'branch')).resolves.toBe(false);
    await expect(shared.repo.isValidRefName('-oops', 'branch')).resolves.toBe(false);
  });

  it('creates, renames and deletes branches and tags', async () => {
    await withFixture(async ({ repo }) => {
      await repo.createBranch('topic', 'HEAD~1', false);
      await repo.renameBranch('topic', 'topic-2');
      await repo.createTag('light', 'HEAD~1');
      let names = (await repo.refs()).map((r) => `${r.kind}:${r.name}`);
      expect(names).toEqual(expect.arrayContaining(['head:topic-2', 'tag:light']));

      await repo.deleteBranch('topic-2', false);
      await repo.deleteTag('light');
      names = (await repo.refs()).map((r) => `${r.kind}:${r.name}`);
      expect(names).not.toContain('head:topic-2');
      expect(names).not.toContain('tag:light');
    });
  });

  it('merges a branch into the current one', async () => {
    await withFixture(async ({ repo, git, commit }) => {
      git('switch', '-q', '-c', 'topic');
      commit('topic.txt', 'topic\n', 'Topic work');
      git('switch', '-q', 'main');

      await expect(repo.merge('topic', 'ff-only')).resolves.toBe('merged');
      expect(git('rev-parse', 'HEAD')).toBe(git('rev-parse', 'topic'));
      await expect(repo.merge('topic', 'default')).resolves.toBe('up-to-date');
    });
  });

  it('records a merge commit with no-ff and refuses a diverged ff-only', async () => {
    await withFixture(async ({ repo, git, commit }) => {
      git('switch', '-q', '-c', 'topic');
      commit('topic.txt', 'topic\n', 'Topic work');
      git('switch', '-q', 'main');
      commit('main.txt', 'main\n', 'Main work');

      await expect(repo.merge('topic', 'ff-only')).rejects.toThrow(/fast-forward/i);
      await expect(repo.merge('topic', 'no-ff')).resolves.toBe('merged');
      expect(git('rev-list', '--parents', '-n1', 'HEAD').split(' ')).toHaveLength(3);
      expect(git('log', '-1', '--format=%s')).toBe("Merge branch 'topic'");
    });
  });

  it('leaves conflicts in progress and can abort them', async () => {
    await withFixture(async ({ repo, git, commit }) => {
      const before = git('rev-parse', 'HEAD');
      git('switch', '-q', '-c', 'topic');
      commit('readme.md', 'topic version\n', 'Topic readme');
      git('switch', '-q', 'main');
      commit('readme.md', 'main version\n', 'Main readme');
      const mainHead = git('rev-parse', 'HEAD');
      expect(mainHead).not.toBe(before);

      await expect(repo.merge('topic', 'default')).resolves.toBe('conflicts');
      await expect(repo.isMerging()).resolves.toBe(true);
      await expect(repo.merge('topic', 'default')).rejects.toThrow(/already in progress/);

      await repo.abortMerge();
      await expect(repo.isMerging()).resolves.toBe(false);
      expect(git('rev-parse', 'HEAD')).toBe(mainHead);
    });
  });
});

describe('Repository overviews (real git)', () => {
  it('summarises branches against the default branch', async () => {
    await withFixture(async ({ repo, git, commit }) => {
      git('switch', '-q', '-c', 'ahead', 'HEAD~1');
      commit('ahead.txt', 'x\n', 'Work on ahead');
      git('switch', '-q', 'main');
      try {
        const overview = await repo.branchOverview();
        const byName = new Map(overview.branches.map((b) => [b.name, b]));

        expect(overview.defaultBranch).toBe('main');
        expect(byName.get('main')).toMatchObject({ current: true, merged: false });
        expect(byName.get('feature')).toMatchObject({
          merged: true,
          base: { ahead: 0, behind: 2 },
        });
        expect(byName.get('ahead')).toMatchObject({
          merged: false,
          subject: 'Work on ahead',
          author: { name: 'Ada', email: 'ada@example.com' },
          base: { ahead: 1, behind: 2 }, // main has the merge and the feature commit
        });
        expect(overview.tags.map((t) => t.name)).toEqual(['v1.0.0']);
        expect(overview.tags[0]?.hash).toBe(git('rev-parse', 'v1.0.0^{}'));
      } finally {
        git('branch', '-q', '-D', 'ahead');
      }
    });
  });

  it('follows a file through renames', async () => {
    await withFixture(async ({ repo, git, commit }) => {
      commit('notes.md', 'one\n', 'Add notes');
      git('mv', 'notes.md', 'docs.md');
      git('commit', '-q', '-m', 'Rename notes');
      commit('docs.md', 'one\ntwo\n', 'Expand docs');

      const history = await repo.fileHistory('docs.md', 50);

      expect(history.entries.map((e) => `${e.status} ${e.path} ${e.subject}`)).toEqual([
        'M docs.md Expand docs',
        'R docs.md Rename notes',
        'A notes.md Add notes',
      ]);
      expect(history.entries[1]?.oldPath).toBe('notes.md');
      expect(history.hasMore).toBe(false);

      const paged = await repo.fileHistory('docs.md', 2);
      expect(paged.entries).toHaveLength(2);
      expect(paged.hasMore).toBe(true);
    });
  });
});
