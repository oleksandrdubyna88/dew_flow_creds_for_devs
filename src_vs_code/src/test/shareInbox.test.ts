import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SharePayload, TreeNode } from '../types';
import {
  ui,
  GENERATE,
  ACCEPT_DRAWN,
  loaded,
  StorageManager,
  RECIPIENT,
  SENDER,
  KEY_ID,
  PIN,
  payloadFor,
  sealedShare,
  TEAM_MEMBER,
  world,
} from './shareWorld';
import type { World } from './shareWorld';
import { stored } from '../storedSecret';

test('an accepted share gets a FRESH local id — a sender cannot address our entries', async () => {
  const w = world();
  const share = sealedShare(payloadFor('prod api', 'sender-side-id'), PIN);
  ui.inputs = [PIN];

  await w.inbox.acceptOne(share);

  const nodes = w.storage.getNodes(RECIPIENT.accountId);
  assert.equal(nodes.length, 1);
  assert.notEqual(nodes[0].id, 'sender-side-id', 'the sender-side id must never become ours');
  assert.equal(await w.storage.getPassword(RECIPIENT.accountId, nodes[0].id), 'pw-of-prod api');
  assert.deepEqual(w.removed.map((s) => s.item.entityName), ['prod api'], 'consumed from the inbox');
  assert.equal(w.mutations(), 1, 'the tree changed once');
});

test('a second share of the SAME entity from the same sender offers Update, and records what it was', async () => {
  const w = world();
  ui.inputs = [PIN];
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api', 'sender-side-id'), PIN));
  const firstLocalId = w.storage.getNodes(RECIPIENT.accountId)[0].id;

  ui.inputs = [PIN];
  ui.warningAnswer = 'Update it';
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  const nodes = w.storage.getNodes(RECIPIENT.accountId);
  assert.equal(nodes.length, 1, 'updated in place, not duplicated');
  assert.equal(nodes[0].id, firstLocalId, 'same local id — it keeps its place in the tree');
  assert.equal(nodes[0].name, 'prod api v2');
  const history = await w.storage.getHistory(RECIPIENT.accountId, firstLocalId);
  assert.equal(history.length, 1, 'what it was before is one twisty away');
  assert.equal(history[0].name, 'prod api');
  assert.equal(history[0].secrets.password, 'pw-of-prod api');
});

test('dismissing the Update/Keep-both question leaves the share in the inbox', async () => {
  const w = world();
  ui.inputs = [PIN];
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api', 'sender-side-id'), PIN));

  ui.inputs = [PIN];
  ui.warningAnswer = undefined; // Esc on the modal
  await w.inbox.acceptOne(sealedShare(payloadFor('prod api v2', 'sender-side-id'), PIN));

  assert.equal(w.storage.getNodes(RECIPIENT.accountId).length, 1, 'nothing imported');
  assert.equal(w.removed.length, 1, 'only the FIRST accept consumed its share');
});

test('the wrong PIN reports, imports nothing, and the share survives', async () => {
  const w = world();
  ui.inputs = ['not-the-pin'];

  await w.inbox.acceptOne(sealedShare(payloadFor('prod api', 's1'), PIN));

  assert.equal(w.storage.getNodes(RECIPIENT.accountId).length, 0);
  assert.equal(w.removed.length, 0);
  assert.ok(ui.errors.some((e) => e.includes('does not decrypt')), ui.errors.join('; '));
});

test('a save that fails after a CORRECT PIN says so, instead of blaming the PIN', async () => {
  // The reader retyping a PIN that was right, against a tree the failed import already
  // half-changed, is the outcome a single catch around both steps produced.
  const w = world();
  ui.inputs = [PIN];
  const boom = new Error('the keychain refused the write');
  w.storage.addNode = () => Promise.reject(boom);

  await w.inbox.acceptOne(sealedShare(payloadFor('prod api', 's1'), PIN));

  assert.equal(ui.errors.length, 1, ui.errors.join(' | '));
  assert.ok(ui.errors[0].includes('the keychain refused the write'), ui.errors[0]);
  assert.equal(
    ui.errors[0].includes('does not decrypt'),
    false,
    'the PIN was right — saying otherwise sends the reader to retype it',
  );
  assert.equal(w.mutations(), 0, 'nothing is reported as accepted');
  assert.equal(w.removed.length, 0, 'the share stays in the inbox');
});

test('an accepted config arrives with its contents, which is the whole point of sharing one', async () => {
  // The gap the owner found by trying it: a config could be shared and its JSON did not survive.
  // This is the far end — the sending half is `buildSharePayload`, and the two are useless apart.
  const w = world();
  const body = '{\n  "ConnectionStrings": { "Default": "Server=prod" }\n}';
  const share = sealedShare(
    {
      node: {
        id: 'sender-side-config',
        name: 'appsettings.Development.json',
        type: 'entity',
        parentId: null,
        details: {
          id: 'sender-side-config',
          name: 'appsettings.Development.json',
          isSshEnabled: false,
          kind: 'config',
          isConfig: true,
          configFormat: 'json',
          configFileName: 'appsettings.Development.json',
        },
      },
      secrets: { config: body },
    },
    PIN,
  );
  ui.inputs = [PIN];

  await w.inbox.acceptOne(share);

  const nodes = w.storage.getNodes(RECIPIENT.accountId);
  assert.equal(await w.storage.getConfigBody(RECIPIENT.accountId, nodes[0].id), body);
  // The format travels with it: without one the document cannot be validated, laid out as fields,
  // or written with the right extension.
  assert.equal(nodes[0].details?.configFormat, 'json');
});

const SEED = 'otpauth://totp/GitHub:me@corp.com?secret=JBSWY3DPEHPK3PXP&issuer=GitHub&algorithm=SHA1&digits=6&period=30';

/** An entry with a stored one-time-code seed, in the sender's vault. */
async function entryWithTotp(storage: InstanceType<typeof StorageManager>): Promise<TreeNode> {
  const node: TreeNode = {
    id: 'sender-side-totp',
    name: 'GitHub',
    type: 'entity',
    parentId: null,
    details: { id: 'sender-side-totp', name: 'GitHub', isSshEnabled: false, hasTotp: true },
  };
  await storage.addNode(RECIPIENT.accountId, node);
  await storage.setPassword(RECIPIENT.accountId, node.id, stored('pw'));
  await storage.setTotp(RECIPIENT.accountId, node.id, stored(SEED));
  return node;
}

test('the one-time-code question is asked before anything is read, and cancelling it cancels the share', async () => {
  const w = world();
  const node = await entryWithTotp(w.storage);
  ui.quickPickAnswers = []; // the list is dismissed

  await w.inbox.shareNodes(RECIPIENT.accountId, [node]);

  assert.deepEqual(ui.quickPickTitles, ['What travels with this share?']);
  assert.equal(ui.inputs.length, 0, 'no share PIN was asked for');
});

/** What a full share conversation actually put on the wire, decrypted. */
async function shareAndOpen(w: World, node: TreeNode, tick: boolean): Promise<SharePayload[]> {
  // The three answers the conversation asks for, in order: the checkbox, the recipients, the PIN.
  ui.quickPickAnswers = [
    tick ? [{ label: 'Include the one-time code (TOTP) seed' }] : [],
    [{ label: SENDER.email, member: TEAM_MEMBER }],
  ];
  ui.inputs = [PIN, PIN];

  await w.inbox.shareNodes(RECIPIENT.accountId, [node]);

  assert.equal(w.delivered.length, 1, 'exactly one item should have been delivered');
  return w.delivered.map((item) => loaded.openShare(item as never, KEY_ID, PIN));
}

test('ticking the box puts the seed on the wire — the whole conversation, end to end', async () => {
  // The payload-level tests prove buildSharePayload obeys its parameter. This one proves the
  // ANSWER reaches it: an inverted condition between the checkbox and the builder would pass
  // every other test in this file.
  const w = world();
  const node = await entryWithTotp(w.storage);

  const [payload] = await shareAndOpen(w, node, true);

  assert.equal(payload.secrets.totp, SEED);
  assert.equal(payload.node.details?.hasTotp, true);
  assert.equal(payload.secrets.password, 'pw', 'everything else still travels');
});

test('leaving it unticked delivers the entry without the seed and without the claim', async () => {
  const w = world();
  const node = await entryWithTotp(w.storage);

  const [payload] = await shareAndOpen(w, node, false);

  assert.equal(payload.secrets.totp, undefined);
  assert.equal(payload.node.details?.hasTotp, undefined);
  assert.equal(payload.secrets.password, 'pw', 'the rest of the entry is unaffected');
});

/**
 * The generated-PIN half of the outgoing conversation.
 *
 * <p>What these assert is not the button but the PROMISE the feature makes: the string the
 * recipient will paste is the string the share was sealed with. Every step between them —
 * an editable masked box, a record threaded through delivery, a clipboard written twice — is a
 * place where the two could part company without anything failing loudly.</p>
 */
async function shareWithGeneratedPin(
  w: World,
  name: string,
  how: string = GENERATE,
): Promise<TreeNode> {
  const node: TreeNode = {
    id: `gen-${name}`,
    name,
    type: 'entity',
    parentId: null,
    details: { id: `gen-${name}`, name, isSshEnabled: false },
  };
  await w.storage.addNode(RECIPIENT.accountId, node);
  await w.storage.setPassword(RECIPIENT.accountId, node.id, stored('pw'));
  ui.quickPickAnswers = [[{ label: SENDER.email, member: TEAM_MEMBER }]];
  ui.inputs = [how];

  await w.inbox.shareNodes(RECIPIENT.accountId, [node]);
  return node;
}

test('the success message offers Copy again and Show PIN, and names no PIN', async () => {
  const w = world();
  await shareWithGeneratedPin(w, 'prod api');

  assert.deepEqual(ui.infoActions.at(-1), ['Copy again', 'Show PIN']);
  const message = ui.infos.at(-1) ?? '';
  assert.ok(message.includes('45s'), message);
  assert.ok(
    !message.includes(ui.clipboard),
    'a notification is retained until it is dismissed — the PIN must not be in its text',
  );
});

/**
 * The DEFAULT path, end to end, and the one almost everybody now takes: open the box, press Enter,
 * paste. Nothing is clicked. The assertion is the only one that can catch a substitution anywhere
 * in the chain, because it is exactly what the recipient does — open the delivered share with the
 * CLIPBOARD's contents.
 */
test('accepting what the box drew seals the share with what the recipient will paste', async () => {
  const w = world();
  await shareWithGeneratedPin(w, 'prod api', ACCEPT_DRAWN);

  assert.equal(w.delivered.length, 1);
  assert.notEqual(ui.clipboard, '', 'the person pressed nothing, so the draw had to happen by itself');
  const payload = loaded.openShare(w.delivered[0] as never, KEY_ID, ui.clipboard);
  assert.equal(payload.secrets.password, 'pw');
});

test('escaping the repeat box cancels quietly — it is not a mismatch', async () => {
  const w = world();
  const node: TreeNode = {
    id: 'escaped',
    name: 'escaped',
    type: 'entity',
    parentId: null,
    details: { id: 'escaped', name: 'escaped', isSshEnabled: false },
  };
  await w.storage.addNode(RECIPIENT.accountId, node);
  ui.quickPickAnswers = [[{ label: SENDER.email, member: TEAM_MEMBER }]];
  ui.inputs = [PIN, undefined]; // typed once, then Escape on "Repeat the PIN"

  await w.inbox.shareNodes(RECIPIENT.accountId, [node]);

  assert.equal(w.delivered.length, 0, 'nothing is sealed');
  assert.deepEqual(
    ui.errors,
    [],
    'and nobody is told their PINs did not match when they simply backed out',
  );
});
