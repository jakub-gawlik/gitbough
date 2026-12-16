/**
 * Turns the host's GraphData into what the list renders: layout plus ref
 * badges per row. Pure, so it is easy to test and cheap to memoise.
 */
import { type GraphRow, layoutGraph } from '../../shared/graph/layout.ts';
import { type Commit, type GraphData, type Ref, UNCOMMITTED } from '../../shared/model.ts';

export type BadgeKind = 'branch' | 'remote' | 'tag' | 'head';

export interface Badge {
  readonly kind: BadgeKind;
  readonly name: string;
  /** The checked-out branch (or detached HEAD). */
  readonly current: boolean;
  /** Remote branches pointing at the same commit as this local branch. */
  readonly syncedRemotes: readonly string[];
  readonly upstream?: string;
  readonly ref?: Ref;
}

export interface RowModel {
  readonly commit: Commit;
  readonly layout: GraphRow;
  readonly badges: readonly Badge[];
  readonly isHead: boolean;
  readonly isUncommitted: boolean;
  /** Lane whose lines in this row are drawn dashed (the uncommitted → HEAD link). */
  readonly dashedLane?: number;
}

export interface Rows {
  readonly rows: readonly RowModel[];
  readonly lanes: number;
}

export function buildRows(graph: GraphData, paletteSize: number): Rows {
  const headLoaded =
    graph.head.hash !== undefined && graph.commits.some((c) => c.hash === graph.head.hash);
  const showUncommitted = graph.uncommitted > 0 && headLoaded && graph.head.hash !== undefined;

  const commits: Commit[] = showUncommitted
    ? [
        {
          hash: UNCOMMITTED,
          parents: [graph.head.hash ?? ''],
          author: { name: '', email: '' },
          authorDate: Date.now() / 1000,
          subject: 'Uncommitted changes',
        },
        ...graph.commits,
      ]
    : [...graph.commits];

  const layout = layoutGraph(commits, paletteSize);
  const badgesByHash = groupBadges(graph);

  let dashedLane: number | undefined = showUncommitted ? layout.rows[0]?.lane : undefined;
  const rows = commits.map((commit, i): RowModel => {
    const row = layout.rows[i] as GraphRow;
    const isHead = commit.hash === graph.head.hash;
    const model: RowModel = {
      commit,
      layout: row,
      badges: badgesByHash.get(commit.hash) ?? [],
      isHead,
      isUncommitted: commit.hash === UNCOMMITTED,
      ...(i > 0 && dashedLane !== undefined && { dashedLane }),
    };
    if (isHead) dashedLane = undefined;
    return model;
  });

  return { rows, lanes: layout.width };
}

function groupBadges(graph: GraphData): Map<string, Badge[]> {
  const byHash = new Map<string, Badge[]>();
  const add = (hash: string, badge: Badge): void => {
    const list = byHash.get(hash);
    if (list) list.push(badge);
    else byHash.set(hash, [badge]);
  };

  const remotes = graph.refs.filter((r) => r.kind === 'remote');
  const absorbed = new Set<string>();

  for (const ref of graph.refs) {
    if (ref.kind !== 'head') continue;
    // A remote branch at the same commit as its local counterpart is shown
    // as a small cloud on the local badge instead of a second badge.
    const synced = remotes.filter(
      (r) =>
        r.hash === ref.hash &&
        (r.name === ref.upstream || r.name.slice(r.name.indexOf('/') + 1) === ref.name),
    );
    for (const r of synced) absorbed.add(r.name);
    add(ref.hash, {
      kind: 'branch',
      name: ref.name,
      current: ref.name === graph.head.branch,
      syncedRemotes: synced.map((r) => r.name),
      ...(ref.upstream !== undefined && { upstream: ref.upstream }),
      ref,
    });
  }

  for (const ref of remotes) {
    if (absorbed.has(ref.name)) continue;
    add(ref.hash, { kind: 'remote', name: ref.name, current: false, syncedRemotes: [], ref });
  }

  for (const ref of graph.refs) {
    if (ref.kind === 'tag')
      add(ref.hash, { kind: 'tag', name: ref.name, current: false, syncedRemotes: [], ref });
  }

  if (graph.head.hash && !graph.head.branch) {
    add(graph.head.hash, { kind: 'head', name: 'HEAD', current: true, syncedRemotes: [] });
  }

  const order: Record<BadgeKind, number> = { head: 0, branch: 1, remote: 2, tag: 3 };
  for (const list of byHash.values()) {
    list.sort((a, b) => Number(b.current) - Number(a.current) || order[a.kind] - order[b.kind]);
  }
  return byHash;
}

/** Indices of rows matching a search query (subject, author, hash prefix or ref name). */
export function searchRows(rows: readonly RowModel[], query: string): number[] {
  const q = query.trim().toLowerCase();
  if (!q) return [];
  const matches: number[] = [];
  rows.forEach((row, i) => {
    const { commit } = row;
    if (
      commit.subject.toLowerCase().includes(q) ||
      commit.author.name.toLowerCase().includes(q) ||
      commit.author.email.toLowerCase().includes(q) ||
      (!row.isUncommitted && commit.hash.startsWith(q)) ||
      row.badges.some((b) => b.name.toLowerCase().includes(q))
    ) {
      matches.push(i);
    }
  });
  return matches;
}
