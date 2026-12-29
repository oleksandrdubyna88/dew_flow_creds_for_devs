import assert from 'node:assert/strict';
import { test } from 'node:test';
import { NoticeMemory } from '../backupNotice';
import { BackupWatchHost, checkBackups } from '../backupWatch';
import { CorpPolicyState, MOST_RESTRICTIVE_POLICY } from '../corpPolicy';
import { BackupStatus } from '../orgBackupClient';
import { StoredAccount } from '../types';

/**
 * The watch's three rules, each of which exists because breaking it produces a notice people learn
 * to dismiss — and a dismissed notice is the same as no notice at all on the day it matters.
 */

const NOW = 1_757_260_800_000;

const anna: StoredAccount = { accountId: 'acct-1', email: 'anna@corp.com', provider: 'microsoft' };
const bob: StoredAccount = { accountId: 'acct-2', email: 'bob@corp.com', provider: 'microsoft' };

/**
 * A whole `CorpPolicyState`, not a cast.
 *
 * <p>`{ isAdmin } as CorpPolicyState` compiles today and goes on compiling the day the interface
 * gains a required field — and what appears instead is a runtime failure in every test that used
 * the fixture, none of them pointing at the interface that changed
 * (`.agents/conventions/typescript/doctrine.md` rule 3). Real defaults cost four lines and fail at
 * the compiler instead.</p>
 */
function policy(isAdmin: boolean): CorpPolicyState {
  return {
    corpMode: true,
    role: isAdmin ? 'admin' : 'member',
    isOfficer: false,
    isAdmin,
    active: true,
    policy: MOST_RESTRICTIVE_POLICY,
    policyFromServer: true,
    projects: [],
    pendingFolderRemovals: [],
    leaseHours: 0,
    fetchedAt: NOW,
  };
}

const BASE: BackupStatus = {
    configured: true,
    keyState: 'Absent',
    scheduleHourUtc: 3,
    retentionDays: 30,
    lastRunAt: 0,
    lastResult: 'never run',
    lastError: '',
    running: false,
    localArchiveBytes: 0,
    localArchiveName: '',
  targets: [],
};

function status(over: Partial<BackupStatus> = {}): BackupStatus {
  return { ...BASE, ...over };
}

interface World {
  readonly host: BackupWatchHost;
  readonly shown: string[];
  readonly reads: string[];
  /** What the host has persisted so far. Read-only here: only the host writes it. */
  readonly memory: NoticeMemory;
  /** How many times it was persisted — the difference between "settled" and "written per account". */
  readonly writes: number;
}

function world(
  answers: (account: StoredAccount) => Promise<BackupStatus>,
  memory: NoticeMemory = {},
  hasClient = true,
): World {
  const shown: string[] = [];
  const reads: string[] = [];
  // A one-field box rather than `as unknown as World`. The host's closures need somewhere mutable to
  // keep the persisted map, and the World the caller reads needs the same place — a cast would have
  // bought that by turning the compiler off for this shape, which is the pattern the doctrine names.
  const box: { memory: NoticeMemory; writes: number } = { memory, writes: 0 };
  const host: BackupWatchHost = {
    clientFor: () => (hasClient ? reader(answers, reads) : undefined),
    shown: () => box.memory,
    remember: (next) => {
      box.memory = next;
      box.writes += 1;
      return Promise.resolve(undefined);
    },
    show: (message) => shown.push(message),
    now: () => NOW,
  };
  return {
    host,
    shown,
    reads,
    get memory(): NoticeMemory {
      return box.memory;
    },
    get writes(): number {
      return box.writes;
    },
  };
}

/** A status reader that records who it was asked about. */
function reader(
  answers: (account: StoredAccount) => Promise<BackupStatus>,
  reads: string[],
): { readStatus: (account: StoredAccount) => Promise<BackupStatus> } {
  return {
    readStatus: (account) => {
      reads.push(account.email);
      return answers(account);
    },
  };
}


test('two unhappy deployments interrupt ONCE, with both names in the message', async () => {
  const w = world(() => Promise.resolve(status()));

  await checkBackups(w.host, new Map([[anna, policy(true)], [bob, policy(true)]]));

  assert.equal(w.shown.length, 1, 'one popup, never one per account');
  assert.match(w.shown[0], /anna@corp\.com/);
  assert.match(w.shown[0], /bob@corp\.com/);
});
