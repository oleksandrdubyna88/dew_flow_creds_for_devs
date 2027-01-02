import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { isExternalBundle } from '../externalBundle';
import type { EntityMetadata, TreeNode } from '../types';
import { ACCOUNT, PIN } from './pinWorld';
import {
  Arrivals, FIRST_PIN, FOLDER_BOX, NOTE, SECRET, TRANSIT,
  arrivals, boxes, folderShare, infos, neverInTheClear, opened, owned, sealedUnder,
} from './arrivalWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * A folder that asks for a PIN asks it too when a share or an import lands in it
 * (`PLAN_pin_folder_asks_on_accept_and_import.md`).
 *
 * <p>The person's Add and an agent's create into a folder whose entries are protected ask the folder's PIN
 * and seal every value before its first write (rule R3). An accepted share and an import wrote their new
 * ids through the plain writer — no question, no mark — so the folder kept reading as protected while it
 * held entries in the clear. These tests drive the REAL `ShareInbox` (and the registered import commands)
 * over the real `StorageManager` with every keychain write logged (`pinWorld.ts`, the `addEntityPin.test.ts`
 * pattern): R3 is about the moment between two writes, which a final state cannot show.</p>
 */

// ---------------------------------------------------------------------------------------------
// B3 — one accepted share into a folder that asks is sealed under its PIN.
// ---------------------------------------------------------------------------------------------

test('an accepted folder share into a folder whose entries are protected is sealed under the folder’s PIN before its first write', async () => {
  const w = await arrivals({ protectedIn: ['Production'] }, [TRANSIT, PIN]);
  w.s.modalAnswers.push('Use this PIN');

  await w.inbox.acceptOne(owned(folderShare('prod-db', ['Production'])));

  neverInTheClear(w);
  const [entry] = w.entries();
  assert.ok(entry !== undefined, `nothing arrived: ${infos(w)}`);
  assert.equal(entry.parentId, w.folderId('Production'), 'it landed in the folder its chain names');
  await sealedUnder(w, entry, PIN);
  assert.equal(boxes(w, FOLDER_BOX), 1, 'the question Add asks in that folder, once');
  assert.equal(w.removed.length, 1, 'the share was consumed');
  assert.ok(w.s.infos.includes('Accepted "prod-db".'), infos(w));
});

test('declining the folder’s PIN writes nothing — no value, no node — and the share stays pending, with the reason said', async () => {
  const w = await arrivals({ protectedIn: ['Production'] }, [TRANSIT, undefined]);

  await w.inbox.acceptOne(owned(folderShare('prod-db', ['Production'])));

  assert.deepEqual(w.written, [], 'the keychain was written although the folder’s PIN was declined');
  assert.deepEqual(w.entries(), [], 'a node arrived although the folder’s PIN was declined');
  assert.deepEqual(w.removed, [], 'the share was consumed — the only copy of it');
  assert.ok(w.s.infos.some((m) => m.includes('"Production" asks for a PIN on every entry in it')), infos(w));
  assert.deepEqual(w.s.infos.filter((m) => m.startsWith('Accepted')), [], infos(w));
});

// ---------------------------------------------------------------------------------------------
// B4 — a batch asks once per folder, and never inside the lease.
// ---------------------------------------------------------------------------------------------

/** The modals that asked to agree to the count a typed PIN opens — Add's *Use this PIN*. */
function agreements(w: Arrivals): number {
  return w.events.filter((e) => e.startsWith('modal:This PIN opens')).length;
}

test('acceptMany over three shares into one protected folder asks its PIN once — one box, one Use this PIN — and seals all three', async () => {
  const w = await arrivals({ protectedIn: ['Production'] }, [TRANSIT, PIN]);
  w.s.modalAnswers.push('Use this PIN');

  await w.inbox.acceptMany(['alpha', 'beta', 'gamma'].map((name) => owned(folderShare(name, ['Production']))));

  assert.equal(boxes(w, FOLDER_BOX), 1, `the folder was asked once per share: ${w.events.join(' | ')}`);
  assert.equal(agreements(w), 1, 'one agreement for the whole batch');
  neverInTheClear(w);
  const entries = w.entries();
  assert.equal(entries.length, 3, infos(w));
  for (const entry of entries) {
    await sealedUnder(w, entry, PIN);
  }
  assert.ok(w.s.infos.includes('Accepted 3 item(s).'), infos(w));
});

// ---------------------------------------------------------------------------------------------
// B5 — the sender's protection and the folder's ask are one question.
// ---------------------------------------------------------------------------------------------

/** The recipient's OWN PIN box for an entry its sender had protected (`shareRecipientPin` → `newEntryPin`). */
const OWN_PIN_BOX = (name: string): RegExp => new RegExp(`A PIN for "${name}"$`);
const OWN_PIN = 'recipient-own-9753';

test('into a folder that asks nothing, the sender’s protection still asks the recipient’s own PIN, as before', async () => {
  const w = await arrivals({}, [TRANSIT, OWN_PIN, OWN_PIN]);

  await w.inbox.acceptOne(owned(folderShare('prod-db', [], { pinAskOnImport: true })));

  assert.equal(boxes(w, OWN_PIN_BOX('prod-db')), 2, 'typed twice');
  const [entry] = w.entries();
  assert.ok(entry !== undefined, infos(w));
  assert.equal(entry.details?.pinProtected, true);
  assert.equal(await opened(await w.storage.getPassword(ACCOUNT, entry.id), OWN_PIN), `${SECRET}-prod-db`);
});

// ---------------------------------------------------------------------------------------------
// B6 — an import from another tool honours the folder.
// ---------------------------------------------------------------------------------------------

/** A CSV export as a password manager writes it — one row per entry, each filed under `folder`. */
function csvExport(names: readonly string[], folder = 'Team'): string {
  return ['name,password,notes,folder', ...names.map((name) => `${name},${SECRET}-${name},${NOTE}-${name},${folder}`)].join('\n');
}

test('an import from another tool into a folder that asks is sealed under its PIN before its first write — one question for the whole file', async () => {
  const w = await arrivals({ prefersIn: ['Production'] }, [FIRST_PIN, FIRST_PIN]);
  w.s.modalAnswers.push('Import');

  await w.importInto('credSshManager.importFrom', 'Production', '/exports/bitwarden.csv', csvExport(['alpha', 'beta']));

  neverInTheClear(w);
  assert.equal(w.events.filter((e) => e.startsWith('box:')).length, 2, `one first PIN, typed twice, for both entries: ${w.events.join(' | ')}`);
  const team = w.folderId('Team');
  assert.equal(w.storage.getNode(ACCOUNT, team ?? '')?.parentId, w.folderId('Production'), 'the file’s folder lands in the folder it was imported into');
  assert.deepEqual(w.entries().map((n) => n.name).sort(), ['alpha', 'beta']);
  for (const entry of w.entries()) {
    assert.equal(entry.parentId, team);
    await sealedUnder(w, entry, FIRST_PIN);
  }
});

test('declined, the import writes nothing of what that folder would have held — not even the folder made for it — and says which entries it skipped', async () => {
  const w = await arrivals({ prefersIn: ['Production'] }, [undefined]);
  w.s.modalAnswers.push('Import');

  await w.importInto('credSshManager.importFrom', 'Production', '/exports/bitwarden.csv', csvExport(['alpha', 'beta']));

  assert.deepEqual(w.written, [], 'the keychain was written although the folder’s PIN was declined');
  assert.deepEqual(w.entries(), []);
  assert.equal(w.folderId('Team'), undefined, 'a folder was made for entries a decline kept out');
  const said = infos(w);
  assert.match(said, /Imported 0 entr\(ies\)/, said);
  assert.match(said, /2 not imported: "alpha" — the folder "Production" asks for a PIN on every entry in it, and none was given; "beta"/, said);
});

// ---------------------------------------------------------------------------------------------
// B7 — a CredsForDevs bundle import honours the folder.
// ---------------------------------------------------------------------------------------------

/** A plain CredsForDevs export: `alpha` at its root, `beta` inside its folder `Team` — checked by the real validator. */
function bundleFile(): string {
  const entry = (id: string, name: string, parentId: string | null): TreeNode => ({
    id, name, type: 'entity', parentId, details: { id, name, isSshEnabled: false } as EntityMetadata,
  });
  const bundle = {
    format: 'creds-for-devs-external',
    version: 1,
    nodes: [entry('b-alpha', 'alpha', null), { id: 'b-team', name: 'Team', type: 'folder', parentId: null, folderType: 'any' }, entry('b-beta', 'beta', 'b-team')],
    secrets: {
      'b-alpha': { password: `${SECRET}-alpha`, notes: `${NOTE}-alpha` },
      'b-beta': { password: `${SECRET}-beta`, notes: `${NOTE}-beta` },
    },
  };
  assert.ok(isExternalBundle(bundle), 'the fixture is not a bundle the import accepts — every assertion below would be about nothing');
  return JSON.stringify(bundle);
}

test('a bundle imported into a folder that asks is sealed under its PIN before its first write — at most one question for the whole bundle', async () => {
  const w = await arrivals({ prefersIn: ['Production'] }, [FIRST_PIN, FIRST_PIN]);

  await w.importInto('credSshManager.importExternal', 'Production', '/exports/handover.json', bundleFile());

  neverInTheClear(w);
  assert.equal(w.events.filter((e) => e.startsWith('box:')).length, 2, `one first PIN, typed twice, for the whole bundle: ${w.events.join(' | ')}`);
  assert.deepEqual(w.entries().map((n) => n.name).sort(), ['alpha', 'beta']);
  for (const entry of w.entries()) {
    await sealedUnder(w, entry, FIRST_PIN);
  }
  assert.equal(w.storage.getNode(ACCOUNT, w.folderId('Team') ?? '')?.parentId, w.folderId('Production'));
});
