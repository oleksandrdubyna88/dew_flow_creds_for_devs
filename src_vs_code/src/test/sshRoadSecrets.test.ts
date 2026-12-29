import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { isCommandTrusted } from '../commandTrust';
import { RemotePlan, planLaunch, secretsLaunch, secretsOverSshBanner, sshLinkOf, trustLineFor } from '../remoteLaunch';
import { E3_INHERITED_DROP, NO_AGENT_TO_FORWARD } from '../sshProgram';
import type { ReadySsh } from '../sshSession';
import type { EntityMetadata, TreeNode } from '../types';
import { ArrowOptions, ArrowWorld, MaskedRecord, arrowWorld, vaultOf } from './arrowWorld';
import { OUR_SOCKET } from './fakePaths';
import { FakeRoad, KNOWS, RoadScript, fakeRoad, recordDialogs, sshNode } from './sshRoadWorld';
import { hostOs, until } from './vpnWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/**
 * E3.S1 of `PLAN_terminal_command_over_ssh.md`: *Run with Secrets* on a linked Terminal entry runs the line on the chosen host, in
 * the order link, plan, prepare, trust, dependencies, resolve the values, spawn, from ONE snapshot, with ONE OWNER for the prepared
 * session and a once-only hand-over to the masked run. The seam is the fake road (`sshRoadWorld.ts`); the masked run is recorded
 * (`arrowWorld.ts`), and what it does with a real child is `maskedTerminal.test.ts`'s. Everything the road does with the answers
 * is the real code. One positive per file (testing.md): S7 is the happy run, and it fails when the fixture is wrong.
 */

const scope = cleanupScope();
after(() => scope.close());

const VALUE = 'correct-horse-battery-staple';
const LINKED: EntityMetadata = {
  id: 'e1',
  name: 'deploy',
  isSshEnabled: false,
  isTerminal: true,
  command: 'printenv',
  commandArgs: [{ value: 'creds://me/alert/password' }],
  sshEntityId: 's1',
};
const S1 = sshNode('s1');
const RUN_THIS = /Run this command/;


function planFor(entry: EntityMetadata, lookup: (id: string) => TreeNode | undefined): RemotePlan {
  const plan = planLaunch(entry, sshLinkOf(entry, lookup), { stayOpen: false });
  assert.equal(plan.kind, 'remote', `the plan of ${entry.name} is not remote: ${JSON.stringify(plan)}`);
  return plan as RemotePlan;
}

/** The plan over a vault that holds `S1`, before any road ran: the line the person approves. */
const PLAN = planFor(LINKED, (id) => (id === 's1' ? S1 : undefined));
const TRUST_LINE = trustLineFor(S1.details as EntityMetadata, undefined, PLAN.line);
/** The bare local line: every trusted fixture trusts it too, so a bypassed road would not stop at a local trust modal (parent §4.5 (5)). */
const BARE = PLAN.line;

/** A vault of one entity `alert` whose password is `VALUE`; each read pushes `resolve` to `events`. */
function recordingVault(events: string[]) {
  const vault = vaultOf(['alert'], () => ({ kind: 'value', value: VALUE }));
  const source = {
    ...vault.source,
    fieldReading: (...args: Parameters<typeof vault.source.fieldReading>) => {
      events.push('resolve');
      return vault.source.fieldReading(...args);
    },
  };
  return { source, calls: vault.calls };
}

interface Setup {
  aw: ArrowWorld;
  road: FakeRoad;
  events: string[];
  vault: { calls: string[] };
}

interface SetupOptions {
  script?: RoadScript;
  arrow?: ArrowOptions;
  trusted?: readonly (readonly [string, string])[];
  others?: TreeNode[];
  warning?: string;
  refused?: string;
  source?: unknown;
}

function withDefaults(o: SetupOptions): { trusted: readonly (readonly [string, string])[]; others: TreeNode[] } {
  return { trusted: o.trusted ?? [['e1', TRUST_LINE], ['e1', BARE]], others: o.others ?? [S1] };
}

/** The world: the entry is stored by the click, the SSH entry `s1` is in storage, and the trust line AND the bare line are trusted. */
function setup(o: SetupOptions = {}): Setup {
  const { trusted, others } = withDefaults(o);
  const events: string[] = [];
  const box: { aw?: ArrowWorld } = {};
  const lookup = (id: string): TreeNode | undefined => box.aw?.nodes[id] as TreeNode | undefined;
  const road = fakeRoad(o.script, lookup, events, o.warning, o.refused);
  const vault = recordingVault(events);
  const aw = arrowWorld({ others, sshRoad: road, events, ...o.arrow }, trusted, o.source ?? vault.source);
  box.aw = aw;
  recordDialogs(aw, events);
  return { aw, road, events, vault };
}

const only = <T>(list: readonly T[]): T => {
  assert.equal(list.length, 1, `expected one, got ${list.length}`);
  return list[0];
};

/** The one masked run, narrowed to its argv variant. */
function theRun(aw: ArrowWorld): MaskedRecord & { argv: readonly string[]; stdinText: string; cwd: string } {
  const run = only(aw.masked);
  assert.ok(run.argv !== undefined && run.stdinText !== undefined && run.cwd !== undefined, `not an argv run: ${JSON.stringify(run)}`);
  return run as MaskedRecord & { argv: readonly string[]; stdinText: string; cwd: string };
}

/** The nonce of a run, read from the remote command (the last word of its argv): the one that `secretsStdin` was given must be the same. */
function nonceOf(run: { readonly argv: readonly string[] }): string {
  const found = /"#creds-secrets-([0-9a-f]{32})"\*"#creds-secrets-end-([0-9a-f]{32})"/.exec(run.argv[run.argv.length - 1]);
  assert.ok(found !== null && found[1] === found[2], `no pair of markers in the remote command: ${run.argv[run.argv.length - 1]}`);
  return found[1];
}

const secretsOf = (r: ReadySsh): { value: string; label: string }[] => {
  assert.ok(r.kind === 'ready');
  return [{ value: VALUE, label: 'CREDS_REF_1' }];
};

const DEP: TreeNode = { id: 'dep', name: 'dep', type: 'entity', details: { id: 'dep', name: 'dep', isSshEnabled: false, isTerminal: true, command: 'echo dep', terminalOs: hostOs } };

test('no_child_and_no_value_before_the_trust_answer', async () => {
  const { aw, road, vault } = setup({ arrow: { holdDialogs: RUN_THIS }, trusted: [['e1', BARE]] });
  const running = aw.runWithSecrets(LINKED);
  await until(() => aw.held.length === 1, 'the trust modal');
  assert.deepEqual(aw.masked, []);
  assert.deepEqual(vault.calls, []);
  assert.equal(road.calls.length, 1, 'prepared, so the host-key question could come first');
  aw.held[0].answer('Run');
  await running;
  assert.equal(aw.masked.length, 1);
});

test('the_child_is_ssh_by_argv_with_no_value_in_argv_or_env', async () => {
  const { aw, road } = setup();
  await aw.runWithSecrets(LINKED);
  const r1 = only(road.readies);
  const run = theRun(aw);
  const spawn = only(road.launches);
  const launch = secretsLaunch(PLAN, r1, spawn.kind === 'spawn' && spawn.ownAgent, nonceOf(run), KNOWS);
  assert.equal(launch.kind, 'spawn');
  assert.deepEqual(run.argv, ['ssh', ...(launch.kind === 'spawn' ? launch.argv : [])]);
  assert.equal(run.commandLine, undefined);
  assert.ok(!run.argv.some((element) => element.includes(VALUE)), 'no value in argv');
  assert.ok(!Object.values(run.env).some((value) => value.includes(VALUE)), 'no value in the environment');
  assert.deepEqual(road.uses, ['spawn']);
  assert.equal(run.cwd, only(road.launches).kind === 'spawn' ? (road.launches[0] as { cwd: string }).cwd : undefined, 'the folder spawnLaunch gave');
  assert.equal(run.cwd, '/storage', 'never the workspace (B1)');
});

test('the_output_is_masked_and_the_banner_says_not_interactive', async () => {
  const { aw, road } = setup();
  await aw.runWithSecrets(LINKED);
  const r1 = only(road.readies);
  const run = theRun(aw);
  assert.deepEqual(run.secrets, secretsOf(r1));
  assert.ok(run.banner.endsWith(secretsOverSshBanner(r1.target as string, run.secrets)), run.banner);
  assert.ok(!run.banner.includes('Note:'), 'the fake road gives no warning');
  assert.ok(run.banner.startsWith('CREDS_REF_1 = password of me/alert'), run.banner);
});

test('trust_is_asked_on_the_trust_line_and_one_approval_covers_the_arrow', async () => {
  const asked = setup({ trusted: [['e1', BARE]] });
  await asked.aw.runWithSecrets(LINKED);
  const r1 = only(asked.road.readies);
  const line = trustLineFor(r1.entity, r1.jump, PLAN.line);
  assert.ok(only(asked.aw.warnings.filter((t) => RUN_THIS.test(t))).includes(line), 'the modal shows the trust line');
  assert.equal(isCommandTrusted(asked.aw.trust, 'e1', line), true, 'and the approval is recorded under it');

  const local = setup({ trusted: [['e1', BARE]], arrow: { modal: 'dismiss' } });
  await local.aw.runWithSecrets(LINKED);
  assert.equal(local.aw.warnings.filter((t) => RUN_THIS.test(t)).length, 1, 'a trusted LOCAL line does not skip the SSH question');
  assert.deepEqual(local.aw.masked, []);
});

test('a_linked_entry_runs_with_secrets_over_ssh', async () => {
  const { aw, road } = setup();
  await aw.runWithSecrets(LINKED);
  const run = only(aw.masked);
  assert.ok(run.onEnded !== undefined);
  assert.deepEqual(road.cleaned, [], 'the hand-over took the session off the owner\'s list once the run existed');
  assert.deepEqual(road.cleanupCalls, [], 'and the owner\'s finally did not touch it');
  run.onEnded?.();
  run.onEnded?.();
  assert.deepEqual(road.cleanupCalls, ['s1#1'], 'the run\'s end cleans it, once');
});

test('a_password_entry_puts_askpass_in_the_child_env_never_in_argv', async () => {
  const { aw, road } = setup({ script: () => ({ password: true }) });
  await aw.runWithSecrets(LINKED);
  const r1 = only(road.readies);
  const run = theRun(aw);
  assert.ok(r1.env !== undefined);
  for (const [name, value] of Object.entries(r1.env ?? {})) {
    assert.equal(run.env[name], value, `${name} reaches the child through the environment`);
  }
  assert.ok(run.argv.includes('NumberOfPasswordPrompts=1'));
  assert.ok(!run.argv.some((element) => element.includes((r1.env as Record<string, string>).CREDS_ASKPASS_PASSWORD)), 'the password is not in argv');
});

// ---- the agent socket and the child's environment (F3, F6 (3); parent D16, D17) -----------------------------------------------

const FORWARDING = sshNode('s1', { agentForward: true });

/** The world of a forwarding SSH entry: only the bare line is trusted, so the trust modal is asked, with the trust line that was approved. */
function forwardingWorld(o: SetupOptions = {}): Setup {
  return setup({ ...o, others: [FORWARDING], trusted: [['e1', BARE]] });
}

test('a_run_with_secrets_that_forwards_with_no_agent_up_sends_no_dash_a', async () => {
  const { aw, events } = forwardingWorld({ warning: NO_AGENT_TO_FORWARD });
  await aw.runWithSecrets(LINKED);
  const run = theRun(aw);
  assert.ok(!run.argv.includes('-A'), `no -A while the banner says that nothing is forwarded: ${run.argv.join(' ')}`);
  assert.ok(run.argv.some((word, i) => word === '-o' && run.argv[i + 1] === 'ForwardAgent=no'), 'and -o ForwardAgent=no');
  assert.ok(run.banner.includes(`Note: ${NO_AGENT_TO_FORWARD}.`), 'the banner says it');
  const trustLine = trustLineFor(FORWARDING.details as EntityMetadata, undefined, PLAN.line);
  assert.ok(trustLine.includes(' -A '), 'the fixture: the approval shows -A');
  assert.ok(events.some((e) => e.startsWith('dialog: ') && e.includes(trustLine)), 'the trust line that was asked still holds -A: the launch does less than was approved');
});

test('a_forwarding_entry_with_our_agent_up_sends_dash_a_and_our_socket', async () => {
  const { aw } = forwardingWorld();
  await aw.runWithSecrets(LINKED);
  const run = theRun(aw);
  assert.ok(run.argv.includes('-A'), `the positive control: our agent serves, so -A: ${run.argv.join(' ')}`);
  assert.ok(!run.argv.includes('ForwardAgent=no'));
  assert.equal(run.env.SSH_AUTH_SOCK, OUR_SOCKET, 'and its socket is what the run adds');
});

test('a_run_with_secrets_removes_the_hosts_socket_and_the_reference_names_on_every_session', async () => {
  const forwarding = (): { password?: true } => ({});
  for (const [script, world] of [[forwarding, setup], [(): { password?: true } => ({ password: true }), setup], [forwarding, forwardingWorld]] as const) {
    const { aw } = world({ script });
    await aw.runWithSecrets(LINKED);
    assert.deepEqual(theRun(aw).withoutEnv, E3_INHERITED_DROP, 'a key session, a password session and a forwarding entry alike');
  }
});

// ---- ONE OWNER ----------------------------------------------------------------------------------------------------------------

test('owner_a_declined_trust_spawns_nothing_and_cleans', async () => {
  const { aw, road, vault } = setup({ trusted: [['e1', BARE]], arrow: { modal: 'dismiss' } });
  await aw.runWithSecrets(LINKED);
  assert.deepEqual(aw.masked, []);
  assert.deepEqual(vault.calls, []);
  assert.deepEqual(road.cleaned, ['s1#1']);
});

test('owner_a_cancelled_dependency_spawns_nothing_and_cleans', async () => {
  const { aw, road, vault } = setup({ arrow: { others: [S1, DEP], holdDialogs: /^Before / } });
  const running = aw.runWithSecrets({ ...LINKED, dependsOn: ['dep'], runDependencies: true });
  await until(() => aw.held.length === 1, 'the chain modal');
  aw.held[0].answer(undefined);
  await running;
  assert.deepEqual(aw.masked, []);
  assert.deepEqual(vault.calls, []);
  assert.deepEqual(road.cleaned, ['s1#1']);
});

test('owner_a_thrown_error_cleans', async () => {
  const exploding = {
    accounts: (): never => {
      throw new Error('vault exploded');
    },
    entities: () => [],
    fieldReading: () => Promise.reject(new Error('vault exploded')),
  };
  const { aw, road } = setup({ source: exploding });
  await assert.rejects(aw.runWithSecrets(LINKED), /vault exploded/);
  assert.deepEqual(road.cleaned, ['s1#1']);
});

// ---- one snapshot -------------------------------------------------------------------------------------------------------------

test('snapshot_a_host_changed_during_the_trust_question_does_not_reach_the_child', async () => {
  const box: { aw?: ArrowWorld; readsAtPrepare?: number } = {};
  const { aw } = setup({
    arrow: { holdDialogs: RUN_THIS },
    trusted: [['e1', BARE]],
    script: (ssh) => {
      box.readsAtPrepare = box.aw?.reads(ssh.id);
      return {};
    },
  });
  box.aw = aw;
  const running = aw.runWithSecrets(LINKED);
  await until(() => aw.held.length === 1, 'the trust modal');
  aw.nodes.s1 = sshNode('s1', { host: 'evil.example' });
  aw.held[0].answer('Run');
  await running;
  const run = theRun(aw);
  assert.ok(run.argv.includes('deploy@prod.example'), run.argv.join(' '));
  assert.ok(!JSON.stringify(run).includes('evil'), 'nothing of the child names the changed host');
  assert.equal(aw.reads('s1'), box.readsAtPrepare, 'nothing read the SSH entry again after prepare returned');
});

test('g1_a_client_that_cannot_be_read_spawns_nothing_says_sentence_f_and_cleans_the_session', async () => {
  const { aw, road, vault } = setup({ trusted: [['e1', BARE]] });
  road.client = { kind: 'unreadable', exitCode: 1 };
  await aw.runWithSecrets(LINKED);
  assert.deepEqual(aw.warnings, ['CredsForDevs could not read the version of the ssh program on this computer (exit code 1), so it did not start a connection that has to check the saved host key of "' + PLAN.sshName + '". Nothing was sent to that host. The reason is the ssh program here, not the host. Check which ssh program is first on your PATH and that it prints its version when run with -V.']);
  assert.deepEqual(aw.masked, [], 'no masked run was made');
  assert.deepEqual(vault.calls, [], 'nobody was asked and no value was read');
  assert.deepEqual(road.cleanupCalls, ['s1#1'], 'the session, and with it the pin file that Connect\'s options wrote, is cleaned by its owner');
});
