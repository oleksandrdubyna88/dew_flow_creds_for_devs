import assert from 'node:assert/strict';
import { test } from 'node:test';
import { protectEntity } from '../entityPin';
import { addAuthenticator, checkTypedPin } from '../entryOpeners';
import { forgetAllPins, pinEpoch } from '../pinSession';
import { readSecret, unlockSecret } from '../secretEnvelope';
import { ui, RECIPIENT, PIN, payloadFor, sealedShare, world } from './shareWorld';
import type { World } from './shareWorld';

/**
 * Accepting a share's UPDATE into an entry the recipient protected with its own PIN — D9 of the
 * entry-PIN plan, through the real `ShareInbox`.
 *
 * <p><i>Update it</i> rebuilt the node from the sender's payload, which never carries the recipient's
 * mark, and wrote the arriving values raw: the entry stopped claiming a PIN (so its row lost
 * <i>Remove PIN Protection…</i> and agents saw it again) and held the new password in the clear. Now
 * the update goes through the live entry's door, every arriving value is sealed under that PIN in
 * memory before it is written (rule R3), and `keepingMark` carries the PIN mark with the
 * Not-for-export one.</p>
 *
 * <p>And the entry protected while EMPTY (review of 2026-09-30; `PLAN_typed_stored_secrets.md` §2.7,
 * fixed 2026-10-01): *Protect with a PIN…* on an entry that holds nothing writes the mark alone, and the
 * update's writer asked only the slots — no sealed slot, so the storage itself — and wrote the arriving
 * values in the clear under the mark. Now a marked entry that holds nothing takes the first-PIN road Edit
 * and Restore take: the person chooses the PIN its first value is sealed under, and a decline keeps the
 * share.</p>
 */

const ENTRY_PIN = '2468';
const NEW_PASSWORD = 'pw-of-prod api v2';

/** Accept `prod api`, so the recipient holds a copy of it with the sender's own password. */
async function acceptedCopy(): Promise<{ w: World; id: string }> {
  const w = world();
  ui.inputs = [PIN];
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api', 'sender-side-id'), PIN));
  const [mine] = w.storage.getNodes(RECIPIENT.accountId);
  return { w, id: mine.id };
}

/**
 * Every value the update hands the keychain's password slot, in order — rule R3 is about the moment
 * between two writes, which the final state cannot show.
 */
function loggingWrites(w: World): string[] {
  const written: string[] = [];
  const setPassword = w.storage.setPassword.bind(w.storage);
  w.storage.setPassword = (a, e, value) => {
    written.push(String(value));
    return setPassword(a, e, value);
  };
  return written;
}

/** Accept `prod api`, then protect the local copy with its own PIN, the way Protect does. */
async function protectedCopy(): Promise<{ w: World; id: string; written: string[] }> {
  const { w, id } = await acceptedCopy();
  await protectEntity(w.storage, RECIPIENT.accountId, id, ENTRY_PIN);
  await w.storage.updateDetailsFields(RECIPIENT.accountId, id, { pinProtected: true });
  return { w, id, written: loggingWrites(w) };
}

test('updating a PROTECTED entry from a share keeps its PIN and stores the arriving values sealed — never in the clear', async () => {
  const { w, id, written } = await protectedCopy();

  ui.inputs = [PIN, ENTRY_PIN];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  const updated = w.storage.getNode(RECIPIENT.accountId, id);
  assert.ok(updated !== undefined, 'the entry vanished');
  assert.equal(updated.name, 'prod api v2', 'the update itself landed');
  assert.equal(updated.details?.pinProtected, true, 'the update took the PIN mark off the recipient\'s entry');
  const read = readSecret(await w.storage.getPassword(RECIPIENT.accountId, id));
  assert.equal(read.kind, 'locked', 'the arriving password is stored in the clear in a protected entry');
  assert.equal(read.kind === 'locked' ? await unlockSecret(read.envelope, RECIPIENT.accountId, ENTRY_PIN) : '', NEW_PASSWORD);
  assert.deepEqual(written.filter((value) => value.includes(NEW_PASSWORD)), [], 'the new password reached the keychain in the clear (R3)');
});

test('a declined entry PIN updates nothing, and the share stays to be accepted again', async () => {
  const { w, id } = await protectedCopy();
  const before = await w.storage.getPassword(RECIPIENT.accountId, id);
  const consumed = w.removed.length;

  ui.inputs = [PIN, undefined];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  assert.equal(w.storage.getNode(RECIPIENT.accountId, id)?.name, 'prod api', 'the entry was updated without its PIN');
  assert.equal(await w.storage.getPassword(RECIPIENT.accountId, id), before, 'byte-identical');
  assert.equal(w.removed.length, consumed, 'the share was consumed, and with it the only copy of the update');
});

test('updating a protected entry from a share keeps its protection-decision count — the payload never carries one', async () => {
  const { w, id } = await protectedCopy();
  await w.storage.updateNodeFields(RECIPIENT.accountId, id, { pinEpoch: 3 });

  ui.inputs = [PIN, ENTRY_PIN];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  const updated = w.storage.getNode(RECIPIENT.accountId, id);
  assert.equal(updated?.name, 'prod api v2', 'precondition: the update landed');
  assert.equal(updated?.pinEpoch, 3, 'the recipient\'s decisions are the recipient\'s');
});

// ---------------------------------------------------------------------------------------------
// An entry protected while EMPTY.
// ---------------------------------------------------------------------------------------------

const FIRST_PIN = '1357';

/**
 * Accept `prod api`, empty the local copy, and mark it — *Protect with a PIN…* on an entry that holds
 * nothing writes the mark alone. Nothing is sealed, so nothing can check a PIN: the entry's FIRST value
 * is what chooses it.
 */
async function protectedWhileEmptyCopy(): Promise<{ w: World; id: string; written: string[] }> {
  const { w, id } = await acceptedCopy();
  await w.storage.deletePassword(RECIPIENT.accountId, id);
  await w.storage.updateDetailsFields(RECIPIENT.accountId, id, { pinProtected: true });
  return { w, id, written: loggingWrites(w) };
}

test('a share update into an entry protected while empty asks for its first PIN and stores every arriving value sealed', async () => {
  const { w, id, written } = await protectedWhileEmptyCopy();

  // The share's PIN, then the entry's first PIN — typed twice, because nothing can check it.
  ui.inputs = [PIN, FIRST_PIN, FIRST_PIN];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  const updated = w.storage.getNode(RECIPIENT.accountId, id);
  assert.ok(updated !== undefined, 'the entry vanished');
  assert.equal(updated.name, 'prod api v2', 'the update itself landed');
  const read = readSecret(await w.storage.getPassword(RECIPIENT.accountId, id));
  assert.equal(read.kind, 'locked', 'the arriving password is stored in the clear in an entry protected while empty');
  assert.equal(read.kind === 'locked' ? await unlockSecret(read.envelope, RECIPIENT.accountId, FIRST_PIN) : '', NEW_PASSWORD, 'sealed under the first PIN');
  assert.deepEqual(written.filter((value) => value.includes(NEW_PASSWORD)), [], 'the new password reached the keychain in the clear (R3)');
  assert.deepEqual(ui.inputs, [], 'the first PIN was not asked for, typed twice');
  assert.equal(updated.details?.pinProtected, true, 'the mark stays');
});

test('a declined first PIN updates nothing — the entry protected while empty keeps its mark, and the share stays', async () => {
  const { w, id } = await protectedWhileEmptyCopy();
  const consumed = w.removed.length;

  ui.inputs = [PIN, undefined];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  const kept = w.storage.getNode(RECIPIENT.accountId, id);
  assert.equal(kept?.name, 'prod api', 'the entry was updated without its first PIN');
  assert.equal(await w.storage.getPassword(RECIPIENT.accountId, id), undefined, 'a value was written into the entry');
  assert.equal(kept?.details?.pinProtected, true, 'the mark went');
  assert.equal(w.removed.length, consumed, 'the share was consumed, and with it the only copy of the update');
});

// ---------------------------------------------------------------------------------------------
// The decision and the write under one lease (CodeRabbit on PR #175, CWE-362; the typed-secrets
// plan's T4). The update decides — no sealed slot, no mark: plain — and writes a moment later; another
// window can protect the entry in between. The plain writer re-checks under the cross-window lease at
// its first write, and refuses.
// ---------------------------------------------------------------------------------------------

test('a share update whose entry is protected by another window between the decision and the write stores nothing in the clear', async () => {
  const { w, id } = await acceptedCopy();
  const written = loggingWrites(w);
  const consumed = w.removed.length;
  // "Another window": after the update decided (the entry was plain and unmarked) and before its first
  // write — the revision of what it was is recorded in between — the entry is protected the way Protect
  // does it: every value sealed, then the mark.
  const record = w.storage.recordRevision.bind(w.storage);
  w.storage.recordRevision = async (a, e, revision) => {
    await record(a, e, revision);
    await protectEntity(w.storage, RECIPIENT.accountId, id, ENTRY_PIN);
    await w.storage.updateDetailsFields(RECIPIENT.accountId, id, { pinProtected: true });
  };

  ui.inputs = [PIN];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  assert.deepEqual(written.filter((value) => value.includes(NEW_PASSWORD)), [], 'the arriving password reached the keychain in the clear, in a protected entry');
  assert.equal(readSecret(await w.storage.getPassword(RECIPIENT.accountId, id)).kind, 'locked', 'the other window\'s seal was overwritten');
  assert.equal(w.storage.getNode(RECIPIENT.accountId, id)?.name, 'prod api', 'the node was rebuilt from the update anyway');
  assert.equal(w.removed.length, consumed, 'the share was consumed though nothing was stored');
  assert.match(ui.errors.join(' '), /"prod api" was protected with a PIN — in another window or by a sync/, 'the person was not told');
});

test('a share update that brings no password deletes none when the entry is protected, or locked again, after the update was decided', async () => {
  const key = { credentialId: 'laptop', label: 'laptop', rpId: 'localhost', prfSecret: Buffer.alloc(32, 7) };
  const protect = async (w: World, id: string): Promise<void> => {
    await protectEntity(w.storage, RECIPIENT.accountId, id, ENTRY_PIN);
    await w.storage.updateDetailsFields(RECIPIENT.accountId, id, { pinProtected: true });
  };
  const withAuthenticator = async (w: World, id: string): Promise<void> => {
    await protect(w, id);
    const at = { accountId: RECIPIENT.accountId, entityId: id, entryName: 'prod api' };
    const checked = await checkTypedPin(w.storage, at, ENTRY_PIN, pinEpoch());
    assert.ok(checked.kind === 'checked');
    assert.equal((await addAuthenticator(w.storage, checked.typed, key)).kind, 'done');
  };
  const plain = (): Promise<void> => Promise.resolve();
  const onceKept = (w: World, other: () => Promise<void>): void => {
    const record = w.storage.recordRevision.bind(w.storage);
    w.storage.recordRevision = async (...given) => {
      await record(...given);
      await other();
    };
  };
  const beforeItsFirstTurn = (w: World, other: () => Promise<void>): void => {
    const run = w.storage.writes.run.bind(w.storage.writes);
    w.storage.writes.run = async (work) => {
      w.storage.writes.run = run;
      await other();
      return run(work);
    };
  };
  const cases = [
    { before: plain, at: beforeItsFirstTurn, after: protect, inputs: [PIN], says: /was protected with a PIN/, kept: 0 },
    { before: plain, at: onceKept, after: protect, inputs: [PIN], says: /was protected with a PIN/, kept: 1 },
    { before: withAuthenticator, at: onceKept, after: () => Promise.resolve(forgetAllPins()), inputs: [PIN, ENTRY_PIN], says: /locked again/, kept: 1 },
  ];
  for (const { before, at, after, inputs, says, kept } of cases) {
    const { w, id } = await acceptedCopy();
    await before(w, id);
    const consumed = w.removed.length;
    at(w, () => after(w, id));
    const payload = payloadFor('prod api v2', 'sender-side-id');

    ui.inputs = inputs;
    ui.warningAnswer = 'Update it';
    await w.inbox.acceptOne(sealedShare({ ...payload, secrets: { ...payload.secrets, password: undefined } }, PIN));

    assert.equal(readSecret(await w.storage.getPassword(RECIPIENT.accountId, id)).kind, 'locked', 'the password was deleted');
    assert.equal((await w.storage.getHistory(RECIPIENT.accountId, id)).length, kept, 'a refused update kept a version');
    const now = w.storage.getNode(RECIPIENT.accountId, id);
    assert.ok(now !== undefined, 'the entry vanished');
    assert.deepEqual([now.name, now.details?.pinProtected], ['prod api', true], 'the node was rebuilt from the update anyway');
    assert.equal(w.removed.length, consumed, 'the share was consumed though nothing was stored');
    assert.match(ui.errors.join(' '), says, 'the person was not told');
  }
});

test('the companion: an update into a plain entry that nobody protects meanwhile is still written, re-checked and all', async () => {
  const { w, id } = await acceptedCopy();

  ui.inputs = [PIN];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  assert.equal(w.storage.getNode(RECIPIENT.accountId, id)?.name, 'prod api v2');
  assert.equal(await w.storage.getPassword(RECIPIENT.accountId, id), NEW_PASSWORD, 'the update landed, in the clear as the entry is');
  assert.deepEqual(ui.errors, []);
});

test('the re-check and the first write of a plain update run under the storage\'s cross-window lease — the one sync and every node write take', async () => {
  const { w } = await acceptedCopy();
  const lease = w.storage.writes;
  const run = lease.run.bind(lease);
  let inside = 0;
  lease.run = async <T>(work: () => Promise<T>): Promise<T> =>
    run(async () => {
      inside += 1;
      try {
        return await work();
      } finally {
        inside -= 1;
      }
    });
  const leased: boolean[] = [];
  const setPassword = w.storage.setPassword.bind(w.storage);
  w.storage.setPassword = (a, e, value) => {
    leased.push(inside > 0);
    return setPassword(a, e, value);
  };

  ui.inputs = [PIN];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  assert.deepEqual(leased, [true], 'the update\'s first write — its password — ran outside the lease its re-check took');
});
