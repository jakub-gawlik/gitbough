/**
 * Small, reusable native prompts. Everything the user types or confirms goes
 * through VS Code's own UI so GitBough feels like part of the editor.
 */
import * as vscode from 'vscode';

export interface NamedAction<A extends string> {
  readonly id: A;
  /** Label template; `{name}` is replaced with what the user typed. */
  readonly label: string;
  readonly detail?: string;
}

interface ActionItem<A extends string> extends vscode.QuickPickItem {
  readonly action?: A;
}

/**
 * A one-step "type a name, pick what to do with it" prompt.
 * Typing shows the available actions live, with validation inline.
 */
export function pickNameAndAction<A extends string>(options: {
  readonly title: string;
  readonly placeholder: string;
  readonly value?: string;
  readonly actions: readonly NamedAction<A>[];
  /** Returns an error message for an invalid name, or undefined if valid. */
  readonly validate: (name: string) => Promise<string | undefined>;
}): Promise<{ name: string; action: A } | undefined> {
  const pick = vscode.window.createQuickPick<ActionItem<A>>();
  pick.title = options.title;
  pick.placeholder = options.placeholder;
  pick.value = options.value ?? '';
  pick.matchOnDescription = false;

  let generation = 0;
  const update = async (): Promise<void> => {
    const current = ++generation;
    const name = pick.value.trim();
    if (!name) {
      pick.items = [];
      return;
    }
    pick.busy = true;
    const error = await options.validate(name);
    if (current !== generation) return;
    pick.busy = false;
    pick.items = error
      ? [{ label: `$(error) ${error}`, alwaysShow: true }]
      : options.actions.map((action) => ({
          label: action.label.replaceAll('{name}', name),
          ...(action.detail !== undefined && { detail: action.detail }),
          action: action.id,
          alwaysShow: true,
        }));
  };

  return new Promise((resolve) => {
    const disposables = [
      pick.onDidChangeValue(() => void update()),
      pick.onDidAccept(() => {
        const action = pick.selectedItems[0]?.action;
        if (!action) return;
        resolve({ name: pick.value.trim(), action });
        pick.hide();
      }),
      pick.onDidHide(() => {
        resolve(undefined);
        for (const d of disposables) d.dispose();
        pick.dispose();
      }),
    ];
    pick.show();
    void update();
  });
}

/** A modal confirmation with a single primary action. */
export async function confirm(message: string, detail: string, action: string): Promise<boolean> {
  const choice = await vscode.window.showWarningMessage(message, { modal: true, detail }, action);
  return choice === action;
}

/** Lets the user pick a remote; skips the prompt when there is only one. */
export async function pickRemote(
  remotes: readonly string[],
  preferred?: string,
): Promise<string | undefined> {
  if (remotes.length === 0) {
    void vscode.window.showErrorMessage('This repository has no remotes.');
    return undefined;
  }
  if (remotes.length === 1) return remotes[0];
  const items = remotes.map((name) => ({
    label: name,
    ...(name === preferred && { description: 'upstream' }),
  }));
  items.sort((a, b) => Number(b.label === preferred) - Number(a.label === preferred));
  return (await vscode.window.showQuickPick(items, { title: 'Choose a remote' }))?.label;
}

/**
 * Lets the user pick one or more remotes; `preselected` start checked.
 * Skips the prompt when there is only one remote.
 */
export async function pickRemotes(
  remotes: readonly string[],
  options: {
    readonly title: string;
    readonly preselected?: readonly string[];
    readonly upstream?: string;
  },
): Promise<string[] | undefined> {
  if (remotes.length === 0) {
    void vscode.window.showErrorMessage('This repository has no remotes.');
    return undefined;
  }
  if (remotes.length === 1) return [remotes[0] as string];
  const preselected = new Set(options.preselected);
  const items = remotes.map((name) => ({
    label: name,
    picked: preselected.has(name),
    ...(name === options.upstream && { description: 'upstream' }),
  }));
  items.sort((a, b) => Number(b.picked) - Number(a.picked));
  const chosen = await vscode.window.showQuickPick(items, {
    title: options.title,
    placeHolder: 'Select the remotes to push to',
    canPickMany: true,
  });
  return chosen && chosen.length > 0 ? chosen.map((item) => item.label) : undefined;
}
