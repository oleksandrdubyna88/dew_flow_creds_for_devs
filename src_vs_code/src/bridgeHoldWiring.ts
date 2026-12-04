import * as os from 'node:os';
import * as nodePath from 'node:path';
import { BridgeHolds, HOLDS_DIR, type HoldCause, type HoldReading, type HoldVerdict, keysToHold, nodeHoldFs } from './bridgeHolds';
import { BridgeOptIns } from './bridgeOptIns';
import { splitBridgeKey } from './bridgeSessions';
import type { StoredAccount } from './types';

/**
 * Where the holds meet this window (`todo/PLAN_bridge_m7_findings.md`, H): what a lock writes and closes, and what clause 5 reads for this
 * window. No `vscode`: the vault's answers arrive as functions.
 */

export interface HoldWindow {
  readonly holds: BridgeHolds;
  /** The cause of the lock that just landed (`VaultKeys.lastLock`). */
  readonly lastLock: () => { readonly cause: HoldCause; readonly accountId?: string };
  /** `os.uptime()` at the last person's act in this window (`VaultKeys.lastPersonActUptime`). */
  readonly personActUptime: () => number | undefined;
  /** Whether an account is active: its corporate block lifted (the standing gate answers ''). */
  readonly accountActive: (accountId: string) => boolean;
  /** The bridges opened and not Closed, as keys (the restore records). */
  readonly recordKeys: () => readonly string[];
  readonly log: (line: string) => void;
  /** Where a failure the person must see goes (a warning); the log when absent. */
  readonly warn?: (line: string) => void;
  /** Injected by a test; the kernel's uptime in seconds, and the platform whose reboot it can tell. */
  readonly uptime?: () => number | undefined;
  readonly platform?: NodeJS.Platform;
  readonly now?: () => number;
}

/** What the hold window reads of the vault (`VaultKeys`). */
export interface HoldVault {
  lastLock(): { readonly cause: HoldCause; readonly accountId?: string };
  lastPersonActUptime(): number | undefined;
  readonly standingOf: ((account: StoredAccount) => string) | undefined;
}

/** This window's holds over the shared storage folder: the restore records are the opt-in file every window reads. */
export function holdWindowOf(storageDir: string, vault: HoldVault, _accountOf: (accountId: string) => StoredAccount | undefined, log: (line: string) => void, warn?: (line: string) => void): HoldWindow {
  const optIns = new BridgeOptIns(storageDir, log);
  return {
    holds: new BridgeHolds(nodePath.join(storageDir, HOLDS_DIR), nodeHoldFs()),
    lastLock: () => vault.lastLock(),
    personActUptime: () => vault.lastPersonActUptime(),
    // §4.7 lifts a corporate hold when the server says the account is active again. This window's standing reads a CACHED policy that
    // can say active after an eviction (the eviction comes from the login-key route, not the policy), so here no reading lifts it: a
    // corporate hold ends with Close until a policy read newer than the hold is wired (the M7 review, 2026-12-04; a follow-up).
    accountActive: () => false,
    recordKeys: () => optIns.list().map((optIn) => `${optIn.accountId}:${optIn.serverId}`),
    log,
    warn,
  };
}

/** The vault as a window's holds use it: what clause 5 reads, a person's act, and the idle clock's arm. */
export interface WindowHoldsVault extends HoldVault {
  noteUserActivity(): void;
  armIdleClock(): void;
}

/** What the commands use of the holds: clause 5, Close's removal, Open as a person's act, and a claim's arm of the idle clock. */
export interface AgentHolds {
  readonly verdict: (key: string) => HoldVerdict;
  remove(key: string): void;
  /** A claim succeeded: the hold this window's act had cleared goes (`BridgeHolds.clearAfterClaim`). */
  claimed(key: string): void;
  personAct(): void;
  armIdleClock(): void;
}

export interface WindowHolds {
  readonly window: HoldWindow;
  readonly verdict: (key: string) => HoldVerdict;
  readonly agent: AgentHolds;
}

/**
 * This window's holds, or `undefined` with the new flow off (§4.5: then a lock does what it did before). `vault` is read late: the vault
 * object is made after the bridges at activation.
 */
export function windowHoldsOf(flowOn: boolean, storageDir: string, vault: () => WindowHoldsVault, accountOf: (accountId: string) => StoredAccount | undefined, log: (line: string) => void, warn?: (line: string) => void): WindowHolds | undefined {
  if (!flowOn) {
    return undefined;
  }
  const late: HoldVault = { lastLock: () => vault().lastLock(), lastPersonActUptime: () => vault().lastPersonActUptime(), get standingOf() { return vault().standingOf; } };
  const window = holdWindowOf(storageDir, late, accountOf, log, warn);
  const verdict = holdVerdictOf(window);
  return { window, verdict, agent: { verdict, remove: (key) => window.holds.remove(key), claimed: (key) => window.holds.clearAfterClaim(key, readingOf(window)), personAct: () => vault().noteUserActivity(), armIdleClock: () => vault().armIdleClock() } };
}

/** What this window's sessions must offer a lock. */
export interface HeldSessions {
  keys(): readonly string[];
  lockAll(): void;
  close(key: string): Promise<boolean>;
}

/** Clause 5 for this window: whether `key` is held, read fresh. A read that throws is held (it fails toward held). */
export function holdVerdictOf(window: HoldWindow): (key: string) => HoldVerdict {
  return (key) => {
    try {
      return window.holds.verdict(key, readingOf(window));
    } catch (error) {
      window.log(`the hold of ${key} could not be read, so it counts as held: ${String(error)}`);
      return { held: true, cause: 'person', lockedAt: undefined };
    }
  };
}

function readingOf(window: HoldWindow): HoldReading {
  return {
    uptimeNow: (window.uptime ?? os.uptime)(),
    // §4.7: only Windows reads a reboot from the uptime; WSL, a container and macOS refuse it.
    rebootReadable: (window.platform ?? process.platform) === 'win32',
    personActUptime: window.personActUptime(),
    accountActive: window.accountActive,
  };
}

/**
 * The listener of every lock (`VaultKeys.onDidLock`), in the order §4.7 sets: the holds are written FIRST, synchronously, so a crash
 * after it leaves a hold and never an unheld bridge; then every connection of this window ends (as before); then each bridge this window
 * owns and whose hold was written is closed, which lets its owner lock go so the hold, not the lock, keeps it closed (F-M7-1). Its restore
 * record stays: a lock is not a Close. A bridge whose hold could not be written keeps its owner lock and waits for the unlock, as before.
 */
export function holdOnLock(window: HoldWindow, sessions: HeldSessions): () => void {
  return () => {
    const { cause, accountId } = window.lastLock();
    const owned = sessions.keys();
    const written = writeHolds(window, cause, owned, accountId);
    sessions.lockAll();
    for (const key of owned.filter((one) => written.has(one))) {
      void sessions.close(key).catch((error: unknown) => window.log(`the bridge ${key} is held but did not close: ${String(error)}`));
    }
  };
}

function writeHolds(window: HoldWindow, cause: HoldCause, owned: readonly string[], accountId: string | undefined): Set<string> {
  const { local, corporate } = keysToHold(cause, owned, window.recordKeys(), (key) => splitBridgeKey(key).accountId, accountId);
  const at = { lockedAt: (window.now ?? Date.now)(), uptimeAtLock: (window.uptime ?? os.uptime)() ?? 0 };
  const written = new Set<string>();
  const write = (key: string, holdCause: HoldCause, account?: string): void => {
    try {
      window.holds.write({ key, cause: holdCause, ...(account === undefined ? {} : { accountId: account }), ...at });
      written.add(key);
    } catch (error) {
      // Visible, not only logged at info: for a bridge another window owns nothing else stops it (coai code review, 2026-12-04).
      (window.warn ?? window.log)(`the hold of ${key} could not be written: a bridge this window owns keeps its owner lock and waits for the unlock; one another window owns stays up until it is closed there: ${String(error)}`);
    }
  };
  // A corporate lock locks the whole window: its own other bridges are held as an idle lock would hold them.
  local.forEach((key) => write(key, cause === 'corporate' ? 'idle' : cause));
  corporate.forEach((key) => write(key, 'corporate', accountId));
  return written;
}

/** The row's words for a held bridge (§4.7, "What a person sees"). */
export function heldWords(verdict: HoldVerdict): string | undefined {
  if (!verdict.held) {
    return undefined;
  }
  if (verdict.cause === 'corporate') {
    return 'locked: the account is blocked';
  }
  const at = verdict.lockedAt === undefined ? '' : ` at ${new Date(verdict.lockedAt).toLocaleTimeString()}`;
  return `locked${at}; unlock or Open here to bring it back`;
}
