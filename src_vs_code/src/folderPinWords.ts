/**
 * What a person reads while the PIN of a folder's protected entries is asked and checked: the box, the
 * question after a PIN that does not fit all of them, and the second box after one that fits none.
 *
 * <p>The PIN is only TRIED on those entries, to catch a typing mistake; none of them is opened by it. The
 * words said "This PIN opens 1 of the 1 protected entries" until issue #641, and the owner read that as
 * "they are all unlocked now". So these sentences say that a PIN FITS an entry, and never that it opens one.</p>
 *
 * <p>No `vscode` here: `pinOnCreate.ts`, `pinCommands.ts` and `pinPrompt.ts` raise what is written here.</p>
 */

/** What the typed PIN was found to fit, and what would get it. */
export interface FolderPinCheck {
  /** The folder's name — empty or `undefined` when it has none to show. */
  readonly folder: string | undefined;
  /** How many of the protected entries the PIN fits. */
  readonly fits: number;
  /** How many protected entries there are. */
  readonly of: number;
  /** What gets this PIN, as it stands inside a sentence: `the new entry`. */
  readonly what: string;
}

/** The title of the box in which a folder's PIN is typed. */
export function folderPinTitle(folder: string | undefined): string {
  return hasName(folder) ? `PIN of the folder "${folder}"` : 'PIN of this folder';
}

/** The box of everything that puts an entry into the folder: Add, an agent's create, a share, an import. */
export const ADDING_TO_FOLDER = checkedFirst('Needed to add to this folder: what you add gets the PIN of the protected entries there.');

/** The box of the first value saved into an entry that was protected while it was empty. */
export function protectingEntry(name: string): string {
  return checkedFirst(`Needed to protect "${name}": it gets the PIN of the other protected entries in its folder.`);
}

function checkedFirst(purpose: string): string {
  return `${purpose} Typing it here unlocks none of them. It is stored nowhere, so it is checked against them first.`;
}

/** The question after a PIN that does not fit every protected entry — or, for a whole-folder run, after any PIN. */
export function folderPinQuestion(check: FolderPinCheck): string {
  if (check.fits === 0) {
    return `${fitsNone(check)} If it was a typing mistake, cancel and start again. If you go on, you type it once more. `
      + `${check.what.charAt(0).toUpperCase()}${check.what.slice(1)} will get this PIN, and the folder may then hold more than one PIN.`;
  }
  return fitsAll(check)
    ? `This PIN fits every protected entry ${within(check.folder)}. It will be the PIN of ${check.what}.`
    : fitsSome(check);
}

/** A PIN that fits some: one sentence for the question, and for the message an agent's create says it in. */
export function fitsSome({ fits, of, folder, what }: FolderPinCheck): string {
  return `This PIN fits ${fits} of the ${of} protected entries ${within(folder)}, so the folder seems to use more than one PIN. `
    + `It will be the PIN of ${what}.`;
}

/** A PIN that fits none, where it is simply asked again (an agent's create). */
export function typeOneThatFits(check: FolderPinCheck): string {
  return `${fitsNone(check)} Type the PIN that ${check.of === 1 ? 'it uses' : 'they use'}.`;
}

/** The second box, after a PIN that fits none: a typing mistake would close what gets it for good. */
export function confirmTitle(folder: string | undefined): string {
  return `Confirm the new PIN for ${hasName(folder) ? `"${folder}"` : 'this folder'}`;
}

export const CONFIRM_PROMPT =
  'No entry there has this PIN yet, so type it once more. There is no way to recover it. Escape stops, and nothing gets this PIN.';

export function fitsAll(check: Pick<FolderPinCheck, 'fits' | 'of'>): boolean {
  return check.fits === check.of;
}

/** The entries a whole-folder run is about to protect, as `FolderPinCheck.what`. */
export function protectedNow(count: number): string {
  return count === 1 ? 'the entry that you protect now' : `the ${count} entries that you protect now`;
}

function fitsNone({ of, folder }: FolderPinCheck): string {
  return of === 1
    ? `This PIN does not fit the protected entry ${within(folder)}.`
    : `This PIN fits none of the ${of} protected entries ${within(folder)}.`;
}

function within(folder: string | undefined): string {
  return hasName(folder) ? `in "${folder}"` : 'in this folder';
}

function hasName(folder: string | undefined): boolean {
  return folder !== undefined && folder.trim() !== '';
}
