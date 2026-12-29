import assert from 'node:assert/strict';
import { test } from 'node:test';
import { WindowSide } from '../remoteWindow';
import {
  CREDENTIAL_KINDS,
  ConnectRoute,
  RelayReadiness,
  remoteRoute,
} from '../remoteRoute';

// The defect this table exists for surfaced one argument at a time: fix the `-i` and the pinned
// UserKnownHostsFile breaks the same way, fix that and the askpass script does. So the decision is
// one total function, enumerated here rather than sampled.

const READY: RelayReadiness = { enabled: true, running: true, socket: '/run/user/1000/creds.sock' };
const OFF: RelayReadiness = { enabled: false, running: false, socket: '' };
const STARTING: RelayReadiness = { enabled: true, running: false, socket: '' };

const LOCAL: WindowSide = { kind: 'local' };
const SSH_REMOTE: WindowSide = { kind: 'other', remoteName: 'ssh-remote' };

// Iterated from the production tuple, never retyped: a test that holds its own copy of a list will
// not notice the fifth entry, and this matrix is exactly the test that has to.
const ALL_CREDENTIALS = CREDENTIAL_KINDS;
const ALL_RELAYS = [READY, OFF, STARTING];

const refusals = (route: ConnectRoute): readonly string[] =>
  route.kind === 'refuse' ? route.reasons : [];







test('a local window composes exactly as it always did, whatever the relay says', () => {
  // The DoD's "byte-identical locally" clause starts here: no reading of relay state can change a
  // local window's answer.
  for (const credential of ALL_CREDENTIALS) {
    for (const relay of ALL_RELAYS) {
      assert.deepEqual(remoteRoute(LOCAL, credential, false, relay), { kind: 'compose' });
      assert.deepEqual(remoteRoute(LOCAL, credential, true, relay), { kind: 'compose' });
    }
  }
});

test('every other remote kind refuses as not-wsl, whatever else is true', () => {
  // Nothing here bridges Remote-SSH or a container; the broker's own ssh -R bridge is another plan.
  for (const credential of ALL_CREDENTIALS) {
    for (const relay of ALL_RELAYS) {
      assert.deepEqual(refusals(remoteRoute(SSH_REMOTE, credential, true, relay)), ['not-wsl']);
    }
  }
});
