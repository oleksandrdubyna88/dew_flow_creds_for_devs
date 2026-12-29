import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityMetadata } from '../types';
import {
  buildBridgeArgv,
  remoteInstructions,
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

/**
 * The setup block is PASTED INTO A SHELL — so every line of it must be safe to execute.
 *
 * <p>Found by the live click this plan existed for. The button says "Copy the setup line" and
 * what landed on the clipboard was the export followed by three lines of prose and the token,
 * so pasting it — which is exactly what the button invites — ran the prose:</p>
 *
 * <pre>
 *   Then: command not found
 *   credential: command not found
 *   your: command not found
 *   Your: command not found
 * </pre>
 *
 * <p>The last of those is the one that matters: `Your token for that host: 61629.KkP…` reached
 * the remote's shell history as a failed command. That token is a bearer credential for the
 * broker, and this is a host the whole design deliberately does not trust with credentials.</p>
 *
 * <p>So the invariant is mechanical: every non-empty line is a comment or an assignment. Prose
 * belongs behind a `#`, where it is still readable and cannot run.</p>
 */

const TOKEN = '61629.KkPlPrVr-Tu7kLy54GORzmqTFm3Whwolm1rRQ7FngYc';


test('the token is never on a line a shell would run', () => {
  // It has to reach a human somehow; it must not reach the history as a failed command.
  const block = remoteInstructions({ path: '/tmp/creds-dev-abc.sock' }, TOKEN);

  const tokenLines = block.split('\n').filter((l) => l.includes(TOKEN));
  assert.ok(tokenLines.length > 0);
  for (const line of tokenLines) {
    assert.match(line.trim(), /^#/, `the token sits on an executable line: ${line}`);
  }
});

/* --- G2: the tunnel shares no connection (`PLAN_bridge_no_connection_sharing.md` §4.2, §7.2) --- */
//
// These say what is SENT, and where. What the two options do is asked of a real ssh (`noConnectionSharing.test.ts`) and of a
// real sshd (section 9 of the SSH agent itest).







