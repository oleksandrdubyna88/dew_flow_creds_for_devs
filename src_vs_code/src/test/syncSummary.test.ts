import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { PushRecord, SummaryInput, syncSummary } from '../syncSummary';

/**
 * The end-of-cycle sentence of a manual Sync Now (issue #160), row by row. The offset is a number, so no
 * test depends on the zone of the machine that runs it. 2026-09-26 14:15:02 UTC is 17:15:02 at UTC+03:00.
 */

const PUSHED_AT = Date.UTC(2026, 8, 26, 14, 15, 2);

function input(overrides: Partial<SummaryInput> = {}): SummaryInput {
  return { applied: 0, pushed: 0, failed: 0, checked: 1, now: PUSHED_AT + 40_000, offsetAt: () => 180, ...overrides };
}

const push = (trigger: PushRecord['trigger']): { push: PushRecord; email: string } => ({
  push: { at: PUSHED_AT, trigger },
  email: 'ada@example.com',
});

test('one failed, the rest idle: "finished with errors", never "Already in sync"', () => {
  assert.equal(
    syncSummary(input({ failed: 1, checked: 3, latest: push('background') })),
    'Sync finished with errors: 1 profile(s) could not be synced — see above; the other 2 were already in sync.',
  );
});




