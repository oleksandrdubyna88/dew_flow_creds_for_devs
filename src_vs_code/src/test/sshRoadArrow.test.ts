import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { isCommandTrusted } from '../commandTrust';
import { RemotePlan, planLaunch, sshLinkOf, trustLineFor } from '../remoteLaunch';
import type { ReadySsh } from '../sshSession';
import type { EntityMetadata, TreeNode } from '../types';
import { ArrowOptions, ArrowWorld, arrowWorld } from './arrowWorld';
import { FakeRoad, RoadScript, fakeRoad, recordDialogs, sshNode } from './sshRoadWorld';
import { hostOs, ownerChain, rootTitle, startVpn, storageOf, terminalNamed, until, world } from './vpnWorld';
import { loadWithVscode } from './vscodeStub';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/**
 * E2.S1 of `PLAN_terminal_command_over_ssh.md`: the green arrow and a VPN's *Started by* run a linked entry on the chosen
 * host, in the order link, prepare, typed-line refusal, trust, dependencies, synchronous send, from ONE snapshot, with ONE
 * OWNER for the prepared session. The seam is a fake road (`sshRoadWorld.ts`); everything a road does with its answer is real.
 */

const scope = cleanupScope();
after(() => scope.close());

const LINKED: EntityMetadata = { id: 'e1', name: 'deploy', isSshEnabled: false, isTerminal: true, command: 'echo linked', sshEntityId: 's1' };
const S1 = sshNode('s1');
const TITLE = rootTitle('deploy');
const RUN_THIS = /Run this command/;

interface Setup {
  aw: ArrowWorld;
  road: FakeRoad;
  events: string[];
  /** The plan of `e` over the vault as it is now. */
  planOf(e: EntityMetadata): RemotePlan;
}

function setup(script?: RoadScript, options: ArrowOptions = {}, trusted: readonly (readonly [string, string])[] = [], others: TreeNode[] = [S1]): Setup {
  const events: string[] = [];
  const box: { aw?: ArrowWorld } = {};
  const lookup = (id: string): TreeNode | undefined => box.aw?.nodes[id] as TreeNode | undefined;
  const road = fakeRoad(script, lookup, events);
  const aw = arrowWorld({ others, sshRoad: road, ...options }, trusted);
  box.aw = aw;
  recordDialogs(aw, events);
  return { aw, road, events, planOf: (e) => planFor(e, lookup) };
}

function planFor(e: EntityMetadata, lookup: (id: string) => TreeNode | undefined): RemotePlan {
  const plan = planLaunch(e, sshLinkOf(e, lookup), { stayOpen: true });
  assert.equal(plan.kind, 'remote', `the plan of ${e.name} is not remote: ${JSON.stringify(plan)}`);
  return plan as RemotePlan;
}

const TRUST = (r: ReadySsh, plan: RemotePlan): string => trustLineFor(r.entity, r.jump, plan.line);

const only = <T>(list: readonly T[]): T => {
  assert.equal(list.length, 1, `expected one, got ${list.length}`);
  return list[0];
};


// A2
test('the_trust_question_shows_the_trust_line_and_records_it', async () => {
  const { aw, road, planOf } = setup();
  await aw.run(LINKED);
  const trustLine = TRUST(only(road.readies), planOf(LINKED));
  const modal = only(aw.warnings);
  assert.ok(modal.includes(trustLine), modal);
  assert.equal(isCommandTrusted(aw.trust, 'e1', trustLine), true);
  assert.equal(isCommandTrusted(aw.trust, 'e1', 'echo linked'), false);
});

// A3
test('a_trusted_local_line_does_not_cover_the_ssh_run', async () => {
  const { aw } = setup(undefined, { modal: 'dismiss' }, [['e1', 'echo linked']]);
  await aw.run(LINKED);
  assert.equal(aw.warnings.filter((t) => RUN_THIS.test(t)).length, 1, 'the trust modal was shown');
  assert.deepEqual(aw.terminals, []);
});

// ---- ONE OWNER ------------------------------------------------------------------------------------------------------

// O1
test('owner_a_declined_trust_cleans_the_session', async () => {
  const { aw, road } = setup(undefined, { modal: 'dismiss' });
  await aw.run(LINKED);
  assert.deepEqual(road.cleaned, ['s1#1']);
  assert.deepEqual(aw.terminals, []);
});

// ---- ONE SNAPSHOT ---------------------------------------------------------------------------------------------------

// N1
test('snapshot_a_host_changed_during_the_trust_question_does_not_reach_the_line', async () => {
  const box: { aw?: ArrowWorld; readsAtPrepare?: number } = {};
  const { aw, road } = setup((ssh) => {
    box.readsAtPrepare = box.aw?.reads(ssh.id);
    return {};
  }, { holdDialogs: RUN_THIS });
  box.aw = aw;
  const running = aw.run(LINKED);
  await until(() => aw.held.length === 1, 'the trust modal');
  aw.nodes.s1 = sshNode('s1', { host: 'evil.example' });
  aw.held[0].answer('Run');
  await running;
  const line = only(terminalNamed(aw, TITLE).sent);
  assert.ok(line.includes('prod.example'), line);
  assert.ok(!line.includes('evil'), line);
  assert.equal(aw.reads('s1'), box.readsAtPrepare, 'nothing read the SSH entry again after prepare returned');
  assert.equal(only(road.calls).ssh.host, 'prod.example');
});

// ---- the VPN launcher -----------------------------------------------------------------------------------------------


function launcherNodes(extra: Partial<EntityMetadata>): Record<string, EntityMetadata> {
  const nodes = ownerChain();
  return { ...nodes, start: { ...nodes.start, sshEntityId: 's1', ...extra }, s1: S1.details as EntityMetadata };
}

function launcherRoad(nodes: Record<string, EntityMetadata>): { road: FakeRoad; storage: ReturnType<typeof storageOf> } {
  const storage = storageOf(nodes);
  return { road: fakeRoad(undefined, (id) => storage.getNode('a1', id)), storage };
}

const launcherPlan = (nodes: Record<string, EntityMetadata>, storage: ReturnType<typeof storageOf>): RemotePlan =>
  planFor(nodes.start, (id) => storage.getNode('a1', id));


// L3
test('the_launcher_asks_trust_on_the_trust_line_after_prepare_and_cleans_on_decline', async () => {
  const nodes = launcherNodes({ command: 'openvpn --config /etc/vpn.conf' });
  const { road, storage } = launcherRoad(nodes);
  const w = world({}, { modal: 'dismiss' });
  const { started } = await startVpn(scope, w, nodes, { sshRoad: road, storage });
  assert.equal(started, false);
  assert.equal(road.calls.length, 1);
  assert.ok(only(w.warnings.filter((t) => RUN_THIS.test(t))).includes(TRUST(only(road.readies), launcherPlan(nodes, storage))));
  assert.deepEqual(road.cleaned, ['s1#1']);
});

// P4
test('an_unlinked_entry_never_runs_in_a_finished_terminal_that_carries_a_password_environment', async () => {
  const { aw } = setup(() => ({ password: true }));
  await aw.run(LINKED);
  const live = aw.live[TITLE];
  const withEnv = only(aw.terminals.filter((t) => t.name === TITLE));
  aw.shell.end(live, aw.shell.start(live), 0);
  await aw.run({ ...LINKED, sshEntityId: undefined, command: 'echo local', terminalOs: hostOs });
  const opened = aw.terminals.filter((t) => t.name === TITLE);
  assert.equal(opened.length, 2, `a NEW local terminal opened: ${aw.warnings.join(' | ')}`);
  assert.equal(withEnv.sent.length, 1, 'the local command was not typed into the environment terminal');
  assert.equal(opened[1].env, undefined);
  assert.deepEqual(opened[1].sent, ['echo local']);
});

// P6 — the pinned road's own finder follows the same rule.
test('a_pinned_terminal_without_env_is_not_found_in_one_opened_with_env', () => {
  const w = world({});
  const { pinnedTerminal } = loadWithVscode<typeof import('../pinnedTerminal')>('../pinnedTerminal', w.vscode);
  assert.equal(pinnedTerminal('Script', { env: { SECRET: 'x' } }).ok, true);
  assert.equal(pinnedTerminal('Script').ok, true);
  const opened = w.terminals.filter((t) => t.name === 'Script');
  assert.equal(opened.length, 2, 'a second terminal opened');
  assert.equal(opened[1].env, undefined);
});
