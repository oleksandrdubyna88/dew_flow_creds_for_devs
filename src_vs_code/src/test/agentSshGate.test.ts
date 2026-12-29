import * as assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { changedWhileAsking, linkedRunRefused, terminalRunAction } from '../agentUseActions';
import { BRIDGE_NOT_SERVED, bridgeRouteRefusal } from '../bridgeAllowList';
import type { BridgeContext } from '../bridgeContext';
import { commandFingerprint } from '../commandTrust';
import type { UseActionContext, UseActionResult, UsedEntry } from '../useActions';
import { MaskSourceUnavailable, maskEntriesWithLink } from '../maskEntries';
import type { LinkedSecretSource } from '../maskEntries';
import { stored } from '../storedSecret';
import type { StoredSecret } from '../storedSecret';
import type { EntityMetadata, TreeNode } from '../types';
import { sshNode } from './sshRoadWorld';
import { ACCOUNT_1, ACCOUNT_2, GateWorld, OK_BODY, asBroker, detailsOf, gateWorld, trashFolder, trustLineOf, usableSsh } from './agentSshWorld';
import { call, share, world } from './brokerWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

const scope = cleanupScope();
after(() => scope.close());



/** What the stub of G17 says it also uses (the third amendment, A1). */
const USED: UsedEntry = { accountId: 'a1', entityId: 'e2', entityName: 'other' };

/**
 * An action of the real shape that records what the broker handed it: the target `validate` and `summarize` got, `ctx.summary` and `ctx.uses`
 * in `run`, and how often `uses` was asked. `declaresUses` gives it the optional method.
 */
function recordingAction(declaresUses = false) {
  const seen = { validated: [] as unknown[], summarized: [] as unknown[], ranWith: [] as (string | undefined)[], ranUses: [] as unknown[], usesAsked: [] as unknown[], texts: [] as string[] };
  const action = {
    ...(declaresUses ? { uses: (target: unknown): UsedEntry => (seen.usesAsked.push(target), USED) } : {}),
    kind: 'ssh',
    action: 'exec',
    mutatesSecrets: false,
    verb: 'run a command on',
    describeOutcome: (): string => 'exit 0',
    validate: (_body: unknown, target: unknown): unknown => {
      seen.validated.push(target);
      return { ok: true };
    },
    summarize: (body: { command?: string }, target: { entityName?: string }): string => {
      const text = `the line "${String(body.command)}" for ${String(target?.entityName)}`;
      seen.texts.push(text);
      seen.summarized.push(target);
      return text;
    },
    run: async (ctx: { summary?: string; uses?: unknown }): Promise<unknown> => {
      seen.ranWith.push(ctx.summary);
      seen.ranUses.push(ctx.uses);
      return { status: 200, body: { exitCode: 0, stdout: 'ok\n', stderr: '' } };
    },
  };
  return { action, seen };
}

test('the_broker_hands_run_the_summary_it_showed', async () => {
  // A dialog (token door, Allow) and a quiet call (MCP door, already answered): both hand `run` the very text `summarize` answered,
  // and both hand `validate` and `summarize` the grant as their target (spec §5, G17).
  const asked = recordingAction();
  const w = world({ realActions: { exec: asked.action }, answers: ['Allow'] });
  try {
    const { port, secret } = await share(w);
    const answer = await call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(w.dialogs.length, 1, 'the dialog was shown');
    assert.ok(w.dialogs[0].includes(asked.seen.texts[0]), `the dialog shows the summary: ${w.dialogs[0]}`);
    assert.deepEqual(asked.seen.ranWith, [asked.seen.texts[0]], 'run got the summary the dialog showed');
    assert.deepEqual(asked.seen.ranUses, [undefined], 'an action that declares no `uses` is handed none');
    assert.equal((asked.seen.summarized[0] as { entityName?: string }).entityName, 'prod', 'summarize got the grant');
    assert.equal((asked.seen.validated[0] as { entityId?: string }).entityId, 'e1', 'validate got the grant');
  } finally {
    w.server.dispose();
  }

  const quiet = recordingAction();
  const q = world({ realActions: { exec: quiet.action }, mcpUse: 'usable', mcpPreConsented: true });
  try {
    const { port } = await share(q);
    const answer = await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });
    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(q.dialogs.length, 0, 'no dialog was shown');
    assert.deepEqual(quiet.seen.ranWith, [quiet.seen.texts[0]], 'a quiet call hands run its summary too');
    assert.notEqual(quiet.seen.ranWith[0], undefined);
  } finally {
    q.server.dispose();
  }
});

// ---- G14: the mask table of a call on a linked entry ----------------------------------------------------------------------------

const SSH_PASSWORD = 'correct-horse-battery-staple';
const OWN_PASSWORD = 'own-password-of-the-terminal';

function terminalNode(link: string | undefined): TreeNode {
  const details = { id: 'e1', name: 'deploy', isSshEnabled: false, isTerminal: true, command: 'echo linked', sshEntityId: link } as EntityMetadata;
  return { id: 'e1', name: 'deploy', type: 'entity', details, parentId: null };
}

/** A `LinkedSecretSource` over the nodes given; `reads` records the entity ids whose password was read. */
function linkedSource(nodes: readonly TreeNode[], passwords: Readonly<Record<string, string>>): LinkedSecretSource & { reads: string[] } {
  const reads: string[] = [];
  const nothing = (): Promise<StoredSecret | undefined> => Promise.resolve(stored(undefined));
  return {
    reads,
    getNode: (_account, id) => nodes.find((node) => node.id === id),
    getPassword: (_account, id) => {
      reads.push(id);
      return Promise.resolve(stored(passwords[id]));
    },
    getPrivateKey: nothing,
    getVpnConfig: nothing,
    getDbConnection: nothing,
    getNotes: nothing,
    getSecondRaw: nothing,
  };
}

test('the_mask_table_of_a_linked_entry_holds_the_ssh_entrys_password', async () => {
  const linked = linkedSource([terminalNode('s1'), sshNode('s1')], { s1: SSH_PASSWORD });
  const table = await maskEntriesWithLink(linked, 'acct-1', 'e1');
  assert.deepEqual(table.filter((entry) => entry.value === SSH_PASSWORD), [{ value: SSH_PASSWORD, label: 'PASSWORD' }], 'the SSH entry password is in the table');

  const unlinked = linkedSource([terminalNode(undefined), sshNode('s1')], { e1: OWN_PASSWORD, s1: SSH_PASSWORD });
  assert.deepEqual(await maskEntriesWithLink(unlinked, 'acct-1', 'e1'), [{ value: OWN_PASSWORD, label: 'PASSWORD' }], 'an unlinked entry gives its own table only');
  assert.deepEqual(unlinked.reads, ['e1'], 'and the SSH entry was never read');

  const missing = linkedSource([terminalNode('s1')], { e1: OWN_PASSWORD });
  assert.deepEqual(await maskEntriesWithLink(missing, 'acct-1', 'e1'), [{ value: OWN_PASSWORD, label: 'PASSWORD' }], 'a missing SSH entry adds nothing and throws nothing');

  const notSsh = linkedSource([terminalNode('s1'), sshNode('s1', { isSshEnabled: false, dbType: 'postgres' })], { e1: OWN_PASSWORD, s1: SSH_PASSWORD });
  assert.deepEqual(await maskEntriesWithLink(notSsh, 'acct-1', 'e1'), [{ value: OWN_PASSWORD, label: 'PASSWORD' }], 'an entry sshLinkOf refuses adds nothing');

  const gone = linkedSource([sshNode('s1')], { s1: SSH_PASSWORD });
  await assert.rejects(maskEntriesWithLink(gone, 'acct-1', 'e1'), MaskSourceUnavailable, 'a missing Terminal entry still throws, as before');
});

// ---- the gate ---------------------------------------------------------------------------------------------------------------------


type Outcome = { status: number; body: unknown };
/** The error a result carries; a result with none (the run went through) reads as `status <n>`, so a test that expected a refusal fails on its assertion. */
const errorOf = (result: Outcome): { code: string; message: string } => (result.body as { error?: { code: string; message: string } }).error ?? { code: `status ${result.status}`, message: JSON.stringify(result.body) };

/** Everything the one sentence must not carry: the SSH entry's name, host, folder, the Trash, the PIN, the other account. */
const NEVER_SAID = ['prod box', 'prod.example', 'Trash', 'PIN', 'acct-2'];

const closedSsh = (extra: Partial<EntityMetadata> = {}): TreeNode => sshNode('s1', { mcp: { view: true }, ...extra });
const unmarkedSsh = (): TreeNode => sshNode('s1');

function runOf(w: GateWorld): (over?: Partial<UseActionContext>) => Promise<UseActionResult> {
  const action = terminalRunAction(w.deps);
  // What the broker hands `run`: the shown summary and the used entry, read from the real action in one step (spec §12, A4).
  return (over = {}) => action.run(asBroker(action, { ...w.ctx, ...over }), {});
}

test('a_terminal_grant_never_opens_an_ssh_entry_that_is_closed_to_agents', async () => {
  for (const ssh of [closedSsh(), unmarkedSsh()]) {
    const w = gateWorld({ acct1: [ssh] });
    w.trust(detailsOf(w, 's1'));

    const error = errorOf(await runOf(w)());

    assert.equal(error.code, 'denied');
    assert.equal(error.message, linkedRunRefused('deploy'));
    assert.equal(w.overSsh.calls.length, 0);
    assert.equal(w.slots.taken, 0);
    assert.equal(w.trustReads.count, 0, 'the trust store was never asked');
    assert.ok(w.notes.some((note) => note.startsWith('creds_run — "deploy": ') && note.includes('Usable by agents')), w.notes.join(' | '));
  }
});

test('a_pin_protected_ssh_entry_is_refused_with_the_same_sentence_as_a_closed_one', async () => {
  const closed = gateWorld({ acct1: [closedSsh()] });
  const hidden = gateWorld({ acct1: [usableSsh('s1', { pinProtected: true })] });
  hidden.trust(detailsOf(hidden, 's1'));

  const first = errorOf(await runOf(closed)());
  const second = errorOf(await runOf(hidden)());

  assert.equal(second.code, 'denied');
  assert.equal(second.message, linkedRunRefused('deploy'));
  assert.equal(second.message, first.message, 'byte-equal to the closed one: the agent cannot tell PIN from closed');
  assert.ok(hidden.notes.some((note) => note.includes('hidden from agents (PIN)')), hidden.notes.join(' | '));
  assert.equal(hidden.overSsh.calls.length, 0);
});

test('an_ssh_entry_in_another_account_is_refused_with_the_same_sentence_and_is_never_read_there', async () => {
  const w = gateWorld({ acct1: [], acct2: [usableSsh('s1')] });

  const error = errorOf(await runOf(w)());

  assert.equal(error.code, 'denied');
  assert.equal(error.message, linkedRunRefused('deploy'));
  assert.deepEqual(w.storage.calls.filter(([account]) => account === ACCOUNT_2), [], 'acct-2 was never read');
  assert.equal(w.overSsh.calls.length, 0);

  // The second wall (`accountOnly`): the same id is CLOSED in the Terminal entry's account and usable in the other, which is listed first. A search
  // over every account would find the usable one and let the run through; the lookup bound to the Terminal entry's account never reads it.
  const shadowed = gateWorld({ acct1: [sshNode('s1', { mcp: { view: true } })], acct2: [usableSsh('s1')] });
  shadowed.trust(detailsOf(shadowed, 's1'));
  assert.equal(errorOf(await runOf(shadowed)()).message, linkedRunRefused('deploy'));
  assert.equal(shadowed.overSsh.calls.length, 0);
  assert.deepEqual(shadowed.storage.calls.filter(([account]) => account === ACCOUNT_2), [], 'acct-2 was never read');
});

/** The worlds of G5 and G15: each refuses at `sshLinkOf` (steps 4 of the gate), each for its own reason. */
function linkRefusedWorlds(): { name: string; world: GateWorld }[] {
  return [
    { name: 'trashed', world: gateWorld({ acct1: [trashFolder(), { ...usableSsh('s1'), parentId: 'trash' }] }) },
    { name: 'missing', world: gateWorld({ acct1: [] }) },
    { name: 'not an SSH entry', world: gateWorld({ acct1: [usableSsh('s1', { isSshEnabled: false, dbType: 'postgres' })] }) },
    { name: 'unsafe host', world: gateWorld({ acct1: [usableSsh('s1', { host: '-oProxyCommand=x' })] }) },
  ];
}


test('the_summary_names_the_ssh_entry_its_target_and_the_trust_line', () => {
  const summaryOf = (ssh: TreeNode, extra: TreeNode[] = []): string => {
    const w = gateWorld({ acct1: [ssh, ...extra] });
    return terminalRunAction(w.deps).summarize({}, w.ctx);
  };
  const plain = usableSsh('s1');
  const trust = trustLineOf(plain.details as EntityMetadata);
  assert.equal(summaryOf(plain), `the stored command, on the SSH connection "prod box" (deploy@prod.example), as: ${trust}`);

  const ported = usableSsh('s1', { port: 2222 });
  assert.equal(summaryOf(ported), `the stored command, on the SSH connection "prod box" (deploy@prod.example:2222), as: ${trustLineOf(ported.details as EntityMetadata)}`);

  const jump = usableSsh('j1', { name: 'jump', host: 'jump.example', user: 'hop' });
  const jumped = summaryOf(usableSsh('s1', { jumpHostEntityId: 'j1' }), [jump]);
  assert.match(jumped, / -J hop@jump\.example /, jumped);

  const forwarding = summaryOf(usableSsh('s1', { agentForward: true }));
  assert.match(forwarding, / -A /, forwarding);

  for (const text of [plain, ported, usableSsh('s1', { agentForward: true })].map((node) => summaryOf(node))) {
    assert.ok(!text.includes('/'), `no path in the summary: ${text}`);
    assert.ok(!text.includes('known_hosts') && !text.includes('CREDS_ASKPASS'), text);
  }
});

test('a_switch_turned_off_while_the_dialog_was_open_is_refused_at_run', async () => {
  const w = gateWorld();
  w.trust(detailsOf(w, 's1'));
  const action = terminalRunAction(w.deps);
  assert.deepEqual(action.validate({}, w.ctx), { ok: true });
  const shown = asBroker(action, w.ctx);

  detailsOf(w, 's1').mcp = { view: true };
  const error = errorOf(await action.run(shown, {}));

  assert.equal(error.code, 'denied');
  assert.equal(error.message, linkedRunRefused('deploy'));
  assert.equal(w.overSsh.calls.length, 0);
});

test('a_link_or_target_changed_while_the_dialog_was_open_is_refused_at_run', async () => {
  const changes: [string, (w: GateWorld) => void][] = [
    ['the host changed (the new line is trusted too, so trust alone would pass)', (w) => {
      detailsOf(w, 's1').host = 'evil.example';
      w.trust(detailsOf(w, 's1'));
    }],
    ['the link moved to another usable SSH entry', (w) => {
      detailsOf(w, 'e1').sshEntityId = 's2';
      w.trust(detailsOf(w, 's2'));
    }],
    ['the link was removed', (w) => {
      detailsOf(w, 'e1').sshEntityId = undefined;
      w.trusted.push(commandFingerprint('e1', 'echo linked'));
    }],
  ];
  for (const [what, change] of changes) {
    const w = gateWorld({ acct1: [usableSsh('s1'), usableSsh('s2', { name: 'staging box' })] });
    w.trust(detailsOf(w, 's1'));
    const action = terminalRunAction(w.deps);
    const shown = asBroker(action, w.ctx);

    change(w);
    const error = errorOf(await action.run(shown, {}));

    assert.equal(error.code, 'denied', what);
    assert.equal(error.message, changedWhileAsking('deploy'), what);
    assert.equal(w.overSsh.calls.length, 0, what);
    assert.equal(w.slots.taken, 0, what);
  }
  const same = gateWorld();
  same.trust(detailsOf(same, 's1'));
  const action = terminalRunAction(same.deps);
  const shown = asBroker(action, same.ctx);
  assert.deepEqual(await action.run(shown, {}), { status: 200, body: OK_BODY }, 'the unchanged world passes the compare');
  assert.equal(same.overSsh.calls.length, 1);
});

const BRIDGE: BridgeContext = { bridgeId: 'bridge-1', accountId: ACCOUNT_1, serverEntityId: 'srv', serverName: 'a server', target: 'me@host:22', remoteOs: 'linux' };

test('a_bridged_call_on_a_linked_entry_is_refused_fail_closed_with_the_allow_lists_words', async () => {
  const answers: string[] = [];
  for (const options of [{}, { acct1: [] as TreeNode[] }, { acct1: [closedSsh()] }]) {
    const w = gateWorld(options);
    w.trust(sshNode('s1').details as EntityMetadata);
    w.storage.calls.length = 0;

    // S4 (E3's decision for a Terminal entry with an SSH link): `run` passes the first wall now, and `validate` refuses a linked entry before any dialog;
    // `run` refuses it again with the same words, should a call reach it.
    const validated = terminalRunAction(w.deps).validate({}, { ...w.ctx, bridge: BRIDGE });
    const error = errorOf(await terminalRunAction(w.deps).run({ ...w.ctx, bridge: BRIDGE }, {}));

    assert.deepEqual(validated, { ok: false, code: 'not_supported', message: BRIDGE_NOT_SERVED });
    assert.equal(terminalRunAction(w.deps).bridgedSite?.({ ...w.ctx, bridge: BRIDGE }), undefined, 'a refused entry has no site for a dialog to say');
    assert.equal(error.code, 'not_supported');
    assert.equal(error.message, BRIDGE_NOT_SERVED);
    assert.equal(w.overSsh.calls.length, 0);
    assert.deepEqual(w.storage.calls.filter(([, id]) => id === 's1'), [], 'the SSH entry was never read: a bridge cannot probe it');
    answers.push(JSON.stringify(error));
  }
  assert.equal(new Set(answers).size, 1, 'usable, missing and closed give the same bytes');
  for (const path of ['/v1/use/run', '/v1/alias/run', '/v1/mcp/use/run']) {
    assert.equal(bridgeRouteRefusal('POST', path), undefined, `${path} passes the first wall: the entry decides (S4)`);
  }
});

/** Every sentence the agent would read from this world: `run`'s answer and `validate`'s. */
async function agentReads(w: GateWorld): Promise<string[]> {
  const result = await runOf(w)();
  const validated = terminalRunAction(w.deps).validate({}, w.ctx);
  return [errorOf(result).message, ...(validated.ok ? [] : [validated.message])];
}

test('the_agent_reads_no_name_host_or_reason_of_the_ssh_entry', async () => {
  const worlds = [
    gateWorld({ acct1: [closedSsh()] }),
    gateWorld({ acct1: [unmarkedSsh()] }),
    gateWorld({ acct1: [usableSsh('s1', { pinProtected: true })] }),
    gateWorld({ acct1: [], acct2: [usableSsh('s1')] }),
    ...linkRefusedWorlds().map((entry) => entry.world),
  ];
  for (const w of worlds) {
    const leaked = (await agentReads(w)).flatMap((text) => NEVER_SAID.filter((word) => text.includes(word)));
    assert.deepEqual(leaked, [], 'the agent read something of the SSH entry');
    assert.ok(w.notes.length >= 1 && w.notes.every((note) => note.startsWith('creds_run — "deploy": ')), w.notes.join(' | '));
  }
});




test('a_linked_run_over_another_ssh_entry_than_the_one_the_broker_holds_is_refused', async () => {
  const world = (): GateWorld => {
    const w = gateWorld({ acct1: [usableSsh('s1'), usableSsh('s2')] });
    w.trust(detailsOf(w, 's1'));
    w.trust(detailsOf(w, 's2'));
    return w;
  };
  const w = world();
  const action = terminalRunAction(w.deps);
  const shown = asBroker(action, w.ctx);
  detailsOf(w, 'e1').sshEntityId = 's2';
  assert.equal(action.summarize({}, w.ctx), shown.summary, 'the setup: the two texts ARE equal (same name, host, user, port)');

  const relinked = errorOf(await action.run(shown, {}));
  assert.equal(relinked.code, 'denied');
  assert.equal(relinked.message, changedWhileAsking('deploy'));
  assert.equal(w.overSsh.calls.length, 0, 'it did not run over s2');
  assert.equal(w.slots.taken, 0);

  const same = world();
  const sameAction = terminalRunAction(same.deps);
  const noUses = errorOf(await sameAction.run({ ...asBroker(sameAction, same.ctx), uses: undefined }, {}));
  assert.equal(noUses.message, changedWhileAsking('deploy'), 'no used entry on the unchanged world');
  assert.equal(same.overSsh.calls.length, 0);

  const unlinked = gateWorld({ terminal: { sshEntityId: undefined }, acct1: [] });
  unlinked.trusted.push(commandFingerprint('e1', 'echo linked'));
  const held = errorOf(await terminalRunAction(unlinked.deps).run({ ...unlinked.ctx, uses: { accountId: 'acct-1', entityId: 's1', entityName: 'prod box' } }, {}));
  assert.equal(held.message, changedWhileAsking('deploy'), 'the broker holds the turn of an SSH entry that this run does not use any more');
  assert.equal(unlinked.slots.taken, 0, 'nothing ran locally');
});

