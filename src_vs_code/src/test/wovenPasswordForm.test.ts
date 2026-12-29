import assert from 'node:assert/strict';
import { test } from 'node:test';
import { renderHtml } from '../entityFormPage';
import { EntityFormOptions } from '../entityFormPanel';
import { EntityMetadata } from '../types';
import { SHUFFLE_CODES } from '../shuffle';
import { handleWovenPassword } from '../wovenPasswordHost';
import { weaveSecret } from '../wovenSecret';
import { RowOrderStore } from '../rowFlip';


/**
 * The write side of a woven password: the controls that offer it, and the sentence General shows
 * once it is done and can no longer be undone.
 */

const options = (details?: Partial<EntityMetadata>): EntityFormOptions =>
  ({
    mode: 'create',
    entityId: 'e1',
    hasStoredPassword: false,
    hasStoredPrivateKey: false,
    hasStoredAttachment: false,
    hasStoredImage: false,
    hasStoredVpnConfig: false,
    hasStoredDbConnection: false,
    hasStoredTotp: false,
    hasStoredHostKey: false,
    keyCandidates: [],
    jumpCandidates: [],
    dependencyFolders: [],
    dependencyColors: {},
    initial:
      details === undefined
        ? undefined
        : ({ id: 'e1', name: 'x', kind: 'credential', ...details } as unknown as EntityMetadata),
  }) as unknown as EntityFormOptions;

test('replacing a woven password keeps it woven by DEFAULT, and unticking is deliberate', () => {
  // The finding this exists for: a person opening a woven entry and pasting a new password left
  // the mark unset, and the save silently dropped the protection while General promised otherwise.
  const woven = renderHtml(options({ passwordWoven: true }));
  const plain = renderHtml(options({}));

  assert.match(woven, /id="weavePassword" type="checkbox" checked/, 'ticked for an entry that has it');
  assert.match(woven, /id="weaveControls" style="display:"/, 'and its method is on screen, not hidden');
  assert.match(plain, /id="weavePassword" type="checkbox">/, 'and unticked for one that does not');
});

test('a Copy of a woven password’s row follows the order the rows were shown in', async () => {
  const copied: string[] = [];
  const posted: Record<string, unknown>[] = [];
  const stored = weaveSecret('hunter2!', SHUFFLE_CODES[3], () => 0.37);
  // ONE store across the Show and the Copy, which is what the panel hands both calls.
  const orders = new RowOrderStore(() => 0.9);
  const deps = {
    entityId: () => 'e1',
    read: () => Promise.resolve(stored),
    post: (m: unknown) => posted.push(m as Record<string, unknown>),
    copy: (t: string) => { copied.push(t); return Promise.resolve(); },
    orders,
  };

  await handleWovenPassword('reassemble', `password|${SHUFFLE_CODES[3]}`, deps);
  await handleWovenPassword('copyReading', `password|a|${SHUFFLE_CODES[3]}`, deps);

  assert.equal(copied.length, 1, 'exactly one copy reached the clipboard');
  assert.equal(copied[0], (posted[0].first as string[]).join(''), 'the clipboard is the row on screen');
  assert.notEqual(copied[0], 'hunter2!', 'which under this order is not the password');
});

test('the answer is stamped with the entry that ASKED, not the one on screen when it returns', async () => {
  // A reviewer's finding, and it was right. The preview tab is shared: a Show on entry A, then a
  // click on entry B while the keychain is still answering, and the id was sampled AFTER the await
  // — so A's password arrived stamped as B's, which is the one stamp the page trusts. Sampling
  // first makes a late answer droppable instead of making it look current.
  const posted: Record<string, unknown>[] = [];
  let onScreen = 'a';
  let release = (): void => undefined;
  const held = new Promise<string>((resolve) => {
    release = (): void => resolve(weaveSecret('hunter2!', SHUFFLE_CODES[3], () => 0.37));
  });

  const answered = handleWovenPassword('reassemble', `password|${SHUFFLE_CODES[3]}`, {
    entityId: () => onScreen,
    read: () => held,
    post: (m) => posted.push(m as Record<string, unknown>),
    copy: () => Promise.resolve(),
    orders: new RowOrderStore(() => 0.1),
  });
  onScreen = 'b'; // the person clicked another entry while the read was in flight
  release();
  await answered;

  assert.equal(posted[0].entityId, 'a', 'A password stamped as B is a password shown on B');
});


