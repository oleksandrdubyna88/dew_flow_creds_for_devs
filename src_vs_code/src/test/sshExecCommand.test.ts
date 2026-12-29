import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  type SshExecOptions,
  buildSshExecArgv,
} from '../sshExecCommand';
import { EntityMetadata } from '../types';
import { KEY_FILE } from './fakePaths';

const entity = (over: Partial<EntityMetadata> = {}): EntityMetadata => ({
  id: 'e1',
  name: 'prod',
  host: 'example.com',
  user: 'deploy',
  isSshEnabled: true,
  ...over,
});

test('the destination is preceded by -- so a dashed host cannot become an ssh option', () => {
  // Proven, not assumed: with the host as a bare positional, OpenSSH 10.3 ran
  // `-oProxyCommand=…` as a local command and it wrote its marker file.
  const argv = buildSshExecArgv(entity(), undefined, 'uname -a', 'askpass') ?? [];
  const dashDash = argv.indexOf('--');

  assert.notEqual(dashDash, -1, 'no -- means ssh parses the destination as options');
  assert.equal(argv[dashDash + 1], 'deploy@example.com');
  assert.equal(argv[dashDash + 2], 'uname -a');
});

test('a host that reads as an option is refused outright, whatever -- would do', () => {
  // Belt and braces: -- is honoured by current OpenSSH, but the entity carrying
  // such a host arrived from sync or a share and has no legitimate use.
  assert.equal(buildSshExecArgv(entity({ host: '-oProxyCommand=sh -c id' }), undefined, 'true', 'askpass'), undefined);
  assert.equal(buildSshExecArgv(entity({ host: 'a.com; id' }), undefined, 'true', 'askpass'), undefined);
  assert.equal(buildSshExecArgv(entity({ user: 'root; id' }), undefined, 'true', 'askpass'), undefined);
});

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 3, C.1-C.2 (F1, F2) — a bridged call is ONE fresh connection that forwards nothing
 * ------------------------------------------------------------------------------------------------------------- */

const argvWith = (e: EntityMetadata, options: SshExecOptions, auth: 'key' | 'askpass' = 'key', keyPath?: string): string[] => {
  const argv = buildSshExecArgv(e, keyPath, 'id', auth, options);
  assert.notEqual(argv, undefined);
  return argv as string[];
};

/** The six options of a bridged call, spelled out once more here on purpose: the constant is pinned to this, not to itself. */
const SIX = ['-o', 'ForwardAgent=no', '-o', 'ControlPath=none', '-o', 'ControlMaster=no', '-o', 'ClearAllForwardings=yes', '-o', 'ForwardX11=no', '-o', 'Tunnel=no'];

/** Where the six options stand together, in order, or -1. */
const sixAt = (argv: readonly string[]): number => argv.findIndex((_, i) => SIX.every((arg, k) => argv[i + k] === arg));

const everything = entity({
  agentForward: true,
  portForwards: [
    { kind: 'local', bindPort: 8080, host: 'db', hostPort: 5432 },
    { kind: 'remote', bindPort: 9000, host: 'intranet.example', hostPort: 443 },
  ],
});

test('F1: a bridged argv keeps the jump, forwards nothing, then the six options, then the key and the destination', () => {
  const argv = argvWith(everything, { jump: 'hop@jump.example.com', bridged: true, configFile: 'c.conf' }, 'key', KEY_FILE);
  const joined = argv.join(' ');
  for (const forbidden of ['-A', '-L', '-R', '-D']) {
    assert.ok(!argv.includes(forbidden), `${forbidden} is not sent on a bridge: ${joined}`);
  }
  assert.ok(!argv.some((arg) => arg.startsWith('8080') || arg.includes('intranet.example')), `no forward leaks in another spelling: ${joined}`);
  const at = sixAt(argv);
  assert.notEqual(at, -1, `the six options stand together, in order: ${joined}`);
  assert.ok(argv.indexOf('-J') !== -1 && argv.indexOf('-J') < at, 'the jump the composer made comes first');
  assert.equal(argv[argv.indexOf('-J') + 1], 'hop@jump.example.com', 'and stays: -J is not a forwarding');
  assert.ok(at + SIX.length <= argv.indexOf('-i'), 'then the key');
  assert.ok(argv.indexOf('-i') < argv.indexOf('--'), 'and the destination last');
});

test('a_forwarding_entry_with_no_agent_of_ours_gets_no_dash_a_and_forward_agent_no', () => {
  const pairs = (argv: readonly string[]): number => argv.filter((arg, i) => arg === '-o' && argv[i + 1] === 'ForwardAgent=no').length;
  const forwardsOne = entity({ agentForward: true, portForwards: [{ kind: 'local', bindPort: 8080, host: 'db', hostPort: 5432 }] });

  const none = argvWith(forwardsOne, { ownAgent: false });
  assert.ok(!none.includes('-A'), `no -A while our agent is not up: ${none.join(' ')}`);
  assert.equal(pairs(none), 1, `the pair -o ForwardAgent=no stands once: ${none.join(' ')}`);
  assert.deepEqual(none.slice(none.indexOf('-L'), none.indexOf('-L') + 2), ['-L', '8080:db:5432'], 'the forward is still there');

  const ours = argvWith(forwardsOne, { ownAgent: true });
  assert.ok(ours.includes('-A'), `our agent serves: -A: ${ours.join(' ')}`);
  assert.equal(pairs(ours), 0, 'and no ForwardAgent=no');

  const today = argvWith(forwardsOne, {});
  assert.ok(today.includes('-A'), 'no ownAgent: today\'s argv');
  assert.equal(pairs(today), 0);

  const quiet = argvWith(entity(), { ownAgent: false });
  assert.ok(!quiet.includes('-A') && pairs(quiet) === 0 && !quiet.includes('ForwardAgent=no'), `an entry that does not forward gets neither word: ${quiet.join(' ')}`);

  const bridged = argvWith(everything, { bridged: true, configFile: 'c.conf', ownAgent: false });
  assert.equal(sixAt(bridged) !== -1 && pairs(bridged) === 1, true, `a bridged call keeps its six options, and no second pair: ${bridged.join(' ')}`);
  assert.deepEqual(bridged, argvWith(everything, { bridged: true, configFile: 'c.conf' }), 'ownAgent changes nothing on a bridge');
});

/* ---------------------------------------------------------------------------------------------------------------
 * E1.6 B6 (A1-A9) — what a bridged argv says: the file, the pin in the file, the password words, the Host word, and the rules a value must pass
 * ------------------------------------------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------------------------------------------
 * G2 (`PLAN_bridge_no_connection_sharing.md` §4.3, §7.2) — every run shares no connection. These say what is SENT; what the
 * two options do is asked of a real ssh (`noConnectionSharing.test.ts`) and of a real sshd (section 9 of the SSH agent itest).
 * ------------------------------------------------------------------------------------------------------------- */








