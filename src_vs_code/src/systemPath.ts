import { execFile } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { quoteFor } from './hostShell';
import { findOnWindowsPath, system32Tool } from './programLookup';
import { PathEdit, userPathEdit } from './userPathEdit';

/**
 * The `PATH` a NEW program gets, as the move to the stable folder reads it and, on Windows, edits it (#159). No `vscode` import.
 *
 * <p>Windows: the stored machine and user `PATH`, edited only through `userPathEdit`. Linux and macOS: nothing is ever edited — the
 * answer is what the person's login shell finds, started with the system's own `PATH` so that the editor's does not answer for it.</p>
 */
export interface SystemPath {
  /** Whether the user `PATH` already names this folder. Always yes where nothing is edited: no entry is ever ours there. */
  holds(folder: string): Promise<boolean>;
  add(folder: string): Promise<'added' | 'present'>;
  remove(folder: string): Promise<void>;
  /** The `creds` a newly started program would run, when there is one. */
  finds(): Promise<string | undefined>;
}

/** Runs one PowerShell script and answers what it printed. */
export type ScriptRun = (script: string) => Promise<string>;

/** Machine `Path`, `;`, user `Path`, each as a new program gets it (`%VAR%` expanded), as base64 so no console code page touches it. */
export function storedPathScript(): string {
  return [
    '& {',
    "$ErrorActionPreference = 'Stop'",
    "$read = { param($hive, $name) $key = $hive.OpenSubKey($name); if ($key) { [string]$key.GetValue('Path', '') } }",
    "$machine = & $read ([Microsoft.Win32.Registry]::LocalMachine) 'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'",
    "$user = & $read ([Microsoft.Win32.Registry]::CurrentUser) 'Environment'",
    "[Convert]::ToBase64String([Text.Encoding]::UTF8.GetBytes([string]$machine + ';' + [string]$user))",
    '}',
  ].join('\n');
}

export function windowsSystemPath(run: ScriptRun = powershellRun, exists: (file: string) => boolean = fs.existsSync): SystemPath {
  const edit = async (op: PathEdit, folder: string): Promise<string> => (await run(userPathEdit(op, quoteFor('powershell', folder)))).trim();
  return {
    // Only a clear `absent` lets the move claim an entry it may later remove.
    holds: async (folder) => (await edit('check', folder)) !== 'absent',
    add: async (folder) => ((await edit('add', folder)) === 'added' ? 'added' : 'present'),
    remove: async (folder) => void (await edit('remove', folder)),
    finds: async () => findOnWindowsPath('creds', Buffer.from((await run(storedPathScript())).trim(), 'base64').toString('utf8'), exists),
  };
}

export function posixSystemPath(finds: () => Promise<string | undefined> = () => loginFinds(process.env)): SystemPath {
  return { holds: () => Promise.resolve(true), add: () => Promise.resolve('present'), remove: () => Promise.resolve(), finds };
}

export function systemPathFor(platform: NodeJS.Platform): SystemPath {
  return platform === 'win32' ? windowsSystemPath() : posixSystemPath();
}

/** Windows PowerShell from its own folder, never one found on `PATH`. */
function powershellRun(script: string): Promise<string> {
  const program = system32Tool('WindowsPowerShell\\v1.0\\powershell');
  return new Promise((resolve, reject) => {
    execFile(program, ['-NoProfile', '-NonInteractive', '-Command', script], { timeout: 60_000, windowsHide: true }, (error, stdout, stderr) => {
      if (error === null) {
        resolve(stdout);
      } else {
        reject(new Error(thrownBy(stderr)));
      }
    });
  });
}

/** The sentence a `throw` wrote, without the position lines PowerShell prints after it. */
function thrownBy(stderr: string): string {
  const lines = stderr.split(/\r?\n/);
  const position = lines.findIndex((line) => /^(At |\+ )/.test(line));
  const said = lines.slice(0, position < 0 ? lines.length : position).join(' ').trim();
  return said === '' ? 'PowerShell did not answer' : said;
}

/** What a login shell starts with before any profile adds to it. */
const SYSTEM_DEFAULT_PATH = '/usr/local/bin:/usr/bin:/bin:/usr/sbin:/sbin';

/** The person's shell: `$SHELL`, else the account's. */
export function loginShell(env: NodeJS.ProcessEnv): string {
  return env.SHELL || os.userInfo().shell || '/bin/sh';
}

/** `zsh` reads `~/.zshrc`, where its line goes, only when interactive. */
function lookupFlags(shell: string): string {
  return path.basename(shell) === 'zsh' ? '-lic' : '-lc';
}

/** `command -v creds` in a login shell; `undefined` when it finds none or does not answer. */
export function loginFinds(env: NodeJS.ProcessEnv): Promise<string | undefined> {
  const shell = loginShell(env);
  return new Promise((resolve) => {
    execFile(shell, [lookupFlags(shell), 'command -v creds'], { env: { ...env, PATH: SYSTEM_DEFAULT_PATH }, timeout: 10_000 }, (_error, stdout) => {
      // The last such line: a profile may greet on stdout before the answer.
      resolve(stdout.split('\n').map((line) => line.trim()).filter((line) => /^\/.*\/creds$/.test(line)).pop());
    });
  });
}
