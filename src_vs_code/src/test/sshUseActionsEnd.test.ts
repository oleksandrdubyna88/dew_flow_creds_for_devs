import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { test } from 'node:test';
import { CTX, ENTITY, KEY_SOURCE, deps, world } from './sshUseWorld';
import type { Parts, World } from './sshUseWorld';
import type { EntityMetadata } from '../types';

// PLAN_session_start_login_shell.md D4: ending a tmux session on the host, for `creds_end_session`. One command over the
// entry's ssh, after the person's consent; no terminal opens. The outcome is read from how that command ended. ssh is stood
// in: no tmux is run here.

type Answer = { status: number; body: Record<string, unknown> };

const COMMAND = ['tmux', 'kill-session', '-t', "'=work'"].join(' ');

async function end(parts: Parts, body: Record<string, unknown> = { session: 'work' }): Promise<{ answer: Answer; w: World }> {
  const w = await world(parts);
  const answer = (await w.mod.sshEndSessionAction(deps(w, parts)).run(CTX, body)) as Answer;
  return { answer, w };
}

test('the action is endSession of an ssh entry, and its consent sentence names the session and what stops', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  const action = w.mod.sshEndSessionAction(deps(w, parts));
  const summary = action.summarize({ session: 'deploy' }, CTX);

  assert.equal(action.kind, 'ssh');
  assert.equal(action.action, 'endSession');
  assert.equal(action.verb, 'end a tmux session on');
  assert.equal(action.mutatesSecrets, false);
  assert.match(summary, /^end the tmux session "deploy" on the host /);
  assert.ok(summary.endsWith('every program running in it stops; no terminal opens'), summary);
});

test('a hand-built body never reaches the host: the name is checked again at the run', async () => {
  const { answer, w } = await end({ source: KEY_SOURCE }, { session: "a'; id; '" });

  assert.equal(answer.status, 400);
  assert.deepEqual(w.runs, []);
});

test('it ends the session of that whole name over ssh, opens no terminal, forwards no agent and removes the key', async () => {
  const entity = { ...ENTITY, agentForward: true } as EntityMetadata;
  const { answer, w } = await end({ source: KEY_SOURCE, entity });

  assert.deepEqual(answer, { status: 200, body: { session: 'work', outcome: 'ended', exitCode: 0 } });
  assert.equal(w.runs.length, 1);
  assert.equal(w.runs[0].argv[w.runs[0].argv.length - 1], COMMAND);
  assert.equal(w.runs[0].timeoutMs, 30_000);
  assert.ok(!w.runs[0].argv.includes('-A'), 'the agent is not forwarded to end a session');
  assert.equal(w.tally.connected, 0, 'no terminal opens');
  assert.equal(w.tally.slotsHeld, 0, 'the exec slot is released');
  assert.ok(w.materialised.length > 0 && w.materialised.every((file) => !fs.existsSync(file)), 'the key file is removed');
  assert.deepEqual(w.infos, [`An agent ended the tmux session "work" of "${CTX.entityName}".`], 'the caller need not be Claude Code');
});

test('an end call asks for no forwarding at all, whatever the entry holds and a config file says', async () => {
  const portForwards = [{ kind: 'local' as const, bindPort: 8080, host: '127.0.0.1', hostPort: 80 }];
  for (const entity of [ENTITY, { ...ENTITY, agentForward: true, portForwards } as EntityMetadata]) {
    const { w } = await end({ source: KEY_SOURCE, entity });

    const words = w.runs[0].argv.join(' ');
    assert.ok(words.includes('-o ForwardAgent=no'), words);
    assert.ok(!w.runs[0].argv.includes('-A') && !w.runs[0].argv.includes('-L'), words);
  }
});
