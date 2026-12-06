import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as ts from 'typescript';
import { AllowWindows, KeyRef, WindowScope, askTicket, endAllWindows, grantWindow } from '../allowWindows';
import type { LockLook } from '../lockSignal';
import { LOCK_LOOK_MS, SigningWindows } from '../sshAgentWindows';

/**
 * The holder of the SSH agent's windows (#197, E3.1/E3.3), on its own: no editor, no manager. What the book MEANS is
 * `allowWindows.test.ts`; what the manager does with the holder is `sshAgentManagerWindows.test.ts`. What is only
 * true here is the order the holder reads its two clocks in — the gate's "one reading of the clock" accounting and
 * the stepped clocks of the manager suites both lean on it.
 */

test('moment() reads the wall clock first and the monotonic clock second, once each', () => {
  const reads: string[] = [];
  const windows = new SigningWindows(
    () => {
      reads.push('wall');
      return new Date(1_800_000_000_000);
    },
    () => {
      reads.push('mono');
      return 50_000;
    },
    () => undefined,
  );

  const at = windows.moment();

  assert.deepEqual(reads, ['wall', 'mono']);
  assert.deepEqual(at, { wall: 1_800_000_000_000, mono: 50_000 });
  windows.dispose();
});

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

test('K2 the row and the count of login windows read the book the same way: after the look', () => {
  const { windows, seen } = holder();
  open(windows);
  seen.looks.push('locked');
  assert.deepEqual(windows.live(KEY, ['all'], windows.moment()), {}, 'the row still showed the window');

  open(windows, KEY, 'login');
  open(windows, OTHER, 'login');
  assert.equal(windows.loginHolders([KEY, OTHER]), 2, 'the fixture: two keys hold a login window');
  seen.looks.push('locked');
  assert.equal(windows.loginHolders([KEY, OTHER]), 0, 'the count still saw the windows');
  assert.deepEqual(seen.ended, [['locked', 1], ['locked', 2]]);
  windows.dispose();
});

test('K3 with no lock made elsewhere the SAME book comes back: nothing is told and no clock is read', () => {
  const { windows, seen } = holder();
  const book = open(windows);
  seen.changed = 0;
  seen.clocks = 0;

  assert.equal(windows.current, book);

  assert.equal(seen.changed, 0);
  assert.equal(seen.clocks, 0);
  assert.deepEqual(seen.ended, []);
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

test('K4 a window open and nobody reading: the holder looks by itself every LOCK_LOOK_MS, and only while a window is open', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { windows, seen } = holder();

  t.mock.timers.tick(LOCK_LOOK_MS * 3);
  assert.equal(seen.asked, 0, 'nothing is open: no look timer runs');

  open(windows);
  seen.asked = 0;
  seen.clocks = 0;
  t.mock.timers.tick(LOCK_LOOK_MS);
  assert.equal(seen.asked, 1, 'the look after LOCK_LOOK_MS');
  assert.equal(seen.clocks, 0, 'a look that finds nothing reads no clock');
  t.mock.timers.tick(LOCK_LOOK_MS);
  assert.equal(seen.asked, 2, 'and it goes on looking');

  seen.looks.push('locked');
  t.mock.timers.tick(LOCK_LOOK_MS);
  assert.deepEqual(seen.ended, [['locked', 1]], 'the lock was not found within LOCK_LOOK_MS');

  seen.asked = 0;
  t.mock.timers.tick(LOCK_LOOK_MS * 3);
  assert.equal(seen.asked, 0, 'every window ended: the look timer stopped');
  windows.dispose();
});

test('K4b a disposed holder looks no more', (t) => {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const { windows, seen } = holder();
  open(windows);
  seen.asked = 0;

  windows.dispose();
  t.mock.timers.tick(LOCK_LOOK_MS * 3);

  assert.equal(seen.asked, 0);
});

test('K4c LOCK_LOOK_MS is two seconds (#270, Q8)', () => {
  assert.equal(LOCK_LOOK_MS, 2_000);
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
  const request = Buffer.from('covered by the window');
  const answered = Buffer.from('answered by a person');

  assert.notEqual(windows.covering(request, KEY, ['all'], windows.moment()), undefined, 'the fixture: the window covers the request');
  assert.equal(windows.uncrossed(request), true, 'no lock since: the signature may be made');
  seen.looks.push('locked');
  assert.equal(windows.uncrossed(request), false, 'a lock made elsewhere after the window covered it');
  assert.equal(windows.uncrossed(answered), true, 'a request no window covered was allowed by a person: one signature stays allowed');

  open(windows);
  const second = Buffer.from('covered again');
  assert.notEqual(windows.covering(second, KEY, ['all'], windows.moment()), undefined);
  windows.set(endAllWindows(windows.current));
  assert.equal(windows.uncrossed(second), false, 'a lock in this window, between the cover and the signature, is the same');
  windows.dispose();
});

test('K7b the cover itself looks first: a lock made elsewhere before it means no window covers the request', () => {
  const { windows, seen } = holder();
  open(windows);
  seen.looks.push('locked');

  assert.equal(windows.covering(Buffer.from('r'), KEY, ['all'], windows.moment()), undefined);
  windows.dispose();
});

// ---- K5: the scan — the book is read for a decision only through the look ------------------------------------------------

/** Where the holder may touch its own book directly, and why each is not a decision of the gate. */
const DIRECT_READERS: Readonly<Record<string, string>> = {
  looked: 'THE read: it looks first, then hands the book out',
  endedElsewhere: 'inside the look, ending the windows: a second look here would be a loop',
  set: 'the one place the book is replaced',
  arm: 'only whether the expiry timer is needed',
  watch: 'only whether the look timer is needed',
  timerFor: 'only when the expiry timer fires',
};

type Member = ts.MethodDeclaration | ts.GetAccessorDeclaration | ts.PropertyDeclaration;
const isMember = (node: ts.Node): node is Member => ts.isMethodDeclaration(node) || ts.isGetAccessorDeclaration(node) || ts.isPropertyDeclaration(node);

/** The class member that encloses a node — the name the scan reports. */
function memberOf(node: ts.Node): string {
  const member = ts.findAncestor(node, isMember);
  return member === undefined ? '(outside a member)' : member.name.getText();
}

/** Every member of the source that reads or writes `this.book`, by the syntax tree: a wrapped line or a comment cannot hide one. */
function bookReaders(source: string): string[] {
  const tree = ts.createSourceFile('sshAgentWindows.ts', source, ts.ScriptTarget.ES2022, true);
  const found = new Set<string>();
  const visit = (node: ts.Node): void => {
    if (ts.isPropertyAccessExpression(node) && node.expression.kind === ts.SyntaxKind.ThisKeyword && node.name.text === 'book') {
      found.add(memberOf(node));
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return [...found].sort();
}

const HOLDER_SOURCE = path.resolve(__dirname, '..', '..', 'src', 'sshAgentWindows.ts');

test('K5 the scan: the holder reads its book directly only where listed — every decision goes through the look', () => {
  const readers = bookReaders(fs.readFileSync(HOLDER_SOURCE, 'utf8'));

  assert.deepEqual(readers, Object.keys(DIRECT_READERS).sort(), 'a new direct read of the book is a decision that does not look for a lock made elsewhere');
});

test('K5b the scan has teeth: a direct read planted in a new member is reported by its name', () => {
  const planted = fs.readFileSync(HOLDER_SOURCE, 'utf8').replace(/\n}\s*$/, '\n  get peek(): unknown {\n    return this\n      .book;\n  }\n}\n');

  assert.ok(bookReaders(planted).includes('peek'), 'the scan did not see a read that wraps over two lines');
});
