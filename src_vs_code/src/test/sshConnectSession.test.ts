import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConnectOptions } from '../sshConnect';
import type { SessionRequest } from '../sshSessionCommand';
import {
  ACCOUNT_ID,
  LOCAL_LINUX,
  OPTIONS,
  connectBase,
  entity,
  showsOf,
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

/** What the stub calls `TerminalLocation.Panel`. */
const PANEL = 'panel';

const WORK: SessionRequest = { session: 'work', mode: 'create-or-attach' };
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

test('a session call for another entry or another account gets its own terminal', async () => {
  const w = sessionWorld();
  await w.mod.connectEntity(ACCOUNT_ID, entity(), connectWith([]));

  await w.mod.connectEntity(ACCOUNT_ID, entity({ id: 'e2', host: 'other.corp.com' }), connectWith([]));
  await w.mod.connectEntity('a2', entity(), connectWith([]));

  assert.equal(w.created.length, 3);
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

// ---- keepFocus (#556): the agent's call that must not take the keyboard ---------------------------------------------------------------------

test('a call with keepFocus brings no tab to the front: a new one is made in the panel and not shown, a live one is not shown, and any other call shows it as before', async () => {
  const typed = { session: undefined, onSessionTerminal: undefined };
  const roads: [string, Partial<Parts>, Partial<ConnectOptions>, boolean][] = [
    ['a session', {}, {}, true],
    ['a typed line', {}, typed, true],
    ['a password, which gets a new tab each time', { source: { kind: 'password', password: 'hunter2' } }, typed, false],
  ];
  for (const [road, parts, call, reused] of roads) {
    const w = sessionWorld(parts);
    const connect = (extra: Partial<ConnectOptions>, id = 'e1'): Promise<boolean> =>
      w.mod.connectEntity(ACCOUNT_ID, entity({ id }), connectWith([], { ...call, ...extra }));

    /** Where each tab was made and how it was shown so far: read after every call, or a wrong call would hide behind the next one. */
    const tabs = (): unknown[] => w.created.map((t) => [t.location, showsOf.get(t) ?? []]);
    const quiet = [PANEL, []];
    const plain = [undefined, [[]]];

    await connect({ keepFocus: true });
    assert.deepEqual(tabs(), [quiet], `${road}: a new tab`);
    await connect({ keepFocus: true });
    assert.deepEqual(tabs(), reused ? [quiet] : [quiet, quiet], `${road}: again`);
    await connect({});
    assert.deepEqual(tabs(), reused ? [[PANEL, [[]]]] : [quiet, quiet, plain], `${road}: again, without the field`);
    await connect({}, 'e2');
    assert.deepEqual(tabs().at(-1), plain, `${road}: a new tab, without the field`);
    assert.deepEqual(w.created.filter((t) => t.disposed), [], `${road}: no call closes the terminal of another one (#241)`);
  }
});
