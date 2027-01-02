import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityMetadata } from '../types';
import {
  buildBridgeArgv,
  remoteSocketPath,
  sweepCommand,
} from '../sshBridge';

/**
 * The `ssh -R` bridge that makes the broker reachable from a Remote-SSH host.
 *
 * <p>Every flag here has a failure behind it, and the ones about the socket are security
 * properties rather than tidiness: the forwarded socket is an opening into the broker on
 * somebody's laptop, and on a shared build host the file permissions are the only thing
 * standing between it and the other people logged in.</p>
 */

const HOST: EntityMetadata = {
  id: 'e1',
  name: 'build box',
  host: 'build.example.com',
  user: 'dev',
  isSshEnabled: true,
} as EntityMetadata;

const SAFE = (): boolean => true;

function argv(overrides: Partial<Parameters<typeof buildBridgeArgv>[1]> = {}): string[] {
  const built = buildBridgeArgv(
    HOST,
    { port: 51234, remote: { path: '/tmp/creds-dev-abc.sock' }, ...overrides },
    SAFE,
  );
  assert.ok(built !== undefined, 'expected an argv');
  return built;
}

test('the forward goes to the loopback PORT, not to a local socket', () => {
  // The obvious `-R remote.sock:local.sock` cannot work from Windows, where our local endpoint
  // is a named pipe and OpenSSH has no way to forward to one. Forwarding to the port is
  // accepted everywhere, so there is one form rather than two and a Windows path that would
  // be the untested half.
  const a = argv();

  const i = a.indexOf('-R');
  assert.notEqual(i, -1);
  assert.equal(a[i + 1], '/tmp/creds-dev-abc.sock:127.0.0.1:51234');
});

test('an unsafe target is refused rather than escaped', () => {
  assert.equal(
    buildBridgeArgv(HOST, { port: 51234, remote: { path: '/tmp/x.sock' } }, () => false),
    undefined,
  );
});

test('a user name that could escape the path is stripped, never interpolated raw', () => {
  const path = remoteSocketPath('../../etc/cron.d/evil', 'abc');

  assert.equal(path.includes('..'), false, path);
  assert.equal(path.includes('/etc/'), false, path);
  assert.match(path, /^\/tmp\/creds-[A-Za-z0-9._-]+-abc\.sock$/);
});

test('a crafted user name cannot escape into the shell command', () => {
  // The glob is interpolated into a command that runs on the remote host, so this is the one
  // thing between a name arriving from a synced vault and that shell.
  const cmd = sweepCommand('dev; rm -rf /; echo ');

  // The dash survives, and should: it is in the allowed set and cannot be read as a flag
  // inside a path. What must not survive is the separator and the space that would end the
  // glob and start a new command.
  assert.equal(cmd.includes('rm -rf /'), false, cmd);
  assert.equal(/creds-[^*]*[; ]/.test(cmd), false, 'no separator or space reached the glob');
  assert.match(cmd, /\/tmp\/creds-devrm-rfecho-\*\.sock/);
});

/* --- G2: the tunnel shares no connection (`PLAN_bridge_no_connection_sharing.md` §4.2, §7.2) --- */
//
// These say what is SENT, and where. What the two options do is asked of a real ssh (`noConnectionSharing.test.ts`) and of a
// real sshd (section 9 of the SSH agent itest).







