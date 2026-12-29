import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_WINDOW_MS } from '../agentConsent';
import {
  ALL_ONLY,
  AllowWindows,
  KeyRef,
  MAX_WINDOW_MS,
  NO_WINDOWS,
  WindowScope,
  askTicket,
  endAllWindows,
  endWindows,
  forgetKey,
  grantWindow,
  scopesFor,
  windowCovers,
} from '../allowWindows';
import { ASK_WINDOW_MS } from '../mcpConsentPolicy';

/**
 * The window book (#197, E1.3), pure — no editor, no socket, no clock but the numbers each test hands in.
 *
 * <p>None of these can be RED on the code that came before: the module is new. They were shown to have
 * teeth the other way — each rule broken in the module and the test that names it watched failing (the
 * story's summary lists them).</p>
 *
 * <p>Two clocks everywhere: a probe is `(wall, mono)`. The monotonic origin `M` is NOT 0, so a book that
 * never stored `grantedAtMono`, or stored 0, computes the wrong elapsed time and fails here.</p>
 */

const MIN = 60_000;
const H = 3_600_000;
const W = Date.UTC(2026, 8, 24, 10, 0, 0);
const M = 50_000;
const A: KeyRef = { entityId: 'key-1', generation: 1 };

/** A grant to `key`'s own generation — the ticket is taken from `book` as the gate takes it. */
function grant(book: AllowWindows, key: KeyRef, scope: WindowScope, grantedAt: number, mono: number, until: number): AllowWindows {
  return grantWindow(book, askTicket(book, key), scope, key.generation, grantedAt, mono, until).book;
}

/** The standard window: `A`, scope `all`, granted `(W, M)` for ten minutes. */
function tenMinutes(book: AllowWindows = NO_WINDOWS, key: KeyRef = A): AllowWindows {
  return grant(book, key, 'all', W, M, W + 10 * MIN);
}

/** Where `key-1`'s window of a scope ends, as recorded. */
const untilOf = (book: AllowWindows, scope: WindowScope): number | undefined => book.open.get('key-1')?.[scope]?.until;

const covered = (book: AllowWindows, wall: number, mono: number, key: KeyRef = A): boolean =>
  windowCovers(book, key, ALL_ONLY, wall, mono) !== undefined;

test('a window granted to one generation of a key never covers the next', () => {
  const book = tenMinutes();
  const next: KeyRef = { entityId: 'key-1', generation: 2 };

  assert.equal(windowCovers(book, next, ALL_ONLY, W + MIN, M + MIN), undefined);
  assert.ok(windowCovers(book, A, ALL_ONLY, W + MIN, M + MIN) !== undefined);

  const forgotten = forgetKey(book, 'key-1');
  assert.equal(windowCovers(forgotten, A, ALL_ONLY, W + MIN, M + MIN), undefined);
  assert.equal(windowCovers(forgotten, next, ALL_ONLY, W + MIN, M + MIN), undefined);
  assert.equal(forgotten.open.has('key-1'), false);
});

test('a revocation fences an answer even when no window was open', () => {
  const ticket = askTicket(NO_WINDOWS, A);

  const keyRevoked = endWindows(NO_WINDOWS, 'key-1');
  const byKey = grantWindow(keyRevoked, ticket, 'all', 1, W, M, W + 10 * MIN);
  assert.equal(byKey.outcome, 'fenced-key');
  assert.equal(byKey.book, keyRevoked);

  const locked = endAllWindows(NO_WINDOWS);
  const byLock = grantWindow(locked, ticket, 'all', 1, W, M, W + 10 * MIN);
  assert.equal(byLock.outcome, 'fenced-lock');
  assert.equal(byLock.book, locked);
});

test('unload and re-load win over every other fence', () => {
  const ticket = askTicket(NO_WINDOWS, A);
  const book = forgetKey(endAllWindows(NO_WINDOWS), 'key-1');

  assert.equal(grantWindow(book, ticket, 'all', 2, W, M, W + 10 * MIN).outcome, 'stale-key');
  assert.equal(grantWindow(book, ticket, 'all', undefined, W, M, W + 10 * MIN).outcome, 'stale-key');
});

test('no grant reaches past its scope ceiling, whatever it is handed', () => {
  const all = grant(NO_WINDOWS, A, 'all', W, M, W + H);
  assert.equal(untilOf(all, 'all'), W + ALLOW_WINDOW_MS);
  assert.equal(windowCovers(all, A, ALL_ONLY, W + 11 * MIN, M + 11 * MIN), undefined);

  const login = grant(NO_WINDOWS, A, 'login', W, M, W + 13 * H);
  assert.equal(untilOf(login, 'login'), W + 12 * H);

  assert.equal(MAX_WINDOW_MS.login, ASK_WINDOW_MS, 'the two twelve-hour figures move together, on purpose');
  assert.equal(MAX_WINDOW_MS.all, ALLOW_WINDOW_MS);
});

test('the boundary expires on both clocks', () => {
  const book = tenMinutes();

  assert.equal(covered(book, W + MIN, M + MIN), true, 'the control');
  assert.equal(covered(book, W + 10 * MIN - 1, M + 10 * MIN - 1), true, 'one millisecond before the end');
  assert.equal(covered(book, W + 10 * MIN, M + MIN), false, 'the wall clock ends it at until');
  assert.equal(covered(book, W + MIN, M + 10 * MIN), false, 'the monotonic clock ends it at the length');
});

test('a login window never covers a Git signature or an unrecognised request', () => {
  const book = grant(NO_WINDOWS, A, 'login', W, M, W + H);

  assert.equal(windowCovers(book, A, scopesFor(false, 60), W + 30 * MIN, M + 30 * MIN), undefined);
  assert.ok(windowCovers(book, A, scopesFor(true, 60), W + 30 * MIN, M + 30 * MIN) !== undefined);
});

test('a 10-minute window still covers every purpose', () => {
  const book = tenMinutes();

  for (const [isLogin, autoLock] of [[false, 60], [true, 60], [true, 0]] as const) {
    assert.ok(windowCovers(book, A, scopesFor(isLogin, autoLock), W + MIN, M + MIN) !== undefined, `${isLogin} ${autoLock}`);
  }
  assert.deepEqual(scopesFor(true, 60), ['all', 'login']);
  assert.deepEqual(scopesFor(false, 60), ['all']);
  assert.deepEqual(scopesFor(true, 0), ['all']);
  assert.deepEqual(scopesFor(true, -1), ['all'], 'a negative setting reads as off');
});

test('a lock ends every window and keeps the fences', () => {
  const book = endWindows(tenMinutes(), 'key-3');

  const locked = endAllWindows(book);

  assert.equal(locked.open.size, 0);
  assert.equal(locked.lockEpoch, book.lockEpoch + 1);
  assert.deepEqual([...locked.keyFences], [...book.keyFences]);
});

