import { describe, expect, it } from 'vitest';
import type { ActiveFile } from '../../shared/model.ts';
import { applyActiveEditor, applyHistoryFile, historyTarget } from './historyFile.ts';

const file = (path: string, repo = '/repo'): ActiveFile => ({ repo, path });
const following = { follow: true };

describe('historyTarget', () => {
  it('shows the requested file while following', () => {
    expect(
      historyTarget('/repo', { follow: true, requested: file('a.ts') }, file('b.ts'), file('c.ts')),
    ).toEqual(file('a.ts'));
  });

  it('follows the editor when nothing was requested', () => {
    expect(historyTarget('/repo', following, file('b.ts'), file('c.ts'))).toEqual(file('c.ts'));
  });

  it('uses the pinned file instead of the editor', () => {
    expect(historyTarget('/repo', { follow: false }, file('b.ts'), file('c.ts'))).toEqual(
      file('b.ts'),
    );
  });

  it('ignores a file from another repository', () => {
    expect(historyTarget('/repo', following, undefined, file('a.ts', '/other'))).toBeUndefined();
  });
});

describe('applyHistoryFile', () => {
  it('remembers a command file that is not the editor file', () => {
    expect(applyHistoryFile(following, file('a.ts'), undefined, file('b.ts'), false)).toEqual({
      follow: true,
      requested: file('a.ts'),
    });
  });

  it('leaves following alone when the first file is the editor file', () => {
    const editor = file('a.ts');
    expect(applyHistoryFile(following, editor, undefined, editor, false)).toEqual(following);
  });

  it('pins when the file change is an echo of the pin control', () => {
    expect(
      applyHistoryFile(
        { follow: true, requested: file('a.ts') },
        file('a.ts'),
        file('b.ts'),
        file('c.ts'),
        true,
      ),
    ).toEqual({ follow: false });
  });

  it('shows a later command file and resumes following', () => {
    expect(
      applyHistoryFile({ follow: false }, file('a.ts'), file('b.ts'), file('c.ts'), false),
    ).toEqual({ follow: true, requested: file('a.ts') });
  });
});

describe('applyActiveEditor', () => {
  const requested = { follow: true, requested: file('a.ts') };

  it('keeps the requested file on the first editor update', () => {
    expect(applyActiveEditor(requested, file('a.ts'), undefined)).toEqual(requested);
  });

  it('drops the request once the editor moves to another file', () => {
    expect(applyActiveEditor(requested, file('b.ts'), file('a.ts'))).toEqual({ follow: true });
  });

  it('keeps the request when the editor is that file', () => {
    expect(applyActiveEditor(requested, file('a.ts'), file('b.ts'))).toEqual(requested);
  });

  it('does not change a pinned selection', () => {
    const pinned = { follow: false };
    expect(applyActiveEditor(pinned, file('b.ts'), file('a.ts'))).toEqual(pinned);
  });
});
