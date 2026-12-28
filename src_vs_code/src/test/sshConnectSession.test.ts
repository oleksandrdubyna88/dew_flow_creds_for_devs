import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConnectOptions } from '../sshConnect';
import type { SessionRequest } from '../sshSessionCommand';
import {
  ACCOUNT_ID,
  LOCAL_LINUX,
  OPTIONS,
  SSH_TITLE,
  WSL_NO_RELAY,
  WSL_READY,
  WSL_WINDOWS_CLIENT,
  connectBase,
  entity,
  world,
  writtenCallKey,
} from './sshConnectWorld';
import type { Parts, Terminal, World } from './sshConnectWorld';

/**
 * The window opens the terminal of a session call (PLAN_open_terminal_attaches_a_session.md S3, a cornerstone).
 *
 * <p>Two mistakes are what this file is for: a private key file that stays on disk, and one call that is handed another call's
 * session. They are tested as sequences over the REAL `openSshSessionTerminal` (`realTerminal`): which key files were written, which
 * were forgotten, and when; which terminal each call got.</p>
 */

const WORK: SessionRequest = { session: 'work', mode: 'create-or-attach' };
const OTHER: SessionRequest = { session: 'other', mode: 'create-or-attach' };
const KEY_SOURCE = { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' };

const sessionWorld = (extra: Partial<Parts> = {}): World => world({ source: KEY_SOURCE, options: OPTIONS, realTerminal: true, ...extra });

/** What a session call reports about the terminal it got (the answer of S4 reads it). */
interface Landed {
  readonly reused: boolean;
  readonly label: string;
}

/** The options of the agent's call in a local window: the same record as `sshUseActions` hands in, plus the session. */
function connectWith(landed: Landed[], extra: Partial<ConnectOptions> = {}): ConnectOptions {
  return {
    ...connectBase(),
    storageDir: '/storage',
    agentServesKey: false,
    remote: LOCAL_LINUX,
    startGate: new AbortController().signal,
    session: WORK,
    onSessionTerminal: (got: Landed): void => {
      landed.push(got);
    },
    ...extra,
  };
}

/** Let every promise chain of the world run as far as it can: a few turns of the event loop, so a call stands at its credential lookup. */
async function settle(): Promise<void> {
  for (let turn = 0; turn < 5; turn += 1) {
    await new Promise<void>((resolve) => setImmediate(resolve));
  }
}

/** The written key files that nobody has forgotten yet. */
const kept = (w: World): string[] => w.materialised.filter((file) => !w.forgotten.includes(file));

/** ssh ended with `code`: the exit status is set first, as VS Code does, and then the close event fires. */
function endWith(w: World, terminal: Terminal, code: number | undefined): void {
  terminal.exitStatus = { code };
  w.closeTerminal(terminal);
}

test('a session call opens a terminal whose own process is ssh, with the written key file in its argv, and nothing is typed', async () => {
  const w = sessionWorld();
  const landed: Landed[] = [];

  const opened = await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));

  assert.equal(opened, true);
  assert.equal(w.created.length, 1);
  const t = w.created[0];
  assert.equal(t.name, 'Creds SSH: prod [work]');
  assert.equal(t.shellPath, 'ssh');
  assert.deepEqual(t.shellArgs, ['-t', '-i', writtenCallKey(w), '--', 'prod.corp.com', 'tmux new-session -A -s work']);
  assert.deepEqual(t.sent, [], 'no line was typed');
  assert.deepEqual(landed, [{ reused: false, label: 'prod [work]' }]);
});

test('a call without a session still types its line into the shell it always did, and reports no session terminal', async () => {
  const w = sessionWorld();
  const landed: Landed[] = [];

  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed, { session: undefined }));

  assert.equal(w.created[0].name, SSH_TITLE);
  assert.equal(w.created[0].shellArgs, undefined, 'a typed line has no argv');
  assert.match(w.created[0].sent[0], /^ssh /);
  assert.deepEqual(landed, []);
});

test('the key file is forgotten when ssh ends, and not before, and not when another terminal closes', async () => {
  const w = sessionWorld();
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));
  const key = writtenCallKey(w);
  assert.deepEqual(w.forgotten, [], 'ssh is alive: the key waits');

  endWith(w, { name: 'somebody else', sent: [], disposed: false }, 0);
  assert.deepEqual(w.forgotten, [], 'an unrelated terminal closed');

  endWith(w, w.created[0], 255);

  assert.deepEqual(w.forgotten, [key], 'ssh ended: the private key is gone');
  assert.equal(w.closeListenerCount(), 0, 'no listener stays behind for a closed terminal');
});

test('a call that is shown the live terminal forgets its own key file AT ONCE, and the first terminal keeps its own', async () => {
  const w = sessionWorld();
  const landed: Landed[] = [];
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));
  const firstKey = w.materialised[0];

  const opened = await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));

  assert.equal(opened, true);
  assert.equal(w.created.length, 1, 'no second terminal');
  assert.equal(w.materialised.length, 2, 'the second call wrote its own file first');
  assert.deepEqual(kept(w), [firstKey], 'only the key that the live terminal\'s own argv names is left');
  assert.deepEqual(landed.map((l) => l.reused), [false, true]);
  assert.equal(w.closeListenerCount(), 1, 'one listener: the terminal of the first call');
  endWith(w, w.created[0], 0);
  assert.deepEqual(kept(w), [], 'and it goes when the terminal ends');
});

test('when createTerminal throws, the key file is forgotten at once and the same error goes on', async () => {
  const fault = new Error('createTerminal failed');
  const w = sessionWorld({ terminalFault: { at: 'createTerminal', error: fault } });
  const landed: Landed[] = [];

  const caught = await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed)).then(
    () => undefined,
    (error: unknown) => error,
  );

  assert.equal(caught, fault, 'the original error, not a new one');
  assert.deepEqual(kept(w), [], 'no private key is left on disk');
  assert.equal(w.materialised.length, 1, 'the key was written, so the cleanup is real');
  assert.equal(w.closeListenerCount(), 0);
  assert.deepEqual(landed, []);
});

test('a session terminal that could not be made (no argv) forgets the key file at once and says nothing was opened', async () => {
  const w = sessionWorld();
  const landed: Landed[] = [];

  const opened = await w.mod.connectEntity(ACCOUNT_ID, entity({ host: undefined }), connectWith(landed));

  assert.equal(opened, false);
  assert.equal(w.created.length, 0);
  assert.equal(w.materialised.length, 1, 'the key was written before the terminal was tried');
  assert.deepEqual(kept(w), [], 'and it is gone');
  assert.match(w.warnings[0], /no host configured/);
  assert.deepEqual(landed, []);
});

test('two overlapping calls for the same account, entry and session make ONE terminal, and the second waits for the first', async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const w = sessionWorld({ lookupGate: gate });
  const landed: Landed[] = [];

  const first = w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));
  const second = w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));
  await settle();
  assert.equal(w.openers.length, 1, 'the second call has not even looked up the credential: it waits for the first');
  release();
  const results = await Promise.all([first, second]);

  assert.deepEqual(results, [true, true]);
  assert.equal(w.created.length, 1, 'two overlapping calls never make two terminals');
  assert.deepEqual(landed.map((l) => l.reused), [false, true]);
  assert.equal(kept(w).length, 1, 'one key file is left, the live terminal\'s own');
});

test('overlapping calls for two different sessions of one entry make two terminals, and neither waits for the other', async () => {
  let release: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    release = resolve;
  });
  const w = sessionWorld({ lookupGate: gate });

  const first = w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([], { session: WORK }));
  const second = w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([], { session: OTHER }));
  await settle();
  assert.equal(w.openers.length, 2, 'both looked the credential up at once');
  release();
  await Promise.all([first, second]);

  assert.equal(w.created.length, 2);
  assert.deepEqual(w.created.map((t) => t.name).sort(), ['Creds SSH: prod [other]', 'Creds SSH: prod [work]']);
});

test('a call that fails does not hold the next call of its identity back', async () => {
  let calls = 0;
  const w = sessionWorld({
    duringLookup: (): void => {
      calls += 1;
      if (calls === 1) {
        throw new Error('the lookup failed');
      }
    },
  });

  const first = await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([])).then(
    () => 'opened',
    () => 'failed',
  );
  const second = await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));

  assert.equal(first, 'failed');
  assert.equal(second, true, 'the next call is not stuck behind the failed one');
  assert.equal(w.created.length, 1);
});

test('a call whose ssh already ended opens a new terminal, and the dead tab is never shown', async () => {
  const w = sessionWorld();
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));
  endWith(w, w.created[0], 255);
  w.existing.splice(0, w.existing.length); // VS Code drops a closed terminal from window.terminals

  const landed: Landed[] = [];
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));

  assert.equal(w.created.length, 2);
  assert.deepEqual(landed, [{ reused: false, label: 'prod [work]' }]);
});

test('a dead tab that is still in the window list is not reused either', async () => {
  const w = sessionWorld();
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));
  w.created[0].exitStatus = { code: 255 };

  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));

  assert.equal(w.created.length, 2, 'an exit status means ssh is gone: nothing to show');
});

test('a plain Connect and a session call never find each other\'s terminal, in either order', async () => {
  const w = sessionWorld();
  const plain = connectWith([], { session: undefined });

  await w.mod.connectEntity(ACCOUNT_ID, entity(), plain);
  const second = await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));
  await w.mod.connectEntity(ACCOUNT_ID, entity(), plain);
  const landed: Landed[] = [];
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));

  assert.equal(second, true);
  assert.equal(w.created.length, 2, 'one plain terminal and one session terminal, each found by its own kind of call');
  assert.deepEqual(landed.map((l) => l.reused), [true]);
});

test('a password Connect never closes the session terminal of the same entry', async () => {
  const w = world({ source: { kind: 'password', password: 'hunter2' }, options: OPTIONS, realTerminal: true });
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));
  const session = w.created[0];

  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([], { session: undefined }));
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([], { session: undefined }));

  assert.equal(session.disposed, false, 'the password road disposes its own terminal and no session terminal');
  assert.equal(w.created.length, 3, 'the session terminal, and two plain password terminals (a fresh one every time)');
});

test('a session call for another entry or another account gets its own terminal', async () => {
  const w = sessionWorld();
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));

  await w.mod.connectEntity(ACCOUNT_ID, entity({ id: 'e2', host: 'other.corp.com' }), connectWith([]));
  await w.mod.connectEntity('a2', entity(), connectWith([]));

  assert.equal(w.created.length, 3);
});

test('the notice of an ended session terminal is shown for an exit code that is not 0, once', async () => {
  const w = sessionWorld();
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));

  endWith(w, w.created[0], 255);
  w.closeTerminal(w.created[0]);

  assert.deepEqual(w.warnings, ['The SSH terminal for "prod" [work] ended with exit code 255.']);
});

test('no notice for exit code 0, and none when the person closed the tab (no code)', async () => {
  for (const code of [0, undefined]) {
    const w = sessionWorld();
    await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));

    endWith(w, w.created[0], code);

    assert.deepEqual(w.warnings, [], `exit code ${String(code)}`);
  }
});

test('a password entry in a session call: the askpass environment at creation, accept-new, and the password is in no argv word', async () => {
  const w = world({ source: { kind: 'password', password: 'hunter2' }, options: OPTIONS, realTerminal: true });
  const landed: Landed[] = [];

  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed));

  const t = w.created[0];
  assert.equal(t.env?.CREDS_PASSWORD, 'hunter2', 'the password rides the environment, as it does today');
  assert.deepEqual(t.shellArgs?.slice(0, 3), ['-o', 'StrictHostKeyChecking=accept-new', '-t']);
  assert.ok(!(t.shellArgs ?? []).some((word) => word.includes('hunter2')), 'and never an argument');
  assert.deepEqual(w.materialised, [], 'no key file for a password');
  assert.deepEqual(t.sent, []);
});

test('a pinned host key reaches the argv as the strict check and the pin file', async () => {
  const pin = '/storage/keys/1/known_hosts-e1';
  const w = sessionWorld({ options: { knownHostsFile: pin } });

  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));

  const args = w.created[0].shellArgs ?? [];
  const at = args.indexOf('StrictHostKeyChecking=yes');
  assert.ok(at > 0, args.join(' '));
  assert.equal(args[at + 2], `UserKnownHostsFile=${pin}`);
});

test('the relay route of a WSL window: the socket reaches the terminal as its environment, ssh is bare, and no key file exists', async () => {
  const w = sessionWorld({ source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' } });
  const landed: Landed[] = [];

  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed, { remote: WSL_READY, agentServesKey: true }));

  const t = w.created[0];
  assert.equal(t.shellPath, 'ssh');
  assert.deepEqual(t.env, { SSH_AUTH_SOCK: '/run/user/1000/creds-agent.sock' });
  assert.ok(!(t.shellArgs ?? []).includes('-i'), 'the agent answers: no -i');
  assert.deepEqual(w.materialised, []);
  assert.deepEqual(t.sent, []);
  assert.equal(landed.length, 1);
});

test('the Windows-client route of a WSL window: the client\'s path is the program, and the key file is forgotten when ssh ends', async () => {
  const w = sessionWorld();

  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([], { remote: WSL_WINDOWS_CLIENT }));

  const t = w.created[0];
  assert.equal(t.shellPath, '/mnt/c/Windows/System32/OpenSSH/ssh.exe');
  assert.equal(t.env, undefined);
  assert.ok((t.shellArgs ?? []).includes(writtenCallKey(w)), 'the Windows client reads the key file by its Windows path');
  endWith(w, t, 0);
  assert.deepEqual(kept(w), []);
});

test('a WSL window with no relay and no Windows client is refused as before: no terminal, no key file', async () => {
  const w = sessionWorld();
  const landed: Landed[] = [];

  const opened = await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith(landed, { remote: WSL_NO_RELAY }));

  assert.equal(opened, false);
  assert.equal(w.created.length, 0);
  assert.deepEqual(w.materialised, []);
  assert.deepEqual(landed, []);
});

test('the relay\'s socket path is carried by the ready session beside the prefix, and by no other route', async () => {
  const relay = sessionWorld({ source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' } });
  const ready = await relay.seam.prepareSshSession(ACCOUNT_ID, entity(), { ...connectBase(), storageDir: '/storage', agentServesKey: true, remote: WSL_READY });
  assert.ok(ready.kind === 'ready');
  assert.equal(ready.relaySocket, '/run/user/1000/creds-agent.sock');
  assert.match(String(ready.prefix), /SSH_AUTH_SOCK=/);

  const local = sessionWorld();
  const key = await local.seam.prepareSshSession(ACCOUNT_ID, entity(), { ...connectBase(), storageDir: '/storage', remote: LOCAL_LINUX });
  assert.ok(key.kind === 'ready');
  assert.equal(key.relaySocket, undefined);
  assert.equal(key.materializedKeyPath, local.materialised[0], 'a stored key wrote a file, and it is not the relay route');
});

test('a client that leaves while the refusal modal of its session call is open does not hold the next call of that session behind the modal', async () => {
  // A WSL window with a stored key and no relay refuses a session call. The modal cannot be taken down, so the first call's turn
  // used to last until the person closed it, and a second call for the same session (its cause of refusal mended meanwhile) waited
  // behind a dialog that nobody was waiting for. The second call must start: its credential lookup is the first thing it does.
  const gone = new AbortController();
  let answer: (button: string | undefined) => void = () => undefined;
  const modal = new Promise<string | undefined>((resolve) => {
    answer = resolve;
  });
  const w = sessionWorld({ refusalAnswer: modal });
  const first = w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([], { remote: WSL_NO_RELAY, startGate: gone.signal }));
  await settle();
  assert.equal(w.openers.length, 1, 'the first call reached its refusal');
  assert.equal(w.warnings.length, 1, 'and its modal is open');

  gone.abort();
  const second = w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([], { remote: WSL_NO_RELAY }));
  await settle();
  const startedWhileTheModalIsOpen = w.openers.length;

  answer(undefined);
  assert.equal(await first, false, 'the first call is over: its client is gone');
  await second;
  assert.equal(startedWhileTheModalIsOpen, 2, 'the second call of the same session waited behind a modal that nobody was waiting for');
});
