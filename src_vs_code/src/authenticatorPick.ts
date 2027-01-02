import * as vscode from 'vscode';
import { describeError } from './describeError';
import { AuthenticatorKind, EntryCeremony, askForEntries, registerForEntries, withReleased } from './entryCeremony';
import { headersOf, liveValues } from './entryHeader';
import { AuthenticatorItem, PLATFORM, authenticatorsOf } from './entryKey';
import type { Released } from './entryOpeners';
import { THIS_COMPUTER, helloItems, keyItems, nameProblem, securityKeyName } from './entryTouches';
import { emailOf } from './entryWays';
import { helloAnswered, helloCredentialsHere, helloRegistered, helloWorksHere } from './helloCredentials';
import { interruptedReason } from './pinGate';
import { pinEpoch } from './pinSession';
import { working } from './pinProgress';
import { someAtATime } from './someAtATime';
import type { StorageManager } from './storageManager';
import { AlreadyRegistered, PrfResult } from './webauthnPrf';
import { CURRENT_RP_ID } from './webauthnRp';

/**
 * Which fingerprint or security key to add, and the touch that makes it answer (#290).
 *
 * <p><b>One credential per authenticator and account.</b> The ones this account's entries use already are offered by
 * name, and a new one is registered only when the person asks for it — with every known one excluded. All credentials of
 * an account share one user handle, so without the exclusion an authenticator would REPLACE its credential, and every
 * entry it opens would lose it.</p>
 *
 * <p>A browser reports a cancel and a forgotten credential the same way, so a failed touch never registers by itself: the
 * person chooses <i>Try Again</i> or <i>Register Again</i>.</p>
 */

export interface AddingTo {
  readonly storage: StorageManager;
  readonly accountId: string;
  /** The list's title: *Add which one to "prod-db"?* */
  readonly title: string;
  /** What the touch does, on the browser page. */
  readonly what: string;
  /** The entry or the folder, for the sentence that a lock ended the command. */
  readonly name: string;
  /** `pinEpoch()` from before the command's first PIN box: after a lock no browser step is started any more (#446). */
  readonly since: number;
}

/** A lock or a sign-out ended the command while it was asking. */
class Interrupted extends Error {}

/** The list, the touch, and `use` with what it released — zeroed when `use` is over. Nothing when the person stopped. */
export async function withOneToAdd<T>(adding: AddingTo, use: (released: Released) => Promise<T>): Promise<T | undefined> {
  try {
    const got = await answeredOrStopped(adding);
    return got === undefined ? undefined : await handedOver(adding, got, use);
  } catch (error) {
    if (!(error instanceof Interrupted)) {
      throw error;
    }
    void vscode.window.showWarningMessage(interruptedReason(adding.name));
    return undefined;
  }
}

async function answeredOrStopped(adding: AddingTo): Promise<Answered | undefined> {
  let got = await picked(adding, undefined);
  while (got !== undefined && 'said' in got) {
    if (got.seen !== true) {
      void vscode.window.showWarningMessage(got.said); // whole: the list's own line is short
    }
    got = await picked(adding, got.said);
  }
  return got;
}

async function picked(adding: AddingTo, said: string | undefined): Promise<Got> {
  const row = await vscode.window.showQuickPick(rowsFor(adding, await inUseNow(adding)), { title: adding.title, placeHolder: said, ignoreFocusOut: true });
  refuseAfterLock(adding); // the list stays open for as long as nobody answers it
  return row === undefined ? undefined : row.run();
}

function handedOver<T>(adding: AddingTo, { result, as }: Answered, use: (released: Released) => Promise<T>): Promise<T> {
  return withReleased(result, async ({ credentialId, secret }) => {
    refuseAfterLock(adding); // here, so that the secret is zeroed on that way out too
    return use({ ...as, credentialId, rpId: CURRENT_RP_ID, prfSecret: secret });
  });
}

type Called = Pick<Released, 'label' | 'attachment'>;

/** A released secret, and what to call its authenticator. */
interface Answered {
  readonly result: PrfResult;
  readonly as: Called;
}

/** What a row came to: an authenticator that answered, the reason to show the list again, or a stop. */
type Got = Answered | Said | undefined;

interface Said {
  readonly said: string;
  /** The person has read it in a question already. */
  readonly seen?: boolean;
}

interface Row extends vscode.QuickPickItem {
  readonly run: () => Promise<Got>;
}

/** The account's authenticators, read again each time: another window may have added one. Nothing goes on after a lock. */
async function inUseNow(adding: AddingTo): Promise<readonly AuthenticatorItem[]> {
  refuseAfterLock(adding);
  const items = await working('Looking for the fingerprints and security keys you use…', () => authenticatorsInUse(adding.storage, adding.accountId));
  refuseAfterLock(adding);
  return items;
}

/** Every authenticator the account's entries carry, once each. Every entry is looked at, also one without the mark: that can be lost, and a key that is missing here would be registered over. */
async function authenticatorsInUse(storage: StorageManager, accountId: string): Promise<readonly AuthenticatorItem[]> {
  const entries = storage.getNodes(accountId).filter(({ details }) => details !== undefined);
  const items = await someAtATime(entries, async ({ id }) => headersOf(await liveValues(storage, accountId, id)).flatMap(authenticatorsOf));
  return [...new Map(items.flat().map((item) => [item.id, item] as const)).values()];
}

function rowsFor(adding: AddingTo, known: readonly AuthenticatorItem[]): readonly Row[] {
  const hello: Row = { label: THIS_COMPUTER, detail: 'Only on Windows. Works on this computer only.', run: () => thisComputer(adding) };
  const keys = keyItems(known).map((item): Row => ({
    label: securityKeyName(item.label),
    detail: 'You use it on other entries already.',
    run: () => again(adding, 'cross-platform', [item.id], { label: item.label }, () => newKey(adding, known)), // under a name of its own: the entries still carry the one that did not answer
  }));
  const another: Row = { label: 'Another security key…', detail: 'Registers a new one. Two touches the first time.', run: () => newKey(adding, known) };
  return [...(helloWorksHere() ? [hello] : []), ...keys, another];
}

function ceremonyOf(adding: AddingTo, kind: AuthenticatorKind): EntryCeremony {
  return { accountId: adding.accountId, email: emailOf(adding.storage, adding.accountId), kind, what: adding.what };
}

const HELLO = { label: 'Windows Hello', attachment: PLATFORM } as const;

function thisComputer(adding: AddingTo): Promise<Got> {
  const own = helloCredentialsHere(adding.accountId);
  const register = (): Promise<Got> => newHello(adding);
  return own.length === 0 ? register() : again(adding, PLATFORM, own, HELLO, register);
}

/** An authenticator that is known: one touch. When it does not answer, the person decides what that means. */
async function again(adding: AddingTo, kind: AuthenticatorKind, ids: readonly string[], as: Called, register: () => Promise<Got>): Promise<Got> {
  const touch = (): Promise<Answered | Failed> => answered(adding, () => askForEntries(ceremonyOf(adding, kind), ids), as);
  let got = await touch();
  while ('failed' in got) {
    const answer = await vscode.window.showWarningMessage(describeError(got.failed), { modal: true }, TRY_AGAIN, REGISTER_AGAIN);
    refuseAfterLock(adding);
    if (answer !== TRY_AGAIN) {
      return answer === REGISTER_AGAIN ? register() : { said: describeError(got.failed), seen: true }; // back to the list, where another one can be chosen
    }
    got = await touch();
  }
  return got;
}

interface Failed {
  readonly failed: unknown;
}

const TRY_AGAIN = 'Try Again';
const REGISTER_AGAIN = 'Register Again';

/** One browser step — never started, and never asked about again, after a lock. */
async function answered(adding: AddingTo, ceremony: () => Promise<PrfResult>, as: Called): Promise<Answered | Failed> {
  refuseAfterLock(adding);
  try {
    const result = await ceremony();
    if (pinEpoch() !== adding.since) {
      result.secret.fill(0); // nobody gets it, and nothing is remembered about it
    }
    refuseAfterLock(adding);
    return { result, as };
  } catch (failed) {
    refuseAfterLock(adding);
    return { failed };
  }
}

function refuseAfterLock({ since }: AddingTo): void {
  if (pinEpoch() !== since) {
    throw new Interrupted();
  }
}

/** Remember which credential is this computer's; when that cannot be written, nobody gets the secret either. */
async function remembered(got: Answered, note: (credentialId: string) => Promise<void>): Promise<Answered> {
  try {
    await note(got.result.credentialId);
    return got;
  } catch (error) {
    got.result.secret.fill(0);
    throw error;
  }
}

/** Windows Hello, registered. When Windows has one of the known credentials already, that one is asked, once, and remembered as this computer's. */
async function newHello(adding: AddingTo): Promise<Got> {
  const made = await answered(adding, () => registerNew(adding, PLATFORM), HELLO);
  if ('result' in made) {
    return remembered(made, (id) => helloRegistered(adding.accountId, id));
  }
  return made.failed instanceof AlreadyRegistered ? knownHello(adding) : { said: describeError(made.failed) };
}

async function knownHello(adding: AddingTo): Promise<Got> {
  const ids = helloItems(await inUseNow(adding)).map(({ id }) => id);
  const got = await answered(adding, () => askForEntries(ceremonyOf(adding, PLATFORM), [...new Set([...ids, ...helloCredentialsHere(adding.accountId)])]), HELLO);
  return 'failed' in got ? { said: describeError(got.failed) } : remembered(got, (id) => helloAnswered(adding.accountId, id));
}

async function newKey(adding: AddingTo, known: readonly AuthenticatorItem[]): Promise<Got> {
  const label = await askedName(keyItems(known).map((item) => item.label));
  refuseAfterLock(adding);
  return label === undefined ? undefined : registeredKey(adding, label);
}

async function registeredKey(adding: AddingTo, label: string): Promise<Got> {
  const made = await answered(adding, () => registerNew(adding, 'cross-platform'), { label });
  return 'result' in made ? made : { said: made.failed instanceof AlreadyRegistered ? USED_ALREADY : describeError(made.failed) };
}

const USED_ALREADY = 'This security key is in use for your entries already. Choose it by its name.';

/** Register, with every known credential excluded. */
async function registerNew(adding: AddingTo, kind: AuthenticatorKind): Promise<PrfResult> {
  const inUse = (await inUseNow(adding)).map(({ id }) => id);
  return registerForEntries(ceremonyOf(adding, kind), [...new Set([...inUse, ...helloCredentialsHere(adding.accountId)])]);
}

async function askedName(known: readonly (string | undefined)[]): Promise<string | undefined> {
  const name = await vscode.window.showInputBox({
    title: 'A name for this security key',
    prompt: 'So that you know it in the list later, for example "Blue key".',
    ignoreFocusOut: true,
    validateInput: (value) => nameProblem(value, known),
  });
  return name === undefined || name.trim() === '' ? undefined : name.trim();
}
