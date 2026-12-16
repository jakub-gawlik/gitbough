import { describe, expect, it } from 'vitest';
import { commandContext, menuContext } from './menuContext.ts';

describe('menuContext', () => {
  it('keeps an uncommitted row to the section only', () => {
    expect(
      menuContext({ section: 'uncommitted', repo: '/repo', hash: '*', subject: 'dirty' }),
    ).toEqual({ webviewSection: 'uncommitted' });
  });

  it('describes a commit and leaves out missing strings', () => {
    expect(menuContext({ section: 'commit', repo: '/repo', hash: 'abc' })).toEqual({
      webviewSection: 'commit',
      repo: '/repo',
      hash: 'abc',
    });
    expect(
      menuContext({ section: 'commit', repo: '/repo', hash: 'abc', subject: 'Add feature' }),
    ).toEqual({
      webviewSection: 'commit',
      repo: '/repo',
      hash: 'abc',
      subject: 'Add feature',
    });
  });

  it('always sets the branch flags the menus read', () => {
    expect(
      menuContext({
        section: 'branch',
        repo: '/repo',
        hash: 'abc',
        subject: 'Add feature',
        refName: 'main',
        upstream: 'origin/main',
        current: true,
      }),
    ).toEqual({
      webviewSection: 'branch',
      repo: '/repo',
      hash: 'abc',
      subject: 'Add feature',
      refName: 'main',
      upstream: 'origin/main',
      isCurrentBranch: true,
      hasUpstream: true,
    });
    expect(
      menuContext({
        section: 'branch',
        repo: '/repo',
        hash: 'def',
        refName: 'topic',
        current: false,
      }),
    ).toEqual({
      webviewSection: 'branch',
      repo: '/repo',
      hash: 'def',
      refName: 'topic',
      isCurrentBranch: false,
      hasUpstream: false,
    });
  });

  it('does not mark a remote branch or a tag as a local branch', () => {
    expect(
      menuContext({
        section: 'remoteBranch',
        repo: '/repo',
        hash: 'abc',
        refName: 'origin/main',
        subject: 'Add feature',
      }),
    ).toEqual({
      webviewSection: 'remoteBranch',
      repo: '/repo',
      hash: 'abc',
      refName: 'origin/main',
      subject: 'Add feature',
    });
    expect(
      menuContext({
        section: 'tag',
        repo: '/repo',
        hash: 'abc',
        refName: 'v1.0.0',
        subject: 'First release',
      }),
    ).toEqual({
      webviewSection: 'tag',
      repo: '/repo',
      hash: 'abc',
      refName: 'v1.0.0',
      subject: 'First release',
    });
  });
});

describe('commandContext', () => {
  it('builds the one-click argument, including quick only when asked', () => {
    const target = {
      repo: '/repo',
      hash: 'abc',
      subject: 'Add feature',
      refName: 'main',
      upstream: 'origin/main',
    };
    expect(commandContext(target, true)).toEqual({ ...target, quick: true });
    expect(commandContext({ repo: '/repo', hash: 'abc' })).toEqual({
      repo: '/repo',
      hash: 'abc',
    });
  });
});
