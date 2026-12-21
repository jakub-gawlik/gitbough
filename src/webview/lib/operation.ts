import type { OperationKind, OperationState } from '../../shared/model.ts';

const TITLES: Record<OperationKind, string> = {
  merge: 'Merge in progress',
  rebase: 'Rebase in progress',
  'cherry-pick': 'Cherry-pick in progress',
  revert: 'Revert in progress',
};

/** The banner's wording for an unfinished operation. */
export function describeOperation({ kind, conflicts, progress }: OperationState): {
  title: string;
  status: string;
} {
  const step = progress ? ` (${progress.step} of ${progress.total})` : '';
  const status =
    conflicts === 0
      ? 'No conflicts left. Continue to finish.'
      : `${conflicts} ${conflicts === 1 ? 'file has' : 'files have'} conflicts. Resolve and stage ${conflicts === 1 ? 'it' : 'them'} to continue.`;
  return { title: `${TITLES[kind]}${step}`, status };
}
