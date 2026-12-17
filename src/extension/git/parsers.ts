/**
 * Pure parsers for Git's machine-readable output. Kept free of I/O so they
 * can be unit-tested against captured output.
 */
import type {
  BranchSummary,
  Commit,
  Divergence,
  FileChange,
  FileHistoryEntry,
  FileStatus,
  Ref,
  TagSummary,
  WorkingChange,
  WorkingChanges,
} from '../../shared/model.ts';

const RS = '\x1e'; // record separator
const US = '\x1f'; // unit separator
const NUL = '\0';

/** `git log` format matching {@link parseLog}. */
export const LOG_FORMAT = `${RS}%H${US}%P${US}%an${US}%ae${US}%at${US}%s`;

export function parseLog(output: string): Commit[] {
  const commits: Commit[] = [];
  for (const record of output.split(RS)) {
    if (!record.trim()) continue;
    const [hash, parents, name, email, date, ...subject] = record.replace(/\n$/, '').split(US);
    if (!hash || date === undefined) continue;
    commits.push({
      hash,
      parents: parents ? parents.split(' ') : [],
      author: { name: name ?? '', email: email ?? '' },
      authorDate: Number(date),
      subject: subject.join(US),
    });
  }
  return commits;
}

/** `git for-each-ref` format matching {@link parseRefs}. */
export const REF_FORMAT = '%(objectname)%00%(*objectname)%00%(refname)%00%(upstream:short)';

export function parseRefs(output: string): Ref[] {
  const refs: Ref[] = [];
  for (const line of output.split('\n')) {
    if (!line) continue;
    const [object = '', peeled = '', refname = '', upstream = ''] = line.split(NUL);
    // Annotated tags point at a tag object; `peeled` is the commit behind it.
    const hash = peeled || object;

    if (refname.startsWith('refs/heads/')) {
      const name = refname.slice('refs/heads/'.length);
      refs.push(upstream ? { kind: 'head', name, hash, upstream } : { kind: 'head', name, hash });
    } else if (refname.startsWith('refs/remotes/')) {
      const name = refname.slice('refs/remotes/'.length);
      const slash = name.indexOf('/');
      // `refs/remotes/origin/HEAD` is a symbolic pointer. A name with no slash is not a branch.
      if (slash <= 0 || name.endsWith('/HEAD')) continue;
      const remote = name.slice(0, slash);
      refs.push({ kind: 'remote', name, hash, remote });
    } else if (refname.startsWith('refs/tags/')) {
      refs.push({ kind: 'tag', name: refname.slice('refs/tags/'.length), hash });
    }
  }
  return refs;
}

/**
 * Parses `git diff --name-status -z` and `git diff --numstat -z` (run with
 * the same arguments) into one list of file changes.
 */
export function parseDiff(nameStatus: string, numstat: string): FileChange[] {
  const stats = parseNumstat(numstat);
  const files: FileChange[] = [];
  const tokens = nameStatus.split(NUL);

  for (let i = 0; i < tokens.length; ) {
    const code = tokens[i++];
    if (!code) continue;
    const status = code[0] as FileStatus;
    const hasOldPath = status === 'R' || status === 'C';
    const oldPath = hasOldPath ? tokens[i++] : undefined;
    const path = tokens[i++];
    if (path === undefined) break;

    const stat = stats.get(path);
    files.push({
      status: 'AMDRCT'.includes(status) ? status : 'M',
      path,
      ...(oldPath !== undefined && { oldPath }),
      ...(stat && { additions: stat.additions, deletions: stat.deletions }),
    });
  }
  return files;
}

function parseNumstat(output: string): Map<string, { additions: number; deletions: number }> {
  const stats = new Map<string, { additions: number; deletions: number }>();
  const tokens = output.split(NUL);

  for (let i = 0; i < tokens.length; ) {
    const entry = tokens[i++];
    if (!entry) continue;
    const [added = '', deleted = '', path = ''] = entry.split('\t');
    let target = path;
    if (!target) {
      // Renames leave the path empty and list the old and new paths as the
      // next two tokens; we key stats by the new path.
      i++;
      target = tokens[i++] ?? '';
    }
    if (!target || added === '-') continue; // binary files have no line counts
    stats.set(target, { additions: Number(added), deletions: Number(deleted) });
  }
  return stats;
}

/** Counts the paths listed by `git status --porcelain=v1 -z`. */
export function countStatusEntries(output: string): number {
  let count = 0;
  const tokens = output.split(NUL);
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry) continue;
    count++;
    // Renames and copies are followed by their original path.
    if (entry[0] === 'R' || entry[0] === 'C') i++;
  }
  return count;
}

/** Index/worktree pairs `git status` uses for unmerged paths. */
const CONFLICTS = new Set(['DD', 'AU', 'UD', 'UA', 'DU', 'AA', 'UU']);

/**
 * Parses `git status --porcelain=v1 -z` into staged and unstaged changes.
 * Each entry is `XY path`, where X is the index status and Y the worktree
 * status; renames and copies are followed by their original path.
 */
export function parseStatus(output: string): WorkingChanges {
  const staged: WorkingChange[] = [];
  const unstaged: WorkingChange[] = [];
  const tokens = output.split(NUL);
  for (let i = 0; i < tokens.length; i++) {
    const entry = tokens[i];
    if (!entry || entry.length < 4) continue;
    const x = entry[0] ?? ' ';
    const y = entry[1] ?? ' ';
    const path = entry.slice(3);
    const oldPath = 'RC'.includes(x) || 'RC'.includes(y) ? tokens[++i] : undefined;

    if (x === '?') {
      unstaged.push({ path, status: '?' });
      continue;
    }
    if (x === '!') continue;
    if (CONFLICTS.has(x + y)) {
      unstaged.push({ path, status: 'U' });
      continue;
    }
    if (isFileStatus(x)) staged.push({ path, status: x, ...(oldPath && { oldPath }) });
    // Worktree renames only appear for intent-to-add files; show them as edits.
    if (isFileStatus(y)) unstaged.push({ path, status: y === 'R' || y === 'C' ? 'A' : y });
  }
  return { staged, unstaged };
}

function isFileStatus(code: string): code is FileStatus {
  return (
    code === 'A' || code === 'M' || code === 'D' || code === 'R' || code === 'C' || code === 'T'
  );
}

/** Parses `git ls-files -z` output. */
export function parsePathList(output: string): string[] {
  return output.split(NUL).filter(Boolean);
}

// ── Branches overview ─────────────────────────────────────────────────────

/** `git for-each-ref` format matching {@link parseBranchSummaries}. */
export const BRANCH_FORMAT = [
  '%(refname)',
  '%(objectname)',
  '%(*objectname)',
  '%(upstream:short)',
  '%(upstream:track,nobracket)',
  '%(creatordate:unix)',
  '%(authorname)',
  '%(authoremail)',
  '%(HEAD)',
  '%(contents:subject)',
].join('%00');

/** Parses `[ahead 2, behind 1]`-style tracking info (without brackets). */
export function parseTrack(track: string): { sync?: Divergence; gone: boolean } {
  if (track.trim() === 'gone') return { gone: true };
  const ahead = Number(/ahead (\d+)/.exec(track)?.[1] ?? 0);
  const behind = Number(/behind (\d+)/.exec(track)?.[1] ?? 0);
  return { sync: { ahead, behind }, gone: false };
}

/** Parses branches (refs/heads, refs/remotes) and tags from one for-each-ref call. */
export function parseBranchSummaries(output: string): {
  branches: Omit<BranchSummary, 'base' | 'merged'>[];
  tags: TagSummary[];
} {
  const branches: Omit<BranchSummary, 'base' | 'merged'>[] = [];
  const tags: TagSummary[] = [];

  for (const line of output.split('\n')) {
    if (!line) continue;
    const [
      refname = '',
      object = '',
      peeled = '',
      upstream = '',
      track = '',
      date = '0',
      name = '',
      email = '',
      head = '',
      ...rest
    ] = line.split(NUL);
    // Annotated tags point at a tag object; `peeled` is the commit behind it.
    const hash = peeled || object;
    const subject = rest.join(NUL);
    const author = { name, email: email.replace(/^<|>$/g, '') };

    if (refname.startsWith('refs/tags/')) {
      tags.push({ name: refname.slice('refs/tags/'.length), hash, date: Number(date), subject });
    } else if (refname.startsWith('refs/heads/')) {
      const { sync, gone } = parseTrack(track);
      branches.push({
        kind: 'head',
        name: refname.slice('refs/heads/'.length),
        hash,
        current: head === '*',
        subject,
        author,
        date: Number(date),
        ...(upstream && { upstream }),
        ...(upstream && gone && { upstreamGone: true }),
        ...(upstream && sync && !gone && { sync }),
      });
    } else if (
      refname.startsWith('refs/remotes/') &&
      !refname.endsWith('/HEAD') &&
      refname.slice('refs/remotes/'.length).includes('/')
    ) {
      branches.push({
        kind: 'remote',
        name: refname.slice('refs/remotes/'.length),
        hash,
        current: false,
        subject,
        author,
        date: Number(date),
      });
    }
  }
  return { branches, tags };
}

// ── File history ──────────────────────────────────────────────────────────

/**
 * Expands Git's rename notation in numstat output:
 * `src/{old => new}/a.ts` or `old.ts => new.ts`.
 */
export function parseRenamePath(raw: string): { path: string; oldPath?: string } {
  const braces = /^(.*)\{(.*) => (.*)\}(.*)$/.exec(raw);
  if (braces) {
    const [, prefix = '', from = '', to = '', suffix = ''] = braces;
    const clean = (p: string): string => p.replace(/\/{2,}/g, '/');
    return { path: clean(prefix + to + suffix), oldPath: clean(prefix + from + suffix) };
  }
  const arrow = raw.indexOf(' => ');
  if (arrow !== -1) return { path: raw.slice(arrow + 4), oldPath: raw.slice(0, arrow) };
  return { path: raw };
}

/**
 * Parses `git log --follow --numstat --format=LOG_FORMAT -- <path>`.
 * `complete` says whether the oldest entry is the file's first commit.
 */
export function parseFileHistory(output: string, complete: boolean): FileHistoryEntry[] {
  const entries: FileHistoryEntry[] = [];
  for (const record of output.split(RS)) {
    if (!record.trim()) continue;
    const [header = '', ...lines] = record.split('\n');
    const [hash, parents, name, email, date, ...subject] = header.split(US);
    if (!hash || date === undefined) continue;

    const stat = lines.find((l) => l.includes('\t'));
    const [added = '-', deleted = '-', rawPath = ''] = stat?.split('\t') ?? [];
    const { path, oldPath } = parseRenamePath(rawPath);
    entries.push({
      hash,
      parents: parents ? parents.split(' ') : [],
      author: { name: name ?? '', email: email ?? '' },
      authorDate: Number(date),
      subject: subject.join(US),
      path,
      status: oldPath ? 'R' : 'M',
      ...(oldPath !== undefined && { oldPath }),
      ...(added !== '-' && { additions: Number(added), deletions: Number(deleted) }),
    });
  }

  const first = entries.at(-1);
  if (complete && first && first.status === 'M') {
    entries[entries.length - 1] = { ...first, status: 'A' };
  }
  return entries;
}
