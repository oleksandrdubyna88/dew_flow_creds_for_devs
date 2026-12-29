import assert from 'node:assert/strict';
import { test } from 'node:test';
import { parsePaymentFields } from '../paymentFields';
import { typedPin } from '../sharePin';
import { carried } from '../storedSecret';
import type { TreeNode } from '../types';
import {
  ui,
  loaded,
  StorageManager,
  RECIPIENT,
  PIN,
  sealedShare,
  TEAM_MEMBER,
  world,
} from './shareWorld';

/**
 * What a payment record does and does not carry across the share boundary, on the REAL paths.
 *
 * <p>Split out of `shareInbox.test.ts` when these cases took that file past the 800-line ceiling.
 * The harness is shared (`shareWorld.ts`) rather than copied, so both suites drive the same
 * `ShareInbox` — which is the whole claim being tested: that redaction holds where it is WIRED, not
 * only where it is computed.</p>
 */

/** A payment instrument in the sender's vault, with the two fields that must not travel. */
async function cardEntry(storage: InstanceType<typeof StorageManager>): Promise<TreeNode> {
  const node: TreeNode = {
    id: 'sender-side-card',
    name: 'Visa',
    type: 'entity',
    parentId: null,
    details: {
      id: 'sender-side-card',
      name: 'Visa',
      isSshEnabled: false,
      kind: 'payment',
      isPayment: true,
      paymentForm: 'card',
    },
  };
  await storage.addNode(RECIPIENT.accountId, node);
  await storage.setPayment(RECIPIENT.accountId, node.id, {
    number: '4111111111111111',
    expiry: '12/29',
    holder: 'A Person',
    cvv: '123',
    pin: '4321',
    shuffledFields: ['cvv'],
  });
  return node;
}

test('sharing a card carries the number and leaves the CVV and the PIN behind', async () => {
  // The one stripping direction in the product, asserted where it happens rather than only in
  // `paymentRedaction.test.ts`: that file proves the rule, this one proves the rule is WIRED. The
  // parent plan's §2.5 exists because the promise had three statements and one test.
  const w = world();
  const node = await cardEntry(w.storage);

  const payload = await loaded.buildSharePayload(w.storage, RECIPIENT.accountId, node, false);
  const shared = JSON.parse(payload.secrets.payment ?? '{}') as Record<string, unknown>;

  assert.equal(shared.number, '4111111111111111', 'handing a colleague a card IS the feature');
  assert.equal(shared.expiry, '12/29');
  assert.equal(shared.holder, 'A Person');
  assert.equal(shared.cvv, undefined, 'the CVV does not leave the vault it was typed into');
  assert.equal(shared.pin, undefined);
  assert.deepEqual(
    shared.shuffledFields,
    undefined,
    'and the woven-field name goes with it, or the recipient draws a picker over a field they do not have',
  );
});

test('an accepted card arrives with its number, and with no CVV to arrive with', async () => {
  const w = world();
  const share = sealedShare(
    {
      node: {
        id: 'sender-side-card',
        name: 'Visa',
        type: 'entity',
        parentId: null,
        details: {
          id: 'sender-side-card',
          name: 'Visa',
          isSshEnabled: false,
          kind: 'payment',
          isPayment: true,
          paymentForm: 'card',
        },
      },
      secrets: { payment: '{"number":"4111111111111111","expiry":"12/29"}' },
    },
    PIN,
  );
  ui.inputs = [PIN];

  await w.inbox.acceptOne(share);

  const nodes = w.storage.getNodes(RECIPIENT.accountId);
  const arrived = parsePaymentFields(carried(await w.storage.getPaymentRaw(RECIPIENT.accountId, nodes[0].id)));
  assert.equal(arrived.number, '4111111111111111', 'a card that arrived without its number is not a card');
  assert.equal(arrived.expiry, '12/29');
  assert.equal(arrived.cvv, undefined);
});

test('the sender is told which payment fields did not go, and never told a value', async () => {
  // `withheldFromShare` existed, was tested, and was never CALLED — the same helper-with-no-caller
  // defect the gate had already caught me at one story earlier, found this time by four reviewers at
  // once. So the assertion is on the NOTIFICATION rather than on the function: what the person reads.
  const w = world();
  const node = await cardEntry(w.storage);
  const payload = await loaded.buildSharePayload(w.storage, RECIPIENT.accountId, node, false);

  await w.inbox.deliverBatch(RECIPIENT.accountId, [payload], [TEAM_MEMBER as never], typedPin(PIN));

  const said = ui.infos.join(' | ');
  assert.match(said, /Shared "Visa"/, 'it still reports the share');
  assert.match(said, /Not sent, and they cannot be: cvv, pin/, `the withheld names never reached the person: ${said}`);
  assert.equal(said.includes('123'), false, 'and no value did either — this string is logged by UI layers');
  assert.equal(said.includes('4321'), false);
  assert.equal(said.includes('4111'), false);
});

test('an unreadable payment payload KEEPS the share, so accepting again on a newer build is possible', async () => {
  // The review's finding on my own fix: the warning advised checking for an update while
  // `removeOwnShare` had already discarded the only queued copy, so there was nothing left to accept
  // after updating. Advice the code makes impossible is worse than no advice.
  const w = world();
  const share = sealedShare(
    {
      node: {
        id: 'sender-side-card',
        name: 'Visa',
        type: 'entity',
        parentId: null,
        details: { id: 'sender-side-card', name: 'Visa', isSshEnabled: false, kind: 'payment', isPayment: true },
      },
      secrets: { payment: '{not json' },
    },
    PIN,
  );
  ui.inputs = [PIN];

  await w.inbox.acceptOne(share);

  const nodes = w.storage.getNodes(RECIPIENT.accountId);
  assert.equal(nodes.length, 1, 'the entry still arrives — the readable half is theirs');
  assert.deepEqual(parsePaymentFields(carried(await w.storage.getPaymentRaw(RECIPIENT.accountId, nodes[0].id))), {}, 'nothing unreadable is stored');
  assert.deepEqual(w.removed, [], 'and the share is KEPT, so it can be accepted again after an update');
});

/**
 * An update that REMOVES a password must remove it on the far side too.
 *
 * <p>Found by an audit of the write paths, not by a report: the branch existed, its comment said it
 * cleared the password, and it called `setPassword(undefined)` — which KEEPS. So for as long as that
 * line has been there, a sender who deleted a password and re-shared as an update left the old
 * credential on the recipient's machine, with nothing to say so.</p>
 */
test('re-sharing an entry whose password was removed clears it on the recipient side', async () => {
  const w = world();
  const sent = {
    id: 'sender-side-login',
    name: 'Prod DB',
    type: 'entity' as const,
    parentId: null,
    details: { id: 'sender-side-login', name: 'Prod DB', isSshEnabled: false },
  };

  ui.inputs = [PIN];
  await w.inbox.acceptOne(sealedShare({ node: sent, secrets: { password: 'the-old-one' } }, PIN));
  const arrivedId = w.storage.getNodes(RECIPIENT.accountId)[0].id;
  assert.equal(
    await w.storage.getPassword(RECIPIENT.accountId, arrivedId),
    'the-old-one',
    'the first share is what makes the second one an update',
  );

  ui.inputs = [PIN];
  // The recipient is asked whether to update in place or keep both; this test is about the update.
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare({ node: sent, secrets: {} }, PIN));

  assert.equal(w.storage.getNodes(RECIPIENT.accountId).length, 1, 'updated in place, not duplicated');
  assert.equal(
    await w.storage.getPassword(RECIPIENT.accountId, arrivedId),
    undefined,
    'a credential the sender deleted must not live on here',
  );
});
