import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { commandTrustText, isCommandTrusted } from '../commandTrust';
import { changedStepRefusal } from '../dependencyRun';
import { RemotePlan, planLaunch, sshLinkOf, trustLineFor } from '../remoteLaunch';
import { chainTerminalTitle } from '../terminalTitles';
import type { ReadySsh } from '../sshSession';
import type { EntityMetadata, TreeNode } from '../types';
import { ArrowOptions, ArrowWorld, arrowWorld } from './arrowWorld';
import { FakeRoad, RoadScript, fakeRoad, recordDialogs, sshNode } from './sshRoadWorld';
import { hostOs, terminalNamed, until } from './vpnWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/**
 * E2.S3 of `PLAN_terminal_command_over_ssh_E2.md`, as amended by E2.A (A2, A3, A4): a dependency step linked to an SSH
 * entry runs over SSH with the BARE line (D11), so the chain sees its exit code. The chain follows the FOLDER model: its
 * modal shows each step's trust line with NO preparation; after the approval the linked steps are prepared in step
 * order; a step whose rebuilt trust line differs from the shown one is not run; a password step is refused after its
 * preparation and before any step runs; the owner holds every session in a list made before the first `prepare`.
 * The roots run from the arrow world with a fake road (`sshRoadWorld.ts`), so the chain is the real `runDependenciesFirst`.
 */

const scope = cleanupScope();
after(() => scope.close());

const S1 = sshNode('s1');
const S2 = sshNode('s2', { name: 'stage box', host: 'stage.example' });

/** The dependency step of the spec: `migrate`, linked to `s1`. */
const STEP: EntityMetadata = { id: 'st', name: 'migrate', isSshEnabled: false, isTerminal: true, command: 'migrate', sshEntityId: 's1' };
const asNode = (details: EntityMetadata): TreeNode => ({ id: details.id, name: details.name, type: 'entity', details, parentId: null });
const step = (id: string, name: string, extra: Partial<EntityMetadata> = {}): EntityMetadata => ({ ...STEP, id, name, command: name, ...extra });

/** The entry the person clicks: a local Terminal entry that asks for its dependencies first. */
const ROOT: EntityMetadata = { id: 'r', name: 'deploy', isSshEnabled: false, isTerminal: true, command: 'echo root', terminalOs: hostOs, dependsOn: ['st'], runDependencies: true };
const CHAIN_TITLE = chainTerminalTitle('deploy');
const BEFORE = /^Before "deploy"/;

interface Setup {
  aw: ArrowWorld;
  road: FakeRoad;
  events: string[];
  lookup: (id: string) => TreeNode | undefined;
  /** The bare-line plan of `e` over the vault as it is now. */
  planOf(e: EntityMetadata): RemotePlan;
}

function setup(script?: RoadScript, options: ArrowOptions = {}, trusted: readonly (readonly [string, string])[] = [], others: TreeNode[] = [S1, asNode(STEP)]): Setup {
  const events: string[] = [];
  const box: { aw?: ArrowWorld } = {};
  const lookup = (id: string): TreeNode | undefined => box.aw?.nodes[id] as TreeNode | undefined;
  const road = fakeRoad(script, lookup, events);
  const aw = arrowWorld({ others, sshRoad: road, ...options }, [['r', commandTrustText('echo root', hostOs)], ...trusted]);
  box.aw = aw;
  recordDialogs(aw, events);
  return { aw, road, events, lookup, planOf: (e) => planOf(e, lookup) };
}

function planOf(e: EntityMetadata, lookup: (id: string) => TreeNode | undefined): RemotePlan {
  const plan = planLaunch(e, sshLinkOf(e, lookup), { stayOpen: false });
  assert.equal(plan.kind, 'remote', `the plan of ${e.name} is not remote: ${JSON.stringify(plan)}`);
  return plan as RemotePlan;
}

const TRUST = (r: ReadySsh, plan: RemotePlan): string => trustLineFor(r.entity, r.jump, plan.line);

const executedAnywhere = (aw: ArrowWorld): string[] => aw.terminals.flatMap((t) => t.executed);
const sentAnywhere = (aw: ArrowWorld): string[] => aw.terminals.flatMap((t) => t.sent);
const only = <T>(list: readonly T[]): T => {
  assert.equal(list.length, 1, `expected one, got ${list.length}`);
  return list[0];
};

/** A chain whose root depends on the steps `ids`, in that order. */
const rootOver = (...ids: string[]): EntityMetadata => ({ ...ROOT, dependsOn: ids });

// ---- the plan (pure) ------------------------------------------------------------------------------------------------



// D9
test('owner_a_chain_stopped_after_a_typed_step_cleans_every_session', async () => {
  const second = step('st2', 'seed', { sshEntityId: 's2' });
  const s = setup(undefined, { holdExecutions: true, notification: 'Stop' }, [], [S1, S2, asNode(STEP), asNode(second)]);
  const running = s.aw.run(rootOver('st', 'st2'));
  await until(() => s.aw.executions.length === 1, 'the first step runs');
  s.aw.shell.end(s.aw.executions[0].terminal, s.aw.executions[0].execution, 1);
  await running;
  assert.equal(s.aw.executions.length, 1, 'the second step never ran');
  assert.deepEqual([...s.road.cleaned].sort(), ['s1#1', 's2#1']);
});

// Re-check 2026-12-06, finding M6: in a WSL window an ssh step is composed for LINUX, so it is typed into the pinned /bin/sh and never into the
// host's PowerShell (where U+2019 ends a quote).
test('M6 in_a_wsl_window_the_chain_of_ssh_steps_opens_its_terminal_with_the_linux_shell', async () => {
  const s = setup(undefined, { remoteName: 'wsl' });
  await s.aw.run(rootOver('st'));
  assert.equal(terminalNamed(s.aw, CHAIN_TITLE).shellPath, '/bin/sh');
});

// D13
test('the_chain_approval_is_keyed_on_the_trust_line', async () => {
  const s = setup();
  await s.aw.run(ROOT);
  const trustLine = TRUST(only(s.road.readies), s.planOf(STEP));
  assert.equal(isCommandTrusted(s.aw.trust, 'st', trustLine), true);
  assert.equal(isCommandTrusted(s.aw.trust, 'st', 'migrate'), false);
});

test('a_host_changed_while_the_modal_is_open_stops_the_chain', async () => {
  const s = setup(undefined, { holdDialogs: BEFORE });
  const running = s.aw.run(ROOT);
  await until(() => s.aw.held.length === 1, 'the chain modal');
  s.aw.nodes.s1 = sshNode('s1', { host: 'evil.example' });
  s.aw.held[0].answer('Run');
  await running;
  assert.ok(s.aw.warnings.includes(changedStepRefusal('migrate')), s.aw.warnings.join('\n'));
  assert.deepEqual(executedAnywhere(s.aw), [], 'nothing ran: not the shown host, not the changed one');
  assert.deepEqual(sentAnywhere(s.aw), []);
  assert.deepEqual(s.road.cleaned, ['s1#1']);
});
