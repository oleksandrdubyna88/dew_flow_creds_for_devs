import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

const scope = cleanupScope();
after(() => scope.close());

/**
 * #257, the sweep behind the fix, left as a test (one-road-in): the SSH agent hears about a private key's slot because every
 * write of it ends in `StorageManager.touch`, which tells the subscribers (`profileChanges.ts`). That holds only while no
 * module reaches the slot by another road. This scans EVERY non-test source under `src` (subdirectories too), with comments
 * removed from the whole text and whitespace and line breaks allowed anywhere inside a call, for the three ways a module
 * can write the slot —
 *
 * - it builds the slot's keychain key (`privateKeySecretKey(`) or every key an entry owns (`entitySecretKeys(`);
 * - it walks the secret kinds (`SECRET_KINDS`), the table the bundle apply stores from;
 * - it calls the storage's own writers (`.setPrivateKey(`, `.deletePrivateKey(`) — the road itself, listed so that a NEW
 *   object that offers the same writers has to be looked at —
 *
 * and fails on any file that is not listed with its reason, naming file and line.
 */

const SRC = path.join(__dirname, '..', '..', 'src');

/** What a line of source looks like when it is a way to write (or to name the key of) a private-key slot. */
const ROADS = /\b(?:privateKeySecretKey|entitySecretKeys)\s*\(|\bSECRET_KINDS\b|\.\s*(?:setPrivateKey|deletePrivateKey)\s*\(|\b(?:setPrivateKey|deletePrivateKey)\s*:/g;

/** Every module that reaches the slot, and why that is safe. Paths are relative to `src`, with `/`. */
const KNOWN: Readonly<Record<string, string>> = {
  'secretKeys.ts': 'defines the builders',
  'storageManager.ts': 'getPrivateKey reads; setPrivateKey and deletePrivateKey write through putSecret and dropSecret, which touch with the entity id; the apply tells each slot it wrote',
  'secretMaps.ts': 'the apply stores and drops through `storeSecretMaps` and `dropAbsentKinds`, whose callback `applyChecked` points at touch with the entity id',
  'sshAgentReconcile.ts': 'compares a foreign keychain event with the slot of a served key; writes nothing',
  'slotStamps.ts': 'names a slot to count a change against it; writes nothing',
  'orphanSweep.ts': 'deletes the secrets of entities already gone from the tree, a change the agent heard when the tree was written',
  'secretKinds.ts': 'lists what the extension can generate; writes nothing',
  'entitySlots.ts': 'the slot table: its writers call the storage writers, which touch',
  'entryWriter.ts': 'the entry write funnel: calls the storage writers, which touch',
  'applyFormSecrets.ts': 'the form save: calls the storage writers, which touch',
  'shareImport.ts': 'an accepted share: calls the storage writers, which touch',
  'importCommands.ts': 'an import: calls the storage writers, which touch',
  'syncPinRule.ts': 'decides what a merge may carry; writes nothing',
};

/** Source with comments blanked out (offsets and line breaks kept, so a match still has its line). */
export function withoutComments(text: string): string {
  return text.replace(/\/\*[\s\S]*?\*\/|\/\/[^\n]*/g, (comment) => comment.replace(/[^\n]/g, ' '));
}

/** Every `file:line` under `dir` (relative, `/`-separated) where a source that is not a test reaches a private-key slot. */
export function slotRoads(dir: string, root: string = dir): string[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name !== 'test' && entry.name !== 'node_modules')
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      return entry.isDirectory() ? slotRoads(full, root) : entry.name.endsWith('.ts') ? roadsIn(full, path.relative(root, full).split(path.sep).join('/')) : [];
    });
}

function roadsIn(file: string, name: string): string[] {
  const text = withoutComments(fs.readFileSync(file, 'utf8'));
  return [...text.matchAll(ROADS)].map((hit) => `${name}:${text.slice(0, hit.index).split('\n').length}`);
}

test('every module that reaches a private-key slot is one the agent\'s event covers', () => {
  const unknown = slotRoads(SRC).filter((site) => KNOWN[site.slice(0, site.lastIndexOf(':'))] === undefined);
  assert.deepEqual(unknown, [], `a module reaches a private-key slot and the agent may not hear of its writes: ${unknown.join(', ')}`);
});

test('the scan finds the roads it knows, and the list holds no module the scan does not see (companion: it is not blind, and not stale)', () => {
  const files = new Set(slotRoads(SRC).map((site) => site.slice(0, site.lastIndexOf(':'))));
  for (const known of ['storageManager.ts', 'secretMaps.ts', 'sshAgentReconcile.ts', 'entitySlots.ts']) {
    assert.ok(files.has(known), `the scan no longer sees ${known}`);
  }
  const stale = Object.keys(KNOWN).filter((file) => !files.has(file));
  assert.deepEqual(stale, [], `listed, but no longer reaching a slot — remove the row: ${stale.join(', ')}`);
});

/** A scratch tree with one file, to prove the scan on a call the first version missed. */
function scanned(files: Record<string, string>): string[] {
  const dir = ownedDir(scope, 'slot-roads'); // removed with the file's tests, a failing assertion included
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return slotRoads(dir);
}

test('the scan sees a call broken over several lines', () => {
  assert.deepEqual(scanned({ 'a.ts': 'const key = privateKeySecretKey\n  (\n    account,\n    id,\n  );\n' }), ['a.ts:1']);
  assert.deepEqual(scanned({ 'a.ts': 'await storage\n  .setPrivateKey\n  (account, id, value);\n' }), ['a.ts:2']);
});

test('the scan sees a call in a subdirectory, and names the directory', () => {
  assert.deepEqual(scanned({ 'commands/deep/x.ts': 'void entitySecretKeys(a, e);\n' }), ['commands/deep/x.ts:1']);
});

test('the scan ignores a mention in a comment, and a test folder', () => {
  const files = { 'b.ts': '/**\n * privateKeySecretKey(a, e)\n */\n// entitySecretKeys(a, e)\nconst fine = 1;\n', 'test/c.ts': 'privateKeySecretKey(a, e);\n' };
  assert.deepEqual(scanned(files), []);
});
