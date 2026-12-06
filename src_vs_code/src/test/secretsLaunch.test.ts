import assert from 'node:assert/strict';
import { testPin } from './pinnedArgv';
import { test } from 'node:test';
import { planRefs } from '../runPlan';
import {
  PreparedForSpawn,
  RemotePlan,
  secretsRemoteCommand,
  maskedOverSshBanner,
  planLaunch,
  secretsLaunch,
  secretsLocalOnly,
  secretsOverSshBanner,
  secretsRemoteLine,
  sshLinkOf,
} from '../remoteLaunch';
import { shortValuesCaveat } from '../outputMask';
import { buildSshExecArgv } from '../sshExecCommand';
import { noHostSentence } from '../sshCommand';
import { sshOptionArgv } from '../sshOptions';
import { NO_AGENT_TO_FORWARD } from '../sshProgram';
import { EntityMetadata, PortForward } from '../types';
import { NONCE } from './remoteShellHarness';
import { KNOWS } from './sshRoadWorld';
import { fakeRoad, sshNode } from './sshRoadWorld';

/**
 * E3.S1 of `PLAN_terminal_command_over_ssh.md` (rows K1-K8, K10): the PURE half of Run with Secrets over SSH. What the spawned
 * `ssh` is given (`secretsLaunch`), the line the remote shell runs (`secretsRemoteLine`), and the two banner texts. Nothing is
 * spawned here; `maskedTerminal.test.ts` runs the argv against a real child.
 */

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
const lookup = (id: string) => (id === 's1' ? S1 : undefined);

function planOf(entry: EntityMetadata = LINKED, node = S1): RemotePlan {
  const link = sshLinkOf(entry, (id) => (id === node.id ? node : undefined));
  const plan = planLaunch(entry, link, { stayOpen: false });
  assert.equal(plan.kind, 'remote', 'the fixture must plan a remote launch, or every test of this file runs on a refusal');
  return plan as RemotePlan;
}

/** The fake road's first ready: the real `ReadySsh` shape, as a spawn is given it. */
async function readyOf(ssh: EntityMetadata = S1.details as EntityMetadata, password = false) {
  const road = fakeRoad(() => (password ? { password: true } : {}), lookup);
  await road.prepare('a1', ssh);
  const ready = road.readies[0];
  assert.ok(ready !== undefined, 'the fake road answered ready');
  return ready;
}

/** The elements of `words` appear in `argv` one after the other, in that order. */
function containsRun(argv: readonly string[], words: readonly string[]): boolean {
  return argv.some((_, at) => words.every((word, i) => argv[at + i] === word));
}

function spawnArgv(plan: RemotePlan, prepared: PreparedForSpawn, ownAgent = false): readonly string[] {
  const launch = secretsLaunch(plan, prepared, ownAgent, NONCE, KNOWS);
  assert.equal(launch.kind, 'spawn', launch.kind === 'refused' ? launch.reason : '');
  return launch.kind === 'spawn' ? launch.argv : [];
}

const SECRETS = [{ value: 'x'.repeat(12), label: 'CREDS_REF_1' }];

test('the_argv_ends_with_the_remote_login_shell_reading_stdin_after_the_destination', async () => {
  const ready = await readyOf();
  const prepared: PreparedForSpawn = { ...ready, entity: { ...ready.entity, sshKeyPath: '/keys/s1.key' }, env: undefined };
  const plan = planOf();
  const launch = secretsLaunch(plan, prepared, false, NONCE, KNOWS);
  assert.equal(launch.kind, 'spawn');
  if (launch.kind !== 'spawn') {
    return;
  }
  assert.equal(launch.argv[0], '-T', 'ssh is asked for no remote pty, first and by name (T1; also with RequestTTY force in the person\'s config)');
  const expected = buildSshExecArgv(prepared.entity, '/keys/s1.key', secretsRemoteCommand(NONCE), 'key', { jump: prepared.jump, knownHostsFile: testPin(prepared.options.knownHostsFile), ownAgent: false, noTty: true });
  assert.ok(expected !== undefined, 'the entity passes the host check');
  assert.deepEqual(launch.argv, expected);
  assert.equal(launch.argv[launch.argv.length - 1], secretsRemoteCommand(NONCE));
  assert.deepEqual(launch.argv.slice(-3, -1), ['--', 'deploy@prod.example']);
  assert.ok(!launch.argv.includes('-t'), 'and no -t');
  assert.ok(containsRun(launch.argv, ['-o', 'ConnectTimeout=10']), 'the connect bound is SENT (hand check 3 observes its effect)');
  assert.ok(containsRun(launch.argv, ['-o', 'BatchMode=yes']), 'a key session answers no prompt from stdin');
  assert.equal(launch.target, 'deploy@prod.example');
});

test('a_password_session_uses_askpass_one_prompt_and_a_connect_timeout', async () => {
  const ready = await readyOf(S1.details as EntityMetadata, true);
  assert.ok(ready.env !== undefined, 'the fixture is a password session');
  const argv = spawnArgv(planOf(), ready);
  assert.equal(argv[0], '-T', 'the password branch asks for no pty either');
  assert.ok(argv.includes('NumberOfPasswordPrompts=1'));
  assert.ok(argv.includes('ConnectTimeout=10'));
  assert.ok(!argv.includes('BatchMode=yes'));
  for (const value of Object.values(ready.env ?? {})) {
    assert.ok(!argv.some((element) => element.includes(value)), `no argv element holds ${value}`);
  }
});

test('a_pinned_host_is_enforced', async () => {
  const ready = await readyOf();
  const pinned = spawnArgv(planOf(), { ...ready, options: { ...ready.options, knownHostsFile: '/keys/kh-s1' } });
  assert.ok(pinned.includes('StrictHostKeyChecking=yes'));
  assert.ok(pinned.includes('UserKnownHostsFile=/keys/kh-s1'));
  const unpinned = spawnArgv(planOf(), { ...ready, options: { ...ready.options, knownHostsFile: undefined } });
  assert.ok(unpinned.includes('StrictHostKeyChecking=accept-new'));
  assert.ok(!unpinned.includes('StrictHostKeyChecking=yes'));
});

test('the_jump_and_the_forwards_are_the_trust_lines', async () => {
  const forward: PortForward = { kind: 'local', bindPort: 8080, host: 'db.internal', hostPort: 5432 };
  const ssh = { ...(S1.details as EntityMetadata), agentForward: true, portForwards: [forward] };
  const ready = await readyOf(ssh);
  const prepared: PreparedForSpawn = { ...ready, jump: 'deploy@bastion', options: { ...ready.options, jump: 'deploy@bastion' } as PreparedForSpawn['options'] };
  const words = sshOptionArgv(ready.entity, 'deploy@bastion');
  assert.ok(words.length >= 4, `the fixture has a jump, -A and a forward: ${words.join(' ')}`);
  assert.ok(containsRun(spawnArgv(planOf(), prepared, true), words), `every word of the trust line's options, in order: ${words.join(' ')}`);
});

test('the_third_parameter_says_whether_the_agent_is_ours_and_reaches_the_builder', async () => {
  const ready = await readyOf({ ...(S1.details as EntityMetadata), agentForward: true });
  const without = spawnArgv(planOf(), ready, false);
  assert.ok(!without.includes('-A'), `no -A while our agent is not up: ${without.join(' ')}`);
  assert.ok(containsRun(without, ['-o', 'ForwardAgent=no']), 'and the person\'s own agent is not forwarded by a config either');
  const ours = spawnArgv(planOf(), ready, true);
  assert.ok(ours.includes('-A'), `our agent serves: -A: ${ours.join(' ')}`);
  assert.ok(!ours.includes('ForwardAgent=no'));
});

test('a_relay_prefix_or_a_client_program_is_refused_as_not_local', async () => {
  const ready = await readyOf();
  const expected = { kind: 'refused', reason: secretsLocalOnly('deploy') };
  assert.notEqual(expected.reason, '', 'the sentence exists');
  assert.deepEqual(secretsLaunch(planOf(), { ...ready, prefix: "env SSH_AUTH_SOCK='/run/x.sock' " }, false, NONCE, KNOWS), expected);
  assert.deepEqual(secretsLaunch(planOf(), { ...ready, options: { ...ready.options, program: '/mnt/c/Windows/System32/OpenSSH/ssh.exe' } as PreparedForSpawn['options'] }, false, NONCE, KNOWS), expected);
});

test('an_entity_with_no_safe_host_is_refused_with_the_no_host_sentence', async () => {
  const ready = await readyOf();
  const launch = secretsLaunch(planOf(), { ...ready, entity: { ...ready.entity, host: '-oProxyCommand=x' } }, false, NONCE, KNOWS);
  assert.deepEqual(launch, { kind: 'refused', reason: noHostSentence('prod box') });
});

test('the_remote_line_reads_each_reference_from_the_posix_environment', () => {
  const plan = planOf();
  const line = secretsRemoteLine(plan, planRefs([plan.line]));
  assert.equal(line, 'printenv "${CREDS_REF_1}"');
  assert.ok(!line.includes('creds://'));
});

test('the_banner_is_exact_and_names_the_target', () => {
  const exact =
    'Over SSH to deploy@prod.example:2222. The values go to the remote login shell on ssh\'s standard input, never on a command line, and are replaced with ' +
    '<CREDS_MASKED:NAME> in what it prints here. This run is not interactive: there is no terminal, and the command reads an empty input, so a command that asks ' +
    'a question usually stops. To answer questions, use Run in Terminal instead; the values are not injected there.';
  assert.equal(secretsOverSshBanner('deploy@prod.example:2222', SECRETS), exact);
  const short = [{ value: '123456', label: 'CREDS_REF_1' }];
  const banner = secretsOverSshBanner('deploy@prod.example', short);
  assert.ok(banner.includes(shortValuesCaveat(short)));
  assert.ok(banner.includes('CREDS_REF_1'));
});

test('the_launch_warning_is_a_banner_line_before_the_secrets_text', () => {
  const described = 'CREDS_REF_1 = password of me/alert';
  const target = 'deploy@prod.example';
  assert.equal(
    maskedOverSshBanner(described, NO_AGENT_TO_FORWARD, target, SECRETS),
    [described, `Note: ${NO_AGENT_TO_FORWARD}.`, secretsOverSshBanner(target, SECRETS)].join('\r\n'),
  );
  const plain = maskedOverSshBanner(described, undefined, target, SECRETS);
  assert.equal(plain, [described, secretsOverSshBanner(target, SECRETS)].join('\r\n'));
  assert.ok(!plain.includes('Note:'));
});

/* --- G1, E2.S2: the pin file that Connect's options wrote is checked before the argv is built (the plan's §3.10, §3.11; test 22) --- */

const pinnedAt = (ready: PreparedForSpawn, file: string | undefined): PreparedForSpawn => ({ ...ready, options: { ...ready.options, knownHostsFile: file } });
const sourcesOf = (argv: readonly string[]): string[] => argv.filter((word) => /^(VerifyHostKeyDNS|KnownHostsCommand|LogLevel)=/.test(word));

test('G1: a pinned session gets the six pairs for a client that knows the option, and no KnownHostsCommand word for an older one; an unpinned one gets none', async () => {
  const ready = await readyOf();
  const older = secretsLaunch(planOf(), pinnedAt(ready, '/keys/kh-s1'), false, NONCE, { kind: 'older', token: 'OpenSSH_8.4' });
  assert.deepEqual(sourcesOf(spawnArgv(planOf(), pinnedAt(ready, '/keys/kh-s1'))), ['VerifyHostKeyDNS=no', 'KnownHostsCommand=none', 'LogLevel=ERROR']);
  assert.deepEqual(sourcesOf(older.kind === 'spawn' ? older.argv : ['refused']), ['VerifyHostKeyDNS=no', 'LogLevel=ERROR']);
  assert.deepEqual(sourcesOf(spawnArgv(planOf(), pinnedAt(ready, undefined))), []);
});

test('G1: a pinned session whose ssh cannot be read, or was not asked, is refused with sentence F and gets no argv', async () => {
  const ready = await readyOf();
  const plan = planOf();
  const NAME = plan.sshName;
  assert.deepEqual(secretsLaunch(plan, pinnedAt(ready, '/keys/kh-s1'), false, NONCE, { kind: 'unreadable', exitCode: 255 }), { kind: 'refused', reason: `CredsForDevs could not read the version of the ssh program on this computer (exit code 255), so it did not start a connection that has to check the saved host key of "${NAME}". Nothing was sent to that host. The reason is the ssh program here, not the host. Check which ssh program is first on your PATH and that it prints its version when run with -V.` });
  assert.deepEqual(secretsLaunch(plan, pinnedAt(ready, '/keys/kh-s1'), false, NONCE, undefined), { kind: 'refused', reason: `CredsForDevs could not read the version of the ssh program on this computer (it did not start, or did not end in time), so it did not start a connection that has to check the saved host key of "${NAME}". Nothing was sent to that host. The reason is the ssh program here, not the host. Check which ssh program is first on your PATH and that it prints its version when run with -V.` });
});

test('G1: a pinned session whose pin file has a path that ssh would not read as one file is refused with sentence E, which echoes no path; the path is asked before the client', async () => {
  const ready = await readyOf();
  const plan = planOf();
  const NAME = plan.sshName;
  const launch = secretsLaunch(plan, pinnedAt(ready, '/keys/100%/kh-s1'), false, NONCE, { kind: 'unreadable', exitCode: 1 });
  assert.deepEqual(launch, { kind: 'refused', reason: `The saved host key of "${NAME}" cannot be handed to ssh, so nothing was sent to that host. The folder where this editor keeps the files of CredsForDevs has a path with a percent sign, and ssh does not read a file under such a path as the one file it is. This is about this computer, not about the host or the saved key. To go on, move the storage (user data) folder of the editor to a path without it, or point the editor at another user-data folder.` });
  assert.equal(launch.kind === 'refused' && launch.reason.includes('/keys'), false);
  const quoted = spawnArgv(plan, pinnedAt(ready, "/keys/it's here/kh-s1"));
  assert.ok(quoted.includes(`UserKnownHostsFile="/keys/it's here/kh-s1"`) && quoted.includes(`GlobalKnownHostsFile="/keys/it's here/kh-s1"`));
});

test('G1: an unpinned session is not asked: with no answer about the client it is spawned as before, with accept-new', async () => {
  const ready = await readyOf();
  const launch = secretsLaunch(planOf(), pinnedAt(ready, undefined), false, NONCE, undefined);
  assert.equal(launch.kind, 'spawn');
  assert.ok(launch.kind === 'spawn' && launch.argv.includes('StrictHostKeyChecking=accept-new'));
});
