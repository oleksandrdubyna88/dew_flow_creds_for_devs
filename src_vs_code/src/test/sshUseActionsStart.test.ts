import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { CTX, KEY_SOURCE, deps, world } from './sshUseWorld';
import type { Parts } from './sshUseWorld';


// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) -------------------------------------------------------

const START_ID = '123e4567-e89b-12d3-a456-426614174000';

test('the consent dialog says that a new session starts Claude Code, with the id and the folder when they were sent, and that an existing one is only attached', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction(deps(w, parts));
  const head = 'open an interactive SSH terminal in VS Code and attach the tmux session "work" (created if it is not there)';

  assert.equal(action.summarize({ session: 'work', start: { program: 'claude' } }, CTX), `${head}; a new session starts Claude Code; an existing session is only attached`);
  assert.equal(
    action.summarize({ session: 'work', start: { program: 'claude', resume: START_ID.toUpperCase(), folder: '/srv/x' } }, CTX),
    `${head}; a new session starts Claude Code resuming "${START_ID}" in "/srv/x"; an existing session is only attached`,
  );
  assert.equal(
    action.summarize({ session: 'work', start: { program: 'claude', sessionId: START_ID, resumeIfSaved: true, greet: true } }, CTX),
    `${head}; a new session starts Claude Code with the first message "Hello" if the conversation is new; an existing session is only attached`,
    'the person approves the first message too',
  );
  assert.equal(
    action.summarize({ session: 'work', start: { program: 'claude', resume: START_ID, stayOpen: true } }, CTX),
    `${head}; a new session starts Claude Code resuming "${START_ID}", and leaves a shell open if Claude Code does not end normally; an existing session is only attached`,
    'the person approves the shell too',
  );
  assert.equal(action.summarize({ session: 'work' }, CTX), head, 'a call without start has the text it had');
});
