import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { EntityMetadata } from '../types';
import type { ExecAuth } from '../sshExecAuth';
import { callKeyName } from '../materializedKeys';

/**
 * Turning a saved credential into what a non-interactive `ssh` needs.
 *
 * <p><b>This module exists because the mapping was written twice, and the second copy handled
 * one case in four.</b> The agent exec path resolved a stored key, a key file, a password and
 * no-credential-at-all; the `ssh -R` bridge, added later, resolved `storedKey` and passed
 * `undefined` for the rest. On a live password-authenticated host that produced a bridge with
 * no credential — and because the bridge argv also set no `BatchMode`, `ssh` did not refuse it.
 * It waited at a password prompt on a pipe with an established TCP connection and an alive
 * process, which is the most convincing way a thing can look healthy while doing nothing.</p>
 *
 * <p>So every kind is asserted here, by name. A resolver that silently returns "no key" for a
 * kind it does not know is the exact defect, and only an enumeration catches it.</p>
 */

const ENTITY: EntityMetadata = {
  id: 'e1',
  name: 'build box',
  host: 'build.example.com',
  user: 'dev',
  isSshEnabled: true,
} as EntityMetadata;

/** Load with `resolveSshCredential` standing in for the vault, and the disk writes observed. */
function withCredential(
  source: Record<string, unknown>,
  writes: string[] = [],
  entity: EntityMetadata = ENTITY,
): (storageDir: string) => Promise<ExecAuth> {
  const mod = loadWithVscode<typeof import('../sshExecAuth')>(
    '../sshExecAuth',
    {},
    {
      './sshCredential': { resolveSshCredential: async (): Promise<unknown> => source },
      './keyInstaller': {
        materializePrivateKey: (dir: string, name: string): string => {
          writes.push(`key:${name}`);
          return `${dir}/${name}`;
        },
        materializeCallKey: (dir: string): string => {
          const name = callKeyName();
          writes.push(`key:${name}`);
          return `${dir}/${name}`;
        },
        writeAskpassScriptFile: (dir: string): string => {
          writes.push('askpass');
          return `${dir}/askpass.sh`;
        },
      },
    },
  );
  return (storageDir: string) =>
    mod.resolveExecAuth({} as never, 'acct', entity, storageDir);
}

/** Narrow to the success case once, so no assertion has to re-check `ok` inline. */
function ok(result: ExecAuth): Extract<ExecAuth, { ok: true }> {
  assert.equal(result.ok, true, result.ok ? '' : result.message);
  return result as Extract<ExecAuth, { ok: true }>;
}


test('K5: a stored key is written out under a call name that holds nothing of the id of the key entry, and the argv is told it is a KEY', async () => {
  const writes: string[] = [];
  const result = await withCredential(
    { kind: 'storedKey', keyEntityId: 'deploy-key', content: 'PRIVATE' },
    writes,
  )('/store');

  const auth = ok(result);
  assert.equal(auth.auth, 'key');
  const last = (auth.keyPath ?? '').split('/').at(-1) ?? '';
  assert.ok(!last.includes('deploy-key'), `the last part of the key path holds the id of the key entry: ${last}`);
  assert.match(last, /^call-[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  assert.ok(auth.keyPath?.startsWith('/store/'));
  assert.notEqual(auth.materialized, undefined, 'the caller must know to delete it');
  assert.equal(writes.length, 1);
});

test('a key FILE is used where it lies — nothing is written for it', async () => {
  const writes: string[] = [];
  const result = await withCredential({ kind: 'keyPath', path: '/home/dev/.ssh/id_ed25519' }, writes)('/store');

  const auth = ok(result);
  assert.equal(auth.keyPath, '/home/dev/.ssh/id_ed25519');
  assert.equal(auth.auth, 'key');
  assert.equal(auth.materialized, undefined, 'we did not write it, we must not delete it');
  assert.deepEqual(writes, []);
});


/* ---------------------------------------------------------------------------------------------------------------
 * K1 (E1.6, M8 (6a)): an imported IdentityFile reaches `-i` unchanged. M8 compared this by hand; this runs it.
 * ------------------------------------------------------------------------------------------------------------- */

