import { horizonKey, nodesKey, tombstonesKey } from './stateKeys';

/**
 * Which keys of the shared state live in one file, and what each key means to `SharedState` (#582). `vscode`-free.
 */

const TREE_KEYS = [nodesKey, tombstonesKey, horizonKey] as const;

/** An account's tree, its deletion records and its horizon: one change of the tree touches all three, so they are one file. */
export function treeFileOf(accountId: string): string {
  return `tree.${accountId}`;
}

/** The account whose tree file holds this key, or nothing for a key with a file of its own. */
export function accountOfTreeKey(key: string): string | undefined {
  const prefix = TREE_KEYS.map((keyOf) => keyOf('')).find((start) => key.startsWith(start));
  return prefix === undefined ? undefined : key.slice(prefix.length);
}

export function fileNameOf(key: string): string {
  const accountId = accountOfTreeKey(key);
  return accountId === undefined ? key : treeFileOf(accountId);
}

/** Every key a file of this name holds. */
export function keysOfFile(name: string): readonly string[] {
  const accountId = name.startsWith(treeFileOf('')) ? name.slice(treeFileOf('').length) : undefined;
  return accountId === undefined ? [name] : TREE_KEYS.map((keyOf) => keyOf(accountId));
}

export const ACCOUNTS_KEY = 'credSshManager.accounts';
export const DEVICE_ID_KEY = 'credSshManager.deviceId';
export const DEVICE_SEQ_KEY = 'credSshManager.deviceSeq';
export const TRUSTED_COMMANDS_KEY = 'credSshManager.trustedCommands';
export const ALWAYS_RUN_KEY = 'credSshManager.alwaysRunAfterRestart';
/** Where the agents' consent stamps live. */
export const STAMPS_KEY = 'credSshManager.mcpConsentStamps';
export const FORGOTTEN_KEY = 'credSshManager.mcpConsentForgotten';
/** Each with an account id after it. */
export const PINNED_SENDERS_KEY = 'credSshManager.pinnedSenderKeys';
export const PINNED_RECOVERY_KEY = 'credSshManager.pinnedOrgRecovery';
export const EXPANSION_KEY = 'credSshManager.expandedRows';
export const PICKS_KEY = 'credSshManager.folderRunPicks';
export const BACKUP_NOTICE_KEY = 'credSshManager.backupNoticeShown';
export const KEYRING_WARNING_KEY = 'credSshManager.keyringWarningShown';

/** What the person allowed on this computer. Never taken from a copy: without their file they count as not given, and the person is asked again. */
const GRANTS: ReadonlySet<string> = new Set([TRUSTED_COMMANDS_KEY, ALWAYS_RUN_KEY, STAMPS_KEY]);

export const isGrant = (key: string): boolean => GRANTS.has(key);

/** The digests of what was copied into `globalState` (`sharedStateCopy.ts`): in the files only. */
export const COPIES_KEY = 'credSshManager.copies';
/** In `globalState` only: a copy was made there, so it is no longer where the truth is. */
export const COPY_MADE_KEY = 'credSshManager.copyMade';

/** What only this computer's view is made of: lost at an uninstall without harm, so it is not copied. */
const NOT_COPIED: ReadonlySet<string> = new Set([COPIES_KEY, COPY_MADE_KEY, EXPANSION_KEY, PICKS_KEY, BACKUP_NOTICE_KEY, KEYRING_WARNING_KEY]);

export const isCopied = (key: string): boolean => !NOT_COPIED.has(key);
