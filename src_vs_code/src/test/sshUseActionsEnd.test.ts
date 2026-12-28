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
const NOT_THERE = 'The host has no session of that name, or no tmux server is running.';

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

test('a call with no session name, or a name outside the alphabet, is refused before any dialog', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  const action = w.mod.sshEndSessionAction(deps(w, parts));
  const sentence = 'session must be 1 to 64 characters: letters, digits, "_" and "-", and it must not start with "-".';

  for (const body of [{}, { session: '' }, { session: null }, { session: "a'b" }, { session: 'a b' }, { session: '-t' }, { session: 'a.b' }, { session: 7 }]) {
    assert.deepEqual(action.validate(body, CTX), { ok: false, message: sentence }, JSON.stringify(body));
  }
  assert.deepEqual(action.validate({ session: 'work' }, CTX), { ok: true });
});

test('an end call that also asks for a start is refused before any dialog and runs nothing', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  const action = w.mod.sshEndSessionAction(deps(w, parts));
  const sentence = 'creds_end_session takes entry and session only: it ends a session and starts none.';

  for (const extra of [{ start: { program: 'claude' } }, { start: null }, { sessionMode: 'attach-only' }]) {
    const body = { session: 'work', ...extra };
    assert.deepEqual(action.validate(body, CTX), { ok: false, message: sentence }, JSON.stringify(body));
  }
  const { answer, w: ran } = await end({ source: KEY_SOURCE }, { session: 'work', start: { program: 'claude' } });
  assert.equal(answer.status, 400);
  assert.deepEqual(ran.runs, []);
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

test("each way the command can end has one outcome, and the host's and ssh's words are not passed on", async () => {
  const cases: [string, NonNullable<Parts['ran']>, Record<string, unknown>][] = [
    ['no such session', { exitCode: 1, stderr: "can't find session: work\n" }, { outcome: 'not_there', exitCode: 1, reason: NOT_THERE }],
    ['no server', { exitCode: 1, stderr: 'no server running on /tmp/tmux-0/default\n' }, { outcome: 'not_there', exitCode: 1, reason: NOT_THERE }],
    ['no socket', { exitCode: 1, stderr: 'error connecting to /tmp/tmux-0/default (No such file or directory)\n' }, { outcome: 'not_there', exitCode: 1, reason: NOT_THERE }],
    ['another exit 1', { exitCode: 1, stderr: 'error connecting to /tmp/tmux-0/default (Permission denied)\n' }, { outcome: 'failed', exitCode: 1, reason: 'tmux could not end the session; it may still be running.' }],
    ['a login file talks before tmux', { exitCode: 1, stderr: "bash: warning: setlocale: LC_ALL: cannot change locale\r\ncan't find session: work\r\n" }, { outcome: 'not_there', exitCode: 1, reason: NOT_THERE }],
    ['a refusal after words that read like nothing there', { exitCode: 1, stderr: 'no server running here today\nerror connecting to /tmp/tmux-0/default (Permission denied)\n' }, { outcome: 'failed', exitCode: 1, reason: 'tmux could not end the session; it may still be running.' }],
    ['no tmux', { exitCode: 127, stderr: 'bash: tmux: command not found\n' }, { outcome: 'failed', exitCode: 127, reason: 'tmux was not found on the host.' }],
    ['ssh failed', { exitCode: 255, stderr: 'C:\\Users\\me\\key: Permission denied (publickey).\n' }, { outcome: 'unreachable', exitCode: 255, reason: 'ssh could not connect or authenticate.' }],
    ['the time limit', { exitCode: null, timedOut: true }, { outcome: 'unreachable', exitCode: null, reason: 'No answer in time; the session may or may not have ended.' }],
    ['another code', { exitCode: 2 }, { outcome: 'failed', exitCode: 2, reason: 'The command did not finish successfully; the session may still be running.' }],
    ['killed', { exitCode: null }, { outcome: 'failed', exitCode: null, reason: 'The command did not finish successfully; the session may still be running.' }],
  ];
  for (const [what, ran, expected] of cases) {
    const { answer, w } = await end({ source: KEY_SOURCE, ran });

    assert.deepEqual(answer, { status: 200, body: { session: 'work', ...expected } }, what);
    assert.deepEqual(w.infos, [], `${what}: no notice that a session ended`);
    assert.equal(w.mod.sshEndSessionAction(deps(w, { source: KEY_SOURCE })).describeOutcome(answer), expected.outcome, what);
  }
});

test('an entry that cannot be connected to, or no free slot, is an error and not an outcome', async () => {
  const noHost = await end({ source: KEY_SOURCE, entity: { ...ENTITY, host: '' } as EntityMetadata });
  assert.equal((noHost.answer.body.error as { code: string }).code, 'no_credential');

  const busy = await end({ source: KEY_SOURCE, noSlot: true });
  assert.equal((busy.answer.body.error as { code: string }).code, 'too_many_requests');
  assert.deepEqual(busy.w.runs, []);
});
