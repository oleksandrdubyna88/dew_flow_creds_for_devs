import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  VAULT_BRANCH,
  cloneArgv,
  cloneDirName,
  gitEnv,
  parseGitRemote,
  pushArgv,
} from '../gitRemote';

test('two accounts on one repository share one clone directory', () => {
  const a = cloneDirName(parseGitRemote('git@github.com:me/vault.git')!);
  const b = cloneDirName(parseGitRemote('git@github.com:me/vault.git')!);
  assert.equal(a, b);
  assert.notEqual(a, cloneDirName(parseGitRemote('git@github.com:me/other.git')!));
  assert.match(a, /^[a-z0-9-]+$/, 'legal directory name on every platform');
});

test('a token never reaches the environment of a git child', () => {
  // The environment of a child is readable by anything running as the same user — the exact
  // leak the SSH askpass path exists to avoid. A token goes over stdin to a helper instead.
  const env = gitEnv({ kind: 'token', token: 'ghp_supersecret' }, { PATH: '/usr/bin' });

  assert.equal(JSON.stringify(env).includes('ghp_supersecret'), false);
  assert.equal(env.GIT_TERMINAL_PROMPT, '0', 'a child must never block on a prompt nobody sees');
});

test('an ssh key is passed by path, with the agent and host-key prompts ruled out', () => {
  const env = gitEnv({ kind: 'ssh', keyPath: '/tmp/keys/1/deploy.key' }, {});

  assert.match(env.GIT_SSH_COMMAND ?? '', /-i "\/tmp\/keys\/1\/deploy\.key"/);
  assert.match(env.GIT_SSH_COMMAND ?? '', /IdentitiesOnly=yes/);
  assert.match(env.GIT_SSH_COMMAND ?? '', /StrictHostKeyChecking=accept-new/);
});

test('clone is shallow, single-branch, and passes the URL after --', () => {
  const argv = cloneArgv(parseGitRemote('git@github.com:me/vault.git')!, '/tmp/clone');

  assert.deepEqual(argv.slice(0, 6), ['clone', '--depth', '1', '--single-branch', '--branch', VAULT_BRANCH]);
  assert.equal(argv[argv.length - 3], '--', 'a URL beginning with - can never be read as an option');
  assert.equal(argv[argv.length - 1], '/tmp/clone');
});

test('a normal push is never a force push', () => {
  assert.deepEqual(pushArgv(), ['push', 'origin', VAULT_BRANCH]);
  // Retention rewrites history deliberately, and even then only with a lease.
  assert.ok(pushArgv(true).includes('--force-with-lease'));
  assert.equal(pushArgv(true).includes('--force'), false);
});
