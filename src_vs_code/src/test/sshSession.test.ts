import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { PreparedSsh, ReadySsh } from '../sshSession';
import {
  OUR_PIN,
  entity,
  storage,
  world,
  writtenCallKey,
} from './sshConnectWorld';

/**
 * The seam of SSH Connect: everything that happens BEFORE a terminal exists (E1.S3).
 *
 * <p>Tested through the same stub world as `connectEntity` (`sshConnectWorld.ts`), so one set of
 * mocks serves both suites. The questions here are the ones nothing a caller can see answers: what
 * is on disk after each result, who takes it back, and that preparing opens no terminal at all.</p>
 */

const ready = (p: PreparedSsh): ReadySsh => {
  assert.equal(p.kind, 'ready');
  return p as ReadySsh;
};

const STORED = { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE' };
const base = { storage: storage(), storageDir: '/storage' };

test('ready with a stored key wrote the key; cleanup deletes it and our pin', async () => {
  const w = world({ source: STORED, options: { knownHostsFile: OUR_PIN } });

  const r = ready(await w.seam.prepareSshSession('a1', entity(), base));

  const written = writtenCallKey(w);
  assert.equal(r.materializedKeyPath, written);
  assert.equal(r.entity.sshKeyPath, written);
  assert.deepEqual(w.forgotten, []);
  r.cleanup();
  assert.deepEqual(w.forgotten, [written, OUR_PIN]);
});

test('a request gone after the host-key step stops and takes the pin back', async () => {
  const request = new AbortController();
  const w = world({
    source: STORED,
    options: { knownHostsFile: OUR_PIN },
    duringHostKey: () => request.abort(),
  });

  const p = await w.seam.prepareSshSession('a1', entity(), { ...base, startGate: request.signal });

  assert.equal(p.kind, 'stopped');
  assert.equal((p as { why: string }).why, 'request-gone');
  assert.deepEqual(w.forgotten, [OUR_PIN]);
  assert.deepEqual(w.materialised, []);
});

test('the snapshot is the entity handed in; the key path is set or cleared on the copy; jump and target are read off it', async () => {
  const options = { knownHostsFile: undefined, jump: 'jump.corp' };
  const ssh = entity();
  const stored = world({ source: STORED, options });

  const r = ready(await stored.seam.prepareSshSession('a1', ssh, base));

  assert.equal(r.snapshot, ssh, 'the same object, not a copy');
  assert.equal(ssh.sshKeyPath, undefined, 'the argument is never written to');
  assert.equal(r.entity.sshKeyPath, writtenCallKey(stored));
  assert.equal(r.jump, 'jump.corp');
  assert.equal(r.target, 'prod.corp.com');

  const agent = world({ source: STORED, options });
  const served = ready(await agent.seam.prepareSshSession('a1', entity({ sshKeyPath: '/old' }), { ...base, agentServesKey: true }));
  assert.equal(served.entity.sshKeyPath, undefined, 'cleared when the agent answers');

  const own = world({ source: { kind: 'keyPath', path: '/home/me/.ssh/id_ed25519' }, options });
  const owned = ready(await own.seam.prepareSshSession('a1', entity(), base));
  assert.equal(owned.entity.sshKeyPath, '/home/me/.ssh/id_ed25519');
  assert.equal(owned.materializedKeyPath, undefined);
  owned.cleanup();
  assert.deepEqual(own.forgotten, [], 'the person’s own key file is never touched');
});
