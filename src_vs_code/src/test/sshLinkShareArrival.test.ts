import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { SharePayload, TreeNode } from '../types';
import { ui, RECIPIENT, PIN, payloadFor, sealedShare, world } from './shareWorld';
import { updateInPlace } from '../shareUpdateSeal'; // after shareWorld: its vscode stub must be installed first

/**
 * E1.S1 (D4): a received entry never arrives linked. The link names an entity of the SENDER's vault, and a
 * payload can carry one that this build's own share builder would not write (an older build, a hand-made share).
 * Driven through the real `ShareInbox`, as `shareInbox.test.ts` is.
 */

/** A terminal entry whose payload carries a link, the way `shareableDetails` would never write it. */
function linkedPayload(name: string): SharePayload {
  const payload = payloadFor(name, 'sender-side-id');
  const details = { ...payload.node.details!, isTerminal: true, command: 'ls', sshEntityId: 's-sender' };
  return { ...payload, node: { ...payload.node, details } };
}

test('R6_an_accepted_share_whose_payload_carries_an_ssh_link_lands_without_it', async () => {
  const w = world();
  ui.inputs = [PIN];

  await w.inbox.acceptOne(sealedShare(linkedPayload('deploy'), PIN));

  const nodes = w.storage.getNodes(RECIPIENT.accountId);
  assert.equal(nodes.length, 1, 'the share landed');
  assert.equal(nodes[0].details?.command, 'ls', 'the rest of the entry arrived');
  assert.equal(nodes[0].details?.sshEntityId, undefined);
});

test('an entry that keeps Claude Code in tmux over an SSH entry says on arrival that it needs a server; one with a typed host says nothing (#593)', async () => {
  const arrived: unknown[] = [];
  for (const [name, claudeTmux] of [['web-work', { folder: '/srv/app' }], ['api-work', { host: 'dev-server' }]] as const) {
    const w = world();
    ui.inputs = [PIN];
    const payload = linkedPayload(name);
    const details = { ...payload.node.details!, command: undefined, claudeTmux };
    await w.inbox.acceptOne(sealedShare({ ...payload, node: { ...payload.node, details } }, PIN));
    const [node] = w.storage.getNodes(RECIPIENT.accountId);
    arrived.push([node.details?.claudeTmux, node.details?.sshEntityId, ui.warnings]);
  }

  const needsOne = '"web-work" arrived without its server, which was an SSH entry of the sender. Edit it and choose one of yours, or type a host.';
  assert.deepEqual(arrived, [[{ folder: '/srv/app' }, undefined, [needsOne]], [{ host: 'dev-server' }, undefined, []]]);
});

const OWN_LINK = 'my-own-ssh-entry';

/** The details of an update `updateInPlace` built: it must have built one. */
function detailsOf(update: Awaited<ReturnType<typeof updateInPlace>>): NonNullable<TreeNode['details']> {
  assert.ok(update?.node.details !== undefined, 'the update was built');
  return update.node.details;
}


test('F2b_updateInPlace_itself_keeps_the_recipients_link_and_drops_a_forged_one_whatever_the_caller_stripped', async () => {
  const w = world();
  ui.inputs = [PIN];
  await w.inbox.acceptOne(sealedShare(payloadFor('deploy', 'sender-side-id'), PIN));
  const [mine] = w.storage.getNodes(RECIPIENT.accountId);
  const forged = linkedPayload('deploy');

  // An unlinked entry and a payload that carries a link: still unlinked.
  const unlinked = detailsOf(await updateInPlace(w.storage, RECIPIENT.accountId, mine.id, forged, null));
  assert.equal(unlinked.command, 'ls', 'the payload was applied');
  assert.equal(unlinked.sshEntityId, undefined, 'a forged link does not set one');

  // A linked entry and a payload that carries ANOTHER link: the recipient\'s own.
  await w.storage.updateDetailsFields(RECIPIENT.accountId, mine.id, { sshEntityId: OWN_LINK });
  const linked = detailsOf(await updateInPlace(w.storage, RECIPIENT.accountId, mine.id, forged, null));
  assert.equal(linked.sshEntityId, OWN_LINK);
});
