/**
 * Codicons, rendered as font glyphs. The `@font-face` is declared in the page;
 * glyphs are referenced by code point so they work inside shadow roots,
 * where codicon's global CSS classes cannot reach.
 */
import { html, type TemplateResult } from 'lit';

const GLYPHS = {
  add: 0xea60,
  'arrow-down': 0xea9a,
  'arrow-up': 0xeaa1,
  check: 0xeab2,
  'chevron-down': 0xeab4,
  'chevron-right': 0xeab6,
  'chevron-up': 0xeab7,
  'circle-small-filled': 0xeb8a,
  close: 0xea76,
  cloud: 0xebaa,
  'cloud-download': 0xeac2,
  'cloud-upload': 0xeac3,
  copy: 0xebcc,
  'diff-added': 0xeadc,
  'diff-modified': 0xeade,
  'diff-removed': 0xeadf,
  'diff-renamed': 0xeae0,
  edit: 0xea73,
  eye: 0xea70,
  file: 0xea7b,
  filter: 0xeaf1,
  folder: 0xea83,
  'folder-opened': 0xeaf7,
  'git-branch': 0xec6f,
  'git-commit': 0xeafc,
  'git-compare': 0xeafd,
  'git-merge': 0xeafe,
  'go-to-file': 0xea94,
  history: 0xea82,
  'link-external': 0xeb14,
  'list-flat': 0xeb84,
  'list-tree': 0xeb86,
  loading: 0xeb19,
  milestone: 0xeb20,
  pass: 0xeba4,
  pinned: 0xeba0,
  person: 0xea67,
  refresh: 0xeb37,
  remove: 0xeb3b,
  repo: 0xea62,
  'repo-pull': 0xeb40,
  'repo-push': 0xeb41,
  search: 0xea6d,
  tag: 0xea66,
  target: 0xebf8,
  trash: 0xea81,
  warning: 0xea6c,
} as const;

export type IconName = keyof typeof GLYPHS;

export function icon(name: IconName, className = ''): TemplateResult {
  return html`<span class="codicon ${className}" aria-hidden="true"
    >${String.fromCodePoint(GLYPHS[name])}</span
  >`;
}
