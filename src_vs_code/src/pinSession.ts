import type { EntryKey, Opener } from './entryKey';

/**
 * The PIN a person has already typed for one entry, remembered until the vault locks or this window closes.
 *
 * <p>Asking again for every field of the entry somebody just unlocked is how a prompt becomes a
 * reflex, and a prompt people type through without reading has stopped being a decision. So the
 * answer is remembered — and remembered in the smallest place that can hold it.</p>
 *
 * <p><b>What "smallest" means, exactly.</b> A module-level Map in the extension host: not
 * `globalState`, not `SecretStorage`, not a file. A grant that survives a reload is a PIN written
 * to disk, and the whole point of the wrap is that the PIN is in one person's head. Three reviewers
 * asked what the lifetime is, so it is written down here rather than implied:</p>
 *
 * <ul>
 *   <li><b>Per extension host.</b> A reload, a host restart and a crash each end every grant. Two
 *       windows of one profile hold two independent grants, because they are two processes.</li>
 *   <li><b>Read at the moment of USE.</b> A grant taken at the start of a long operation and spent
 *       at the end can be gone by then; callers ask here every time and treat a miss as a fresh
 *       question, never as a failure and never as corruption.</li>
 *   <li><b>No idle timer.</b> A timeout that re-asks mid-task trains people to type through the
 *       box. The vault's own lock is the timer that matters — `forgetAllPins` runs with every lock and with a
 *       sign-out, through `forgetPinsOnLockOrSignOut` in `lockNow.ts` (#446).</li>
 * </ul>
 *
 * <p>Pure of `vscode`, so the lifetime is a test rather than a claim.</p>
 */

/**
 * account + entry -> what opened it in this window: its PIN, or — for an entry with a fingerprint or a security
 * key (#290) — the entry's own key and NO PIN. A key is a Buffer, and it is zeroed whenever it leaves this map.
 *
 * <p>Keyed by BOTH, and a reviewer was right to insist. Ids are UUIDs, so a collision is not an
 * accident — but a RESTORE puts one id into two profiles, which this repository already has a test
 * for elsewhere ("the flag is scoped to the account, because a restore can put one id into two
 * profiles"). A grant keyed by the id alone would carry one profile's PIN into another's entry, and
 * if the two PINs happened to match it would open silently.</p>
 */
const granted = new Map<string, Opener>();

/**
 * The one place the composite key is spelled, so no caller can build a different one.
 *
 * <p>Exported for `pinAttempts`, which counts wrong PINs under exactly this key: a counter keyed by
 * the id alone would let one profile's guesses cool down another profile's entry, the same
 * restore-puts-one-id-into-two-profiles case the grant is keyed against.</p>
 */
export function entryPinKey(accountId: string, entityId: string): string {
  return `${accountId}\u0000${entityId}`;
}

const keyOf = entryPinKey;

/**
 * How many times every grant was forgotten at once (#446, coai plan gate). A question for a PIN can be open
 * when the vault locks or an account is removed, and the person finishes typing afterwards: a grant stored then
 * would outlive the event that was meant to end it. So a question takes the epoch when it starts, and its grant is
 * stored only while the epoch is still that one. One counter for every account, because every such event forgets
 * every account's grants (`forgetPinsOnLockOrSignOut`).
 */
let epoch = 0;

/** The epoch a question for a PIN starts in — take it BEFORE the box opens and hand it to `grantPin`. */
export function pinEpoch(): number {
  return epoch;
}

/**
 * Remember what opened this entry. Called only after the PIN has actually opened something.
 *
 * <p>`since` is the epoch the question started in (`pinEpoch`), and it is required, so the compiler holds every
 * caller to it. When everything was forgotten after the question began, nothing is stored and the answer is
 * `false`: the next opening asks again.</p>
 */
export function grantPin(accountId: string, entityId: string, pin: string, since: number): boolean {
  return remember(accountId, entityId, pin, since);
}

/** The same for the key an authenticator released (#290). Refused after a lock or a sign-out, and then zeroed at once. */
export function grantEntryKey(accountId: string, entityId: string, key: EntryKey, since: number): boolean {
  return remember(accountId, entityId, key, since);
}

function remember(accountId: string, entityId: string, opener: Opener, since: number): boolean {
  if (since !== epoch) {
    zeroed(opener);
    return false;
  }
  put(keyOf(accountId, entityId), opener);
  return true;
}

/**
 * The entry's key in place of the PIN it was opened with. Only over that very PIN: after a lock, a sign-out or a
 * forget there is nothing to replace, and the key is zeroed instead of remembered.
 */
export function exchangePin(accountId: string, entityId: string, pin: string, key: EntryKey): void {
  if (granted.get(keyOf(accountId, entityId)) === pin) {
    put(keyOf(accountId, entityId), key);
  } else {
    key.forget();
  }
}

/** The one write into the map: what stood there before is zeroed. */
function put(at: string, opener: Opener): void {
  const before = granted.get(at);
  granted.set(at, opener);
  if (before !== opener) {
    zeroed(before);
  }
}

function zeroed(opener: Opener | undefined): void {
  if (typeof opener === 'object') {
    opener.forget();
  }
}

/**
 * What reading a grant looks at first: whether another window removed this account (#446). Another window's removal
 * changes only the shared memento, which has no change event, so this window hears of it when it LOOKS — and the
 * moment a grant is about to be used is a moment to look, as the SSH agent looks before a listing. Installed by
 * `forgetPinsOnLockOrSignOut`; until then nothing is looked at.
 */
let lookFirst: (accountId: string) => void = () => undefined;

/** Install the look `grantedOpener` takes first; the answer uninstalls it (only if it is still the one installed). */
export function lookBeforeGrants(look: (accountId: string) => void): { dispose(): void } {
  lookFirst = look;
  return {
    dispose: () => {
      if (lookFirst === look) {
        lookFirst = () => undefined;
      }
    },
  };
}

/** What opens this entry, or nothing — and nothing means ASK, never "it failed". Looks at other windows first. */
export function grantedOpener(accountId: string, entityId: string): Opener | undefined {
  lookFirst(accountId); // a removal found here forgets every grant before the read below
  return granted.get(keyOf(accountId, entityId));
}

/**
 * Forget one entry's PIN, or its key.
 *
 * <p>Called when the entry stops being protected, when a PIN is replaced, and when a wrap refuses
 * to open with what is remembered — a stale grant that keeps failing is worse than no grant, since
 * it turns "type your PIN" into "this entry is broken".</p>
 */
export function forgetPin(accountId: string, entityId: string): void {
  zeroed(granted.get(keyOf(accountId, entityId)));
  granted.delete(keyOf(accountId, entityId));
}

/**
 * Forget what was looked at and found old — and only that. The look reads the entry's values, and the person can lock
 * and open the entry again meanwhile: another key or another PIN they opened it with then is not what was judged, and
 * stays (#290). The same PIN typed again is the same text, so it goes too, and the entry asks once more.
 */
export function forgetOpener(accountId: string, entityId: string, judged: Opener): void {
  if (granted.get(keyOf(accountId, entityId)) === judged) {
    forgetPin(accountId, entityId);
  }
}

/** Everything, at once: what every vault lock and every sign-out call (`forgetPinsOnLockOrSignOut`, #446). */
export function forgetAllPins(): void {
  epoch += 1; // a question still open now stores nothing when it is answered
  granted.forEach(zeroed);
  granted.clear();
  waiting.forEach((tell) => tell());
}

/** Questions that wait somewhere they cannot look at the epoch themselves: a page in the browser (#290). */
const waiting = new Set<() => void>();

/** Hear of the next {@link forgetAllPins}, for as long as the question is open. The answer stops the listening. */
export function whenAllForgotten(tell: () => void): { dispose(): void } {
  waiting.add(tell);
  return { dispose: () => void waiting.delete(tell) };
}

/** How many grants are held — for the tests, and for a diagnostic that must never print a PIN. */
export function grantCount(): number {
  return granted.size;
}
