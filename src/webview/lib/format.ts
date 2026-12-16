/** Formatting helpers. Pure functions — unit tested in format.test.ts. */

const UNITS: readonly [Intl.RelativeTimeFormatUnit, number][] = [
  ['year', 365 * 24 * 3600],
  ['month', 30 * 24 * 3600],
  ['week', 7 * 24 * 3600],
  ['day', 24 * 3600],
  ['hour', 3600],
  ['minute', 60],
];

const relativeFormats = new Map<string | undefined, Intl.RelativeTimeFormat>();

/** "3 hours ago", "yesterday", "just now". `date` is in epoch seconds. */
export function formatRelative(date: number, now = Date.now() / 1000, locale?: string): string {
  let relative = relativeFormats.get(locale);
  if (!relative) {
    relative = new Intl.RelativeTimeFormat(locale, { numeric: 'auto' });
    relativeFormats.set(locale, relative);
  }
  const delta = date - now;
  const abs = Math.abs(delta);
  if (abs < 45) return 'just now';
  for (const [unit, seconds] of UNITS) {
    if (abs >= seconds) return relative.format(Math.round(delta / seconds), unit);
  }
  return relative.format(Math.round(delta / 60), 'minute');
}

const absolute = new Intl.DateTimeFormat(undefined, { dateStyle: 'medium', timeStyle: 'short' });
const full = new Intl.DateTimeFormat(undefined, { dateStyle: 'full', timeStyle: 'long' });

export function formatAbsolute(date: number): string {
  return absolute.format(date * 1000);
}

export function formatFull(date: number): string {
  return full.format(date * 1000);
}

/** Up to two initials: "Ada Lovelace" → "AL", "octocat" → "O". */
export function initials(name: string): string {
  const words = name
    .trim()
    .split(/[\s._-]+/)
    .filter(Boolean);
  const first = words[0]?.[0] ?? '?';
  const last = words.length > 1 ? (words.at(-1)?.[0] ?? '') : '';
  return (first + last).toUpperCase();
}

/** Stable small integer for a string, e.g. to pick an avatar colour. */
export function hashIndex(text: string, modulo: number): number {
  let hash = 0;
  for (let i = 0; i < text.length; i++) hash = (Math.imul(31, hash) + text.charCodeAt(i)) | 0;
  return Math.abs(hash) % modulo;
}

/** Splits a repository path into directory and file name. */
export function splitPath(path: string): { dir: string; name: string } {
  const slash = path.lastIndexOf('/');
  return slash === -1
    ? { dir: '', name: path }
    : { dir: path.slice(0, slash), name: path.slice(slash + 1) };
}

export function plural(count: number, word: string): string {
  return `${count.toLocaleString()} ${word}${count === 1 ? '' : 's'}`;
}
