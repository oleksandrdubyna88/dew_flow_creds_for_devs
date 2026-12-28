import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { CTX, ENTITY, KEY_SOURCE, deps, world } from './sshUseWorld';
import type { EntityMetadata } from '../types';
import type { Parts } from './sshUseWorld';

type TerminalAnswer = { status: number; body: Record<string, unknown> };

// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) -------------------------------------------------------

const START_ID = '123e4567-e89b-12d3-a456-426614174000';
const START_FOLDER_SENTENCE = 'start.folder must be an absolute path on the host: it starts with "/", has 1 to 1024 characters, and uses only letters, digits, spaces and these characters: / . _ - + @';

test('the terminal action refuses a bad start with the sentences of the plan, as invalid_request, before any dialog', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction(deps(w, parts));
  const refusals: [string, Record<string, unknown>, string][] = [
    ['start without a session', { start: { program: 'claude' } }, 'start needs session.'],
    ['start with attach-only', { session: 'work', sessionMode: 'attach-only', start: { program: 'claude' } }, 'start cannot be used with sessionMode "attach-only": a reconnect never starts anything.'],
    ['start that is text', { session: 'work', start: 'claude' }, 'start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.'],
    ['start with null', { session: 'work', start: null }, 'start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.'],
    ['start with a field of its own', { session: 'work', start: { program: 'claude', args: ['--x'] } }, 'start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.'],
    ['another program', { session: 'work', start: { program: 'bash' } }, 'start.program must be "claude".'],
    ['no program', { session: 'work', start: {} }, 'start.program must be "claude".'],
    ['a resume that is not an id', { session: 'work', start: { program: 'claude', resume: '--x' } }, 'start.resume must be a session id: 8-4-4-4-12 hexadecimal digits.'],
    ['an option as the folder', { session: 'work', start: { program: 'claude', folder: '-x' } }, START_FOLDER_SENTENCE],
    ['a tmux format as the folder', { session: 'work', start: { program: 'claude', folder: 'a#{pane_id}' } }, START_FOLDER_SENTENCE],
    ['a quote in the folder', { session: 'work', start: { program: 'claude', folder: "/tmp/a'b" } }, START_FOLDER_SENTENCE],
    ['a command substitution in the folder', { session: 'work', start: { program: 'claude', folder: '/tmp/$(id)' } }, START_FOLDER_SENTENCE],
    ['a newline in the folder', { session: 'work', start: { program: 'claude', folder: '/tmp/a\nb' } }, START_FOLDER_SENTENCE],
    ['a relative folder', { session: 'work', start: { program: 'claude', folder: 'tmp/a' } }, START_FOLDER_SENTENCE],
  ];

  for (const [what, body, message] of refusals) {
    assert.deepEqual(action.validate(body, CTX), { ok: false, message }, what);
  }
  assert.equal(w.tally.connected, 0, 'validate opens nothing, and the key was never written');
  assert.deepEqual(w.materialised, []);
});

test('the terminal action accepts a good start, with a name and the default mode, or with create-or-attach named', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction(deps(w, parts));

  for (const start of [{ program: 'claude' }, { program: 'claude', resume: START_ID }, { program: 'claude', resume: START_ID.toUpperCase(), folder: '/srv/my app' }]) {
    assert.deepEqual(action.validate({ session: 'work', start }, CTX), { ok: true }, JSON.stringify(start));
    assert.deepEqual(action.validate({ session: 'work', sessionMode: 'create-or-attach', start }, CTX), { ok: true }, JSON.stringify(start));
  }
});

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
  assert.equal(action.summarize({ session: 'work' }, CTX), head, 'a call without start has the text it had');
});

test('a start call is connected with the checked request, and the answer echoes start and nothing else new', async () => {
  const parts: Parts = { source: KEY_SOURCE, landed: { reused: false, label: 'prod [work]' } };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction({ ...deps(w, parts), windowInfo: () => ({ pid: 1, remote: '' }) });

  const result = (await action.run(CTX, { session: 'work', start: { program: 'claude', resume: START_ID.toUpperCase(), folder: '/srv/x' } })) as TerminalAnswer;

  const start = { program: 'claude', resume: START_ID, folder: '/srv/x' };
  assert.deepEqual(w.connects.map((c) => c.session), [{ session: 'work', mode: 'create-or-attach', start }]);
  assert.equal(result.status, 200);
  assert.deepEqual(result.body, { opened: true, session: 'work', sessionMode: 'create-or-attach', start, reused: false, terminal: 'prod [work]', window: { pid: 1, remote: '' } });
});

test('a start call with only the program echoes only the program, and a call without start echoes no start at all', async () => {
  const parts: Parts = { source: KEY_SOURCE, landed: { reused: false, label: 'prod [work]' } };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction({ ...deps(w, parts), windowInfo: () => ({ pid: 1, remote: '' }) });

  const only = (await action.run(CTX, { session: 'work', start: { program: 'claude' } })) as TerminalAnswer;
  assert.deepEqual(only.body.start, { program: 'claude' });

  const plain = (await action.run(CTX, { session: 'work' })) as TerminalAnswer;
  assert.equal('start' in plain.body, false);
  assert.deepEqual(Object.keys(plain.body).sort(), ['opened', 'reused', 'session', 'sessionMode', 'terminal', 'window']);
});

test('the notice that the person sees says that a new session starts Claude Code', async () => {
  const parts: Parts = { source: KEY_SOURCE, landed: { reused: false, label: 'prod [work]' } };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction({ ...deps(w, parts), windowInfo: () => ({ pid: 1, remote: '' }) });

  await action.run(CTX, { session: 'work', start: { program: 'claude' } });

  assert.match(w.infos[0], /tmux session "work" \(created if it is not there, and then starts Claude Code\)/u, w.infos[0]);
});

test('the answer of a start call names no secret and no path beyond the folder that the agent itself sent', async () => {
  const entity = { ...ENTITY, sshKeyPath: '/home/me/.ssh/id_ed25519' } as unknown as EntityMetadata;
  const parts: Parts = { source: KEY_SOURCE, entity, landed: { reused: false, label: 'prod [work]' } };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction({ ...deps(w, parts), windowInfo: () => ({ pid: 1, remote: 'wsl' }) });

  const result = (await action.run(CTX, { session: 'work', start: { program: 'claude', folder: '/srv/x' } })) as TerminalAnswer;

  const text = JSON.stringify(result.body);
  for (const leak of [w.storageDir, '.key', '/home/me', 'id_ed25519', 'PRIVATE', 'prod.corp.com', 'deploy']) {
    assert.ok(!text.includes(leak), `the answer holds "${leak}": ${text}`);
  }
});
