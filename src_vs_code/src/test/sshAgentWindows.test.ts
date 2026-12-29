import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AllowWindows, KeyRef, WindowScope, askTicket, endAllWindows, grantWindow } from '../allowWindows';
import type { LockLook } from '../lockSignal';
import { SigningWindows } from '../sshAgentWindows';

// ---- a lock made in another VS Code window (#270): the holder is the reader ---------------------------------------------

const KEY: KeyRef = { entityId: 'k1', generation: 1 };
const OTHER: KeyRef = { entityId: 'k2', generation: 1 };
const T0 = 1_800_000_000_000;
const MONO = 50_000;

/** A holder over stopped clocks and a planted port: what the port answers next, what it was asked, what the holder told. */
function holder(): {
  windows: SigningWindows;
  seen: { looks: LockLook[]; asked: number; changed: number; clocks: number; ended: Array<[LockLook, number]> };
} {
  const seen = { looks: [] as LockLook[], asked: 0, changed: 0, clocks: 0, ended: [] as Array<[LockLook, number]> };
  const windows = new SigningWindows(
    () => {
      seen.clocks += 1;
      return new Date(T0);
    },
    () => {
      seen.clocks += 1;
      return MONO;
    },
    () => {
      seen.changed += 1;
    },
    {
      look: () => {
        seen.asked += 1;
        return seen.looks.shift() ?? 'no';
      },
      ended: (look, keys) => void seen.ended.push([look, keys]),
    },
  );
  return { windows, seen };
}

/** Open a ten-minute (or login) window for a key through the book's own rule, and read it back as open. */
function open(windows: SigningWindows, key: KeyRef = KEY, scope: WindowScope = 'all'): AllowWindows {
  const { book, outcome } = grantWindow(windows.current, askTicket(windows.current, key), scope, key.generation, T0, MONO, T0 + 600_000);
  assert.equal(outcome, 'opened', 'the fixture must hold a window, or nothing below is about one');
  windows.set(book, { wall: T0, mono: MONO });
  return book;
}

test('K1 a lock made in another window ends every window at the next read of the book, and moves the lock epoch once', () => {
  const { windows, seen } = holder();
  const before = open(windows);
  seen.changed = 0;
  seen.looks.push('locked');

  const book = windows.current;

  assert.equal(book.open.size, 0, 'a window stayed open');
  assert.equal(book.lockEpoch, before.lockEpoch + 1, 'the lock epoch fences an answer being given right now');
  assert.equal(seen.changed, 1, 'the row is told once');
  assert.deepEqual(seen.ended, [['locked', 1]], 'the manager is told what was found and how many keys had a window');
  assert.equal(windows.current, book, 'one lock is one move');
  windows.dispose();
});

test('K3b a lock made elsewhere while nothing is open still moves the epoch — a prompt on screen is fenced — and reads no clock', () => {
  const { windows, seen } = holder();
  const before = windows.current;
  seen.looks.push('locked');

  const book = windows.current;

  assert.equal(book.lockEpoch, before.lockEpoch + 1);
  assert.deepEqual(seen.ended, [['locked', 0]], 'no key had a window: the manager says nothing to the person');
  assert.equal(seen.clocks, 0);
  windows.dispose();
});

test('K6 one look per read of the book; a signal that cannot be read ends what is open and, with nothing open, changes nothing', () => {
  const { windows, seen } = holder();
  open(windows);
  seen.asked = 0;
  windows.live(KEY, ['all'], windows.moment());
  assert.equal(seen.asked, 1, 'one read of the book is one look');
  windows.loginHolders([KEY, OTHER]);
  assert.equal(seen.asked, 3, 'the count reads the book once per key');

  const before = windows.current;
  seen.changed = 0;
  seen.looks.push('unreadable');
  const ended = windows.current;
  assert.equal(ended.open.size, 0, 'nothing is known, so no window is kept (fail closed)');
  assert.equal(ended.lockEpoch, before.lockEpoch + 1);
  assert.deepEqual(seen.ended, [['unreadable', 1]]);

  seen.changed = 0;
  seen.looks.push('unreadable', 'unreadable');
  assert.equal(windows.current, ended, 'nothing is open: the book is not replaced again');
  assert.equal(windows.current, ended);
  assert.equal(seen.changed, 0, 'so a repaint cannot start another repaint');
  assert.deepEqual(seen.ended, [['unreadable', 1]], 'and nobody is told again');
  windows.dispose();
});

test('K7 a request a window covered is refused its signature once a lock — made elsewhere or here — came before it', () => {
  const { windows, seen } = holder();
  open(windows);
  const request = windows.arriving();
  const answered = windows.arriving();

  assert.notEqual(windows.covering(request, KEY, ['all'], windows.moment()), undefined, 'the fixture: the window covers the request');
  assert.equal(windows.uncrossed(request), true, 'no lock since: the signature may be made');
  seen.looks.push('locked');
  assert.equal(windows.uncrossed(request), false, 'a lock made elsewhere after the window covered it');
  assert.equal(windows.uncrossed(answered), true, 'a request no window covered was allowed by a person: one signature stays allowed');

  open(windows);
  const second = windows.arriving();
  assert.notEqual(windows.covering(second, KEY, ['all'], windows.moment()), undefined);
  windows.set(endAllWindows(windows.current));
  assert.equal(windows.uncrossed(second), false, 'a lock in this window, between the cover and the signature, is the same');
  windows.dispose();
});

test('K7b the cover itself looks first: a lock made elsewhere before it means no window covers the request', () => {
  const { windows, seen } = holder();
  open(windows);
  seen.looks.push('locked');

  assert.equal(windows.covering(windows.arriving(), KEY, ['all'], windows.moment()), undefined);
  windows.dispose();
});

test('K7c the last check knows a request by the approval made for it, never by its bytes: what this holder did not make is refused', () => {
  const { windows } = holder();
  const other = holder().windows;
  open(windows);

  assert.equal(windows.uncrossed(Buffer.from('the bytes of a request')), false, 'bytes are not an approval');
  assert.equal(windows.uncrossed({}), false);
  assert.equal(windows.uncrossed(other.arriving()), false, 'an approval another holder made');
  assert.notEqual(windows.arriving(), windows.arriving(), 'every request has an approval of its own');
  windows.dispose();
  other.dispose();
});

// ---- K5: the scan — the book is read for a decision only through the look ------------------------------------------------






