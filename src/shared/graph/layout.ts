/**
 * Lane layout for a commit graph.
 *
 * Input: commits in display order (every child before its parents, as
 * `git log --date-order` produces). Output: one `GraphRow` per commit that
 * fully describes what to draw in that row, so rows can be rendered
 * independently — which is what makes a virtualised list possible.
 *
 * Each row is split at its vertical midpoint, where the commit's node sits:
 *   - `through`  lines pass the row untouched (other branches),
 *   - `incoming` lines run from the row's top edge into the node,
 *   - `outgoing` lines run from the node to the row's bottom edge.
 *
 * Lanes are never compacted, so passing lines are always straight; a freed
 * lane is reused by the next branch that needs one.
 */

export interface LayoutInput {
  readonly hash: string;
  readonly parents: readonly string[];
}

/** A line segment between two lanes, within one half of a row. */
export interface Segment {
  readonly from: number;
  readonly to: number;
  /** Index into the colour palette. */
  readonly color: number;
}

export interface GraphRow {
  /** Lane of this row's node. */
  readonly lane: number;
  readonly color: number;
  /** Lines from the top edge (at `from`) to the node (at `to`). */
  readonly incoming: readonly Segment[];
  /** Lines from the node (at `from`) to the bottom edge (at `to`). */
  readonly outgoing: readonly Segment[];
  /** Lines crossing the full row in a single lane. */
  readonly through: readonly { readonly lane: number; readonly color: number }[];
  /** Number of lanes this row needs to be drawn. */
  readonly width: number;
}

export interface GraphLayout {
  readonly rows: readonly GraphRow[];
  /** Widest row, in lanes. */
  readonly width: number;
}

export function layoutGraph(commits: readonly LayoutInput[], paletteSize = 8): GraphLayout {
  /** Hash each lane is waiting for, or null when the lane is free. */
  const lanes: (string | null)[] = [];
  const laneColors: number[] = [];
  let nextColor = 0;
  let maxWidth = 0;

  const claim = (index: number, hash: string): void => {
    lanes[index] = hash;
    laneColors[index] = nextColor;
    nextColor = (nextColor + 1) % paletteSize;
  };

  /** First free lane at or after `start`, growing the lane list if needed. */
  const freeLane = (start = 0): number => {
    for (let i = start; i < lanes.length; i++) if (lanes[i] === null) return i;
    lanes.push(null);
    return lanes.length - 1;
  };

  const rows = commits.map((commit): GraphRow => {
    const widthBefore = lanes.length;

    // Every lane waiting for this commit converges into its node; the
    // leftmost one becomes the node's lane.
    const waiting: number[] = [];
    lanes.forEach((hash, i) => {
      if (hash === commit.hash) waiting.push(i);
    });

    let lane = waiting[0];
    if (lane === undefined) {
      // Nothing points here yet: a branch tip. Start a new lane for it.
      lane = freeLane();
      claim(lane, commit.hash);
    }
    const color = laneColors[lane] ?? 0;

    const incoming = waiting.map((from) => ({ from, to: lane, color: laneColors[from] ?? 0 }));

    const through: { lane: number; color: number }[] = [];
    lanes.forEach((hash, i) => {
      if (hash !== null && hash !== commit.hash)
        through.push({ lane: i, color: laneColors[i] ?? 0 });
    });

    // Release the lanes that merged into this node.
    for (const i of waiting) if (i !== lane) lanes[i] = null;

    const outgoing: Segment[] = [];
    const parents = [...new Set(commit.parents)];
    const [first, ...others] = parents;

    if (first === undefined) {
      lanes[lane] = null; // Root commit: the lane ends here.
    } else {
      lanes[lane] = first; // The first parent continues in the same lane and colour.
      outgoing.push({ from: lane, to: lane, color });
    }

    for (const parent of others) {
      let target = lanes.indexOf(parent);
      if (target === -1) {
        target = freeLane(lane + 1);
        claim(target, parent);
      }
      outgoing.push({ from: lane, to: target, color: laneColors[target] ?? 0 });
    }

    const width = Math.max(widthBefore, lanes.length, lane + 1);
    while (lanes.length > 0 && lanes.at(-1) === null) lanes.pop();
    maxWidth = Math.max(maxWidth, width);

    return { lane, color, incoming, outgoing, through, width };
  });

  return { rows, width: maxWidth };
}
