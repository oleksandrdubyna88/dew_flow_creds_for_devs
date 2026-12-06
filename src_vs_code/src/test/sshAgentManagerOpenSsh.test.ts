import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsedKey } from '../sshAgentKeys';
import { keyFingerprintOf } from '../sshAgentProtocol';
import { rigFile, rigKey } from './openSshKeyRig';
import { FakeServer, KEY_ID, SIGNED_BYTES, keyEntity, keyMaterialLogged, manager, servedKey, world } from './sshAgentWorld';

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

test('A1 no listing, log line, message or public line holds the comment the key file carries', async () => {
  const w = world({});
  const text = rigFile(rigKey('rsa'), { comment: COMMENT });
  const { instance } = manager(w, { keys: { [KEY_ID]: text } });

  const result = await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  assert.equal(result.ok, true, result.ok ? '' : result.reason);
  // What the agent's own door (`parsedKey`, the function `load` calls) hands on: the public line Git signing copies.
  const parsed = parsedKey(text, 'prod');
  const lines = parsed.ok ? [parsed.key.publicLine, parsed.key.publicKeyOnly] : [];
  assert.equal(lines.length, 2, 'the key parses through the door the agent uses');
  const said = [...lines, JSON.stringify(result), ...identities(w).map((one) => one.comment), ...w.logs, ...w.infos, ...w.dialogs.map((d) => JSON.stringify(d)), w.envDescription];
  assert.deepEqual(said.filter((line) => /alice|build-host/.test(line)), []);
  assert.ok(said.some((line) => line.includes('prod')), 'the fixture reads the places a name is said: the entry name is there');
});

test('a key under its own passphrase is not loaded, and the reason names the entry and the steps on a copy', async () => {
  const w = world({});
  const sealed = rigFile(rigKey('ed25519'), { cipher: 'aes256-ctr', kdf: 'bcrypt', kdfOptions: Buffer.alloc(24, 7) });
  const { instance } = manager(w, { keys: { [KEY_ID]: sealed } });

  const result = await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.reason, /"prod" cannot be served: the key is protected by its own passphrase/);
  assert.match(result.ok ? '' : result.reason, /ssh-keygen -p -N "" -f "id_ed25519-copy"/);
  assert.equal(instance.isLoaded(KEY_ID), false);
});

test('nothing this suite logged carries key material', () => {
  // The last test of the file: every captured log, against every key the file loaded.
  assert.deepEqual(keyMaterialLogged(), [], 'a log line carries key material');
});
