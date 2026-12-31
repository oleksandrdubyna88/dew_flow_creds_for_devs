import { describeError } from './describeError';
import { lockNotice } from './formPanels';
import { forgetAllPins, lookBeforeGrants } from './pinSession';
import type { VaultKeys } from './vaultKeys';

/**
 * Lock the vaults, and tell the person — out of `extension.ts` (#197, E2.1 review).
 *
 * <p>The idle timer and the *Lock Vaults* command differ only in what they say afterwards, so both go through the one
 * function this builds. It was an inline closure in `activate`, which a test could not drive: a refactor that stopped
 * calling `vaultKeys.lock()` there would have left every lock a notice and nothing else — no window ended, no key
 * wiped — with every test green. Here the dependencies are plain values, and the guarantee ("it locks, it says what
 * the lock closed") is a test.</p>
 *
 * <p>Not every road to a lock goes through here: a corporate deactivation calls `vaultKeys.lock()` directly
 * (`evictAndLock`). So nothing that must follow from EVERY lock is done here; it is hooked to the lock event
 * (`VaultKeys.onDidLock`): the SSH windows end (`connectAgentToLock`), the rows repaint (`repaintOnLock`, below) and
 * the open forms close (`closeFormsOnLock`, below; #258). What this function adds is the sentence, which needs the
 * number of forms the lock is about to close.</p>
 */
export interface LockNowDeps {
  readonly vaultKeys: Pick<VaultKeys, 'lock'>;
  /**
   * How many forms are open right now. Asked BEFORE the lock, because the lock event closes them (`closeFormsOnLock`)
   * and a count taken afterwards would always be 0 — a notice that silently lost the typed input it names.
   */
  readonly openForms: () => number;
  /** Tells the person (an information message). */
  readonly say: (message: string) => void;
}

/** Said when the lock could not be shared; an error message beside it says what to do about the other windows. */
const THIS_WINDOW_ONLY = 'Vaults locked in this VS Code window.';

export function makeLockNow(deps: LockNowDeps): (notice: string) => void {
  return (notice) => {
    const closingForms = deps.openForms();
    const othersTold = deps.vaultKeys.lock();
    deps.say(lockNotice(othersTold ? notice : THIS_WINDOW_ONLY, closingForms));
  };
}

/**
 * Every lock closes the open forms, whoever locked (#258). A form holds a plaintext secret in its webview, and a
 * corporate deactivation calls `vaultKeys.lock()` directly (`evictAndLock`), so a close that lived in `lockNow` left
 * the forms on screen with the vaults locked. Hooked to the lock event, as the SSH windows and the repaint are, so no
 * road can forget it. `closeAll` never throws: one panel that will not close does not keep the rest open.
 */
export function closeFormsOnLock(
  vaultKeys: { onDidLock: (listener: () => void) => { dispose(): void } },
  forms: { closeAll(): number },
): { dispose(): void } {
  return vaultKeys.onDidLock(() => void forms.closeAll());
}

/**
 * Every lock forgets every entry-PIN grant, whoever locked, and so does a sign-out (#446).
 *
 * <p>`pinSession` says the vault's own lock is the only timer a grant has, and `forgetAllPins` had no caller outside
 * the tests: after a lock and an unlock, a PIN-protected entry opened again without asking. Hooked to the lock event,
 * as the SSH windows and the open forms are, so the idle timer, *Lock Vaults* and a corporate deactivation all end
 * the grants. *Sign Out / Remove Account* locks nothing, so the grants also end on the storage's account-removal
 * change (`whole`): this window's removal, a half-done one a sweep finishes, and one another window made — heard at
 * the latest when a grant is next read, because `grantedOpener` looks at other windows first (`lookBeforeGrants`, the
 * storage's own look, as the SSH agent takes before a listing). A removal that fails part-way (`removal: 'failed'`)
 * fails closed the same way. Every grant goes, of every account, as on a lock — the cost is one PIN box more.</p>
 *
 * <p>Subscribed in `activate` before any command is registered, so no grant can exist before it.</p>
 */
export function forgetPinsOnLockOrSignOut(
  vaultKeys: { onDidLock: (listener: () => void) => { dispose(): void } },
  storage: {
    onDidChangeProfile(listener: (change: { readonly whole?: true; readonly removal?: 'failed' }) => void, onFault: (error: unknown) => void): () => void;
    catchUpWithOtherWindows(also?: readonly string[]): void;
  },
  log: { warn(source: string, message: string): void },
): { dispose(): void } {
  const lock = vaultKeys.onDidLock(() => forgetAllPins());
  const look = lookBeforeGrants((accountId) => lookElsewhere(storage, accountId, log));
  const unsubscribe = storage.onDidChangeProfile(
    (change) => {
      if (change.whole === true || change.removal === 'failed') {
        forgetAllPins();
      }
    },
    // A removal nobody could confirm fails closed: every grant goes before the fault is written down.
    (error) => {
      forgetAllPins();
      log.warn('pin', `a profile change could not be handled, so every entry PIN this window remembered was forgotten: ${describeError(error)}`);
    },
  );
  return {
    dispose: () => {
      lock.dispose();
      look.dispose();
      unsubscribe();
    },
  };
}

/**
 * The look a grant read takes first: other windows' writes and removals, this account's removal included (`also`),
 * told as changes now — so a removal made elsewhere reaches the listener above before the grant is read. A look that
 * throws fails closed: every grant goes, and the fault is logged.
 */
function lookElsewhere(storage: { catchUpWithOtherWindows(also?: readonly string[]): void }, accountId: string, log: { warn(source: string, message: string): void }): void {
  try {
    storage.catchUpWithOtherWindows([accountId]);
  } catch (error) {
    forgetAllPins();
    log.warn('pin', `other windows' changes could not be read, so every entry PIN this window remembered was forgotten: ${describeError(error)}`);
  }
}

/**
 * Every lock repaints, whoever locked. A corporate deactivation calls `vaultKeys.lock()` directly (`evictAndLock`)
 * and skips `lockNow`, so its account row kept the green "unlocked" icon until the next repaint (CodeRabbit, #400).
 *
 * <p>A repaint that fails (a keychain read in `refreshReadiness` rejected) is written to the diagnostic log, and the
 * rows stay as they were until the next sync cycle repaints them; the lock itself is done. It is never an unhandled
 * rejection (CodeRabbit and coai, #400).</p>
 */
export function repaintOnLock(
  vaultKeys: { onDidLock: (listener: () => void) => { dispose(): void } },
  refreshReadiness: () => Promise<unknown>,
  log: { warn(source: string, message: string): void },
): { dispose(): void } {
  return vaultKeys.onDidLock(() => {
    refreshReadiness().catch((error: unknown) =>
      log.warn('lock', `the vaults are locked, but the account rows were not repainted: ${describeError(error)}`),
    );
  });
}

/** Another window's unlock opened this one (#464): the rows and the status bar still say "locked". This window's own unlock repaints by itself. */
export function repaintOnFollowedUnlock(
  vaultKeys: { onDidUnlock: (listener: (origin: { readonly followed: boolean }) => void) => { dispose(): void } },
  refreshReadiness: () => Promise<unknown>,
  log: { warn(source: string, message: string): void },
): { dispose(): void } {
  return vaultKeys.onDidUnlock(({ followed }) => {
    if (followed) {
      refreshReadiness().catch((error: unknown) => log.warn('lock', `the vaults are open, but the account rows were not repainted: ${describeError(error)}`));
    }
  });
}
