import { describe, expect, it } from 'vitest';
import { describeOperation } from './operation.ts';

describe('describeOperation', () => {
  it('says what is left to resolve', () => {
    expect(describeOperation({ kind: 'merge', conflicts: 1 })).toEqual({
      title: 'Merge in progress',
      status: '1 file has conflicts. Resolve and stage it to continue.',
    });
    expect(describeOperation({ kind: 'cherry-pick', conflicts: 3 }).status).toBe(
      '3 files have conflicts. Resolve and stage them to continue.',
    );
  });

  it('shows rebase progress, and when it can go on', () => {
    expect(
      describeOperation({ kind: 'rebase', conflicts: 0, progress: { step: 2, total: 5 } }),
    ).toEqual({
      title: 'Rebase in progress (2 of 5)',
      status: 'No conflicts left. Continue to finish.',
    });
  });
});
