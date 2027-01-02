import * as vscode from 'vscode';
import { describeError } from './describeError';
import { askForEntries, withReleased } from './entryCeremony';
import { entryPinLock } from './entryPinBox';
import { Opener, PLATFORM } from './entryKey';
import { offered, releasedKey } from './entryOpeners';
import { Touch, touchesHere } from './entryTouches';
import { cooldownMs } from './pinAttempts';
import { NOT_ITS_KEY, Ways } from './pinGate';
import { pinEpoch } from './pinSession';
import type { StorageManager } from './storageManager';

/**
 * The list *how* to open an entry that has a fingerprint or a security key (#290) — the same kind of list that opens the
 * vault. An entry without one that can work HERE never shows it: its PIN box comes at once, as ever.
 *
 * <p>A ceremony that fails brings the list back with the reason, so the PIN is always one row away. Nothing is counted for
 * it. While the entry waits after wrong PINs the list has no PIN row; an authenticator still opens it.</p>
 */

export interface Asked {
  readonly storage: StorageManager;
  readonly accountId: string;
  readonly entityId: string;
  readonly entryName: string;
}

/** What the list says, and what happens between the choice and the touch. */
export interface HowWords {
  readonly title: string;
  /** What the touch does, on the browser page. */
  readonly what: string;
  /** Asked after an authenticator was chosen and before the browser opens: go on, take the PIN instead, or stop. */
  readonly beforeTouch?: () => Promise<'touch' | 'pin' | undefined>;
}

/** The ways into the entry at this moment (`PinGate.ways`). */
export async function waysInto(asked: Asked, words: HowWords, askPin: (prompt: string, entryName: string) => Thenable<string | undefined>): Promise<Ways> {
  const since = pinEpoch(); // a lock from here on ends the question (#446)
  const offer = await offered(asked.storage, asked.accountId, asked.entityId);
  if (offer.kind === 'pin') {
    return { why: offer.why };
  }
  const touches = touchesHere(asked.accountId, offer.authenticators);
  return touches.length === 0 ? {} : { choose: (prompt, name) => chosen({ ...asked, since }, touches, words, () => askPin(prompt, name)) };
}

interface Row extends vscode.QuickPickItem {
  readonly touch?: Touch;
}

type Given = Opener | typeof NOT_ITS_KEY | undefined;

/** The question, with the session's lock count from before it. */
interface Asking extends Asked {
  readonly since: number;
}

async function chosen(asked: Asking, touches: readonly Touch[], words: HowWords, askPin: () => Thenable<string | undefined>): Promise<Given> {
  let answer = await askedOnce(asked, touches, words, askPin, undefined);
  while ('failed' in answer && pinEpoch() === asked.since) {
    void vscode.window.showWarningMessage(answer.failed); // whole: the list's own line is short
    answer = await askedOnce(asked, touches, words, askPin, answer.failed);
  }
  return givenSince(asked.since, 'given' in answer ? answer.given : undefined);
}

/** What was given — but nothing when a lock came while it was: whoever asked says so, and nobody is left with a key. */
function givenSince(since: number, given: Given): Given {
  if (pinEpoch() === since) {
    return given;
  }
  if (typeof given === 'object') {
    given.forget();
  }
  return undefined;
}

type Answer = { readonly given: Given } | { readonly failed: string };

/** The list once, and what the chosen row leads to. */
async function askedOnce(asked: Asking, touches: readonly Touch[], words: HowWords, askPin: () => Thenable<string | undefined>, failed: string | undefined): Promise<Answer> {
  const row = await pickedRow(asked, touches, words, failed);
  const next = await nextAfter(asked, row, words);
  if (next === undefined || pinEpoch() !== asked.since) {
    return { given: undefined };
  }
  return next === 'pin' ? { given: await askPin() } : touched(asked, next, words.what);
}

/** The PIN, the touch to ask for, or nothing when the person dismissed the list or the question after it, or a lock came first. */
async function nextAfter({ since }: Asking, row: Row | undefined, words: HowWords): Promise<'pin' | Touch | undefined> {
  if (row === undefined || pinEpoch() !== since) {
    return undefined;
  }
  return row.touch === undefined ? 'pin' : beforeTouch(row.touch, words);
}

async function beforeTouch(touch: Touch, words: HowWords): Promise<'pin' | Touch | undefined> {
  const answer = words.beforeTouch === undefined ? 'touch' : await words.beforeTouch();
  return answer === 'touch' ? touch : answer;
}

function pickedRow(asked: Asked, touches: readonly Touch[], words: HowWords, failed: string | undefined): Thenable<Row | undefined> {
  const wait = cooldownMs(asked.accountId, asked.entityId, Date.now());
  const rows: Row[] = touches.map((touch) => ({ label: touch.label, detail: DETAILS[touch.kind], touch }));
  return vscode.window.showQuickPick(wait > 0 ? rows : [...rows, { label: 'Enter the PIN', detail: 'The PIN of this entry.', iconPath: entryPinLock() }], {
    title: wait > 0 ? `Too many wrong PINs for "${asked.entryName}" — PIN again in ${Math.ceil(wait / 1000)} s` : words.title,
    placeHolder: failed,
    ignoreFocusOut: true,
  });
}

const DETAILS: Readonly<Record<Touch['kind'], string>> = {
  [PLATFORM]: 'Finger, face or the Windows PIN. Opens a browser tab.',
  'cross-platform': 'Its finger or its own PIN. Opens a browser tab.',
};

/** One ceremony for ONE entry: the key it opens, or why there is none. */
async function touched(asked: Asked, touch: Touch, what: string): Promise<Answer> {
  const { storage, accountId, entityId } = asked;
  try {
    const answer = await askForEntries({ accountId, email: emailOf(storage, accountId), kind: touch.kind, what }, touch.ids);
    const key = await withReleased(answer, ({ credentialId, secret }) => releasedKey(storage, accountId, entityId, credentialId, secret));
    return { given: key ?? NOT_ITS_KEY };
  } catch (error) {
    return { failed: describeError(error) };
  }
}

export function emailOf(storage: StorageManager, accountId: string): string {
  return storage.getAccount(accountId)?.email ?? 'this account';
}
