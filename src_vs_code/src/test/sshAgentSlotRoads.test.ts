import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * #257, the sweep behind the fix, left as a test (one-road-in): the SSH agent hears about a private key's slot because every
 * write of it ends in `StorageManager.touch`, which tells the subscribers (`profileChanges.ts`). That holds only while no
 * other module builds the slot's keychain key and writes to it by hand — such a module would write a key the agent never
 * hears of. This lists every non-test module that names `privateKeySecretKey(`, so a new one fails here, naming file and line,
 * until its writes are shown to reach `touch` (or it is shown not to write) and it joins the list with the reason.
 */

const SRC = path.join(__dirname, '..', '..', 'src');

/** Every module that builds the key of a private-key slot, and why that is safe. */
const KNOWN: Readonly<Record<string, string>> = {
  'secretKeys.ts': 'defines it',
  'storageManager.ts': 'getPrivateKey reads; setPrivateKey and deletePrivateKey write through putSecret and dropSecret, which touch with the entity id',
  'secretMaps.ts': 'a bundle apply (sync, restore, import): `applyBundle` ends with `touch(accountId, WHOLE_PROFILE)`; `writeOrderPaths.test.ts` pins its order',
  'sshAgentReconcile.ts': 'compares a foreign keychain event with the slot of a served key; writes nothing',
};

/** The line number and file of every use of the builder in a directory of sources, comments removed line by line. */
export function slotBuilders(dir: string): string[] {
  return fs
    .readdirSync(dir)
    .filter((file) => file.endsWith('.ts'))
    .flatMap((file) =>
      fs
        .readFileSync(path.join(dir, file), 'utf8')
        .split('\n')
        .flatMap((line, index) => (/privateKeySecretKey\(/.test(line) && !/^\s*(\*|\/\/|\/\*)/.test(line) ? [`${file}:${index + 1}`] : [])),
    );
}

test('every module that builds a private-key slot\'s keychain key is one the agent\'s event covers', () => {
  const unknown = slotBuilders(SRC).filter((site) => KNOWN[site.split(':')[0]] === undefined);
  assert.deepEqual(unknown, [], `a module builds a private-key slot's key and the agent may not hear of its writes: ${unknown.join(', ')}`);
});

test('the scan finds the roads it knows (companion: it is not blind)', () => {
  const files = new Set(slotBuilders(SRC).map((site) => site.split(':')[0]));
  for (const known of ['storageManager.ts', 'secretMaps.ts', 'sshAgentReconcile.ts']) {
    assert.ok(files.has(known), `the scan no longer sees ${known}`);
  }
});
