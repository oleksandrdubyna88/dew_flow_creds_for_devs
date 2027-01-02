import * as vscode from 'vscode';
import { AddingTo, withOneToAdd } from './authenticatorPick';
import { liveValues } from './entryHeader';
import { HeaderChange, Released, TypedPin, addAuthenticator, checkTypedPin, releasedKey } from './entryOpeners';
import { plainName } from './entryTouches';
import { SiblingTry, attemptEach, coolingAmong, coolingReason } from './pinAttempts';
import type { PinCommandDeps } from './pinCommands';
import { entriesUnder } from './pinFolderPlan';
import { pinValidator } from './pinInput';
import { lockedSince, working } from './pinProgress';
import { pinEpoch } from './pinSession';
import { someAtATime } from './someAtATime';
import type { TreeNode } from './types';

/**
 * *Add Fingerprint or Security Key to Every Protected Entry…* (#290): one touch, every entry whose PIN was typed.
 *
 * <p><b>Adding is the one thing done for a whole folder; opening never is.</b> Each entry still needs its own PIN here,
 * because the PIN is what proves the person may decide about it. A PIN is tried on every entry whose PIN is not known
 * yet: when it opens some, nobody is charged for the others; when it opens none, it is one wrong attempt on each. An entry
 * whose PIN was found leaves the set, so a PIN that is known buys no guesses at the rest.</p>
 *
 * <p>Then entry by entry, about a second per value. A cancel or a lock stops it between two entries and the message says
 * how many are done. Running the command again does the rest: an entry that has this authenticator is left alone.</p>
 */

interface Protected {
  readonly id: string;
  readonly name: string;
  readonly first: SiblingTry;
}

/** What the questions for the PINs came to. */
interface Found {
  readonly typed: TypedPin[];
  /** Entries left out, each with the reason as the summary says it. */
  readonly skipped: string[];
}

export async function addToFolder(folder: TreeNode, deps: PinCommandDeps): Promise<void> {
  const since = pinEpoch(); // once, before the first look: a lock at any later moment ends the command (#446)
  const entries = await working(`Looking for the protected entries in "${folder.name}"…`, () => protectedUnder(folder, deps));
  if (lockedSince(since, folder.name)) {
    return;
  }
  await addToThese(folder, entries, since, deps);
}

async function addToThese(folder: TreeNode, entries: readonly Protected[], since: number, deps: PinCommandDeps): Promise<void> {
  if (entries.length === 0) {
    void vscode.window.showInformationMessage(`No entry in "${folder.name}" is protected with a PIN.`);
    return;
  }
  const found = await foundPins(folder.name, entries, since, deps);
  if (found === undefined) {
    return;
  }
  const count = entriesOf(found.typed.length);
  const adding: AddingTo = { name: folder.name, since, storage: deps.storage, accountId: deps.accountId, title: `Add which one to ${count}?`, what: `One touch adds it to ${count} in "${folder.name}".` };
  const report = await withOneToAdd(adding, (released) => run(folder.name, found, released, since, deps));
  if (report !== undefined) {
    deps.refresh();
    void vscode.window.showInformationMessage(report);
  }
}

function entriesOf(count: number): string {
  return count === 1 ? '1 entry' : `${count} entries`;
}

async function protectedUnder(folder: TreeNode, deps: PinCommandDeps): Promise<readonly Protected[]> {
  // Every entry, also one without the mark: that is a mirror and can be lost, and the sealed values are what counts.
  const found = await someAtATime(entriesUnder(deps.storage.getNodes(deps.accountId), folder.id), async ({ id, name }) => {
    const live = await liveValues(deps.storage, deps.accountId, id);
    const [envelope] = live.flatMap(({ read }) => (read.kind === 'locked' ? [read.envelope] : []));
    return envelope === undefined ? [] : [{ id, name, first: { entityId: id, envelope } }];
  });
  return found.flat();
}

// ---- the PINs ----

/** Ask until every entry's PIN is known, the person goes on without the rest, or one of the rest has to wait. Nothing when no entry is left to add to; why has been said. */
async function foundPins(folderName: string, entries: readonly Protected[], since: number, deps: PinCommandDeps): Promise<Found | undefined> {
  const found: Found = { typed: [], skipped: [] };
  let left = entries;
  let prompt = 'Enter the PIN of the protected entries in this folder.';
  while (left.length > 0) {
    const after = await askedOnce(folderName, prompt, left, found, since, deps);
    if (after === 'stopped') {
      return undefined;
    }
    if (after === 'enough') {
      break;
    }
    prompt = nextPrompt(left.length - after.length, entries.length, after);
    left = after;
  }
  return foundOrSaid(folderName, found, left);
}

/** One question: the entries whose PIN is still not known after it — or that the person has typed enough, or that a lock or a cancel ended the command. */
async function askedOnce(folderName: string, prompt: string, left: readonly Protected[], found: Found, since: number, deps: PinCommandDeps): Promise<readonly Protected[] | 'enough' | 'stopped'> {
  const pin = waiting(left, deps) ? '' : await askFolderPin(folderName, prompt);
  if (lockedSince(since, folderName)) {
    return 'stopped';
  }
  return pin === '' ? 'enough' : triedOn(folderName, left, pin, found, since, deps);
}

/** The PIN, tried on each entry and then on all of every entry it opened: about a second per value, so it can be cancelled. */
async function triedOn(folderName: string, left: readonly Protected[], pin: string, found: Found, since: number, deps: PinCommandDeps): Promise<readonly Protected[] | 'stopped'> {
  const outcome = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Checking the PIN in "${folderName}"…`, cancellable: true },
    async (progress, cancel): Promise<ReadonlySet<string> | 'cancelled'> => {
      const locked = (): boolean => pinEpoch() !== since;
      const goOn = (step: string, at: number, of: number): boolean => {
        progress.report({ message: `${step} ${at + 1} of ${of}` });
        return !cancel.isCancellationRequested && !locked();
      };
      const opened = new Set(await attemptEach(left.map(({ first }) => first), deps.accountId, pin, Date.now(), { goOn: (at) => goOn('trying entry', at, left.length), locked }));
      await takeOver(left.filter(({ id }) => opened.has(id)), pin, since, found, deps, (at, of) => goOn('opening all of entry', at, of));
      return cancel.isCancellationRequested ? 'cancelled' : opened;
    },
  );
  return outcome === 'cancelled' || lockedSince(since, folderName) ? 'stopped' : left.filter(({ id }) => !outcome.has(id));
}

function foundOrSaid(folderName: string, found: Found, left: readonly Protected[]): Found | undefined {
  if (found.typed.length === 0) {
    void vscode.window.showInformationMessage([`Nothing was added in "${folderName}".`, ...found.skipped].join(' '));
    return undefined;
  }
  found.skipped.push(...notTyped(left));
  return found;
}

function notTyped(left: readonly Protected[]): readonly string[] {
  if (left.length === 0) {
    return [];
  }
  return [left.length === 1 ? `${namesOf(left)} was skipped: its PIN was not typed.` : `${namesOf(left)} were skipped: their PINs were not typed.`];
}

/** An entry that waits after wrong PINs takes no PIN yet, so the folder's question stops. */
function waiting(left: readonly Protected[], deps: PinCommandDeps): boolean {
  const cooling = coolingAmong(deps.accountId, left);
  if (cooling !== undefined) {
    void vscode.window.showWarningMessage(coolingReason(cooling.ms, cooling.entry.name));
  }
  return cooling !== undefined;
}

/** The entries a PIN opened, checked whole. One that is under two PINs or holds a damaged value is left out by name. */
async function takeOver(opened: readonly Protected[], pin: string, since: number, found: Found, deps: PinCommandDeps, goOn: (at: number, of: number) => boolean): Promise<void> {
  for (const [at, { id, name }] of opened.entries()) {
    if (!goOn(at, opened.length)) {
      return;
    }
    const checked = await checkTypedPin(deps.storage, { accountId: deps.accountId, entityId: id, entryName: name }, pin, since);
    if (checked.kind === 'checked') {
      found.typed.push(checked.typed);
    } else {
      found.skipped.push(checked.reason);
    }
  }
}

/** What was typed; empty for a box that was dismissed. */
async function askFolderPin(folderName: string, prompt: string): Promise<string> {
  const typed = await vscode.window.showInputBox({
    title: `A PIN used in "${folderName}"`,
    prompt,
    password: true,
    ignoreFocusOut: true,
    validateInput: pinValidator('entering', 'entry'),
  });
  return typed ?? '';
}

function nextPrompt(opened: number, all: number, left: readonly Protected[]): string {
  const said = opened === 0 ? 'The PIN you typed opens none of them.' : `The PIN you typed opens ${opened} of the ${all} protected entries here.`;
  return `${said} Type the PIN of ${namesOf(left)}, or press Escape to go on without ${left.length === 1 ? 'it' : 'them'}.`;
}

function namesOf(left: readonly Protected[]): string {
  const names = left.slice(0, 3).map(({ name }) => `"${name}"`).join(', ');
  return left.length > 3 ? `${names} and ${left.length - 3} more` : names;
}

// ---- the run ----

type One = 'added' | 'there' | 'stopped' | { readonly not: string };

async function run(folderName: string, found: Found, released: Released, since: number, deps: PinCommandDeps): Promise<string> {
  const notes: string[] = [];
  const counts = { added: 0, there: 0 };
  const stopped = await vscode.window.withProgress(
    { location: vscode.ProgressLocation.Notification, title: `Adding to the entries in "${folderName}"…`, cancellable: true },
    async (progress, cancel): Promise<string | undefined> => {
      for (const [at, typed] of found.typed.entries()) {
        const ended = endedBy(cancel, since);
        if (ended !== undefined) {
          return ended;
        }
        progress.report({ message: `${at + 1} of ${found.typed.length} — ${typed.at.entryName}` });
        const one = await addedTo(typed, released, deps, notes);
        if (one === 'stopped') {
          return LOCKED;
        }
        count(one, counts, notes);
      }
      return undefined;
    },
  );
  return summary(folderName, found, counts, notes, stopped);
}

const LOCKED = 'the vault was locked';

function endedBy(cancel: vscode.CancellationToken, since: number): string | undefined {
  if (cancel.isCancellationRequested) {
    return 'you cancelled it';
  }
  return pinEpoch() === since ? undefined : LOCKED;
}

function count(one: Exclude<One, 'stopped'>, counts: { added: number; there: number }, notes: string[]): void {
  if (typeof one === 'object') {
    notes.push(one.not);
  } else {
    counts[one] += 1;
  }
}

/** One entry — its failure kept, not thrown: the others still deserve theirs. */
async function addedTo(typed: TypedPin, released: Released, deps: PinCommandDeps, notes: string[]): Promise<One> {
  const outcome = await addedOrThere(typed, released, deps).catch((): HeaderChange => ({ kind: 'refused', reason: `"${typed.at.entryName}" could not be changed: run the command again for it.` }));
  if (outcome === 'there') {
    return outcome;
  }
  if (outcome.kind === 'done') {
    notes.push(...outcome.dropped.map((one) => `"${typed.at.entryName}" no longer opens with "${plainName(one)}": add that again.`));
    return 'added';
  }
  return outcome.kind === 'interrupted' ? 'stopped' : { not: outcome.reason };
}

async function addedOrThere(typed: TypedPin, released: Released, deps: PinCommandDeps): Promise<HeaderChange | 'there'> {
  return (await hasIt(typed, released, deps)) ? 'there' : addAuthenticator(deps.storage, typed, released);
}

/** Whether the authenticator opens this very entry now: an item that only has its id can have come with another entry's values. */
async function hasIt({ at }: TypedPin, { credentialId, prfSecret }: Released, deps: PinCommandDeps): Promise<boolean> {
  const key = await releasedKey(deps.storage, at.accountId, at.entityId, credentialId, prfSecret);
  key?.forget();
  return key !== undefined;
}

function summary(folderName: string, found: Found, counts: { added: number; there: number }, notes: readonly string[], stopped: string | undefined): string {
  const there = counts.there === 0 ? [] : [`${entriesOf(counts.there)} had it already.`];
  const rest = [...there, ...notes, ...found.skipped];
  const first = stopped === undefined
    ? `Added to ${entriesOf(counts.added)} in "${folderName}".`
    : `Stopped: ${stopped}. Added to ${counts.added} of ${entriesOf(found.typed.length)} in "${folderName}". Run the command again for the rest.`;
  return [first, ...rest].join(' ');
}
