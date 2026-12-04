import { describeError } from './describeError';
import { lockNotice } from './formPanels';
import type { VaultKeys } from './vaultKeys';

/**
 * Lock the vaults, and everything that must follow from it — out of `extension.ts` (#197, E2.1 review).
 *
 * <p>The idle timer and the *Lock Vaults* command differ only in what they say afterwards, so both go through
 * the one function this builds. It was an inline closure in `activate`, which a test could not drive: a
 * refactor that stopped calling `vaultKeys.lock()` there would have left every lock a notice and nothing else —
 * no window ended, no key wiped — with every test green. Here the dependencies are plain values, and the
 * guarantee ("it locks, it closes the forms, it says so") is a test.</p>
 *
 * <p>Not every road to a lock goes through here: a corporate deactivation calls `vaultKeys.lock()` directly
 * (`evictAndLock`), and what must follow from EVERY lock is hooked to the lock event (`VaultKeys.onDidLock`), not
 * to this function: the SSH windows end (`connectAgentToLock`) and the rows repaint (`repaintOnLock`, below).</p>
 */
export interface LockNowDeps {
  readonly vaultKeys: Pick<VaultKeys, 'lock'>;
  /** Closes the open forms, which hold a plaintext secret in their webview; answers how many it closed. */
  readonly closeForms: () => number;
  /** Tells the person (an information message). */
  readonly say: (message: string) => void;
}

/** `cause`: the idle timer says `idle`; *Lock Vaults* is the person's word for the whole machine (a bridge's hold, §4.7). */
export function makeLockNow(deps: LockNowDeps): (notice: string, cause?: 'idle' | 'person') => void {
  return (notice, cause = 'person') => {
    deps.vaultKeys.lock(cause);
    const closedForms = deps.closeForms();
    deps.say(lockNotice(notice, closedForms));
  };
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
