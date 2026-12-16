import { describe, expect, it } from 'vitest';
import { type LayoutInput, layoutGraph } from './layout.ts';

const c = (hash: string, ...parents: string[]): LayoutInput => ({ hash, parents });

describe('layoutGraph', () => {
  it('keeps a linear history in a single lane', () => {
    const { rows, width } = layoutGraph([c('c', 'b'), c('b', 'a'), c('a')]);

    expect(width).toBe(1);
    expect(rows.map((r) => r.lane)).toEqual([0, 0, 0]);
    expect(rows[0]?.incoming).toEqual([]);
    expect(rows[1]?.incoming).toEqual([{ from: 0, to: 0, color: 0 }]);
    expect(rows[2]?.outgoing).toEqual([]);
  });

  it('draws a feature branch that forks and merges back', () => {
    //  m      (merge of a and f)
    //  | f
    //  a |
    //  |/
    //  b
    const { rows, width } = layoutGraph([c('m', 'a', 'f'), c('f', 'b'), c('a', 'b'), c('b')]);
    const [merge, feature, main, base] = rows;

    expect(width).toBe(2);
    expect(merge?.outgoing).toEqual([
      { from: 0, to: 0, color: 0 },
      { from: 0, to: 1, color: 1 },
    ]);
    expect(feature?.lane).toBe(1);
    expect(feature?.through).toEqual([{ lane: 0, color: 0 }]);
    expect(main?.lane).toBe(0);
    expect(main?.through).toEqual([{ lane: 1, color: 1 }]);
    // Both lanes converge into the shared base commit.
    expect(base?.lane).toBe(0);
    expect(base?.incoming).toEqual([
      { from: 0, to: 0, color: 0 },
      { from: 1, to: 0, color: 1 },
    ]);
  });

  it('gives each new branch tip its own lane and colour', () => {
    const { rows } = layoutGraph([c('x', 'a'), c('y', 'a'), c('a')]);

    expect(rows[0]?.lane).toBe(0);
    expect(rows[1]?.lane).toBe(1);
    expect(rows[1]?.color).not.toBe(rows[0]?.color);
    expect(rows[2]?.incoming.map((s) => s.from)).toEqual([0, 1]);
  });

  it('reuses freed lanes instead of growing wider', () => {
    const { width } = layoutGraph([
      c('m2', 'm1', 'f2'),
      c('f2', 'm1'),
      c('m1', 'base', 'f1'),
      c('f1', 'base'),
      c('base'),
    ]);

    expect(width).toBe(2);
  });

  it('routes a merge into a lane that already waits for the parent', () => {
    // y is expected by lane 1 (from t) when m merges it.
    const { rows } = layoutGraph([c('t', 'y'), c('m', 'x', 'y'), c('y', 'x'), c('x')]);

    expect(rows[1]?.outgoing).toContainEqual({ from: 1, to: 0, color: rows[0]?.color ?? -1 });
  });

  it('supports octopus merges', () => {
    const { rows } = layoutGraph([c('o', 'a', 'b', 'c'), c('a'), c('b'), c('c')]);

    expect(rows[0]?.outgoing.map((s) => s.to)).toEqual([0, 1, 2]);
    expect(rows.slice(1).map((r) => r.lane)).toEqual([0, 1, 2]);
  });

  it('keeps lanes open for parents beyond the loaded page', () => {
    const { rows } = layoutGraph([c('b', 'a'), c('z', 'y')]);

    expect(rows[1]?.through).toEqual([{ lane: 0, color: 0 }]);
    expect(rows[1]?.outgoing).toEqual([{ from: 1, to: 1, color: 1 }]);
  });

  it('wraps colours around the palette', () => {
    const tips = Array.from({ length: 5 }, (_, i) => c(`t${i}`));
    const { rows } = layoutGraph(tips, 3);

    expect(rows.map((r) => r.color)).toEqual([0, 1, 2, 0, 1]);
  });
});
