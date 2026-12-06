import { describeError } from './describeError';
import { wallTime } from './requestTime';

/**
 * What a manual Sync Now says when it is done (issue #160), kept pure.
 *
 * <p>A change saved in an entry's form is pushed by a cycle that runs a few seconds later with no message —
 * the background one, when `credSshManager.autoSync` is on. The person's own click then finds nothing left to
 * do, and the old sentence for that, "pulled changes for 0 profile(s), pushed the vault for 0 profile(s)",
 * read as "your change was not synced". It was. So when there is nothing to do, the sentence says when the
 * vault was last pushed and by what, which is the fact the person was looking for.</p>
 *
 * <p>The time takes its offset as a NUMBER, like `requestTime.ts`, so a test does not depend on the zone of the
 * machine that runs it.</p>
 */

/** What started a cycle: the person's click, a background timer, or another command of theirs (`while …`). */
export type PushTrigger = 'manual' | 'background' | { readonly while: string };

/** The last time this machine wrote an account's vault to its sync location. */
export interface PushRecord {
  readonly at: number;
  readonly trigger: PushTrigger;
  /** Minutes east of UTC at the push — the zone it was told in then. A record from before this field falls back to `offsetAt`. */
  readonly offsetMinutes?: number;
}

/** What one account's cycle did. */
export interface CycleResult {
  readonly applied: boolean;
  readonly pushed: boolean;
  /** The cycle ended without comparing the two sides (locked, tampered, an unreadable tree): a message said why. */
  readonly stopped?: boolean;
}

/** Where the extension keeps the records; the sync cycle only writes and reads one account at a time. */
export interface PushLog {
  /** Resolves when the record is stored; rejects when the store refused it. */
  record(accountId: string, push: PushRecord): Promise<void>;
  last(accountId: string): PushRecord | undefined;
}

/** A recorded push and whose vault it was. */
export interface Pushed {
  readonly push: PushRecord;
  readonly email: string;
}

export interface SummaryInput {
  /** Profiles whose local state took something from the vault. */
  readonly applied: number;
  /** Profiles whose vault was written. */
  readonly pushed: number;
  /** Profiles whose cycle failed or stopped before comparing the two sides — each already said so in its own message. */
  readonly failed: number;
  /** Profiles the cycle covered. */
  readonly checked: number;
  /** The most recent recorded push among them, with whose vault it was. */
  readonly latest?: Pushed;
  readonly now: number;
  /** Minutes east of UTC at an INSTANT — a push before a clock change is told in the offset it happened in, not today's. */
  readonly offsetAt: (epochMs: number) => number;
}

/** The sentence for the end of a manual cycle, or `undefined` when the failure messages already said everything. */
export function syncSummary(input: SummaryInput): string | undefined {
  if (input.failed > 0) {
    // Decided before any "nothing to do" row: a failure is never reported as being in sync.
    return withErrors(input);
  }
  return input.applied + input.pushed > 0 ? `Sync finished: ${did(input)}.` : alreadyInSync(input);
}

function did({ applied, pushed }: SummaryInput): string {
  return `pulled changes for ${applied} profile(s), pushed the vault for ${pushed} profile(s)`;
}

function withErrors(input: SummaryInput): string | undefined {
  const { applied, pushed, failed, checked } = input;
  if (failed >= checked) {
    return undefined;
  }
  const failedText = `${failed} profile(s) could not be synced — see above`;
  return applied + pushed > 0
    ? `Sync finished with errors: ${did(input)}; ${failedText}.`
    : `Sync finished with errors: ${failedText}; the other ${checked - failed} were already in sync.`;
}

function alreadyInSync(input: SummaryInput): string {
  const lead = input.checked > 1 ? `Already in sync — ${input.checked} profile(s) checked, nothing to pull or push.` : 'Already in sync — nothing to pull or push.';
  return input.latest === undefined ? lead : `${lead} ${lastPushed(input, input.latest)}`;
}

function lastPushed(input: SummaryInput, { push, email }: Pushed): string {
  // "Recorded": the record is shared by every window of this profile, and a push whose record could not be saved is not in it.
  const whose = input.checked > 1 ? `the vault of ${email}` : 'this vault';
  const ago = input.now - push.at;
  const when = `${wallTime(push.at, push.offsetMinutes ?? input.offsetAt(push.at))}, ${ago < 0 ? 'just now' : `${ageOf(ago)} ago`}`;
  return `The last push recorded for ${whose} was ${when}, ${byWhat(push.trigger)}.`;
}

function byWhat(trigger: PushTrigger): string {
  if (trigger === 'manual') {
    return 'by Sync Now';
  }
  return trigger === 'background' ? 'by background sync' : `while ${trigger.while}`;
}

/** `40 s`, `12 min`, `3 h`, `2 days` — the largest whole unit; a negative age (a clock that moved back) is the caller's to word. */
export function ageOf(ms: number): string {
  const seconds = Math.floor(ms / 1000);
  if (seconds < 60) {
    return `${seconds} s`;
  }
  const minutes = Math.floor(seconds / 60);
  if (minutes < 60) {
    return `${minutes} min`;
  }
  const hours = Math.floor(minutes / 60);
  return hours < 24 ? `${hours} h` : `${Math.floor(hours / 24)} days`;
}

/** The most recent of several accounts' pushes, or `undefined` when none was recorded. */
export function latestPush(pushes: readonly { readonly push: PushRecord | undefined; readonly email: string }[]): Pushed | undefined {
  const recorded = pushes.flatMap(({ push, email }) => (push === undefined ? [] : [{ push, email }]));
  return recorded.reduce<Pushed | undefined>((best, next) => (best === undefined || next.push.at > best.push.at ? next : best), undefined);
}

/** A value read back from storage is data, not a `PushRecord`, until it says it is. */
export function isPushRecord(value: unknown): value is PushRecord {
  return isObject(value) && isInstant(value.at) && isTrigger(value.trigger) && isOffset(value.offsetMinutes);
}

/** The latest instant `wallTime` can print (a four-digit year), less a day for the zone offset; a value outside it is not a record. */
const LAST_INSTANT = Date.UTC(9999, 11, 30);
const MAX_OFFSET_MINUTES = 24 * 60;

function isInstant(value: unknown): boolean {
  return typeof value === 'number' && value >= 0 && value <= LAST_INSTANT;
}

function isOffset(value: unknown): boolean {
  return value === undefined || (typeof value === 'number' && Number.isInteger(value) && Math.abs(value) <= MAX_OFFSET_MINUTES);
}

function isObject(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null;
}

function isTrigger(trigger: unknown): trigger is PushTrigger {
  return trigger === 'manual' || trigger === 'background' || (isObject(trigger) && typeof trigger.while === 'string');
}

/** The two readings of time a cycle needs, injected so a test pins both: the instant, and the zone's offset at an instant. */
export interface SyncClock {
  now(): number;
  offsetMinutesAt(epochMs: number): number;
}

/** This machine's clock and zone; `getTimezoneOffset` counts minutes BEHIND UTC, hence the sign. */
export const systemClock: SyncClock = {
  now: () => Date.now(),
  offsetMinutesAt: (epochMs) => -new Date(epochMs).getTimezoneOffset(),
};

/** What `notePush` needs from the extension, so the sentence's record stays free of `vscode` and of the storage. */
export interface NotePorts {
  readonly log: PushLog | undefined;
  readonly clock: SyncClock;
  /** A message with no secret in it, for the diagnostic log. */
  readonly report: (message: string) => void;
  /** The storage's write queue, the road an account's removal runs in. */
  readonly queue: (work: () => Promise<void>) => Promise<void>;
  /** Whether the account is still listed; asked inside the queue. */
  readonly listed: () => boolean;
  /** What this window knows of its own pushes; owned by the caller, updated here. */
  readonly notes: PushNotes;
}

/**
 * What one window knows about the records it wrote itself. The record store is shared by every window, so this
 * says nothing about the other windows' pushes; it only keeps this window's own two questions straight.
 *
 * <p>`unrecorded`: accounts whose newest push here could not be recorded. The sentence leaves the clause out for
 * them rather than name an older record next to a push the person just saw succeed.</p>
 *
 * <p>The order of this window's pushes is a counter, never the clock: a clock that moved back, or was set forward and
 * corrected, must not make a newer push look older than the record it follows. A push gets its place when it ENDS,
 * before it waits for the queue, and an earlier place never replaces a later one that was saved first.</p>
 */
export class PushNotes {
  readonly unrecorded = new Set<string>();
  private issued = 0;
  private readonly saved = new Map<string, number>();

  /** The place of a push that has just ended. */
  take(): number {
    this.issued += 1;
    return this.issued;
  }

  /** Whether a record of a later push of this account was already saved here. */
  superseded(accountId: string, place: number): boolean {
    return (this.saved.get(accountId) ?? 0) > place;
  }

  keep(accountId: string, place: number): void {
    this.saved.set(accountId, place);
  }
}

/**
 * What a cycle records when it wrote a vault: the time and what started it. Nothing when it wrote nothing.
 *
 * <p>The instant and the zone are read BEFORE the queue is entered — a push that ended at 12:00 and waited for the
 * queue until 12:05 is still a push of 12:00. Inside the queue only the check that the account is still listed and the
 * save remain, so a push that ends after the account's removal leaves no record.</p>
 *
 * <p>Inside the queue the record is kept only if no later push of this window was saved first (`PushNotes`: a counter,
 * not the clock, so a clock set back cannot make a newer push lose). Between windows the last record written is the one
 * kept. A push whose record could not be saved puts its account in `unrecorded`, so the sentence does not name an older
 * record next to it; the next record that does save clears it.</p>
 *
 * <p>The record is a convenience for a sentence, never a condition of the sync: anything that fails here — the store
 * refusing the write, or the queue itself (a lock that cannot be claimed) — is reported and swallowed. The push already
 * happened, and a failing optional record must never abort what follows it (the Set Sync PIN change keeps the new PIN).</p>
 */
export async function notePush(accountId: string, pushed: boolean, trigger: PushTrigger, ports: NotePorts): Promise<void> {
  if (!pushed || ports.log === undefined) {
    return;
  }
  const at = ports.clock.now();
  const record: PushRecord = { at, trigger, offsetMinutes: ports.clock.offsetMinutesAt(at) };
  const { log, notes } = ports;
  const place = notes.take();
  try {
    await ports.queue(async () => {
      if (ports.listed() && !notes.superseded(accountId, place)) {
        await log.record(accountId, record);
        notes.keep(accountId, place);
      }
    });
    notes.unrecorded.delete(accountId);
  } catch (error) {
    notes.unrecorded.add(accountId);
    ports.report(`Could not remember when the vault of account ${accountId} was last pushed: ${describeError(error)}`);
  }
}

/** The end-of-cycle sentence for a manual Sync Now, from what the cycle counted and what the log remembers. */
export function cycleSummary(cycle: {
  readonly applied: number;
  readonly pushed: number;
  readonly failed: number;
  readonly accounts: readonly { readonly accountId: string; readonly email: string }[];
  readonly pushLog: PushLog | undefined;
  /** Accounts whose newest push has no record: the last-push clause is left out rather than name an older push. */
  readonly unrecorded: ReadonlySet<string>;
  readonly clock: SyncClock;
}): string | undefined {
  const unknown = cycle.accounts.some((a) => cycle.unrecorded.has(a.accountId));
  const latest = unknown ? undefined : latestPush(cycle.accounts.map((a) => ({ push: cycle.pushLog?.last(a.accountId), email: a.email })));
  const { applied, pushed, failed, clock } = cycle;
  return syncSummary({ applied, pushed, failed, checked: cycle.accounts.length, latest, now: clock.now(), offsetAt: (at) => clock.offsetMinutesAt(at) });
}
