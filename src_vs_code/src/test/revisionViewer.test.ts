import assert from 'node:assert/strict';
import { stored } from '../storedSecret';
import { test } from 'node:test';
import type { EntityViewOptions } from '../entityViewPage';
import type { Revision, RevisionSecrets } from '../revisionHistory';
import type { StorageManager } from '../storageManager';
import { EntityMetadata, TreeNode } from '../types';
import { loadWithVscode } from './vscodeStub';
import { ACCOUNT, Sinks, clickVscode, locked, memoryStorage, seedEntry, sinks } from './pinWorld';

/**
 * D10 of the entry-PIN plan — a KEPT version opens only through the door of the entry it belongs to.
 *
 * <p>The revision viewer asked nothing. A kept version of a protected entry from before the PIN — the
 * CVV included — opened from its history row with no PIN at all; one from after the PIN rendered its
 * envelopes, so the card read as `{}` and Copy copied `{"v":1,"lock":…}`. Now the LIVE entry's door is
 * asked for every version of a protected entry (plan gate, finding 0), and a version sealed under a PIN
 * the entry no longer uses asks for that PIN separately and never grants it (finding 3).</p>
 *
 * <p>Over the REAL `StorageManager` and the real `openRevisionViewer`; only the webview is a spy.</p>
 */

const ENTRY = 'p1';
const OLD_PIN = '9876';
const CARD = JSON.stringify({ number: '4111111111111111', cvv: '123', pin: '4321' });

const card = (over: Partial<EntityMetadata> = {}): EntityMetadata =>
  ({ id: ENTRY, name: 'orest payoneer', isSshEnabled: false, kind: 'payment', isPayment: true, paymentForm: 'card', ...over }) as EntityMetadata;

interface World {
  view(): Promise<void>;
  shown: EntityViewOptions[];
  s: Sinks;
  storage: StorageManager;
}

/** The live entry, one kept version, and the viewer with its webview spied on. */
async function world(live: Record<string, string>, kept: RevisionSecrets, inputs: (string | undefined)[], over: Partial<EntityMetadata> = {}): Promise<World> {
  const s = sinks();
  const stub = clickVscode([...inputs], s);
  const storage = memoryStorage(stub);
  await seedEntry(storage, card(over), live);
  const version: Revision = { at: 1_700_000_000_000, name: 'orest payoneer (old)', details: card({ name: 'orest payoneer (old)' }), secrets: kept };
  await storage.recordRevision(ACCOUNT, ENTRY, version);
  const [recorded] = await storage.getHistory(ACCOUNT, ENTRY);
  assert.ok(recorded !== undefined, 'precondition: the revision validator took the fixture');
  const shown: EntityViewOptions[] = [];
  const mod = loadWithVscode<typeof import('../entityViewerCommands')>('../entityViewerCommands', stub, {
    './entityViewPanel': { showEntityView: (options: EntityViewOptions): void => void shown.push(options) },
  });
  const node = storage.getNode(ACCOUNT, ENTRY) as TreeNode;
  return { shown, s, storage, view: () => mod.openRevisionViewer(ACCOUNT, node, recorded, storage) };
}

function session(): typeof import('../pinSession') {
  return require('../pinSession') as typeof import('../pinSession');
}

test('a kept version from BEFORE the PIN still asks the entry’s PIN — a history row is not a way round it', async () => {
  // Plan gate, finding 0: the plaintext CVV of the version replaced before Protect ran.
  const w = await world({ 'payment details': await locked(CARD) }, { payment: stored(CARD) }, [undefined], { pinProtected: true });

  await w.view();

  assert.equal(w.s.boxes, 1, 'asked');
  assert.deepEqual(w.shown, [], 'declined: no viewer, and the plaintext card was never on a page');
  assert.deepEqual(w.s.warnings, [], 'a decline says nothing more');
});

test('a version sealed under the PIN the entry used to have asks for THAT PIN with its own sentence, and never grants it', async () => {
  // Plan gate, finding 3: unprotected on another machine and synced here, while this machine's kept
  // versions stayed sealed. The live entry holds no lock and no grant; the version holds both.
  const w = await world({ 'payment details': CARD }, { payment: stored(await locked(CARD, OLD_PIN)) }, [OLD_PIN]);

  await w.view();

  assert.equal(w.s.boxes, 1, 'the live entry asked nothing; the version asked once');
  assert.deepEqual(w.s.boxPrompts, ['This kept version is sealed under the PIN the entry used to have. Enter it to see it.']);
  assert.equal(w.shown.length, 1);
  assert.deepEqual(await w.shown[0].resolvePayment?.(), JSON.parse(CARD));
  assert.equal(session().grantedOpener(ACCOUNT, ENTRY), undefined, 'the version’s PIN is not the entry’s, so it is not remembered as one');
});

