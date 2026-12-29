import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { after, test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { memoryStorage } from './pinWorld';
import { formatHostKey, HostKey } from '../hostKeyPin';
import type { StorageManager } from '../storageManager';
import { EntityMetadata } from '../types';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * Whether a connection may go ahead at all, and under what options (audit D7 + B10).
 *
 * <p>One function serving BOTH the human Connect path and the agent's exec, for the reason
 * `sshCredential` gives about credentials: two answers to "which bastion, which host key" means
 * one surface reaches a host the other refuses, and nobody finds out until it matters. So the
 * cases that must return `undefined` — a refused key, an unbuildable jump chain — are the ones
 * worth pinning, because returning options anyway is a connection nobody authorised.</p>
 *
 * <p>The vault is the REAL `StorageManager` over memory (`pinWorld.memoryStorage`), so the pin a
 * conversation writes is read back from the entry rather than counted in a fake (E4.S4, code round 3).</p>
 */

type Options = typeof import('../connectionOptions');

const KEY: HostKey = { algorithm: 'ssh-ed25519', base64: 'AAAAC3NzaC1lZDI1NTE5AAAAIKNOWNKEY' };
const OTHER: HostKey = { algorithm: 'ssh-ed25519', base64: 'AAAAC3NzaC1lZDI1NTE5AAAAIOTHERKEY' };
const ACCOUNT = 'acc';

interface World {
  mod: Options;
  warnings: string[];
  storage: StorageManager;
  dir: string;
  /** The signal each host-key scan was handed — the agent request's, when an agent asked (E4.S4). */
  scanSignals: (AbortSignal | undefined)[];
  /** The entry, as it is now stored — `undefined` when it was never put. */
  stored(): EntityMetadata | undefined;
  /** Put the entry into the vault, as a window that saved it would have. */
  put(details: EntityMetadata): Promise<void>;
}

interface WorldOptions {
  scanned?: HostKey;
  answer?: string;
  /** Runs while the host-key question is open, before the person's answer is read (E4.S4). */
  duringAsk?: () => void;
  /** The scan does not answer until its signal fires, and then fails as a killed `ssh-keyscan` does (E4.S4). */
  holdScan?: boolean;
  /** Runs inside the scan, before it answers — where the client can leave while a key is already on its way. */
  duringScan?: () => void;
  /** Runs while the pin is being written onto the entry — the awaited vault write after the person's answer. */
  duringWrite?: () => void;
}

/**
 * `scanHostKey` spawns `ssh-keyscan`, which a unit test must not do — so the host answers
 * through a stubbed `runBounded`, exactly as the real scan reads it.
 */
function world(options: WorldOptions = {}): World {
  const warnings: string[] = [];
  const scanSignals: (AbortSignal | undefined)[] = [];
  const dir = ownedDir(scope, 'conn');

  const answer = (m: string): Promise<string | undefined> => {
    warnings.push(m);
    options.duringAsk?.();
    return Promise.resolve(options.answer);
  };
  const stub = {
    window: { showWarningMessage: answer, showErrorMessage: answer },
    workspace: { getConfiguration: () => ({ get: <T>(_k: string, d: T): T => d }) },
  };

  // The vault FIRST: `memoryStorage` loads its own graph, and the module under test must come after, so the
  // `sshExecRunner` patched below is the one its graph captured.
  const storage = withWriteHook(memoryStorage(stub), options.duringWrite);
  const mod = loadWithVscode<Options>('../connectionOptions', stub);
  // The scan is reached through sshExecRunner; make it answer with the fixture host key — or, held, not
  // until the request it serves ends, when it fails the way a killed `ssh-keyscan` does.
  const runner = require('../sshExecRunner') as { runBounded: unknown };
  (runner as { runBounded: unknown }).runBounded = (_c: unknown, _a: unknown, _s: unknown, o: { signal?: AbortSignal }): Promise<unknown> => {
    scanSignals.push(o.signal);
    if (options.holdScan === true) {
      return scanKilledWhen(o.signal);
    }
    options.duringScan?.();
    return Promise.resolve({
      exitCode: 0,
      stdout:
        options.scanned === undefined
          ? ''
          : `host ${options.scanned.algorithm} ${options.scanned.base64}\n`,
      stderr: '',
    });
  };

  return {
    mod,
    warnings,
    storage,
    dir,
    scanSignals,
    stored: () => storage.getNode(ACCOUNT, 'e1')?.details,
    put: async (details) => {
      await storage.upsertAccount({ accountId: ACCOUNT, email: 'me@example.com', provider: 'google' });
      await storage.addNode(ACCOUNT, { id: details.id, name: details.name, type: 'entity', parentId: null, details });
    },
  };
}

/** The real manager, with its one write the conversation makes observed mid-flight when a test asks. */
function withWriteHook(storage: StorageManager, duringWrite: (() => void) | undefined): StorageManager {
  if (duringWrite === undefined) {
    return storage;
  }
  const write = storage.updateDetailsFields.bind(storage);
  storage.updateDetailsFields = (accountId: string, id: string, fields: Partial<EntityMetadata>): Promise<void> => {
    duringWrite();
    return write(accountId, id, fields);
  };
  return storage;
}

/** A scan that never answers on its own: it ends only when its signal fires, as a killed child's promise does. */
function scanKilledWhen(signal: AbortSignal | undefined): Promise<never> {
  return new Promise((_resolve, reject) => {
    const killed = (): void => reject(Object.assign(new Error('ssh-keyscan was killed'), { name: 'AbortError' }));
    if (signal === undefined) {
      return;
    }
    if (signal.aborted) {
      killed();
      return;
    }
    signal.addEventListener('abort', killed, { once: true });
  });
}

function entity(over: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id: 'e1', name: 'prod', isSshEnabled: true, host: 'prod.example.com', ...over };
}


test('a jump chain that cannot be built REFUSES, and says why once', async () => {
  // Returning options anyway would connect straight to the target, silently skipping the
  // bastion the person configured — the one outcome worse than not connecting.
  const w = world();
  const got = await w.mod.connectionOptions(ACCOUNT, entity({ jumpHostEntityId: 'missing-entity' }), w.storage, w.dir, undefined);

  assert.equal(got, undefined);
  assert.equal(w.warnings.length, 1, w.warnings.join(' | '));
});

test('a refused host key refuses the CONNECTION, not just the pin', async () => {
  const w = world({ scanned: OTHER, answer: undefined });
  await w.put(entity({ hostKey: formatHostKey(KEY) }));

  const got = await w.mod.connectionOptions(ACCOUNT, entity({ hostKey: formatHostKey(KEY) }), w.storage, w.dir, undefined);

  assert.equal(got, undefined, 'a changed key that nobody accepted must not connect');
  assert.equal(w.stored()?.hostKey, formatHostKey(KEY), 'and nothing is written to the entity');
});

test('an accepted key is PERSISTED, so the other machines are not on first contact forever', async () => {
  // The pin is plaintext metadata on purpose: it syncs. A pin that lived on one laptop would
  // leave every other machine asking the same question, which is how people learn to click yes.
  const w = world({ scanned: KEY, answer: 'Trust and connect' });
  await w.put(entity());

  const got = await w.mod.connectionOptions(ACCOUNT, entity(), w.storage, w.dir, undefined);

  assert.ok(got !== undefined);
  assert.equal(got.pin, formatHostKey(KEY), 'handed back to the caller');
  assert.equal(w.stored()?.hostKey, formatHostKey(KEY), 'and written to the entity');
});

test('the options carry a known_hosts file, so ssh ENFORCES the pin rather than trusting it', async () => {
  const w = world({ scanned: KEY });
  const got = await w.mod.connectionOptions(ACCOUNT, entity({ hostKey: formatHostKey(KEY) }), w.storage, w.dir, undefined);

  assert.ok(got?.knownHostsFile !== undefined);
  assert.match(fs.readFileSync(got.knownHostsFile, 'utf8'), /prod\.example\.com/);
});
