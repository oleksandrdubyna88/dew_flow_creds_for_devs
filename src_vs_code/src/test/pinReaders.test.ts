import assert from 'node:assert/strict';
import { stored } from '../storedSecret';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import * as world from './pinWorld';
import { callKeyName } from '../materializedKeys';
import { EntityMetadata } from '../types';
import { lockSecret } from '../secretEnvelope';
import { pinFieldRefusal } from '../pinGate';

/**
 * Every row of the reader survey, by name.
 *
 * <p>A reviewer's finding on the first draft of the plan: it said "every read path learns about
 * `locked`" and then tested two of them. The survey that replaced that sentence classifies each
 * call site, and this file is that classification made checkable — because the ONE thing that must
 * not happen is a reader handing envelope JSON to something expecting a password, and the only way
 * to know none does is to ask each one.</p>
 */

const ACCOUNT = 'acct-1';
const PIN = 'correct-horse-battery';

/** A locked value, made once — scrypt costs about a second per wrap and this file needs several. */
let lockedValue: Promise<string> | undefined;
const locked = (): Promise<string> => (lockedValue ??= lockSecret('hunter2', ACCOUNT, PIN));

const details = (over: Partial<EntityMetadata> = {}): EntityMetadata =>
  ({ id: 'e1', name: 'prod-db', isSshEnabled: false, ...over }) as EntityMetadata;

/**
 * `pinFieldRefusal` — the wrap first, the mark second, one sentence for both. It lived inside
 * `envApply.automaticFieldRefusal` and was extracted (entry-PIN plan §5.4) so the `creds://` reads,
 * the TOTP reading and the SSH broker's key path can ask the SAME question instead of each asking
 * the wrap alone and forgetting the mark — the omission the code round of 2026-09-12 found once.
 */
test('pinFieldRefusal refuses on the WRAP, refuses on the MARK alone, and hands an ordinary value over', async () => {
  const marked = details({ pinProtected: true });

  assert.match(pinFieldRefusal(details(), stored(await locked())), /prod-db.*protected with its own PIN/, 'the wrap is the truth');
  assert.match(pinFieldRefusal(marked, stored('hunter2')), /protected with its own PIN/, 'a plaintext value inside a marked entry is still withheld');
  assert.equal(pinFieldRefusal(details(), stored('hunter2')), '');
  assert.equal(pinFieldRefusal(details(), undefined), '', 'nothing stored is not a refusal');
});

test('the SSH broker refuses a protected password rather than handing ssh an envelope', async () => {
  const value = await locked();
  const mod = loadWithVscode<typeof import('../sshExecAuth')>(
    '../sshExecAuth',
    {},
    {
      './sshCredential': { resolveSshCredential: () => Promise.resolve({ kind: 'password', password: value }) },
      './keyInstaller': { writeAskpassScriptFile: (d: string) => `${d}/askpass.sh`, materializePrivateKey: () => '', materializeCallKey: () => '' },
    },
  );

  const result = await mod.resolveExecAuth({} as never, ACCOUNT, details({ name: 'build box' }), '/store');

  assert.equal(result.ok, false);
  assert.equal(result.ok ? '' : result.reason, 'no_credential', 'the shape every caller handles');
  assert.match(result.ok ? '' : result.message, /build box/);
  assert.match(result.ok ? '' : result.message, /cannot be used automatically/);
});

// ---------------------------------------------------------------------------------------------
// Entry-PIN plan, D7: the SSH broker's KEY branch. Only the password branch was gated (`byPassword`),
// so an agent exec on a connection that borrows a protected key entity wrote the envelope to disk as
// an SSH key — reached through `sshKeyEntityId`, which the agent surfaces never hide.
// ---------------------------------------------------------------------------------------------

test('the broker refuses a protected stored KEY, says why, and writes nothing to disk', async () => {
  const s = world.sinks();
  const storage = world.memoryStorage(world.clickVscode([], s));
  const key = { id: 'key1', name: 'deploy key', kind: 'sshkey', isSshEnabled: false, pinProtected: true } as EntityMetadata;
  const connection = { id: 'ssh1', name: 'prod box', host: 'h', user: 'u', isSshEnabled: true, sshKeyEntityId: 'key1' } as EntityMetadata;
  await world.seedEntry(storage, key, { 'private key': await world.locked('-----BEGIN OPENSSH PRIVATE KEY-----\nk\n-----END OPENSSH PRIVATE KEY-----') });
  await world.seedEntry(storage, connection, {});
  const materialized: string[] = [];
  const mod = loadWithVscode<typeof import('../sshExecAuth')>('../sshExecAuth', {}, {
    './keyInstaller': {
      materializePrivateKey: (dir: string, name: string, content: string): string => {
        materialized.push(content);
        return `${dir}/${name}`;
      },
      materializeCallKey: (dir: string, content: string): string => {
        materialized.push(content);
        return `${dir}/${callKeyName()}`;
      },
      writeAskpassScriptFile: (dir: string): string => `${dir}/askpass.sh`,
    },
  });

  const auth = await mod.resolveExecAuth(storage, world.ACCOUNT, connection, '/store');

  assert.deepEqual(materialized, [], 'the sealed envelope was written to disk as an SSH key');
  assert.equal(auth.ok, false);
  assert.match(auth.ok ? '' : auth.message, /"deploy key" is protected with its own PIN, so it cannot be used automatically/);
  assert.equal(s.boxes, 0, 'an automatic path never prompts');
});
