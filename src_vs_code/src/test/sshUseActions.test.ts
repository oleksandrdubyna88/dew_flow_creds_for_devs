import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { test } from 'node:test';
import { errorBody } from '../brokerProtocol';
import { SECOND_ENTRY_REFUSED } from '../agentNaming';
import { CTX, ENTITY, KEY_SOURCE, deps, world } from './sshUseWorld';
import type { Parts, World } from './sshUseWorld';
import { SecondOptions, SecondWorld, secondEntryWorld } from './secondEntryWorld';
import { EntityMetadata } from '../types';

/**
 * What an agent may actually do with an SSH grant (audit A3).
 *
 * <p>The claim this module makes is that the secret never leaves its own stack frame: a
 * password reaches `ssh` through the spawned process's environment, a stored key through a
 * 0600 file deleted in a `finally`, and neither appears in anything it returns. The response
 * types in `brokerProtocol.ts` have no field one could travel in, so what needs testing is not
 * the shape of the answer but the SEQUENCE — what was written, and whether it is gone.</p>
 *
 * <p>Two defects the code records are pinned here. The materialised key gets a name unique to
 * the CALL, because a shared one meant the first call to finish pulled the key out from under
 * every other still authenticating with it — including a human terminal open on the same
 * entity. And an entity whose host was cleared after the grant was minted is refused BEFORE
 * anything decrypts to disk, because writing key material only to refuse the call left it
 * lying there until the next activate.</p>
 *
 * <p>`buildSshExecArgv`, `resolveJumpChain`, `validateRemoteCommand` and `clampExecTimeout`
 * are the REAL ones. Only the I/O boundaries are substituted, so an assertion about the argv
 * is an assertion about what would really be executed.</p>
 */

/** Run the exec action once and hand back its result. */
async function exec(w: World, parts: Parts, command = 'uptime'): Promise<{ status: number; body: Record<string, unknown> }> {
  const action = w.mod.sshExecAction(deps(w, parts));
  return (await action.run(CTX, { command })) as { status: number; body: Record<string, unknown> };
}

test('an entity deleted since the grant was minted is not_found', async () => {
  // The entity is re-read on every call, never snapshotted at grant time.
  const parts: Parts = { source: KEY_SOURCE, entity: undefined };
  const w = await world(parts);
  const result = await exec(w, parts);

  assert.equal(result.status, 404);
  assert.equal((result.body.error as { code: string }).code, 'not_found');
});

test('an entity whose HOST was cleared is refused BEFORE any key is written', async () => {
  // The recorded defect: writing key material only to then refuse the call left a decrypted
  // key on disk until the next activate.
  const parts: Parts = {
    source: KEY_SOURCE,
    entity: { ...ENTITY, host: undefined } as unknown as EntityMetadata,
  };
  const w = await world(parts);
  const result = await exec(w, parts);

  assert.equal((result.body.error as { code: string }).code, 'no_credential');
  assert.deepEqual(w.materialised, [], 'nothing was decrypted to disk');
});

test('a stored key is written, used, and DELETED before the call returns', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  await exec(w, parts);

  assert.equal(w.materialised.length, 1);
  assert.equal(fs.existsSync(w.materialised[0]), false, 'the decrypted key is gone');
  assert.ok(w.runs[0].argv.includes(w.materialised[0]), 'and it really was the key ssh was given');
});

test('the key is deleted even when ssh itself FAILS', async () => {
  // The `finally` is what makes this true; a delete on the success path only would leave a
  // decrypted key behind on exactly the runs someone is investigating.
  const parts: Parts = { source: KEY_SOURCE, runFails: true };
  const w = await world(parts);
  const result = await exec(w, parts);

  assert.equal((result.body.error as { code: string }).code, 'internal');
  assert.equal(fs.existsSync(w.materialised[0]), false);
  assert.equal(w.tally.slotsHeld, 0, 'and the slot came back too');
});

test('a password goes into the spawned process ENVIRONMENT, never the argv', async () => {
  const parts: Parts = { source: { kind: 'password', password: 'hunter2' } };
  const w = await world(parts);
  await exec(w, parts);

  assert.equal(w.runs[0].env.CREDS_PASSWORD, 'hunter2');
  assert.ok(!w.runs[0].argv.join(' ').includes('hunter2'), w.runs[0].argv.join(' '));
});

test('the secret never appears in what the action RETURNS', async () => {
  const parts: Parts = { source: { kind: 'password', password: 'hunter2' } };
  const w = await world(parts);
  const result = await exec(w, parts);

  assert.ok(!JSON.stringify(result).includes('hunter2'), JSON.stringify(result));
});

// --- agent forwarding is more than a flag in the argv (2026-08-26) -------------------------
//
// `-A` had reached the argv for months and forwarded nothing: the child never received
// SSH_AUTH_SOCK, because the extension publishes it to TERMINALS. The old test asserting the
// flag was present stayed green throughout, which is the whole lesson — see `sshProgram.ts`.


/**
 * Run `body` with NO `SSH_AUTH_SOCK` in this process's environment, then put back what was there. The child's environment is this
 * process's own plus what the action adds, so a runner that has an agent of its own (a terminal, a CI step, this extension in another
 * window) would otherwise change what these tests see.
 */
async function withoutAmbientAgent(body: () => Promise<void>): Promise<void> {
  const before = process.env.SSH_AUTH_SOCK;
  delete process.env.SSH_AUTH_SOCK;
  try {
    await body();
  } finally {
    if (before !== undefined) {
      process.env.SSH_AUTH_SOCK = before;
    }
  }
}

test('a connection that did not ask for the agent is left exactly as it was', () => withoutAmbientAgent(async () => {
  // Exporting SSH_AUTH_SOCK makes our agent the AUTHENTICATION agent for that connection —
  // a consent dialog for a key nobody chose. It travels with the checkbox, never alone.
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  w.agentSocket = '/run/creds/agent.sock';
  await exec(w, parts);

  assert.equal(w.runs[0].env.SSH_AUTH_SOCK, undefined);
  assert.equal(w.runs[0].program, 'ssh');
}));

// ---- rule B: over the world of `secondEntryWorld.ts`, whose resolver is the product's --------

/** The journal lines of the two relations, written out. The line names the relation and the addressed entry, never the second entry. */
const TOLD = '(the agent was told only that another entry stopped the call)';
const hopNote = (entry: string): string => `${entry}: a jump host in its chain has an address that is not a valid host ${TOLD}`;

async function inWorld(options: SecondOptions, scenario: (w: SecondWorld) => Promise<void>): Promise<void> {
  const w = await secondEntryWorld(options);
  try {
    await scenario(w);
  } finally {
    w.cleanup();
  }
}

/** The refusal an agent reads when a hidden second entry stopped the call: the whole answer, nothing hidden in it, nothing in the journal that names it. */
async function assertFixedRefusal(w: SecondWorld, door: 'exec' | 'run', entry: string, note: string): Promise<void> {
  const result = await w.call[door]();
  assert.deepEqual(result, { status: 409, body: errorBody('no_credential', SECOND_ENTRY_REFUSED(entry)) });
  assert.deepEqual(w.spawned, [], 'nothing was spawned');
  assert.deepEqual(w.notes, [note], 'exactly one line in the journal');
  assert.deepEqual(w.leaks(`${JSON.stringify(result.body)}\n${w.notes.join('\n')}`), [], 'no hidden name and no hidden id in the answer or in the journal');
}

test('B2 and B4: a hidden jump host with an unsafe address at depth 1, 2 or 3 reads the same sentence, with the line of the relation jump host', async () => {
  for (const unsafeAt of [1, 2, 3]) {
    await inWorld({ hops: 3, unsafeAt }, async (w) => {
      await assertFixedRefusal(w, 'exec', 'prod', hopNote('prod'));
      assert.deepEqual(w.materialised.map((file) => fs.existsSync(file)), [false], 'the key of e1 had been written, and is gone');
    });
  }
});


// ---- a session call (PLAN_open_terminal_attaches_a_session.md S4) --------------------------------------------------------------------------


test('the consent dialog shows the session name in both modes, and the plain text for a call without one', async () => {
  const parts: Parts = { source: KEY_SOURCE };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction(deps(w, parts));

  assert.equal(action.summarize({}, CTX), 'open an interactive SSH terminal in VS Code');
  assert.equal(
    action.summarize({ session: 'work' }, CTX),
    'open an interactive SSH terminal in VS Code and attach the tmux session "work" (created if it is not there)',
  );
  assert.equal(
    action.summarize({ session: 'work', sessionMode: 'create-or-attach' }, CTX),
    'open an interactive SSH terminal in VS Code and attach the tmux session "work" (created if it is not there)',
  );
  assert.equal(
    action.summarize({ session: 'work', sessionMode: 'attach-only' }, CTX),
    'open an interactive SSH terminal in VS Code and attach the tmux session "work" (only if it exists)',
  );
});

type TerminalAnswer = { status: number; body: Record<string, unknown> };

test('the answer of a session call names no folder, no workspace, no path, no key file and no secret', async () => {
  const entity = { ...ENTITY, sshKeyPath: '/home/me/.ssh/id_ed25519' } as unknown as EntityMetadata;
  const parts: Parts = { source: KEY_SOURCE, entity, landed: { reused: false, label: 'prod [work]' } };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction({ ...deps(w, parts), windowInfo: () => ({ pid: 1, remote: 'wsl' }) });

  const result = (await action.run(CTX, { session: 'work' })) as TerminalAnswer;

  const text = JSON.stringify(result.body);
  for (const leak of [w.storageDir, '.key', '/home/me', 'id_ed25519', 'PRIVATE', 'ssh connections', 'prod.corp.com', 'deploy', 'keys']) {
    assert.ok(!text.includes(leak), `the answer holds "${leak}": ${text}`);
  }
  assert.deepEqual(Object.keys(result.body).sort(), ['opened', 'reused', 'session', 'sessionMode', 'terminal', 'window']);
  assert.deepEqual(Object.keys(result.body.window as object).sort(), ['pid', 'remote'], 'a window is its number and its remote kind, no workspace');
});

test('keepFocus: only a boolean passes, it reaches the connect, and the answer echoes it only when it was asked for (#556)', async () => {
  const parts: Parts = { source: KEY_SOURCE, landed: { reused: true, label: 'prod [work]' } };
  const w = await world(parts);
  const action = w.mod.sshTerminalAction(deps(w, parts));
  const run = async (body: object): Promise<Record<string, unknown>> => ((await action.run(CTX, body)) as TerminalAnswer).body;

  for (const wrong of ['true', 1, null, {}]) {
    assert.deepEqual(action.validate({ keepFocus: wrong }, CTX), { ok: false, message: 'keepFocus must be true or false.' });
  }
  assert.deepEqual(action.validate({ session: 'work', keepFocus: true }, CTX), { ok: true });

  assert.deepEqual(await run({ keepFocus: true }), { opened: true, keepFocus: true });
  const session = await run({ session: 'work', keepFocus: true });
  assert.deepEqual([session.keepFocus, session.session, session.reused], [true, 'work', true]);
  assert.deepEqual(await run({ keepFocus: false }), { opened: true }, 'false is the call without the field');
  assert.deepEqual(w.connects.map((c) => c.keepFocus), [true, true, undefined]);
});
