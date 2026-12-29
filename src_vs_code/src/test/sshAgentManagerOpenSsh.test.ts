import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { keyFingerprintOf } from '../sshAgentProtocol';
import { rigFile, rigKey } from './openSshKeyRig';
import { FakeServer, KEY_ID, SIGNED_BYTES, keyEntity, manager, servedKey, world } from './sshAgentWorld';

/**
 * A key in the format `ssh-keygen` writes, through the agent itself (#440; plan `PLAN_agent_reads_openssh_keys.md`
 * row A1). The reader's own rows are `sshKeyOpenSsh.test.ts`; this file is about what the agent then shows: the
 * entry's name, and nothing of the comment the key file carries. The same key under an entry PIN is row A2, in
 * `pinClickPaths.test.ts`, where the real vault and its door are.
 */

const COMMENT = 'alice@build-host';

interface Identity {
  readonly comment: string;
  readonly publicBlob: Buffer;
}

function identities(w: { server(): FakeServer | undefined }): Identity[] {
  return ((w.server() as FakeServer).keys() as { identity: Identity }[]).map((key) => key.identity);
}

test('A1 an OpenSSH-format key loads, is listed under the name of its entry, and signs', async () => {
  const key = rigKey('ed25519');
  const w = world({});
  const { instance } = manager(w, { keys: { [KEY_ID]: rigFile(key, { comment: COMMENT }) } });

  const result = await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  assert.equal(result.ok, true, result.ok ? '' : result.reason);
  assert.equal(result.ok ? result.fingerprint : '', keyFingerprintOf(key.publicBlob), 'the fingerprint of the key in the file');
  const listed = identities(w);
  assert.deepEqual(listed.map((one) => one.comment), ['prod'], 'what ssh-add -l shows is the name of the entry');
  assert.deepEqual(listed[0].publicBlob, key.publicBlob);
  assert.ok(Buffer.isBuffer(servedKey(w).sign(SIGNED_BYTES, 0)), 'and the served key signs');
});
