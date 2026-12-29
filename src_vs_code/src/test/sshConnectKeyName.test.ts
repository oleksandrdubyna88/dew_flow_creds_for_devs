import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConnectOptions } from '../sshConnect';
import type { EntityMetadata } from '../types';
import {
  ACCOUNT_ID,
  E1_IN_FOLDER,
  FOLDER,
  LINKED_KEY_ID,
  LINKED_KEY_NODE,
  LINKED_SOURCE,
  LOCAL_LINUX,
  OPTIONS,
  connectBase,
  entity,
  storageWith,
  world,
  writtenCallKey,
} from './sshConnectWorld';
import type { Parts, World } from './sshConnectWorld';

/**
 * N17: the key file of a terminal has a call name (`PLAN_open_terminal_key_file_name.md`, E1.S1).
 *
 * <p>The line that Connect and an agent's `creds_open_terminal` type into a terminal names the key file after `-i`. When the SSH
 * entry borrows the key of a linked key entry, a file named from that entry's id would put the id into a text that an agent can
 * read. These tests run the REAL `openSshTerminal` and `buildSshCommand` (`realTerminal`), so the text they read is the text that
 * is typed, and they read the path from the list of written files, never from a name they typed themselves.</p>
 */

const linked = (): EntityMetadata => entity({ sshKeyEntityId: LINKED_KEY_ID });
const linkedStorage = (): ReturnType<typeof storageWith> => storageWith(E1_IN_FOLDER, FOLDER, LINKED_KEY_NODE);
const linkedWorld = (extra: Partial<Parts> = {}): World => world({ source: LINKED_SOURCE, options: OPTIONS, realTerminal: true, ...extra });
/** The options of the agent's `creds_open_terminal` (`sshUseActions.ts:382-392`), in a local window with a pinned shell. */
const connect = (extra: Partial<ConnectOptions> = {}): ConnectOptions => ({
  ...connectBase(),
  storage: linkedStorage(),
  storageDir: '/storage',
  agentServesKey: false,
  remote: LOCAL_LINUX,
  startGate: new AbortController().signal,
  ...extra,
});
/** The written key files that nobody has forgotten yet, in the order of their writes. */
const kept = (w: World): string[] => w.materialised.filter((file) => !w.forgotten.includes(file));

test('G3: three Connects that overlap open one terminal, and the one key file that is left is the file that its line names', async () => {
  let arrived = 0;
  let createdWhenAllArrived = -1;
  let open: () => void = () => undefined;
  const gate = new Promise<void>((resolve) => {
    open = resolve;
  });
  const w = linkedWorld({
    lookupGate: gate,
    duringLookup: () => {
      arrived += 1;
      if (arrived === 3) {
        createdWhenAllArrived = w.created.length;
        open();
      }
    },
  });
  const options = connect();

  const opened = await Promise.all([1, 2, 3].map(() => w.mod.connectEntity(ACCOUNT_ID, linked(), options)));

  assert.deepEqual(opened, [true, true, true]);
  assert.equal(createdWhenAllArrived, 0, 'G3: the three Connects were all inside prepare before a terminal existed');
  assert.equal(w.created.length, 1);
  assert.equal(w.created[0].sent.length, 1);
  assert.equal(w.materialised.length, 3);
  assert.equal(new Set(w.materialised).size, 3);
  const named = w.materialised.filter((file) => w.created[0].sent[0].includes(`-i "${file}"`));
  assert.equal(named.length, 1);
  assert.deepEqual(
    kept(w),
    named,
    `G3: 3 Connects at once left ${kept(w).length} key files (the typed line names ${named[0]}): ${kept(w).join(', ')}`,
  );
  assert.equal(w.closeListenerCount(), 1);

  w.closeTerminal(w.created[0]);

  assert.deepEqual(kept(w), []);
  assert.equal(w.forgotten.length, 3);
  assert.equal(w.closeListenerCount(), 0);
});

/**
 * A Connect whose terminal fails to open (change 2.1 of N17): `openSshTerminal` throws from `createTerminal` or from `sendText`.
 * The ORIGINAL error reaches the caller, the key file that this call wrote is forgotten once and at once (no line names it, no
 * `ssh` will read it), and no close listener is left behind.
 */
async function connectWhoseTerminalFails(at: 'createTerminal' | 'sendText', message: string): Promise<{ w: World; error: Error; thrown: unknown }> {
  const error = new Error(message);
  const w = linkedWorld({ terminalFault: { at, error } });
  const thrown = await w.mod.connectEntity(ACCOUNT_ID, linked(), connect()).then(
    () => undefined,
    (e: unknown) => e,
  );
  return { w, error, thrown };
}

for (const [id, at, message] of [
  ['T-N17e', 'createTerminal', 'N17e: the terminal host could not create a terminal'],
  ['T-N17f', 'sendText', 'N17f: the terminal host could not type the line'],
] as const) {
  test(`${id}: a Connect whose ${at} throws rejects with that same error, forgets the key file it wrote once, and leaves no close listener`, async () => {
    const { w, error, thrown } = await connectWhoseTerminalFails(at, message);

    assert.equal(thrown, error, `${id}: connectEntity did not reject with the original error: ${String(thrown)}`);
    assert.equal((thrown as Error).message, message);
    const written = writtenCallKey(w);
    assert.deepEqual(
      w.forgotten,
      [written],
      `${id}: the key file of a terminal that failed to open was not forgotten exactly once; written ${written}, forgotten: ${w.forgotten.join(', ') || 'nothing'}`,
    );
    assert.equal(w.closeListenerCount(), 0, `${id}: a close listener was left behind`);
    assert.equal(at === 'sendText' ? w.created[0].sent.length : w.created.length, 0, `${id}: nothing was typed`);
  });
}
