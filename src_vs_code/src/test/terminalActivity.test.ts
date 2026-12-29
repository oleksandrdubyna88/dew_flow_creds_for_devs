import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ActivityEvent, ActivityState, UNKNOWN, nextActivity as n, readActivity as r } from '../terminalActivity';

/**
 * The pure half of the busy-terminal guard: every cell of the transition table is a test here (parent
 * `PLAN_terminal_folder_run.md` §2, as revised for epoch 2). Executions are plain objects, compared by identity.
 */

const start = (execution: object): ActivityEvent => ({ kind: 'start', execution });
const end = (execution: object, exitCode: number | undefined): ActivityEvent => ({ kind: 'end', execution, exitCode });
const SENT: ActivityEvent = { kind: 'sent' };

/** Fold `events` over `from`, the way the tracker does. */
function fold(from: ActivityState, ...events: ActivityEvent[]): ActivityState {
  return events.reduce(n, from);
}

/** We typed, and no start has been seen since. */
const ARMED = n(UNKNOWN, SENT);

const finishedVia = (c: object): ActivityState => fold(ARMED, start(c), end(c, 0));

type Kind = ActivityState['kind'];

/** Each state of the table, reached through the reducer alone; `c` is what `running(c)` runs. */
const REACH: Record<Kind, (c: object) => ActivityState> = {
  unknown: () => UNKNOWN,
  armed: () => ARMED,
  running: (c) => fold(ARMED, start(c)),
  finished: finishedVia,
  poisoned: (c) => fold(ARMED, start(c), end(c, undefined)),
};

/** The columns of §2's table, in its order. `c` is the running execution, `e` a new one. */
const COLUMNS: Record<string, (c: object, e: object) => ActivityEvent> = {
  'start(e)': (_c, e) => start(e),
  'end(c), numeric': (c) => end(c, 0),
  'end(c), undefined': (c) => end(c, undefined),
  'any other end': (_c, e) => end(e, 0),
  'our own send': () => SENT,
};

/** §2's table, cell for cell, written out here and not computed. */
const TABLE: Record<Kind, readonly [Kind, Kind, Kind, Kind, Kind]> = {
  unknown: ['unknown', 'unknown', 'unknown', 'unknown', 'armed'],
  armed: ['running', 'armed', 'armed', 'armed', 'armed'],
  running: ['poisoned', 'finished', 'poisoned', 'running', 'poisoned'],
  finished: ['running', 'finished', 'finished', 'finished', 'armed'],
  poisoned: ['poisoned', 'poisoned', 'poisoned', 'poisoned', 'poisoned'],
};

const READS: Record<Kind, 'finished' | 'running' | 'unknown'> = {
  unknown: 'unknown',
  armed: 'unknown',
  running: 'running',
  finished: 'finished',
  poisoned: 'unknown',
};

for (const [kind, row] of Object.entries(TABLE) as [Kind, readonly Kind[]][]) {
  Object.keys(COLUMNS).forEach((column, i) => {
    test(`the_table_${kind}_on_${column}_is_${row[i]}`, () => {
      const [c, e] = [{}, {}];
      const after = n(REACH[kind](c), COLUMNS[column](c, e));
      assert.equal(after.kind, row[i]);
      assert.equal(r(after), READS[row[i]]);
    });
  });
}
