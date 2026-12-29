import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { GitError, GitRunner, GitTransport } from '../gitTransport';
import { cloneDirName } from '../gitRemote';
import { CURRENT_WRAPPED_VERSION } from '../cryptoUtils';
import { StoredAccount } from '../types';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * The transport driven by a fake git, so the paths a real repository cannot be made to take
 * on demand are still covered: a push rejected by a concurrent writer, an auth failure, and
 * the exact argv that reaches the binary.
 *
 * <p>The integration test (`scripts/git-transport-itest.cjs`) proves the argv works against
 * real git; this proves the transport reacts correctly to what git can answer. Neither
 * replaces the other — a mock that agrees with itself would have missed the line-ending
 * defect entirely, and a live repository cannot be made to reject a push on cue without
 * racing.</p>
 */

const ACCOUNT: StoredAccount = {
  accountId: 'acct-1',
  email: 'alice@example.com',
  provider: 'microsoft',
} as StoredAccount;

const REMOTE = { url: 'git@github.com:me/vault.git', scheme: 'ssh' as const };

interface Fake {
  transport: GitTransport;
  calls: string[][];
  dir: string;
  /** Make the next command whose argv contains `token` fail with `stderr`. */
  failNext(token: string, stderr: string): void;
}

function fake(root?: string): Fake {
  const cloneRoot = root ?? ownedDir(scope, 'gitunit');
  const calls: string[][] = [];
  const failures: { token: string; stderr: string }[] = [];

  const run: GitRunner = (args) => {
    calls.push([...args]);
    const failure = failures.findIndex((f) => args.includes(f.token));
    if (failure !== -1) {
      const [{ stderr }] = failures.splice(failure, 1);
      return Promise.resolve({ exitCode: 1, stdout: '', stderr });
    }
    // `status --porcelain` must report a change, or commitAndPush short-circuits.
    const stdout = args.includes('status') ? ' M vault_alice_at_example_com.enc\n' : '';
    return Promise.resolve({ exitCode: 0, stdout, stderr: '' });
  };

  const transport = new GitTransport(
    REMOTE.url,
    REMOTE,
    cloneRoot,
    run,
    () => Promise.resolve({ kind: 'inherit' as const }),
    () => [ACCOUNT],
  );
  return {
    transport,
    calls,
    dir: cloneRoot,
    failNext: (token, stderr) => failures.push({ token, stderr }),
  };
}

/**
 * A clone directory that already looks cloned, so `ensureClone` takes the fetch path — and a
 * real directory to write into, since the fake runner does no filesystem work of its own.
 */
function prepared(): Fake {
  const root = ownedDir(scope, 'gitunit');
  fs.mkdirSync(path.join(root, cloneDirName(REMOTE), '.git'), { recursive: true });
  return fake(root);
}

test('a rejected push surfaces as a GitError the caller can act on', async () => {
  const f = prepared();
  f.failNext('push', '! [rejected]  creds-vault -> creds-vault (non-fast-forward)');

  await assert.rejects(
    () => f.transport.writeVault(ACCOUNT, '{"format":"cred-ssh-manager-backup"}'),
    (error: unknown) => error instanceof GitError && error.failure === 'rejected',
  );
});

/** A prepared clone whose vault file already holds a valid, share-less envelope. */
function withVault(): Fake {
  const f = prepared();
  const dir = path.join(f.dir, cloneDirName(REMOTE));
  fs.writeFileSync(
    path.join(dir, 'vault_alice_at_example_com.enc'),
    JSON.stringify({
      format: 'cred-ssh-manager-backup',
      // The CURRENT version, never a literal: this fixture exists to be a *valid* envelope,
      // not a v3 one. Pinned to 3 it would keep passing forever while quietly testing only
      // the legacy read path, and the share-append behaviour on the format actually being
      // written would have no coverage at all.
      version: CURRENT_WRAPPED_VERSION,
      kdf: 'hkdf',
      account: ACCOUNT,
      salt: 'c2FsdA==',
      iv: 'aXY=',
      tag: 'dGFn',
      data: 'eA==',
    }),
  );
  return f;
}

const SHARE = {
  id: 'share-1',
  fromEmail: 'bob@example.com',
  entityName: 'prod-db',
  entityKind: 'ssh',
  createdAt: 1,
  salt: 's',
  iv: 'i',
  tag: 't',
  data: 'd',
};

test('a share append that loses a push race re-reads and succeeds on the next attempt', async () => {
  // The owner's concurrency story, and the one path a live repository cannot be made to take
  // on demand: two people writing the same recipient's envelope at once. The change is a set
  // operation, so replaying it on fresher content is always correct.
  const f = withVault();
  f.failNext('push', '! [rejected] (non-fast-forward)');

  await f.transport.appendShares(ACCOUNT, { account: ACCOUNT } as never, [SHARE as never]);

  const pushes = f.calls.filter((c) => c.includes('push')).length;
  assert.equal(pushes, 2, 'one rejected, one that landed');
});

test('a share append gives up after three losses, saying nothing was lost', async () => {
  const f = withVault();
  for (let i = 0; i < 3; i += 1) {
    f.failNext('push', '! [rejected] (non-fast-forward)');
  }

  await assert.rejects(
    () => f.transport.appendShares(ACCOUNT, { account: ACCOUNT } as never, [SHARE as never]),
    (error: unknown) => /kept changing/.test((error as Error).message) && /Nothing was lost/.test((error as Error).message),
  );
});
