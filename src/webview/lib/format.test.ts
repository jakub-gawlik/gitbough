import { describe, expect, it } from 'vitest';
import { formatRelative, hashIndex, initials, splitPath } from './format.ts';

describe('formatRelative', () => {
  const now = 1_800_000_000;

  it.each([
    [now - 10, 'just now'],
    [now - 5 * 60, '5 minutes ago'],
    [now - 3 * 3600, '3 hours ago'],
    [now - 24 * 3600, 'yesterday'],
    [now - 14 * 24 * 3600, '2 weeks ago'],
    [now - 400 * 24 * 3600, 'last year'],
  ])('formats %i', (date, expected) => {
    expect(formatRelative(date, now, 'en')).toBe(expected);
  });
});

describe('initials', () => {
  it.each([
    ['Ada Lovelace', 'AL'],
    ['octocat', 'O'],
    ['grace.brewster.hopper', 'GH'],
    ['', '?'],
  ])('%s → %s', (name, expected) => expect(initials(name)).toBe(expected));
});

describe('hashIndex', () => {
  it('is stable and in range', () => {
    expect(hashIndex('ada@example.com', 8)).toBe(hashIndex('ada@example.com', 8));
    expect(hashIndex('x', 8)).toBeGreaterThanOrEqual(0);
    expect(hashIndex('x', 8)).toBeLessThan(8);
  });
});

describe('splitPath', () => {
  it('splits directory and name', () => {
    expect(splitPath('src/app/main.ts')).toEqual({ dir: 'src/app', name: 'main.ts' });
    expect(splitPath('README.md')).toEqual({ dir: '', name: 'README.md' });
  });
});
