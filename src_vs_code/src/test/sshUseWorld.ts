import * as fs from 'node:fs';
import * as path from 'node:path';
import { after } from 'node:test';
import { callKeyName } from '../materializedKeys';
import { loadWithVscode } from './vscodeStub';
import { memoryStorage, seedEntry } from './pinWorld';
import { EntityMetadata } from '../types';
import type { UseActionContext } from '../useActions';
import type { SshUseDeps } from '../sshUseActions';
import type { StorageManager } from '../storageManager';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { recordingLog } from './liveColourStorage';

/**
 * The world of the tests of `sshUseActions`: the real action module over an in-memory storage, with its I/O boundaries (the credential, the
 * key writer, ssh, the window) stood in and recorded. `sshUseActions.test.ts` and `sshUseActionsStart.test.ts` both build on it.
 */

/** Every folder this world makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

export type Actions = typeof import('../sshUseActions');

/** What the run leaves behind, recorded by the stubs — built BEFORE the module loads, so the world needs no placeholder. */
export interface Log {
  /** Every key file this run materialised, in order. */
  materialised: string[];
  /** The argv, program and env `runSshExec` was called with. */
  runs: { argv: string[]; program?: string; env: NodeJS.ProcessEnv; timeoutMs: number; input?: string }[];
  notes: string[];
  warnings: string[];
  /** The information notices the person was shown. */
  infos: string[];
  /** Counters live in one object, so the stubs and the world share them by reference. */
  tally: { slotsHeld: number; connected: number };
  /** The options every `connectEntity` call was handed, in order: a session call carries `session` and `onSessionTerminal`. */
  connects: ConnectCall[];
}

/** What a stood-in `connectEntity` is handed that a session call adds (S4). */
export interface ConnectCall {
  session?: { session: string; mode: string; start?: unknown };
  onSessionTerminal?: (landed: { reused: boolean; label: string }) => void;
  startGate?: AbortSignal;
  keepFocus?: boolean;
}

export interface World extends Log {
  mod: Actions;
  /**
   * The REAL `StorageManager` over an in-memory memento and keychain, seeded with the entry — so the deps
   * handed to the actions are an `SshUseDeps` and not a cast (E4.S3's code round, finding 1). Narrowing
   * `SshUseDeps.storage` instead was measured and refused: the exec and terminal paths hand the manager to
   * the credential, PIN and rotation modules, each typed `StorageManager`.
   */
  storage: StorageManager;
  storageDir: string;
  /** What the agent manager would report, so a test can run with and without an agent. */
  agentSocket?: string;
}

export interface Parts {
  source: Record<string, unknown>;
  entity?: EntityMetadata;
  noSlot?: boolean;
  runFails?: boolean;
  /** The window refuses the connection — a remote one can, and the action must not claim success. */
  connectRefuses?: boolean;
  /** The credential read itself fails (a keychain that errors): `prepareAuth` throws instead of answering (X1). */
  credentialThrows?: boolean;
  /** The journal will not take a line: `deps.note` throws (X3). */
  noteThrows?: boolean;
  /** How the one ssh of the run ends; absent: exit 0 with `ok` on stdout. */
  ran?: { exitCode: number | null; stderr?: string; timedOut?: boolean };
  /** How the one ssh of the run ends when that depends on what it was sent on stdin (an image's random name is in the script). Read before `ran`. */
  answers?: (input: string) => { exitCode: number | null; stdout?: string; stderr?: string };
  /** What the window says about the session terminal it got, when a session call opens one: the stand-in reports it through `onSessionTerminal`. */
  landed?: { reused: boolean; label: string };
}

export const ENTITY = {
  id: 'e1',
  name: 'prod',
  kind: 'ssh',
  host: 'prod.corp.com',
  user: 'deploy',
  isSshEnabled: true,
} as unknown as EntityMetadata;

export async function world(parts: Parts): Promise<World> {
  const storageDir = ownedDir(scope, 'use');
  const log: Log = { materialised: [], runs: [], notes: [], warnings: [], infos: [], tally: { slotsHeld: 0, connected: 0 }, connects: [] };
  const stub = {
    window: {
      showWarningMessage: (m: string): Promise<undefined> => {
        log.warnings.push(m);
        return Promise.resolve(undefined);
      },
      showInformationMessage: (m: string): Promise<undefined> => {
        log.infos.push(m);
        return Promise.resolve(undefined);
      },
    },
  };
  const mod = loadWithVscode<Actions>('../sshUseActions', stub, mocks(parts, storageDir, log));
  // The entry is re-read on every call, never snapshotted at grant time — so a world whose entry is
  // `undefined` (deleted since the grant was minted) seeds nothing.
  const storage = memoryStorage(stub);
  const entity = 'entity' in parts ? parts.entity : ENTITY;
  if (entity !== undefined) {
    await seedEntry(storage, entity, {});
  }
  return { ...log, mod, storage, storageDir };
}

/** The I/O boundaries, substituted — each one records into `log` what it was asked to do. */
function mocks(parts: Parts, storageDir: string, log: Log): Record<string, unknown> {
  // A REAL file, so the `finally` cleanup is observed by asking the filesystem rather than by counting calls to a stub.
  const write = (dir: string, name: string, content: string): string => {
    const keyPath = path.join(dir, `${name}.key`);
    fs.writeFileSync(keyPath, content, { mode: 0o600 });
    log.materialised.push(keyPath);
    return keyPath;
  };
  return {
    './sshCredential': {
      resolveSshCredential: (): Promise<unknown> =>
        parts.credentialThrows === true ? Promise.reject(new Error('the keychain would not answer')) : Promise.resolve(parts.source),
    },
    './keyInstaller': {
      materializePrivateKey: write,
      materializeCallKey: (dir: string, content: string): string => write(dir, callKeyName(), content),
      writeAskpassScriptFile: (): string => path.join(storageDir, 'askpass.sh'),
    },
    './hostKeyTrust': { materializeKnownHosts: (): string | undefined => undefined },
    './sshExecRunner': {
      runSshExec: (
        argv: string[],
        o: { env: NodeJS.ProcessEnv; timeoutMs: number; program?: string; input?: string },
      ): Promise<unknown> => {
        log.runs.push({ argv, program: o.program, env: o.env, timeoutMs: o.timeoutMs, ...(o.input === undefined ? {} : { input: o.input }) });
        return parts.runFails === true
          ? Promise.reject(new Error('ssh is not installed'))
          : Promise.resolve({ exitCode: 0, stdout: 'ok\n', stderr: '', timedOut: false, ...endingOf(parts, o.input) });
      },
    },
    './sshConnect': {
      // It answers whether a terminal actually opened, so the action can stop reporting success
      // for a connection a remote window refused.
      connectEntity: (_accountId: string, _entity: unknown, options: ConnectCall): Promise<boolean> => {
        log.tally.connected += 1;
        log.connects.push(options);
        if (parts.connectRefuses !== true && parts.landed !== undefined) {
          options.onSessionTerminal?.(parts.landed);
        }
        return Promise.resolve(parts.connectRefuses !== true);
      },
    },
    './terminalManager': { describeSshTarget: (e: { host?: string }): string | undefined => e.host },
    './sshAskpass': {
      askpassEnv: (_s: string, password: string): Record<string, string> => ({
        SSH_ASKPASS_REQUIRE: 'force',
        CREDS_PASSWORD: password,
      }),
    },
  };
}

/** How this run of ssh ends: by what it was sent, when the world says so, else as `ran` says. */
const endingOf = (parts: Parts, input = ''): object | undefined => parts.answers?.(input) ?? parts.ran;

export function deps(w: World, parts: Parts): SshUseDeps {
  return {
    storage: w.storage,
    storageDir: w.storageDir,
    log: recordingLog().log, onMutated: () => undefined,
    signal: new AbortController().signal,
    acquireExecSlot: (): (() => void) | undefined => {
      if (parts.noSlot === true) {
        return undefined;
      }
      w.tally.slotsHeld += 1;
      return (): void => {
        w.tally.slotsHeld -= 1;
      };
    },
    note: (m: string): void => {
      if (parts.noteThrows === true) {
        throw new Error('the journal could not be written');
      }
      w.notes.push(m);
    },
    agentSocket: (): string | undefined => w.agentSocket,
  };
}

export const CTX: UseActionContext = { accountId: 'a1', entityId: 'e1', entityName: 'prod', signal: new AbortController().signal };
export const KEY_SOURCE = { kind: 'storedKey', keyEntityId: 'k1', content: 'PRIVATE KEY BODY' };
