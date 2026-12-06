import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import type { ProfileChange } from '../profileChanges';
import { refreshView } from '../viewRefresh';
import { manager as syncManager, world as syncWorld } from './syncWorld';
import { ACCOUNT, Rig, marked, rig, signs } from './unloadRig';

/**
 * #439: a delete or a Trash move made in ANOTHER VS Code window reaches this window's SSH agent when this window looks at the
 * tree again — *Refresh*, or a sync cycle — and not only when a signature is asked of the key. The memento has no change
 * event, so the roads that read another window's write must say so on the storage's own event, the one the agent hears.
 *
 * <p>The REAL storage of two windows over one memento and keychain, and the REAL agent wired as the extension wires it
 * (`unloadRig.ts`); *Refresh* is the function its command runs, and the sync cycle is the real `SyncManager`.</p>
 */

/** The one notice a key let go for another window's write gives — the reconciler's own words. */
const ONE_GONE = /^1 key is no longer served by the SSH agent: its entry was deleted or moved to the Trash \("k"\)\.$/;

/** Run *Refresh* as its command does, counting the repaint and the shares' reload. */
function refresh(r: Rig): { repainted: number; reloaded: number } {
  const seen = { repainted: 0, reloaded: 0 };
  refreshView({
    storage: r.storage,
    provider: { refresh: () => void (seen.repainted += 1) },
    sharing: { reload: () => Promise.resolve(void (seen.reloaded += 1)) },
  });
  return seen;
}

/** A key served here, then moved to the Trash by another window — which sends this window no event. */
async function trashedElsewhere(): Promise<{ r: Rig; old: ReturnType<Rig['served']> }> {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  await r.otherWindow().moveToTrash(ACCOUNT, 'k');
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), true, 'the guard: nothing told this window yet');
  r.w.infos.length = 0;
  return { r, old };
}

test('X1 Refresh after ANOTHER window moved a served key to the Trash unloads it at once, with no signature asked, and says so once', async () => {
  const { r, old } = await trashedElsewhere();

  const seen = refresh(r);
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false, 'Refresh found the other window\'s Trash move and the key went');
  assert.equal(signs(old), false, 'the old object signs nothing');
  assert.deepEqual(r.w.dialogs, [], 'no signature was asked');
  assert.equal(marked(r, 'k'), undefined, 'its mark goes, as for a Trash move made here');
  assert.equal(r.w.infos.length, 1, `one notice: ${r.w.infos.join(' | ')}`);
  assert.match(r.w.infos[0], ONE_GONE);
  assert.deepEqual(seen, { repainted: 1, reloaded: 1 }, 'and the tree repaints and the shares reload, as before');
});

test('X2 a sync cycle after ANOTHER window moved the key to the Trash unloads it, even a cycle that finds the vault locked', async () => {
  const { r, old } = await trashedElsewhere();
  const sync = syncManager(syncWorld(), {}, r.storage); // no key: the cycle stops at the locked vault, before the change token

  await sync.syncNow();
  await r.settled();
  sync.dispose();

  assert.equal(r.agent.isLoaded('k'), false, 'the cycle looked for other windows\' writes first, and the key went');
  assert.equal(signs(old), false);
  assert.equal(r.w.infos.length, 1, `one notice: ${r.w.infos.join(' | ')}`);
  assert.match(r.w.infos[0], ONE_GONE);
});

test('X3 Refresh after an UNRELATED write in another window unloads nothing, reads no key and says nothing, though it is told', async () => {
  const r = await rig();
  await r.serve('k');
  await r.serve('renamed');
  const before = { k: r.served('k'), renamed: r.served('renamed') };
  const elsewhere = r.otherWindow();
  await elsewhere.updateNodeFields(ACCOUNT, 'renamed', { name: 'a new name' }); // an entry the agent serves, renamed
  await elsewhere.addNode(ACCOUNT, { id: 'new', name: 'new', type: 'folder', parentId: null });
  const told: ProfileChange[] = [];
  r.watch((change) => told.push(change));
  r.keychain.reads.length = 0;
  r.w.infos.length = 0;

  refresh(r);
  await r.settled();

  assert.ok(told.some((change) => change.accountId === ACCOUNT), 'Refresh told the other window\'s write');
  assert.equal(r.agent.isLoaded('k') && r.agent.isLoaded('renamed'), true, 'both keys stay served');
  assert.equal(r.served('k'), before.k, 'the same key object, not served again');
  assert.equal(r.served('renamed'), before.renamed, 'a renamed entry keeps its key object');
  assert.deepEqual(r.keychain.reads.filter((key) => key.endsWith(':sshPrivateKey')), [], 'no key was read again');
  assert.deepEqual([r.w.infos, r.w.dialogs], [[], []], 'nothing is said and nobody is asked');
});

test('X4 a signature asked BEFORE any look (no Refresh, no sync, no listing) for a key another window trashed: refused, unloaded, one notice', async () => {
  const { r, old } = await trashedElsewhere();

  const answered = await r.gate().confirm({ entityId: 'k', name: 'k', fingerprint: 'x' }, { kind: 'auth' });
  await r.settled();

  assert.equal(answered, false);
  assert.deepEqual(r.w.dialogs, [], 'nobody is asked to sign');
  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false, 'the old object signs nothing');
  assert.equal(r.w.infos.length, 1, `exactly one notice: ${r.w.infos.join(' | ')}`);
  assert.match(r.w.infos[0], ONE_GONE);
  r.gate().keys(); // a listing afterwards looks again: the key went already, so nothing more is said
  refresh(r);
  await r.settled();
  assert.equal(r.w.infos.length, 1, `still one notice: ${r.w.infos.join(' | ')}`);
});

test('X7 window A otherwise idle (no Refresh, no sync): the next key listing (`ssh-add -l`) looks first, so the key another window trashed is not listed', async () => {
  const { r, old } = await trashedElsewhere();

  const listed = r.gate().keys() as Array<{ entityId: string }>; // what the server answers REQUEST_IDENTITIES with, synchronously
  await r.settled();

  assert.deepEqual(listed.map((key) => key.entityId), [], 'the trashed key is not listed');
  assert.equal(r.agent.isLoaded('k'), false);
  assert.equal(signs(old), false);
  assert.equal(marked(r, 'k'), undefined, 'its mark goes, as for a Trash move made here');
  assert.equal(r.w.infos.length, 1, `one notice: ${r.w.infos.join(' | ')}`);
  assert.match(r.w.infos[0], ONE_GONE);
});

test('X9 window A otherwise idle: ANOTHER window removes the whole account; the next key listing does not list its key, which goes with one notice', async () => {
  const r = await rig();
  await r.serve('k');
  const old = r.served('k');
  r.keychain.mute(); // the tree road alone: no keychain word of the removal's deletes reaches this window
  await r.otherWindow().removeAccount(ACCOUNT);
  await r.settled();
  assert.equal(r.agent.isLoaded('k'), true, 'the guard: nothing told this window yet');
  r.w.infos.length = 0;

  const listed = r.gate().keys() as Array<{ entityId: string }>;
  await r.settled();

  assert.deepEqual(listed.map((key) => key.entityId), [], 'the key of the removed account is not listed');
  assert.equal(signs(old), false);
  assert.equal(r.w.infos.length, 1, `one notice: ${r.w.infos.join(' | ')}`);
  assert.match(r.w.infos[0], /^1 key is no longer served by the SSH agent: the account it belongs to was removed \("k"\)\.$/);
  r.gate().keys(); // the next look says nothing more
  await r.settled();
  assert.equal(r.w.infos.length, 1);
});

test('X8 a key listing while nothing changed elsewhere lists every served key, reads no key and says nothing', async () => {
  const r = await rig();
  await r.serve('k');
  await r.serve('j');
  r.storage.catchUpWithOtherWindows(); // the first look is behind us
  r.keychain.reads.length = 0;
  r.w.infos.length = 0;

  const listed = r.gate().keys() as Array<{ entityId: string }>;
  await r.settled();

  assert.deepEqual(listed.map((key) => key.entityId).sort(), ['j', 'k']);
  assert.deepEqual(r.keychain.reads, [], 'a listing reads no keychain slot');
  assert.deepEqual(r.w.infos, []);
});

test('X5 a delete made in THIS window still goes without a word: the notice is for writes this window was not told of', async () => {
  const r = await rig();
  await r.serve('k');
  r.w.infos.length = 0;

  await r.storage.deleteNodeRecursive(ACCOUNT, 'k');
  refresh(r); // a look after it finds this window's own write: the key already went, so nothing more is said
  await r.settled();

  assert.equal(r.agent.isLoaded('k'), false);
  assert.deepEqual(r.w.infos, []);
});

test('X6 the Refresh command runs refreshView, the road X1 drives', () => {
  const commands = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'commands', 'viewCommands.ts'), 'utf8');
  assert.match(commands, /register\(\s*'credSshManager\.refresh',\s*\(\)\s*=>\s*refreshView\(/);
});
