import * as vscode from 'vscode';
import type { DateFormat, ViewSettings } from '../shared/model.ts';
import type { GraphOptions } from './git/repository.ts';

export const SECTION = 'gitbough';

export type Settings = ViewSettings & GraphOptions;

export function readSettings(): Settings {
  const config = vscode.workspace.getConfiguration(SECTION);
  const dateFormat = config.get<DateFormat>('dateFormat', 'relative');
  return {
    pageSize: clamp(config.get('pageSize', 400), 50, 5000),
    dateFormat: dateFormat === 'absolute' ? 'absolute' : 'relative',
    showUncommittedChanges: config.get('showUncommittedChanges', true),
    showRemoteBranches: config.get('showRemoteBranches', true),
    showTags: config.get('showTags', true),
  };
}

export function onDidChangeSettings(listener: (settings: Settings) => void): vscode.Disposable {
  return vscode.workspace.onDidChangeConfiguration((event) => {
    if (event.affectsConfiguration(SECTION)) listener(readSettings());
  });
}

function clamp(value: number, min: number, max: number): number {
  return Math.min(max, Math.max(min, Math.round(value)));
}
