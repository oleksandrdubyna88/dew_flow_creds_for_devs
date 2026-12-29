import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { claimSshTerminal, isSshTerminalOf } from '../sshTerminalOwners';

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

