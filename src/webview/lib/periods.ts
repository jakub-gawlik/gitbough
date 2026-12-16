/**
 * Groups dates into human periods for timelines: "Today", "Yesterday",
 * "This week", "Last week", "Earlier this month", "November 2026", "2024".
 */

const DAY = 24 * 3600 * 1000;

function startOfDay(ms: number): number {
  const d = new Date(ms);
  d.setHours(0, 0, 0, 0);
  return d.getTime();
}

/** Monday-based start of the week containing `ms`. */
function startOfWeek(ms: number): number {
  const day = startOfDay(ms);
  const weekday = (new Date(day).getDay() + 6) % 7;
  return day - weekday * DAY;
}

export function periodOf(date: number, now = Date.now(), locale?: string): string {
  const ms = date * 1000;
  const today = startOfDay(now);
  if (ms >= today) return 'Today';
  if (ms >= today - DAY) return 'Yesterday';
  const week = startOfWeek(now);
  if (ms >= week) return 'This week';
  if (ms >= week - 7 * DAY) return 'Last week';

  const current = new Date(now);
  const then = new Date(ms);
  if (then.getFullYear() === current.getFullYear() && then.getMonth() === current.getMonth()) {
    return 'Earlier this month';
  }
  if (now - ms < 365 * DAY) {
    return then.toLocaleDateString(locale, { month: 'long', year: 'numeric' });
  }
  return String(then.getFullYear());
}

/** Splits items (newest first) into consecutive runs that share a period. */
export function groupByPeriod<T>(
  items: readonly T[],
  dateOf: (item: T) => number,
  now = Date.now(),
): { label: string; items: T[] }[] {
  const groups: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = periodOf(dateOf(item), now);
    const last = groups.at(-1);
    if (last?.label === label) last.items.push(item);
    else groups.push({ label, items: [item] });
  }
  return groups;
}
