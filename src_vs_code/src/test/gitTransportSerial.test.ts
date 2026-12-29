import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { GitRunner, GitTransport } from '../gitTransport';
import { cloneDirName } from '../gitRemote';
import { SerialQueue } from '../serialQueue';
import { StoredAccount } from '../types';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * Two callers, one working directory.
 *
 * <p>`TransportFactory` caches ONE transport per location, and twelve call sites reach it
 * independently — the sync cycle, Share with team, accept-share, Add/Remove Security Key,
 * the backup scheduler. Only the sync cycle guards against itself. Every read hard-resets
 * the working directory onto the remote, so a read that starts while a write sits between
 * `fs.writeFileSync` and `git commit` discards that write — and the write then finds a clean
 * `git status`, concludes there was nothing to commit, and reports success.</p>
 *
 * <p>The fake git below models the four commands that matter well enough for the loss to be
 * observable: `reset` restores the file from the remote, `add` snapshots whatever is in the
 * working tree, `status` compares, `commit`/`push` publish. So the assertion is what actually
 * reached the remote, not the order the arguments happened to arrive in.</p>
 */

const ACCOUNT: StoredAccount = {
  accountId: 'acct-1',
  email: 'alice@example.com',
  provider: 'microsoft',
} as StoredAccount;

const REMOTE = { url: 'git@github.com:me/vault.git', scheme: 'ssh' as const };
const VAULT_FILE = 'vault_alice_at_example_com.enc';
/** What the remote holds, and therefore what a hard reset restores. */
const REMOTE_CONTENT = '{"remote":true}';

interface Model {
  transport: GitTransport;
  /** Resolves once the transport has reached `token` and is waiting there. */
  reached(token: string): Promise<void>;
  release(): void;
  /** The content that actually made it to the remote. */
  pushed(): string | undefined;
}

function gitModel(): Model {
  const root = ownedDir(scope, 'gitserial');
  const dir = path.join(root, cloneDirName(REMOTE));
  fs.mkdirSync(path.join(dir, '.git'), { recursive: true });
  const file = path.join(dir, VAULT_FILE);
  fs.writeFileSync(file, REMOTE_CONTENT);

  let index: string | undefined;
  let committed = REMOTE_CONTENT;
  let pushed: string | undefined;

  let gate: string | undefined = 'add';
  let onReached: (() => void) | undefined;
  let released: (() => void) | undefined;
  const hold = new Promise<void>((resolve) => {
    released = resolve;
  });

  const read = (): string => {
    try {
      return fs.readFileSync(file, 'utf8');
    } catch {
      return '';
    }
  };

  /** The five commands that decide whether a write survives. Everything else is a no-op. */
  const commands: Record<string, () => string> = {
    reset: () => {
      fs.writeFileSync(file, committed); // reset --hard: the working tree is discarded
      return '';
    },
    add: () => {
      index = read();
      return '';
    },
    status: () => (index === committed ? '' : ' M ' + VAULT_FILE),
    commit: () => {
      committed = index ?? committed;
      return '';
    },
    push: () => {
      pushed = committed;
      return '';
    },
  };

  const apply = (args: readonly string[]): string => {
    const name = Object.keys(commands).find((command) => args.includes(command));
    return name === undefined ? '' : commands[name]();
  };

  const run: GitRunner = async (args) => {
    if (gate !== undefined && args.includes(gate)) {
      gate = undefined; // pause the FIRST arrival only
      onReached?.();
      await hold;
    }
    return { exitCode: 0, stdout: apply(args), stderr: '' };
  };

  const transport = new GitTransport(
    REMOTE.url,
    REMOTE,
    root,
    run,
    () => Promise.resolve({ kind: 'inherit' as const }),
    () => [ACCOUNT],
  );

  return {
    transport,
    reached: () => new Promise<void>((resolve) => {
      onReached = resolve;
    }),
    release: () => released?.(),
    pushed: () => pushed,
  };
}

/** Let anything already runnable run, without ordering assumptions about how many turns it needs. */
async function settle(): Promise<void> {
  for (let i = 0; i < 20; i += 1) {
    await new Promise((resolve) => setImmediate(resolve));
  }
}

test('a read starting mid-write cannot discard the write, silently or otherwise', async () => {
  const g = gitModel();
  const waiting = g.reached('add');

  const writing = g.transport.writeVault(ACCOUNT, '{"new":true}');
  await waiting; // the write has produced its file and is about to `git add`

  const reading = g.transport.readVault(ACCOUNT); // would fetch + reset --hard
  await settle();

  g.release();
  await Promise.all([writing, reading]);

  assert.equal(g.pushed(), '{"new":true}', 'the write reached the remote instead of being reset away');
});

test('a failed operation does not wedge the queue behind it', async () => {
  const queue = new SerialQueue();
  const failing = queue.run(() => Promise.reject(new Error('boom')));

  await assert.rejects(() => failing, /boom/);
  assert.equal(await queue.run(() => Promise.resolve('next')), 'next');
});
