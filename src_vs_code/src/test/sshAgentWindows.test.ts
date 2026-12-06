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

/**
 * EVERY place the holder touches its own book directly: the whole statement, and why it is not a decision of the gate.
 * Listed by SITE, not by the name of the member it stands in (the security review, 2026-12-06): a second read put
 * into `arm`, or into a member that takes the name of one listed here, is a new line of this list or a red test.
 */
const DIRECT_SITES: ReadonlyArray<readonly [site: string, why: string]> = [
  ['return this.book;', 'THE read: the look is the statement before it'],
  ['const open = this.book.open.size > 0;', 'inside the look, ending the windows: a second look here would be a loop'],
  ['const keys = open ? this.keysWithWindows(this.book) : 0;', 'the same: how many keys the person is told of'],
  ['this.set(endAllWindows(this.book));', 'the same: the book that is ended is the one just looked at'],
  ['const changed = next !== this.book;', 'the one place the book is replaced: was it another book?'],
  ['this.book = next;', 'the one place the book is replaced'],
  ['this.expiry = this.book.open.size === 0 ? undefined : this.timerFor(at ?? this.moment());', 'only whether the expiry timer is needed'],
  ['this.watching = this.book.open.size === 0 ? undefined : unrefTimer(setTimeout(() => this.watched(), LOCK_LOOK_MS));', 'only whether the look timer is needed'],
  ['const next = nextExpiry(this.book, at.wall, at.mono);', 'only when the expiry timer is set: the nearest end, never an answer to a request'],
];

/** The statement a node stands in, on one line. */
function statementOf(node: ts.Node): string {
  const statement = ts.findAncestor(node, (parent) => ts.isStatement(parent) && !ts.isBlock(parent));
  return (statement ?? node).getText().replace(/\s+/g, ' ');
}

const isThis = (node: ts.Node): boolean => node.kind === ts.SyntaxKind.ThisKeyword;
/** `this.name` — the one way the holder's own code may use `this`. */
const isOwnMember = (node: ts.Node): node is ts.PropertyAccessExpression => ts.isPropertyAccessExpression(node) && isThis(node.expression);
const isBookAccess = (node: ts.Node): boolean => isOwnMember(node) && node.name.text === 'book';
/** A `this` that is not the object of `this.name`: `this['book']`, an alias, a destructuring, an argument — a road to the book the scan could not follow. */
const isLooseThis = (node: ts.Node): boolean => isThis(node) && !isOwnMember(node.parent);

/**
 * Every direct touch of the book in the source, one entry per access, by the syntax tree: a wrapped line or a comment
 * cannot hide one, and neither can `this['book']` or a `this` handed away.
 */
function bookSites(source: string): string[] {
  const tree = ts.createSourceFile('sshAgentWindows.ts', source, ts.ScriptTarget.ES2022, true);
  const found: string[] = [];
  const visit = (node: ts.Node): void => {
    if (isBookAccess(node) || isLooseThis(node)) {
      found.push(statementOf(node));
    }
    ts.forEachChild(node, visit);
  };
  visit(tree);
  return found.sort();
}

const HOLDER_SOURCE = path.resolve(__dirname, '..', '..', 'src', 'sshAgentWindows.ts');

/** The holder's source with one statement added at the top of a member's body. */
function plantedIn(member: string, statement: string): string {
  const source = fs.readFileSync(HOLDER_SOURCE, 'utf8');
  const planted = source.replace(member, `${member}\n    ${statement}`);
  assert.notEqual(planted, source, `the fixture: ${member} was not found`);
  return planted;
}

test('K5 the scan: the holder touches its book directly only at the listed SITES — every decision goes through the look', () => {
  const sites = bookSites(fs.readFileSync(HOLDER_SOURCE, 'utf8'));

  assert.deepEqual(sites, DIRECT_SITES.map(([site]) => site).sort(), 'a new direct read of the book is a decision that does not look for a lock made elsewhere');
});

test('K5b the scan has teeth: a read planted in a member that already has one, in a new member, by index or by an alias is reported', () => {
  const listed = DIRECT_SITES.map(([site]) => site);
  const unlisted = (source: string): string[] => bookSites(source).filter((site) => !listed.includes(site));

  // In `arm`, which the old list allowed by its NAME — the read that list could not see.
  assert.deepEqual(unlisted(plantedIn('private arm(at?: Moment): void {', 'if (this.book.lockEpoch > 0) { return; }')), ['if (this.book.lockEpoch > 0) { return; }']);
  // A second copy of a listed statement is one access too many.
  assert.equal(bookSites(plantedIn('private arm(at?: Moment): void {', 'const next = nextExpiry(this.book, at.wall, at.mono);')).length, DIRECT_SITES.length + 1);
  assert.deepEqual(unlisted(plantedIn('dispose(): void {', 'return this\n      .book;')), ['return this .book;'], 'a read that wraps over two lines');
  assert.deepEqual(unlisted(plantedIn('dispose(): void {', "void this['book'];")), ["void this['book'];"]);
  assert.deepEqual(unlisted(plantedIn('dispose(): void {', 'const { book } = this;')), ['const { book } = this;']);
  assert.deepEqual(unlisted(plantedIn('dispose(): void {', 'const self = this;')), ['const self = this;']);
});
