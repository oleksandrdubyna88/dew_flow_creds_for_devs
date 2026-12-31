import * as vscode from 'vscode';
import { autoLockMinutesSetting } from './autoLockSetting';
import { BlockedAccounts } from './blockedAccounts';
import type { ProfileChange } from './profileChanges';
import type { StorageManager } from './storageManager';
import { describeError } from './describeError';
import { isLockShareKey } from './lockRecord';
import { lockStampIn } from './lockSignal';
import type { LockOrigin } from './sharedLock';
import type { VaultKeys } from './vaultKeys';
import type { LockNews, VaultLockPlace } from './vaultLock';

/**
 * The `vscode` half of the lock that every window of this computer shares (#464): where the stamp lives, what a person reads, and the
 * timers. The rules are in `sharedLock.ts`.
 */

/** How often a window looks for a lock made elsewhere when nothing else asks. */
const LOOK_EVERY_MS = 2_000;
/** The idle time is measured in tens of minutes, so a minute of drift costs nothing. */
const IDLE_CHECK_MS = 60_000;

interface LogWriter {
  info(source: string, message: string): void;
  warn(source: string, message: string): void;
}

type Show = 'error' | 'warning' | 'info';

/** The words for each piece of news. */
export const LOCK_NEWS: { readonly [K in LockNews]: { readonly show: Show; readonly text: (reason: string) => string } } = {
  'others-not-locked': {
    show: 'error',
    text: (reason) => `The vaults are locked in this VS Code window, but the other VS Code windows could NOT be told (${reason}). Vaults, Remote Bridges and SSH signing windows open in them stay open: lock the vaults in each of them, or close them.`,
  },
  'others-not-opened': {
    show: 'warning',
    text: (reason) => `The vaults are open in this VS Code window only: the other windows could not be told (${reason}). Unlock in them too, or lock and unlock again here.`,
  },
  unreadable: {
    show: 'warning',
    text: (reason) => `The vaults were locked in this VS Code window, because it cannot read whether another window locked them (${reason}).`,
  },
  'opened-alone': {
    show: 'info',
    text: () => 'Unlocked in this VS Code window only. The PIN, the security key or the recovery code of a synced vault unlocks every window.',
  },
  'lock-arrived': {
    show: 'warning',
    text: () => 'The vaults were locked while you were unlocking, so they stay locked. Unlock again.',
  },
};

const SHOW: { readonly [K in Show]: (text: string) => void } = {
  error: (text) => void vscode.window.showErrorMessage(text),
  warning: (text) => void vscode.window.showWarningMessage(text),
  info: (text) => void vscode.window.showInformationMessage(text),
};

/** The place of the shared lock in production: the stamp in the extension's storage folder, the setting, and messages to the person. */
export function lockPlace(storageDir: string, log: LogWriter): VaultLockPlace {
  return {
    stamp: lockStampIn(storageDir, (line) => log.info('lock', line)),
    idleMinutes: autoLockMinutesSetting,
    wait: (ms) => new Promise((resolve) => setTimeout(resolve, ms)),
    tell: (news, reason) => {
      const { show, text } = LOCK_NEWS[news];
      log.info('lock', reason === '' ? news : `${news}: ${reason}`);
      SHOW[show](text(reason));
    },
  };
}

export interface LockWiring {
  readonly secrets: Pick<vscode.SecretStorage, 'onDidChange'>;
  readonly vaultKeys: Pick<VaultKeys, 'start' | 'lockShareChanged' | 'isLocked' | 'clearCache' | 'onDidLock' | 'onDidUnlock'>;
  readonly blocked: BlockedAccounts;
  readonly storage: Pick<StorageManager, 'getAccounts' | 'onDidChangeProfile'>;
  readonly log: LogWriter;
}

/** Join this window to the others: hear what they store, look at the stamp every 2 s, and find out whether the vaults are open. */
export function wireSharedLock(wiring: LockWiring): { readonly started: Promise<void>; dispose(): void } {
  const { secrets, vaultKeys, blocked, storage, log } = wiring;
  const failed = (error: unknown): void => log.warn('lock', `the state shared by the VS Code windows could not be followed: ${describeError(error)}`);
  const heard = secrets.onDidChange((event) => {
    if (isLockShareKey(event.key)) {
      void Promise.all([vaultKeys.lockShareChanged(event.key), blocked.changed(event.key)]).catch(failed);
    }
  });
  const forgotten = storage.onDidChangeProfile((change) => forgetRemoved(blocked, change), failed);
  const look = setInterval(() => void vaultKeys.isLocked(), LOOK_EVERY_MS);
  let starting = true; // a window that starts while the vaults are open just starts open: nothing happened that a person must be told
  const notices = [
    vaultKeys.onDidLock((origin) => {
      log.info('lock', `the vaults are locked in this window; by: ${origin.by}`);
      sayLock(origin);
    }),
    vaultKeys.onDidUnlock(({ followed }) => {
      log.info('lock', `the vaults are open in this window; ${followed ? 'another window has them open' : 'unlocked here'}`);
      sayUnlock(followed && !starting);
    }),
  ];
  const started = blocked
    .load(storage.getAccounts().map((account) => account.accountId))
    .then(() => vaultKeys.start())
    .then(() => log.info('lock', `this window starts ${vaultKeys.isLocked() ? 'locked' : 'open'}`))
    .catch(failed)
    .finally(() => (starting = false));
  return {
    started,
    dispose: () => {
      clearInterval(look);
      forgotten();
      [heard, ...notices].forEach((one) => one.dispose());
    },
  };
}

/** An account that was removed from this computer leaves no mark behind. */
function forgetRemoved(blocked: BlockedAccounts, change: ProfileChange): void {
  if (change.whole && change.accountId !== undefined) {
    blocked.remove(change.accountId);
  }
}

/** Said in every window that follows (the owner's choice, 2026-12-30): a person finds the reason in each window they come to. */
function sayLock(origin: LockOrigin): void {
  if (origin.by === 'elsewhere') {
    void vscode.window.showInformationMessage('Vaults locked: they were locked in another VS Code window of this computer.');
  }
}

function sayUnlock(followed: boolean): void {
  if (followed) {
    void vscode.window.showInformationMessage('Vaults open: they were unlocked in another VS Code window of this computer.');
  }
}

/**
 * The idle lock. Asked every minute, and at once when a person uses the vaults after the time is over: that use locks them instead of
 * waking them up. One check at a time: a second click must not start a second one.
 */
export function wireIdleLock(vaultKeys: Pick<VaultKeys, 'surelyDueForAutoLock' | 'onLateUse'>, lockNow: (notice: string) => void): { dispose(): void } {
  let running: Promise<boolean> | undefined;
  const lockIfDue = async (): Promise<boolean> => {
    const minutes = autoLockMinutesSetting();
    const due = await vaultKeys.surelyDueForAutoLock(minutes);
    if (due) {
      lockNow(`Vaults locked after ${minutes} minutes idle. Local credentials still work; sync resumes when you unlock.`);
    }
    return due;
  };
  const check = (): Promise<boolean> => (running ??= lockIfDue().finally(() => (running = undefined)));
  vaultKeys.onLateUse = check;
  const timer = setInterval(() => void check(), IDLE_CHECK_MS);
  return { dispose: () => clearInterval(timer) };
}
