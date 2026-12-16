import { describe, expect, it } from 'vitest';
import { groupByPeriod, periodOf } from './periods.ts';

// Wednesday 16 December 2026, 15:00 local time.
const now = new Date(2026, 11, 16, 15, 0).getTime();
const at = (...args: [number, number, number, number?]): number =>
  new Date(args[0], args[1], args[2], args[3] ?? 12).getTime() / 1000;

describe('periodOf', () => {
  it.each([
    [at(2026, 11, 16, 9), 'Today'],
    [at(2026, 11, 15), 'Yesterday'],
    [at(2026, 11, 14), 'This week'],
    [at(2026, 11, 9), 'Last week'],
    [at(2026, 11, 2), 'Earlier this month'],
    [at(2026, 10, 20), 'November 2026'],
    [at(2024, 5, 1), '2024'],
  ])('%i → %s', (date, label) => expect(periodOf(date, now, 'en-US')).toBe(label));
});

describe('groupByPeriod', () => {
  it('groups consecutive items', () => {
    const dates = [at(2026, 11, 16), at(2026, 11, 16, 8), at(2026, 11, 15)];
    const groups = groupByPeriod(dates, (d) => d, now);
    expect(groups.map((g) => [g.label, g.items.length])).toEqual([
      ['Today', 2],
      ['Yesterday', 1],
    ]);
  });
});
