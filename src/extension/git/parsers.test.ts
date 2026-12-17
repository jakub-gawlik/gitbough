import { describe, expect, it } from 'vitest';
import {
  countStatusEntries,
  parseBranchSummaries,
  parseDiff,
  parseFileHistory,
  parseLog,
  parseRefs,
  parseRenamePath,
  parseStatus,
  parseTrack,
} from './parsers.ts';

const RS = '\x1e';
const US = '\x1f';

describe('parseLog', () => {
  it('parses commits, parents and subjects', () => {
    const output = [
      `${RS}bbb${US}aaa ccc${US}Ada Lovelace${US}ada@example.com${US}1700000000${US}Merge branch 'x'\n`,
      `${RS}aaa${US}${US}Alan Turing${US}alan@example.com${US}1690000000${US}Initial commit\n`,
    ].join('');

    expect(parseLog(output)).toEqual([
      {
        hash: 'bbb',
        parents: ['aaa', 'ccc'],
        author: { name: 'Ada Lovelace', email: 'ada@example.com' },
        authorDate: 1700000000,
        subject: "Merge branch 'x'",
      },
      {
        hash: 'aaa',
        parents: [],
        author: { name: 'Alan Turing', email: 'alan@example.com' },
        authorDate: 1690000000,
        subject: 'Initial commit',
      },
    ]);
  });

  it('returns nothing for an empty repository', () => {
    expect(parseLog('')).toEqual([]);
  });
});

describe('parseRefs', () => {
  it('classifies branches, remotes and tags and peels annotated tags', () => {
    const lines = [
      ['111', '', 'refs/heads/main', 'origin/main'],
      ['222', '', 'refs/heads/feature/login', ''],
      ['111', '', 'refs/remotes/origin/main', ''],
      ['111', '', 'refs/remotes/origin/HEAD', ''],
      ['tagobj', '333', 'refs/tags/v1.0.0', ''],
      ['444', '', 'refs/tags/light', ''],
    ];
    const output = `${lines.map((l) => l.join('\0')).join('\n')}\n`;

    expect(parseRefs(output)).toEqual([
      { kind: 'head', name: 'main', hash: '111', upstream: 'origin/main' },
      { kind: 'head', name: 'feature/login', hash: '222' },
      { kind: 'remote', name: 'origin/main', hash: '111', remote: 'origin' },
      { kind: 'tag', name: 'v1.0.0', hash: '333' },
      { kind: 'tag', name: 'light', hash: '444' },
    ]);
  });
});

describe('parseBranchSummaries', () => {
  it('peels annotated tags to the commit and keeps branch hashes', () => {
    const tag = [
      'refs/tags/v1.0.0',
      'tagobj',
      '333',
      '',
      '',
      '1700000000',
      'Ada',
      '<ada@example.com>',
      '',
      'First release',
    ].join('\0');
    const branch = [
      'refs/heads/main',
      'abc',
      '',
      'origin/main',
      'ahead 1',
      '1700000001',
      'Ada',
      '<ada@example.com>',
      '*',
      'Tip',
    ].join('\0');

    const { tags, branches } = parseBranchSummaries(`${tag}\n${branch}\n`);

    expect(tags).toEqual([
      { name: 'v1.0.0', hash: '333', date: 1700000000, subject: 'First release' },
    ]);
    expect(branches[0]).toMatchObject({
      name: 'main',
      hash: 'abc',
      current: true,
      upstream: 'origin/main',
    });
  });
});

describe('parseDiff', () => {
  it('merges name-status and numstat output, including renames and binaries', () => {
    const nameStatus = [
      'M',
      'src/a.ts',
      'A',
      'b.png',
      'R087',
      'old.ts',
      'new.ts',
      'D',
      'gone.md',
      '',
    ].join('\0');
    const numstat = [
      '3\t1\tsrc/a.ts',
      '-\t-\tb.png',
      '2\t2\t',
      'old.ts',
      'new.ts',
      '0\t9\tgone.md',
      '',
    ].join('\0');

    expect(parseDiff(nameStatus, numstat)).toEqual([
      { status: 'M', path: 'src/a.ts', additions: 3, deletions: 1 },
      { status: 'A', path: 'b.png' },
      { status: 'R', path: 'new.ts', oldPath: 'old.ts', additions: 2, deletions: 2 },
      { status: 'D', path: 'gone.md', additions: 0, deletions: 9 },
    ]);
  });
});

describe('countStatusEntries', () => {
  it('counts each changed path once, skipping rename sources', () => {
    const output = [' M a.ts', 'R  new.ts', 'old.ts', '?? notes.txt', ''].join('\0');
    expect(countStatusEntries(output)).toBe(3);
  });
});

describe('parseTrack', () => {
  it.each([
    ['ahead 2, behind 1', { sync: { ahead: 2, behind: 1 }, gone: false }],
    ['behind 3', { sync: { ahead: 0, behind: 3 }, gone: false }],
    ['', { sync: { ahead: 0, behind: 0 }, gone: false }],
    ['gone', { gone: true }],
  ])('%s', (input, expected) => expect(parseTrack(input)).toEqual(expected));
});

describe('parseRenamePath', () => {
  it.each([
    ['src/a.ts', { path: 'src/a.ts' }],
    ['old.ts => new.ts', { path: 'new.ts', oldPath: 'old.ts' }],
    ['src/{old => new}/a.ts', { path: 'src/new/a.ts', oldPath: 'src/old/a.ts' }],
    ['src/{ => lib}/a.ts', { path: 'src/lib/a.ts', oldPath: 'src/a.ts' }],
  ])('%s', (input, expected) => expect(parseRenamePath(input)).toEqual(expected));
});

describe('parseFileHistory', () => {
  it('reads entries, stats and renames, marking the first commit as added', () => {
    const output = [
      `${RS}c3${US}c2${US}Ada${US}ada@x${US}300${US}Tweak\n\n2\t1\tsrc/new.ts\n`,
      `${RS}c2${US}c1${US}Ada${US}ada@x${US}200${US}Move file\n\n0\t0\t{lib => src}/new.ts\n`,
      `${RS}c1${US}${US}Ada${US}ada@x${US}100${US}Create\n\n10\t0\tlib/new.ts\n`,
    ].join('');

    expect(parseFileHistory(output, true)).toEqual([
      expect.objectContaining({
        hash: 'c3',
        status: 'M',
        path: 'src/new.ts',
        additions: 2,
        deletions: 1,
      }),
      expect.objectContaining({
        hash: 'c2',
        status: 'R',
        path: 'src/new.ts',
        oldPath: 'lib/new.ts',
      }),
      expect.objectContaining({ hash: 'c1', status: 'A', path: 'lib/new.ts', additions: 10 }),
    ]);
  });
});

describe('parseStatus', () => {
  it('splits staged and unstaged changes', () => {
    const output = [
      'M  staged.ts',
      ' M edited.ts',
      'MM both.ts',
      'R  new.ts',
      'old.ts',
      'A  added.ts',
      ' D gone.ts',
      '?? notes.txt',
      '',
    ].join('\0');

    expect(parseStatus(output)).toEqual({
      staged: [
        { path: 'staged.ts', status: 'M' },
        { path: 'both.ts', status: 'M' },
        { path: 'new.ts', oldPath: 'old.ts', status: 'R' },
        { path: 'added.ts', status: 'A' },
      ],
      unstaged: [
        { path: 'edited.ts', status: 'M' },
        { path: 'both.ts', status: 'M' },
        { path: 'gone.ts', status: 'D' },
        { path: 'notes.txt', status: '?' },
      ],
    });
  });

  it('reports merge conflicts once, as unstaged', () => {
    const output = ['UU merge.ts', 'AA both-added.ts', ''].join('\0');
    expect(parseStatus(output)).toEqual({
      staged: [],
      unstaged: [
        { path: 'merge.ts', status: 'U' },
        { path: 'both-added.ts', status: 'U' },
      ],
    });
  });

  it('keeps paths with spaces intact', () => {
    expect(parseStatus(' M src/my file.ts\0').unstaged).toEqual([
      { path: 'src/my file.ts', status: 'M' },
    ]);
  });
});
