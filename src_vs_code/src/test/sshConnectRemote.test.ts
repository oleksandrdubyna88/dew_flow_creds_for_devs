import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  OPTIONS,
  OUR_PIN,
  WSL_NO_RELAY,
  WSL_READY,
  entity,
  connectBase,
  world,
} from './sshConnectWorld';

/**
 * Connect SSH in a window whose terminal is NOT on this machine.
 *
 * <p>Split out of <code>sshConnect.test.ts</code> when that file reached the 800-line ceiling —
 * the fixture lives in <code>sshConnectWorld.ts</code> and both files read it, so this is a move
 * and not a fork. The three routes a WSL window has, the refusals it can still produce, and the
 * two states that have to be re-read rather than remembered.</p>
 */

// --- the remote window, and the report this whole change came from -------------------------
//
// Reported with a screenshot: Connect SSH works from a VS Code window on Windows and, from one
// attached to WSL, posts
//   ssh -i "c:\Users\<you>\...\keys\23284\<guid>.key" ubuntu@203.0.113.10
// into a bash shell, which answers "Identity file ... not accessible: No such file or directory".
// Measured on that machine: translating the path is not a fix either — /mnt/c is DrvFs without
// `metadata`, every file on it is 0777, `chmod 600` there is a silent no-op, and `ssh-keygen -y -f`
// answers "Permissions 0777 ... are too open. ... This private key will be ignored."

// The real shape of a pin path: `materializeKnownHosts` writes into `keys/<pid>/`, and the deletion
// guard is keyed on THAT directory rather than on anything about the file's name.

test('in a WSL window with a stored key and no relay, NOTHING is written and no terminal opens', async () => {
  // The report, as a test. Before the fix this materialised /storage/keys/k1.key and opened a
  // terminal carrying it — a Windows path posted into a shell that cannot read it.
  const w = world({ source: { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' }, options: OPTIONS });

  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
        agentServesKey: false,
        remote: WSL_NO_RELAY,
      });

  assert.deepEqual(w.materialised, [], 'a decrypted key was written for a shell that cannot read it');
  assert.deepEqual(w.sshTerminals, [], 'a command was composed for the wrong machine');
  assert.equal(w.warnings.length, 1);
  assert.match(w.warnings[0], /CredsForDevs runs on this computer \(Windows\)/);
  assert.match(w.warnings[0], /terminal runs in WSL \(Ubuntu\)/);
});

// --- an adopted relay is asked before it is trusted --------------------------------------------
//
// A second window that finds the socket already served adopts it rather than declaring a working
// relay broken. Nothing then tells that window when the relay it adopted exits — its owner can close
// at any time — so `serving()` would go on advertising a socket that is gone. Raised by a review.

test('an adopted relay whose owner has gone REFUSES instead of pointing ssh at nothing', async () => {
  // The line would carry `env SSH_AUTH_SOCK=<dead>` and no `-i`, which does not fail: ssh falls back
  // to whatever keys that shell has. Refusing is the same answer an unquotable socket already gets.
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'x' },
    options: { knownHostsFile: OUR_PIN },
    socketAlive: false,
    sshTerminal: {},
  });

  await w.mod.connectEntity('a1', entity(), {
    ...connectBase(),
    storageDir: '/storage',
    agentServesKey: true,
    remote: { ...WSL_READY, relay: { ...WSL_READY.relay, adopted: true } },
  });

  assert.deepEqual(w.sshTerminals, [], 'no terminal, so no session authenticated by accident');
  assert.match(w.warnings[0], /relay/i);
  assert.deepEqual(w.forgotten, [OUR_PIN], 'and the pin it had already written is taken back');
});

test('every other remote window kind refuses, naming the machine that holds the key', async () => {
  for (const remoteName of ['ssh-remote', 'dev-container', 'codespaces']) {
    const w = world({ source: { kind: 'storedKey', keyEntityId: 'k1', content: 'x' }, options: OPTIONS });

    await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
        agentServesKey: true,
        remote: {
      side: { kind: 'other', remoteName },
      relay: { enabled: true, running: true, socket: '/run/s.sock' },
    },
      });

    assert.deepEqual(w.materialised, [], `${remoteName} wrote a key`);
    assert.deepEqual(w.sshTerminals, [], `${remoteName} opened a terminal`);
    assert.ok(
      w.warnings[0].includes(`a remote window (${remoteName})`),
      `${remoteName} was not named: ${w.warnings[0]}`,
    );
  }
});

test('a refused translation deletes the file it had already written, and opens nothing', async () => {
  // `materializeKnownHosts` has written a Windows file by the time translation is attempted. A
  // connection that did not happen must leave nothing behind.
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'x' },
    options: { knownHostsFile: OUR_PIN },
    translated: '',
  });

  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
        agentServesKey: true,
        remote: WSL_READY,
      });

  assert.deepEqual(w.sshTerminals, []);
  assert.deepEqual(w.forgotten, [OUR_PIN], 'the pin file was stranded');
  assert.match(w.warnings[0], /pinned/);
});

test('a known_hosts path OUTSIDE our own directory is never deleted, whatever it is called', async () => {
  // The guard is the directory we write into, not a name that merely looks like ours: an unguarded
  // delete on whatever that field holds is one refactor away from removing somebody's own file.
  const w = world({
    source: { kind: 'storedKey', keyEntityId: 'k1', content: 'x' },
    options: { knownHostsFile: '/home/someone/.ssh/known_hosts-e1' },
    translated: '',
  });

  await w.mod.connectEntity('a1', entity(), {
        ...connectBase(),
        storageDir: '/storage',
        agentServesKey: true,
        remote: WSL_READY,
      });

  assert.deepEqual(w.sshTerminals, [], 'it still refused');
  assert.deepEqual(w.forgotten, [], 'it deleted a file it does not own');
});
