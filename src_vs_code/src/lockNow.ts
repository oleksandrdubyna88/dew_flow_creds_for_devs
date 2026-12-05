import { describeError } from './describeError';
import { lockNotice } from './formPanels';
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

export function makeLockNow(deps: LockNowDeps): (notice: string) => void {
  return (notice) => {
    const closingForms = deps.openForms();
    deps.vaultKeys.lock();
    deps.say(lockNotice(notice, closingForms));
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
