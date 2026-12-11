import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimSshTerminal, isSshTerminalOf, runOnePerIdentity } from '../sshTerminalOwners';
import { sessionEndedSentence } from '../sshSessionCommand';

/**
 * Whose a terminal is (PLAN_open_terminal_attaches_a_session.md D4): the account, the entry and the session — and one turn at a
 * time per identity. The cornerstone mistake is one entry's session handed to another call.
 */

test('a session terminal is the terminal of exactly its account, entry and session', () => {
  const t = {};
  claimSshTerminal(t, 'a1', 'e1', 'work');

  assert.equal(isSshTerminalOf(t, 'a1', 'e1', 'work'), true);
  assert.equal(isSshTerminalOf(t, 'a2', 'e1', 'work'), false, 'another account');
  assert.equal(isSshTerminalOf(t, 'a1', 'e2', 'work'), false, 'another entry');
  assert.equal(isSshTerminalOf(t, 'a1', 'e1', 'other'), false, 'another session');
  assert.equal(isSshTerminalOf(t, 'a1', 'e1'), false, 'a plain Connect never finds a session terminal');
});

test('a plain terminal is never found by a session call', () => {
  const t = {};
  claimSshTerminal(t, 'a1', 'e1');

  assert.equal(isSshTerminalOf(t, 'a1', 'e1'), true);
  assert.equal(isSshTerminalOf(t, 'a1', 'e1', 'work'), false);
});

test('an entry id that looks like another identity does not collide with it', () => {
  const t = {};
  claimSshTerminal(t, 'a1', 'e1\u0000work');

  assert.equal(isSshTerminalOf(t, 'a1', 'e1', 'work'), false, 'a NUL in an entry id cannot forge a session identity');
  assert.equal(isSshTerminalOf(t, 'a1', 'e1\u0000work'), true);
  const u = {};
  claimSshTerminal(u, 'a1"],["x', 'e1', 'work');
  assert.equal(isSshTerminalOf(u, 'a1', 'e1', 'work'), false, 'quotes in an account id do not break the key');
});

test('a terminal nobody claimed is nobody\'s', () => {
  assert.equal(isSshTerminalOf({}, 'a1', 'e1', 'work'), false);
  assert.equal(isSshTerminalOf({}, 'a1', 'e1'), false);
});

const tick = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

test('tasks of one identity run one after the other, in the order they came', async () => {
  const log: string[] = [];
  let release: () => void = () => undefined;
  const hold = new Promise<void>((resolve) => {
    release = resolve;
  });

  const first = runOnePerIdentity('a1', 'e1', 'work', async () => {
    log.push('first start');
    await hold;
    log.push('first end');
    return 1;
  });
  const second = runOnePerIdentity('a1', 'e1', 'work', () => {
    log.push('second start');
    return Promise.resolve(2);
  });
  await tick();
  assert.deepEqual(log, ['first start'], 'the second waits');
  release();

  assert.deepEqual(await Promise.all([first, second]), [1, 2]);
  assert.deepEqual(log, ['first start', 'first end', 'second start']);
});

test('tasks of different identities do not wait for each other', async () => {
  const log: string[] = [];
  const never = new Promise<void>(() => undefined);
  void runOnePerIdentity('a1', 'e1', 'work', () => {
    log.push('work');
    return never;
  });
  const other = runOnePerIdentity('a1', 'e1', 'other', () => {
    log.push('other');
    return Promise.resolve('done');
  });

  assert.equal(await other, 'done');
  assert.deepEqual(log, ['work', 'other']);
});

test('a task that rejects does not hold the next one back, and its error reaches its own caller only', async () => {
  const failed = runOnePerIdentity('a1', 'e1', 'x', () => Promise.reject(new Error('boom')));
  const next = runOnePerIdentity('a1', 'e1', 'x', () => Promise.resolve('fine'));

  await assert.rejects(failed, /boom/);
  assert.equal(await next, 'fine');
});

test('a task that throws at once is a rejection too', async () => {
  const failed = runOnePerIdentity('a1', 'e1', 'y', () => {
    throw new Error('sync boom');
  });
  const next = runOnePerIdentity('a1', 'e1', 'y', () => Promise.resolve('fine'));

  await assert.rejects(failed, /sync boom/);
  assert.equal(await next, 'fine');
});

test('the notice of a session terminal that ended with a code names the entry, the session and the code', () => {
  assert.equal(sessionEndedSentence('vm-1', 'work', 255), 'The SSH terminal for "vm-1" [work] ended with exit code 255.');
});
