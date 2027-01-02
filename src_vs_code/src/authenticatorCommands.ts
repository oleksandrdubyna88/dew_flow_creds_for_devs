import * as vscode from 'vscode';
import { withOneToAdd } from './authenticatorPick';
import { addToFolder } from './authenticatorFolder';
import { headersOf, liveValues } from './entryHeader';
import { AuthenticatorItem, PLATFORM, authenticatorsOf, unusableIn } from './entryKey';
import { EntryAt, Released, TypedPin, addAuthenticator, checkTypedPin, removeAuthenticators } from './entryOpeners';
import { THIS_COMPUTER, plainName } from './entryTouches';
import { helloCredentialsHere } from './helloCredentials';
import { cooldownMs, coolingReason } from './pinAttempts';
import type { PinCommandDeps } from './pinCommands';
import { lockedSince, working } from './pinProgress';
import { askEntryPin } from './pinPrompt';
import { pinEpoch } from './pinSession';
import type { TreeNode } from './types';

/**
 * *Add Fingerprint or Security Key…* and *Remove Fingerprints and Security Keys…* (#290).
 *
 * <p>Both ask for the entry's PIN every time, also when the entry is open: whoever sits at an unlocked window must not be
 * able to add their own finger, or to take the owner's away. The rules and the writes are `entryOpeners`'.</p>
 */
export const AUTHENTICATOR_COMMANDS: Readonly<Record<string, (node: TreeNode, deps: PinCommandDeps) => Promise<void>>> = {
  'credSshManager.addAuthenticator': addToEntry,
  'credSshManager.removeAuthenticators': removeFromEntry,
  'credSshManager.addAuthenticatorToFolder': addToFolder,
};

const PIN_TO_ADD = 'Enter this entry’s PIN to add a fingerprint or a security key. It is asked even when the entry is open.';
const PIN_TO_REMOVE = 'Enter this entry’s PIN to remove its fingerprints and keys. It is asked even when the entry is open.';

export async function addToEntry(node: TreeNode, deps: PinCommandDeps): Promise<void> {
  const since = pinEpoch(); // before the box: a lock at any later moment ends the command (#446)
  const typed = await typedFor(node, deps, PIN_TO_ADD, since);
  if (typed === undefined) {
    return;
  }
  const adding = { name: node.name, since, storage: deps.storage, accountId: deps.accountId, title: `Add which one to "${node.name}"?`, what: `Touch the reader to add it to "${node.name}". The PIN stays.` };
  const done = await withOneToAdd(adding, async (released) => added(node.name, released, await working(`Adding it to "${node.name}"…`, () => addAuthenticator(deps.storage, typed, released))));
  if (done !== undefined) {
    deps.refresh();
    void (done.ok ? vscode.window.showInformationMessage(done.text) : vscode.window.showWarningMessage(done.text));
  }
}

interface Said {
  readonly ok: boolean;
  readonly text: string;
}

function added(name: string, released: Released, outcome: Awaited<ReturnType<typeof addAuthenticator>>): Said {
  return outcome.kind === 'done'
    ? { ok: true, text: `"${name}" now opens with its PIN or with ${calledInText(released)}.${droppedNote(outcome.dropped)}` }
    : { ok: false, text: outcome.reason };
}

function calledInText(released: Released): string {
  return released.attachment === PLATFORM ? 'this computer (Windows Hello)' : `security key "${plainName(released.label)}"`;
}

/** The entry got a new key, and nobody could put the other authenticators under it without their own touch. */
function droppedNote(dropped: readonly string[]): string {
  return dropped.length === 0 ? '' : ` It no longer opens with ${dropped.map((one) => `"${plainName(one)}"`).join(', ')}: add ${dropped.length === 1 ? 'it' : 'them'} again.`;
}

const REMOVE = 'Remove';

export async function removeFromEntry(node: TreeNode, deps: PinCommandDeps): Promise<void> {
  const since = pinEpoch(); // before the first look: a lock at any later moment ends the command (#446)
  const names = await namesOn(node, deps);
  if (lockedSince(since, node.name)) {
    return;
  }
  await removeThese(node, names, since, deps);
}

async function removeThese(node: TreeNode, names: readonly string[], since: number, deps: PinCommandDeps): Promise<void> {
  if (names.length === 0) {
    void vscode.window.showInformationMessage(`"${node.name}" has no fingerprint and no security key.`);
    return;
  }
  const typed = await typedFor(node, deps, PIN_TO_REMOVE, since);
  if (typed !== undefined && (await agreed(node.name, names, since))) {
    await removeAll(node, typed, deps);
  }
}

async function removeAll(node: TreeNode, typed: TypedPin, deps: PinCommandDeps): Promise<void> {
  const outcome = await working(`Removing them from "${node.name}"…`, () => removeAuthenticators(deps.storage, typed));
  deps.refresh();
  void (outcome.kind === 'done'
    ? vscode.window.showInformationMessage(`"${node.name}" opens only with its PIN now.`)
    : vscode.window.showWarningMessage(outcome.reason));
}

async function agreed(name: string, names: readonly string[], since: number): Promise<boolean> {
  const detail = `${capitalised(listed(names))} will no longer open it. The PIN stays. Old backups still open with ${names.length === 1 ? 'it' : 'them'}. To keep one, add it again with a touch.`;
  const answer = await vscode.window.showWarningMessage(`Remove every fingerprint and security key from "${name}"?`, { modal: true, detail }, REMOVE);
  return !lockedSince(since, name) && answer === REMOVE;
}

function capitalised(text: string): string {
  return `${text.charAt(0).toUpperCase()}${text.slice(1)}`;
}

function listed(names: readonly string[]): string {
  return names.length === 1 ? names[0] : `${names.slice(0, -1).join(', ')} and ${names[names.length - 1]}`;
}

const UNUSABLE = 'a fingerprint or key that this version cannot use';

/** Every authenticator any live value carries, also in an entry whose values do not agree — and that there are some without a name here. */
async function namesOn(node: TreeNode, deps: PinCommandDeps): Promise<readonly string[]> {
  const own = helloCredentialsHere(deps.accountId);
  const headers = headersOf(await liveValues(deps.storage, deps.accountId, node.id));
  const named = new Map(headers.flatMap(authenticatorsOf).map((item) => [item.id, nameHere(item, own)] as const));
  return [...named.values(), ...(headers.some((header) => unusableIn(header) > 0) ? [UNUSABLE] : [])];
}

function nameHere(item: AuthenticatorItem, own: readonly string[]): string {
  if (item.attachment !== PLATFORM) {
    return `"${plainName(item.label)}"`;
  }
  return own.includes(item.id) ? THIS_COMPUTER : 'Windows Hello on another computer';
}

/** The entry's PIN, typed for this command and tried on all of it — or nothing, and why has been said. `since`: from before the box. */
async function typedFor(node: TreeNode, deps: PinCommandDeps, prompt: string, since: number): Promise<TypedPin | undefined> {
  const at: EntryAt = { accountId: deps.accountId, entityId: node.id, entryName: node.name };
  const cooling = cooldownMs(at.accountId, at.entityId, Date.now());
  if (cooling > 0) {
    void vscode.window.showWarningMessage(coolingReason(cooling, node.name));
    return undefined;
  }
  const pin = await askEntryPin(prompt, node.name);
  return lockedSince(since, node.name) ? undefined : checkedOrSaid(deps, at, pin ?? '', since);
}

async function checkedOrSaid(deps: PinCommandDeps, at: EntryAt, pin: string, since: number): Promise<TypedPin | undefined> {
  if (pin === '') {
    return undefined; // the box was dismissed
  }
  const checked = await working(`Checking the PIN of "${at.entryName}"…`, () => checkTypedPin(deps.storage, at, pin, since));
  if (checked.kind === 'checked') {
    return checked.typed;
  }
  void vscode.window.showWarningMessage(checked.reason);
  return undefined;
}
