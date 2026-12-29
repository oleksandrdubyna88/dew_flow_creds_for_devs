import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { OPTIONS, WSL_NO_RELAY, connectBase, entity, world, writtenCallKey } from './sshConnectWorld';

/**
 * The human Connect path (audit A3): WHICH credential reaches ssh, and what each way leaves behind.
 *
 * <p>Tested as a SEQUENCE rather than as a result, because nothing this module returns tells you
 * whether a decrypted key was written to disk or whether it was wiped afterwards. Its collaborators
 * are substituted in <code>sshConnectWorld.ts</code>, which is what makes the sequence observable:
 * the point is not what <code>materializeCallKey</code> does but whether this module calls it.</p>
 */

test('when the AGENT serves the key, nothing is written to disk and no -i is passed', async () => {
  // The feature's whole claim. Writing the key out anyway would defeat it exactly where a
  // person can see it working.
  const w = world({ source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' }, options: OPTIONS });

  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
        agentServesKey: true,
      });

  assert.deepEqual(w.materialised, [], 'no key file');
  assert.equal(w.sshTerminals.length, 1);
  assert.equal(w.sshTerminals[0].keyPath, undefined, 'and no -i for ssh to find');
});

test('the decrypted key is WIPED when the terminal closes', async () => {
  // A missed wipe leaves a decrypted private key on disk for the life of the window — the one
  // outcome the materialise-per-connection design exists to avoid.
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' },
    options: OPTIONS,
    sshTerminal: {},
  });
  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
      });
  assert.deepEqual(w.forgotten, [], 'not while the session is alive');

  w.closeTerminal({ name: 'somebody else' });
  assert.deepEqual(w.forgotten, [], 'and not when an unrelated terminal closes');

  w.closeTerminal(w.sshTerminalHandle);

  assert.deepEqual(w.forgotten, [writtenCallKey(w)], 'wiped when THIS session ends');
});

test('a terminal that could not be opened wipes the key IMMEDIATELY', async () => {
  // Otherwise the file waits for a close event that will never arrive.
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' },
    options: OPTIONS,
    sshTerminal: undefined,
  });

  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
      });

  assert.deepEqual(w.forgotten, [writtenCallKey(w)]);
});

test('a REFUSED host key stops before anything is written or opened', async () => {
  // Resolved before any disk write on purpose: a refused host key must cost nothing and leave
  // nothing behind.
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' },
    options: undefined,
  });

  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
      });

  assert.deepEqual(w.materialised, []);
  assert.deepEqual(w.sshTerminals, []);
  assert.deepEqual(w.created, []);
});

test('a password rides the ENVIRONMENT, never the command line', async () => {
  // A password on the command line is in the process table and in the shell history of
  // everyone on the box.
  const w = world({ source: { kind: 'password', password: 'hunter2' }, options: OPTIONS });

  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
      });

  assert.equal(w.created.length, 1);
  assert.equal(w.created[0].env?.CREDS_PASSWORD, 'hunter2');
  assert.ok(!w.created[0].sent.join(' ').includes('hunter2'), w.created[0].sent.join(' '));
});

test('without a pinned host key, accept-new is added — with one, it is NOT', async () => {
  // With SSH_ASKPASS_REQUIRE=force even the host-key question would be answered by the askpass
  // program, with the password. A pinned host needs no such question and must not have its
  // checking softened.
  const unpinned = world({ source: { kind: 'password', password: 'p' }, options: { knownHostsFile: undefined } });
  await unpinned.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
      });

  const pinned = world({ source: { kind: 'password', password: 'p' }, options: { knownHostsFile: '/storage/known_hosts' } });
  await pinned.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
      });

  assert.match(unpinned.created[0].sent[0], /StrictHostKeyChecking=accept-new/);
  assert.ok(!pinned.created[0].sent[0].includes('accept-new'), pinned.created[0].sent[0]);
});

test('a credential whose PIN was declined opens no terminal and writes nothing', async () => {
  const w = world({ source: { kind: 'stopped', reason: '', ownerName: 'deploy key' }, options: OPTIONS });

  const opened = await w.mod.connectEntity('a1', entity(), { ...connectBase(), storageDir: '/storage' });

  assert.equal(opened, false);
  assert.deepEqual(w.materialised, []);
  assert.equal(w.sshTerminals.length, 0, 'a terminal opened with no credential after the person said no');
});

/**
 * An agent's request that ends while its terminal is being prepared opens nothing
 * (`PLAN_wsl_bridge_outlives_its_client.md` §5.7; the risk consultation on E4.S1). The broker checks the
 * request at the action start, but the credential lookup, the host-key read and the relay probe all
 * await between that check and the terminal — a client gone in there used to get its terminal anyway.
 */
test('a client that leaves during the credential lookup gets no terminal and leaves no key on disk', async () => {
  const request = new AbortController();
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' },
    options: OPTIONS,
    sshTerminal: {},
    duringLookup: () => request.abort(),
  });

  const opened = await w.mod.connectEntity('a1', entity(), { ...connectBase(), storageDir: '/storage', startGate: request.signal });

  assert.equal(opened, false);
  assert.equal(w.sshTerminals.length, 0, 'a terminal opened for a request whose client had gone');
  assert.deepEqual(w.materialised, [], 'and a decrypted key was written for it');
});

test('a password session for a client already gone creates no terminal and sends no line', async () => {
  const request = new AbortController();
  request.abort();
  const w = world({ source: { kind: 'password', password: 'hunter2' }, options: OPTIONS });

  const opened = await w.mod.connectEntity('a1', entity(), { ...connectBase(), storageDir: '/storage', startGate: request.signal });

  assert.equal(opened, false);
  assert.equal(w.created.length, 0);
});

test('a live request is not refused — the gate only reads a fired signal', async () => {
  const w = world({ source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' }, options: OPTIONS, sshTerminal: {} });

  const opened = await w.mod.connectEntity('a1', entity(), {
    ...connectBase(),
    storageDir: '/storage',
    startGate: new AbortController().signal,
  });

  assert.equal(opened, true);
  assert.equal(w.sshTerminals.length, 1);
});

test('a client gone while a refusal’s modal is open: the button runs no remedy, copies nothing and retries nothing (E4.S4)', async () => {
  // A WSL window with a stored key and no relay refuses, offering *Set Up the Relay*; the person presses it
  // after the client has left. The remedy — a relay started, a key loaded into the agent — and the retry
  // that asks the PIN and the host key again are not for a request nobody waits for.
  const request = new AbortController();
  const remedies: string[] = [];
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' },
    options: OPTIONS,
    chooseButton: true,
    duringRefusal: () => request.abort(),
  });

  const opened = await w.mod.connectEntity('a1', entity(), {
    ...connectBase(),
    storageDir: '/storage',
    agentServesKey: false,
    remote: {
      ...WSL_NO_RELAY,
      runRemedy: async (action): Promise<boolean> => {
        remedies.push(action);
        return true;
      },
    },
    startGate: request.signal,
  });

  assert.equal(opened, false);
  assert.equal(w.warnings.length, 1, 'the refusal was shown once, to a live request');
  assert.deepEqual(remedies, [], 'a remedy ran for a request whose client had gone');
  assert.deepEqual(w.copied, [], 'a command was copied for a request whose client had gone');
  assert.equal(w.openers.length, 1, 'the connect was retried — its PIN asked again — for a request whose client had gone');
});


