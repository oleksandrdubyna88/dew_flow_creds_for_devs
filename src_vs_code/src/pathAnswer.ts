import * as path from 'node:path';
import { Standing } from './stableInstall';

/**
 * What a person is told about `creds` and their `PATH` after a move to the stable folder (#159). Pure: words and one comparison.
 */

/** A fresh read of what a new program would run, against the program just placed. */
export type PathAnswer = { readonly kind: 'absent' | 'offPath' | 'onPath' } | { readonly kind: 'shadowed'; readonly by: string };

export function pathAnswer(program: string, present: boolean, found: string | undefined, platform: NodeJS.Platform): PathAnswer {
  if (!present) {
    return { kind: 'absent' };
  }
  if (found === undefined) {
    return { kind: 'offPath' };
  }
  return sameFile(found, program, platform) ? { kind: 'onPath' } : { kind: 'shadowed', by: found };
}

function sameFile(left: string, right: string, platform: NodeJS.Platform): boolean {
  return platform === 'win32' ? path.win32.normalize(left).toLowerCase() === path.win32.normalize(right).toLowerCase() : left === right;
}

const RESTART = 'If a script or a setting names the old full path, put the new one there. Open a new terminal to use creds by name. For VS Code itself and its MCP clients, quit VS Code fully and open it again.';

/** Windows: the move is done and the entry is on the user `PATH`, added now or there already. */
export function windowsMovedText(folder: string, added: boolean, answer: PathAnswer): string {
  if (answer.kind === 'offPath' || answer.kind === 'absent') {
    return `creds is in ${folder} now, but a new terminal does not find it there: check your user PATH.`;
  }
  const entry = added ? 'was added to your user PATH' : 'is on your user PATH';
  return `creds is in ${folder} now, and that folder ${entry}${afterEntry(answer)}`;
}

const afterEntry = (answer: PathAnswer): string => (answer.kind === 'shadowed' ? `, but a new terminal runs another creds first: ${answer.by}` : `. ${RESTART}`);

/** Linux and macOS, when the login shell finds a `creds`. */
export function posixMovedText(answer: PathAnswer): string {
  if (answer.kind === 'shadowed') {
    return `creds is in ~/.local/bin now, but your shell runs another creds first: ${answer.by}. Put ~/.local/bin before it on your PATH.`;
  }
  return `creds is in ~/.local/bin now, and your shell finds it there. ${RESTART}`;
}

/** The line a person adds themselves: no profile is ever edited. */
export interface ShellAdvice {
  readonly text: string;
  readonly line: string;
}

const EXPORT_LINE = 'export PATH="$HOME/.local/bin:$PATH"';
const NOT_ON_PATH = 'creds is at ~/.local/bin/creds but not on your PATH.';

const ADVICE: Readonly<Record<string, ShellAdvice>> = {
  zsh: {
    line: EXPORT_LINE,
    text: `${NOT_ON_PATH} zsh, also on macOS: add this line to ~/.zshrc: ${EXPORT_LINE}. macOS does not have this folder on PATH by default. CredsForDevs does not edit that file.`,
  },
  fish: {
    line: 'fish_add_path ~/.local/bin',
    text: `${NOT_ON_PATH} fish: run this line once: fish_add_path ~/.local/bin. CredsForDevs does not edit that file.`,
  },
  sh: {
    line: EXPORT_LINE,
    text: `${NOT_ON_PATH} bash or sh: add this line to ~/.profile, then log out and in: ${EXPORT_LINE}. Ubuntu adds this folder by itself at the next login. CredsForDevs does not edit that file.`,
  },
};

export function shellAdvice(shell: string): ShellAdvice {
  return ADVICE[path.basename(shell)] ?? ADVICE.sh;
}

/** A question before touching a program that is not this installation's, and its yes. */
export interface Question {
  readonly text: string;
  readonly yes: string;
}

const claimed = (folder: string): string => `The creds in ${folder} belongs to another installation of CredsForDevs, or was changed since.`;

export function consentQuestion(standing: Standing, folder: string): Question {
  return standing === 'foreign'
    ? { text: `There is already a creds in ${folder}, and CredsForDevs did not put it there.`, yes: 'Replace it' }
    : { text: claimed(folder), yes: 'Take it over' };
}

/** Before *Remove creds* deletes a program that is not as this installation left it: the button says so. */
export function removalQuestion(folder: string): Question {
  return { text: `${claimed(folder)} Removing it takes it away from whoever put it there.`, yes: 'Take it over and remove it' };
}

/** The storage copy that stays, and what moves the distributions off it. */
export function keptNote(distros: readonly string[]): string {
  return distros.length === 0
    ? ''
    : ` The old copy in the folder of the extension stays, because WSL ${distros.join(', ')} still uses it: choose Install… → creds → Set Up in WSL… for it.`;
}

export function moveFailedText(folder: string, said: string, entryMayStay: boolean): string {
  const entry = entryMayStay
    ? 'your user PATH may still hold that folder: Copy install command for another machine… has the line that removes it.'
    : 'your PATH was not changed.';
  return `creds could not be moved to ${folder}: ${said}. The copy in the folder of the extension still works, and ${entry}`;
}
