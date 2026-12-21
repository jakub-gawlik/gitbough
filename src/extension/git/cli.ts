import { execFile } from 'node:child_process';

export class GitError extends Error {
  override readonly name = 'GitError';

  readonly args: readonly string[];
  readonly stderr: string;
  readonly exitCode: number | null;

  constructor(args: readonly string[], stderr: string, exitCode: number | null) {
    super(GitError.describe(stderr) ?? `git ${args[0] ?? ''} failed`);
    this.args = args;
    this.stderr = stderr;
    this.exitCode = exitCode;
  }

  /** The most useful line of Git's stderr, without the `fatal:`/`error:` prefix. */
  private static describe(stderr: string): string | undefined {
    const lines = stderr
      .split('\n')
      .map((line) => line.trim())
      .filter(Boolean);
    const important = lines.find((line) => /^(fatal|error):/.test(line)) ?? lines[0];
    return important?.replace(/^(fatal|error):\s*/, '');
  }
}

export interface RunOptions {
  /** Exit codes that count as success. Defaults to `[0]`. */
  readonly okCodes?: readonly number[];
  readonly signal?: AbortSignal;
}

/**
 * Runs Git in a repository and resolves with stdout.
 * Arguments are passed as an array — never through a shell — so ref names
 * and paths cannot be interpreted as shell syntax.
 */
export function runGit(
  gitPath: string,
  cwd: string,
  args: readonly string[],
  options: RunOptions = {},
): Promise<string> {
  const okCodes = options.okCodes ?? [0];
  return new Promise((resolve, reject) => {
    execFile(
      gitPath,
      ['-c', 'core.quotepath=false', '-c', 'log.showSignature=false', ...args],
      {
        cwd,
        encoding: 'utf8',
        maxBuffer: 256 * 1024 * 1024,
        windowsHide: true,
        ...(options.signal ? { signal: options.signal } : {}),
        env: {
          ...process.env,
          LC_ALL: 'C',
          GIT_TERMINAL_PROMPT: '0',
          GIT_OPTIONAL_LOCKS: '0',
          // Git's built-in "accept the message as it is". `--continue` would otherwise wait for an editor.
          GIT_EDITOR: ':',
        },
      },
      (error, stdout, stderr) => {
        const code = error ? (typeof error.code === 'number' ? error.code : null) : 0;
        if (code !== null && okCodes.includes(code)) resolve(stdout);
        else reject(new GitError(args, stderr || (error?.message ?? ''), code));
      },
    );
  });
}
