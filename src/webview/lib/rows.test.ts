import { describe, expect, it } from 'vitest';
import { type Commit, type GraphData, UNCOMMITTED } from '../../shared/model.ts';
import { buildRows, searchRows } from './rows.ts';

const commit = (hash: string, subject: string, ...parents: string[]): Commit => ({
  hash,
  parents,
  subject,
  author: { name: 'Ada Lovelace', email: 'ada@example.com' },
  authorDate: 0,
});

const base: GraphData = {
  repo: '/r',
  commits: [commit('c3', 'Fix login', 'c2'), commit('c2', 'Add login', 'c1'), commit('c1', 'Init')],
  refs: [
    { kind: 'head', name: 'main', hash: 'c3', upstream: 'origin/main' },
    { kind: 'remote', name: 'origin/main', hash: 'c3', remote: 'origin' },
    { kind: 'remote', name: 'origin/dev', hash: 'c2', remote: 'origin' },
    { kind: 'tag', name: 'v1.0.0', hash: 'c1' },
  ],
  head: { hash: 'c3', branch: 'main' },
  uncommitted: 0,
  hasMore: false,
  branches: [],
};

describe('buildRows', () => {
  it('folds a synced remote branch into its local badge', () => {
    const { rows } = buildRows(base, 8);

    expect(rows[0]?.badges).toEqual([
      expect.objectContaining({
        kind: 'branch',
        name: 'main',
        current: true,
        syncedRemotes: ['origin/main'],
      }),
    ]);
    expect(rows[1]?.badges.map((b) => `${b.kind}:${b.name}`)).toEqual(['remote:origin/dev']);
    expect(rows[2]?.badges.map((b) => `${b.kind}:${b.name}`)).toEqual(['tag:v1.0.0']);
    expect(rows[0]?.isHead).toBe(true);
  });

  it('adds an uncommitted row above HEAD with a dashed link', () => {
    const { rows } = buildRows({ ...base, uncommitted: 3 }, 8);

    expect(rows[0]?.commit.hash).toBe(UNCOMMITTED);
    expect(rows[0]?.isUncommitted).toBe(true);
    expect(rows[1]?.dashedLane).toBe(rows[0]?.layout.lane);
    expect(rows[2]?.dashedLane).toBeUndefined();
  });

  it('shows a HEAD badge when detached', () => {
    const { rows } = buildRows({ ...base, head: { hash: 'c2' } }, 8);
    expect(rows[1]?.badges[0]).toMatchObject({ kind: 'head', name: 'HEAD', current: true });
  });
});

describe('searchRows', () => {
  const { rows } = buildRows(base, 8);

  it('matches subjects, refs and hash prefixes case-insensitively', () => {
    expect(searchRows(rows, 'LOGIN')).toEqual([0, 1]);
    expect(searchRows(rows, 'v1.0')).toEqual([2]);
    expect(searchRows(rows, 'c2')).toEqual([1]);
    expect(searchRows(rows, '   ')).toEqual([]);
  });
});
