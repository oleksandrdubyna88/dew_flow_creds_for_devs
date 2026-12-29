import assert from 'node:assert/strict';
import { test } from 'node:test';
import { syncReminderDue } from '../syncReminder';

/**
 * "Your vault has not synced for N days" — when to say it, and when to stop repeating.
 * Pure, because a nag with a timing bug is worse than no nag: too often and it gets
 * dismissed forever, too rare and it fails its one job.
 */

const DAY = 24 * 60 * 60 * 1000;
const NOW = 1_800_000_000_000;

test('three days of silence is the line', () => {
  assert.equal(syncReminderDue({ lastSyncMs: NOW - 3 * DAY + 1000, nowMs: NOW }).due, false);
  const r = syncReminderDue({ lastSyncMs: NOW - 3 * DAY - 1000, nowMs: NOW });
  assert.equal(r.due, true);
  assert.equal(r.staleDays, 3);
});

test('never synced counts from when the account was first seen', () => {
  // A brand-new account must not be nagged at minute one; one abandoned for a week must.
  assert.equal(syncReminderDue({ firstSeenMs: NOW - 1 * DAY, nowMs: NOW }).due, false);
  const r = syncReminderDue({ firstSeenMs: NOW - 7 * DAY, nowMs: NOW });
  assert.equal(r.due, true);
  assert.equal(r.staleDays, 7);
});
