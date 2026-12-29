import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { type TestContext, test } from 'node:test';
import { ownedFile } from '../../scripts/lib/leftovers.cjs';
import { buildBridgeArgv } from '../sshBridge';
import { type SshExecAuth, buildSshExecArgv } from '../sshExecCommand';
import { EntityMetadata } from '../types';
import { withoutTheTwo } from './noSharingArgv';

/**
 * G2 (`PLAN_bridge_no_connection_sharing.md` §7.2 item 6 and §7.3): the extension's own `ssh` calls share no connection.
 *
 * <p><b>Part 1 asks the real client.</b> `sshExecCommand.test.ts` and `sshBridge.test.ts` show that the two options are in the
 * argv. That is what was SENT. Here the PATH's `ssh -G` resolves each argv under a config file that shares connections and
 * prints what is IN EFFECT. `-G` connects to nothing, so this runs wherever an `ssh` client is. It shows what one client
 * resolves; that a resolved `controlmaster false` really keeps a call out of a master is shown against a real `sshd`
 * (section 9 of `scripts/ssh-agent-itest.cjs`). On Windows it shows that Win32-OpenSSH takes the two words and resolves them
 * the same way, and nothing about sharing there.</p>
 *
 * <p><b>Part 2 is the list of places.</b> Every place that starts an `ssh` from an argv, and every place that builds one, by
 * file and function. A new place fails the list until somebody has looked at where its argv comes from.</p>
 */

/* --- part 1: the real client --- */

/** The control path of the config below. `ssh -G` never makes it. */
const CONTROL_PATH = '/nonexistent/creds-test/cm.sock';

/** What a laptop that shares connections has in its `~/.ssh/config`. */
const SHARING_CONFIG = `Host *\n  ControlMaster auto\n  ControlPath ${CONTROL_PATH}\n  ControlPersist yes\n`;

// The PATH lookup is on purpose: the PATH's ssh is the client the extension starts, and it is the thing asked here.
const ssh = (args: readonly string[]) => spawnSync('ssh', [...args], { encoding: 'utf8', timeout: 15_000 }); // NOSONAR: the PATH's ssh is the subject

const HAS_SSH = ssh(['-V']).error === undefined;

/** Locally a machine with no ssh skips, with the reason; where CI=true nothing skips, so a missing ssh fails. */
const NEEDS_SSH = { skip: HAS_SSH || process.env.CI === 'true' ? false : 'no ssh on the PATH' };

/** The lines `ssh -G` prints for `argv` under the sharing config. */
function resolved(t: TestContext, argv: readonly string[]): string[] {
  const config = ownedFile(t, 'nsh', 'ssh_config');
  fs.writeFileSync(config, SHARING_CONFIG);
  // A bridged argv carries its own `-F c.conf`: the sharing config stands in that file's place, so the two options are asked to win over it.
  const placed = argv.map((word, i) => (argv[i - 1] === '-F' ? config : word));
  const run = ssh(['-G', '-F', config, ...placed]);
  assert.equal(run.status, 0, `ssh -G did not resolve the argv: ${run.error ?? run.stderr}`);
  return run.stdout.split(/\r?\n/);
}

/** The lines that say whether, and where, this call would share. */
const sharing = (lines: readonly string[]): string => lines.filter((line) => /^control(master|path) /.test(line)).join(' | ');

/** A control path that is in effect: any `controlpath` line except `controlpath none` (OpenSSH 10.2 and 9.5 print no line at all). */
const controlPaths = (lines: readonly string[]): string[] => lines.filter((line) => line.startsWith('controlpath ') && line !== 'controlpath none');

const HOST: EntityMetadata = { id: 'e1', name: 'build box', host: 'build.example.com', user: 'dev', isSshEnabled: true };


function tunnelArgv(auth: SshExecAuth, extra: readonly string[] = []): string[] {
  const argv = buildBridgeArgv(HOST, { port: 51234, remote: { path: '/tmp/creds-dev-abc.sock' }, auth, extra }, () => true);
  assert.ok(argv !== undefined, 'expected an argv');
  return argv;
}

function runArgv(auth: SshExecAuth, bridged: boolean): string[] {
  // A bridged call (E1.6) names its per-call file; `resolved` puts the sharing config in that file's place.
  const argv = buildSshExecArgv(HOST, undefined, 'id', auth, bridged ? { bridged, configFile: 'c.conf' } : { bridged });
  assert.ok(argv !== undefined, 'expected an argv');
  return argv;
}

/** Every kind of argv the extension starts an `ssh` with. */
const PRODUCTION: readonly (readonly [string, string[]])[] = [
  ['the tunnel of a bridge, a key', tunnelArgv('key')],
  ['the tunnel of a bridge, a password', tunnelArgv('askpass')],
  ['a run off a bridge, a key', runArgv('key', false)],
  ['a run off a bridge, a password', runArgv('askpass', false)],
  ['a bridged run, a key', runArgv('key', true)],
  ['a bridged run, a password', runArgv('askpass', true)],
];

test('G2: under a config that shares connections, the real ssh resolves every argv of the extension to no sharing', NEEDS_SSH, (t) => {
  for (const [name, argv] of PRODUCTION) {
    const lines = resolved(t, argv);
    assert.ok(lines.includes('controlmaster false'), `${name}: this ssh would share a connection: ${sharing(lines)}`);
    assert.deepEqual(controlPaths(lines), [], `${name}: a control path is in effect`);
  }
});

test('the control: the same argvs without the two options DO share under this config, so the file can show the fault', NEEDS_SSH, (t) => {
  for (const [name, argv] of PRODUCTION) {
    const lines = resolved(t, withoutTheTwo(argv));
    assert.ok(lines.includes('controlmaster auto'), `${name}: ${sharing(lines)}`);
    assert.deepEqual(controlPaths(lines), [`controlpath ${CONTROL_PATH}`], name);
  }
});

/* --- part 2: the places --- */






