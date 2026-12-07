import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { pushLogOver } from '../syncReminder';
import { NotePorts, PushLog, PushNotes, PushRecord, SummaryInput, SyncClock, ageOf, cycleSummary, isPushRecord, latestPush, notePush, syncSummary } from '../syncSummary';

/**
 * The end-of-cycle sentence of a manual Sync Now (issue #160), row by row. The offset is a number, so no
 * test depends on the zone of the machine that runs it. 2026-09-26 14:15:02 UTC is 17:15:02 at UTC+03:00.
 */

const PUSHED_AT = Date.UTC(2026, 8, 26, 14, 15, 2);
const MINUTE = 60_000;

function input(overrides: Partial<SummaryInput> = {}): SummaryInput {
  return { applied: 0, pushed: 0, failed: 0, checked: 1, now: PUSHED_AT + 40_000, offsetAt: () => 180, ...overrides };
}

const push = (trigger: PushRecord['trigger']): { push: PushRecord; email: string } => ({
  push: { at: PUSHED_AT, trigger },
  email: 'ada@example.com',
});

test('work done: the sentence names its units, as before', () => {
  assert.equal(
    syncSummary(input({ applied: 1, pushed: 2 })),
    'Sync finished: pulled changes for 1 profile(s), pushed the vault for 2 profile(s).',
  );
});

test('nothing to do and no push on record', () => {
  assert.equal(syncSummary(input()), 'Already in sync — nothing to pull or push.');
});

test('nothing to do, and a background push is on record: it says when, how long ago and by what', () => {
  assert.equal(
    syncSummary(input({ latest: push('background') })),
    'Already in sync — nothing to pull or push. The last push recorded for this vault was 2026-09-26 17:15:02 (UTC+03:00), 40 s ago, by background sync.',
  );
});

test('the push of the person\'s own click, and of another command, are told apart', () => {
  assert.match(syncSummary(input({ latest: push('manual') })) ?? '', /, by Sync Now\.$/);
  assert.match(syncSummary(input({ latest: push({ while: 'adding an account' }) })) ?? '', /, while adding an account\.$/);
});

test('several profiles: the count checked, and whose vault the push was', () => {
  assert.equal(
    syncSummary(input({ checked: 3, latest: push('background') })),
    'Already in sync — 3 profile(s) checked, nothing to pull or push. The last push recorded for the vault of ada@example.com was 2026-09-26 17:15:02 (UTC+03:00), 40 s ago, by background sync.',
  );
});

test('a push dated in the future (a clock that moved back) reads "just now", never a negative age', () => {
  assert.match(syncSummary(input({ now: PUSHED_AT - 5_000, latest: push('background') })) ?? '', /\(UTC\+03:00\), just now, by background sync\./);
});

test('every profile failed: no "finished" line, the failure messages already spoke', () => {
  assert.equal(syncSummary(input({ failed: 2, checked: 2 })), undefined);
});

test('one failed, the rest idle: "finished with errors", never "Already in sync"', () => {
  assert.equal(
    syncSummary(input({ failed: 1, checked: 3, latest: push('background') })),
    'Sync finished with errors: 1 profile(s) could not be synced — see above; the other 2 were already in sync.',
  );
});

test('one failed, another did work: the work is still counted', () => {
  assert.equal(
    syncSummary(input({ applied: 1, failed: 1, checked: 2 })),
    'Sync finished with errors: pulled changes for 1 profile(s), pushed the vault for 0 profile(s); 1 profile(s) could not be synced — see above.',
  );
});

test('ages use the largest whole unit', () => {
  assert.deepEqual(
    [0, 59_999, MINUTE, 12 * MINUTE, 59 * MINUTE, 60 * MINUTE, 23 * 60 * MINUTE, 48 * 60 * MINUTE].map(ageOf),
    ['0 s', '59 s', '1 min', '12 min', '59 min', '1 h', '23 h', '2 days'],
  );
});

test('the most recent push among accounts wins, and none is none', () => {
  const older = { push: { at: 1, trigger: 'manual' as const }, email: 'old@example.com' };
  const newer = { push: { at: 2, trigger: 'background' as const }, email: 'new@example.com' };
  assert.equal(latestPush([older, newer, { push: undefined, email: 'x@example.com' }])?.email, 'new@example.com');
  assert.equal(latestPush([{ push: undefined, email: 'x@example.com' }]), undefined);
});

test('a stored value is a push record only when it says so', () => {
  assert.equal(isPushRecord({ at: 1, trigger: 'manual' }), true);
  assert.equal(isPushRecord({ at: 1, trigger: { while: 'x' } }), true);
  assert.equal(isPushRecord({ at: 1, trigger: 'manual', offsetMinutes: -330 }), true);
  // An instant `wallTime` cannot print would throw a RangeError in the sentence; it reads as no record at all.
  const bad2 = [{ at: 1e20, trigger: 'manual' }, { at: -1, trigger: 'manual' }, { at: Infinity, trigger: 'manual' }, { at: 1, trigger: 'manual', offsetMinutes: 'UTC' }, { at: 1, trigger: 'manual', offsetMinutes: 99_999 }, { at: 1, trigger: 'manual', offsetMinutes: 1.5 }];
  for (const bad of [...bad2, undefined, null, 'x', {}, { at: 'now', trigger: 'manual' }, { at: 1, trigger: 'other' }, { at: Number.NaN, trigger: 'manual' }]) {
    assert.equal(isPushRecord(bad), false, JSON.stringify(bad));
  }
});

test('the log over a memento keeps one record per account and ignores a damaged one', async () => {
  const store = new Map<string, unknown>();
  const memento = { get: <T>(key: string): T | undefined => store.get(key) as T | undefined, update: (key: string, value: unknown): Promise<void> => { store.set(key, value); return Promise.resolve(); } };
  const log = pushLogOver(memento);
  log.record('a1', { at: 5, trigger: 'background' });
  log.record('a1', { at: 9, trigger: 'manual' });
  assert.deepEqual(log.last('a1'), { at: 9, trigger: 'manual' });
  assert.equal(log.last('a2'), undefined);
  store.set('syncReminder.lastPush.a2', 'garbage');
  assert.equal(log.last('a2'), undefined, 'a record that fails the check reads as none');
  assert.deepEqual([...store.keys()].sort(), ['syncReminder.lastPush.a1', 'syncReminder.lastPush.a2']);
});

test('cycleSummary reads the log of every account it covered', () => {
  const log: PushLog = { record: () => Promise.resolve(), last: (id) => (id === 'a2' ? { at: PUSHED_AT, trigger: 'background' } : undefined) };
  const text = cycleSummary({
    applied: 0, pushed: 0, failed: 0, pushLog: log, unrecorded: new Set<string>(), clock: clockAt(PUSHED_AT + 5_000),
    accounts: [{ accountId: 'a1', email: 'one@example.com' }, { accountId: 'a2', email: 'two@example.com' }],
  });
  assert.match(text ?? '', /^Already in sync — 2 profile\(s\) checked/);
  assert.match(text ?? '', /The last push recorded for the vault of two@example.com was .*, 5 s ago, by background sync\.$/);
});

/** The ports of a push on a healthy machine: a queue that just runs the work, an account that is listed. */
function ports(log: PushLog | undefined, clock: SyncClock, overrides: Partial<NotePorts> = {}): NotePorts {
  return { log, clock, report: () => undefined, queue: (work) => work(), listed: () => true, notes: new PushNotes(), ...overrides };
}

function clockAt(now: number, offsetMinutesAt: (epochMs: number) => number = () => 180): SyncClock {
  return { now: () => now, offsetMinutesAt };
}

test('the push time is told in the offset AT the push, across a clock change', () => {
  // Pushed on 2026-03-28 at 22:00:00 UTC+01:00 (21:00 UTC); the clocks went forward that night, so on the 29th, at the
  // click, the zone is UTC+02:00. Read with the click's offset the sentence would say 23:00:00 — an hour that did not exist then.
  const pushedAt = Date.UTC(2026, 2, 28, 21, 0, 0);
  const now = Date.UTC(2026, 2, 29, 12, 0, 0);
  const offsetAt = (epochMs: number): number => (epochMs < Date.UTC(2026, 2, 29, 1, 0, 0) ? 60 : 120);
  const text = syncSummary(input({ now, offsetAt, latest: { push: { at: pushedAt, trigger: 'background' }, email: 'ada@example.com' } }));
  assert.match(text ?? '', /recorded for this vault was 2026-03-28 22:00:00 \(UTC\+01:00\), 15 h ago/, text);
});

test('the record carries the injected clock\'s instant, and nothing is recorded when nothing was pushed', async () => {
  const seen: [string, PushRecord][] = [];
  const log: PushLog = { record: (id, push) => { seen.push([id, push]); return Promise.resolve(); }, last: () => undefined };
  await notePush('a1', false, 'manual', ports(log, clockAt(111)));
  await notePush('a1', true, 'manual', ports(log, clockAt(222)));
  assert.deepEqual(seen, [['a1', { at: 222, trigger: 'manual', offsetMinutes: 180 }]]);
});

test('a store that refuses the record is reported without a secret, and the push still counts', async () => {
  const messages: string[] = [];
  const refusing: PushLog = { record: () => Promise.reject(new Error('quota exceeded')), last: () => undefined };
  await notePush('a1', true, 'background', ports(refusing, clockAt(1), { report: (m) => void messages.push(m) }));
  assert.equal(messages.length, 1);
  assert.match(messages[0] ?? '', /Could not remember when the vault of account a1 was last pushed: .*quota exceeded/);
});

test('the log over a memento that rejects the write rejects the record, which the caller then reports', async () => {
  const log = pushLogOver({ get: () => undefined, update: () => Promise.reject(new Error('disk full')) });
  await assert.rejects(() => log.record('a1', { at: 1, trigger: 'manual' }), /disk full/);
  const messages: string[] = [];
  await notePush('a1', true, 'manual', ports(log, clockAt(1), { report: (m) => void messages.push(m) }));
  assert.match(messages.join(' '), /disk full/);
});

test('the push time is told in the zone it was pushed in, even when the zone changed after', () => {
  // Pushed at 17:15:02 in UTC+03:00 and then the machine moved to UTC-05:00: the record's own offset wins, the click's does not.
  const text = syncSummary(input({ offsetAt: () => -300, latest: { push: { at: PUSHED_AT, trigger: 'manual', offsetMinutes: 180 }, email: 'ada@example.com' } }));
  assert.match(text ?? '', /recorded for this vault was 2026-09-26 17:15:02 \(UTC\+03:00\)/, text);
});

test('a record from before the offset was kept falls back to the zone at that instant', () => {
  const text = syncSummary(input({ offsetAt: () => 120, latest: { push: { at: PUSHED_AT, trigger: 'manual' }, email: 'ada@example.com' } }));
  assert.match(text ?? '', /recorded for this vault was 2026-09-26 16:15:02 \(UTC\+02:00\)/, text);
});

test('the instant is read before the queue is entered, and an unlisted account is not recorded', async () => {
  let now = 100;
  const seen: PushRecord[] = [];
  const log: PushLog = { record: (_id, push) => { seen.push(push); return Promise.resolve(); }, last: () => undefined };
  const clock: SyncClock = { now: () => now, offsetMinutesAt: () => 60 };
  await notePush('a1', true, 'manual', ports(log, clock, { queue: (work) => { now = 999; return work(); } }));
  assert.deepEqual(seen, [{ at: 100, trigger: 'manual', offsetMinutes: 60 }], 'the clock moving while the queue was busy changes nothing');
  await notePush('a1', true, 'manual', ports(log, clock, { listed: () => false }));
  assert.equal(seen.length, 1, 'the account is gone: nothing is written');
});

test('a queue that itself fails is reported and swallowed', async () => {
  const messages: string[] = [];
  const queue = (): Promise<void> => Promise.reject(new Error('EACCES'));
  await notePush('a1', true, 'manual', ports(memoryLogOf(), clockAt(1), { queue, report: (m) => void messages.push(m) }));
  assert.match(messages.join(' '), /EACCES/);
});

function memoryLogOf(): PushLog {
  return { record: () => Promise.resolve(), last: () => undefined };
}

function storeLog(store: Map<string, PushRecord>): PushLog {
  return { record: (id, push) => { store.set(id, push); return Promise.resolve(); }, last: (id) => store.get(id) };
}

test('an older push that reaches the queue later never replaces a newer record', async () => {
  const store = new Map<string, PushRecord>();
  const log = storeLog(store);
  const waiting: (() => Promise<void>)[] = [];
  const deferred = (work: () => Promise<void>): Promise<void> => new Promise<void>((resolve) => { waiting.push(() => work().then(resolve)); });
  const notes = new PushNotes();
  const first = notePush('a1', true, 'manual', ports(log, clockAt(100), { notes, queue: deferred }));
  const second = notePush('a1', true, 'background', ports(log, clockAt(200), { notes, queue: deferred }));
  await waiting[1]?.(); // the later push is saved first ...
  await waiting[0]?.(); // ... and the earlier one must not overwrite it
  await Promise.all([first, second]);
  assert.equal(store.get('a1')?.at, 200);
});

test('when the newest push could not be recorded, the sentence does not name an older one as the last', async () => {
  const store = new Map<string, PushRecord>([['a1', { at: PUSHED_AT, trigger: 'background', offsetMinutes: 180 }]]);
  const notes = new PushNotes();
  const refusing: PushLog = { record: () => Promise.reject(new Error('quota exceeded')), last: (id) => store.get(id) };
  await notePush('a1', true, 'manual', ports(refusing, clockAt(PUSHED_AT + 60_000), { notes }));
  const accounts = [{ accountId: 'a1', email: 'ada@example.com' }];
  const sentence = (): string | undefined => cycleSummary({ applied: 0, pushed: 0, failed: 0, accounts, pushLog: storeLog(store), unrecorded: notes.unrecorded, clock: clockAt(PUSHED_AT + 120_000) });
  assert.equal(sentence(), 'Already in sync — nothing to pull or push.', 'the clause is left out rather than naming a push that is not the last');
  await notePush('a1', true, 'manual', ports(storeLog(store), clockAt(PUSHED_AT + 90_000), { notes }));
  assert.match(sentence() ?? '', /last push recorded .*by Sync Now/, 'a later record that did save names the push again');
});

test('a clock set back does not make a newer push lose to the older record', async () => {
  const store = new Map<string, PushRecord>();
  const log = storeLog(store);
  const notes = new PushNotes();
  await notePush('a1', true, 'background', ports(log, clockAt(PUSHED_AT), { notes }));
  await notePush('a1', true, 'manual', ports(log, clockAt(PUSHED_AT - 3 * 60 * MINUTE), { notes })); // the clock moved back 3 h
  assert.equal(store.get('a1')?.trigger, 'manual', 'the push that came later is the record, whatever the clock said');
  assert.equal(store.get('a1')?.at, PUSHED_AT - 3 * 60 * MINUTE);
});

test('the place of a push is taken when it ends, so a clock set back cannot reorder pushes that wait for the queue', async () => {
  const store = new Map<string, PushRecord>();
  const log = storeLog(store);
  const notes = new PushNotes();
  const waiting: (() => Promise<void>)[] = [];
  const deferred = (work: () => Promise<void>): Promise<void> => new Promise<void>((resolve) => { waiting.push(() => work().then(resolve)); });
  const first = notePush('a1', true, 'manual', ports(log, clockAt(1_000), { notes, queue: deferred }));
  const second = notePush('a1', true, 'background', ports(log, clockAt(500), { notes, queue: deferred })); // later push, clock behind
  await waiting[1]?.();
  await waiting[0]?.();
  await Promise.all([first, second]);
  assert.equal(store.get('a1')?.trigger, 'background', 'the later push stays, though its clock reads earlier');
});

test('a second window and a restart read the same shared record, worded as recorded, never as the last push', async () => {
  const store = new Map<string, PushRecord>();
  await notePush('a1', true, 'background', ports(storeLog(store), clockAt(PUSHED_AT), { notes: new PushNotes() })); // window B pushes
  const accounts = [{ accountId: 'a1', email: 'ada@example.com' }];
  const read = (notes: PushNotes): string | undefined => cycleSummary({ applied: 0, pushed: 0, failed: 0, accounts, pushLog: storeLog(store), unrecorded: notes.unrecorded, clock: clockAt(PUSHED_AT + 40_000) });
  const expected = 'Already in sync — nothing to pull or push. The last push recorded for this vault was 2026-09-26 17:15:02 (UTC+03:00), 40 s ago, by background sync.';
  assert.equal(read(new PushNotes()), expected, 'window A, which pushed nothing itself, shows the record window B wrote');
  assert.equal(read(new PushNotes()), expected, 'and so does a window opened after a restart, with a fresh PushNotes');
});

test('a push this window could not record hides the clause here only; another window still shows the record', async () => {
  const store = new Map<string, PushRecord>([['a1', { at: PUSHED_AT, trigger: 'background', offsetMinutes: 180 }]]);
  const refusing: PushLog = { record: () => Promise.reject(new Error('quota exceeded')), last: (id) => store.get(id) };
  const mine = new PushNotes();
  await notePush('a1', true, 'manual', ports(refusing, clockAt(PUSHED_AT + MINUTE), { notes: mine }));
  const accounts = [{ accountId: 'a1', email: 'ada@example.com' }];
  const read = (notes: PushNotes): string | undefined => cycleSummary({ applied: 0, pushed: 0, failed: 0, accounts, pushLog: storeLog(store), unrecorded: notes.unrecorded, clock: clockAt(PUSHED_AT + 2 * MINUTE) });
  assert.equal(read(mine), 'Already in sync — nothing to pull or push.');
  assert.match(read(new PushNotes()) ?? '', /The last push recorded for this vault was .*by background sync\./);
});
