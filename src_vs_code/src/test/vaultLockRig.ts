import { FakeServer, KEY_ID, agentEnv, agentStorage, keyEntity, realPrivateKey, storageDir, world } from './sshAgentWorld';
import { VaultKeysModule, secretStorage } from './vaultKeysWorld';

/**
 * One VS Code window, as far as a vault lock and the SSH agent go: a REAL `VaultKeys` and the manager `wireSshAgent`
 * builds, with one key loaded and the gate in hand. The rig of `vaultKeysLock.test.ts` (#197, E2.1), moved here so that
 * `sshAgentLockElsewhere.test.ts` (#270) builds TWO of them over one storage folder instead of a second rig.
 *
 * <p>Each call is a window of its own in every way that matters: `world()` evicts the module graph, so each rig has its
 * own copy of every module, its own `vscode`, its own dialogs, messages and log — as two extension hosts do. What two
 * windows of one profile SHARE is the storage folder, so `storageRoot` is the one thing a test hands to both.</p>
 *
 * <p>Not named `*.test.ts`, so the runner never treats it as a suite.</p>
 */

type Wiring = typeof import('../sshAgentWiring');

export interface LockRig {
  w: ReturnType<typeof world>;
  vaultKeys: InstanceType<VaultKeysModule['VaultKeys']>;
  agent: ReturnType<Wiring['wireSshAgent']>;
  context: { subscriptions: { dispose(): unknown }[] };
  gate: FakeServer;
  /** The tree, as `wireSshAgent` is handed it: counts the repaints and holds the row-text hook the wiring assigns. */
  provider: { refreshes: number; refresh(): void; signWindowLabel(accountId: string, nodeId: string): string; promptsPaused(accountId: string, nodeId: string): boolean };
  /** The storage folder this window was given — the folder every window of the profile shares. */
  storageRoot: string;
}

/** The holder of the window book, as far as the hook below needs it: the manager's private `windows`. */
interface Holder {
  covering(...args: unknown[]): unknown;
}

/**
 * Run `between` once, right AFTER this window's holder answered "covered" for a request: a lock made in `between` lands
 * behind the decision and before the signature. The seam is `covering` — the FIRST read of a request a window covers —
 * and not the port `lockedElsewhere`: the 2 s look timer and a row's repaint ask the port too, and a tick between
 * the hook and the request would spend a hook on "the next look" before the request came (CodeRabbit on #453; the
 * itest's race uses the same seam). `ran()` says whether a request was covered at all — the fixture of the test. A
 * renamed `windows` or `covering` is a TypeError here, never a hook that silently does nothing.
 */
export function afterTheCover(r: LockRig, between: () => void): { ran(): boolean } {
  const holder = (r.agent as unknown as { windows: Holder }).windows;
  const covering = holder.covering.bind(holder);
  let ran = false;
  holder.covering = (...args: unknown[]) => {
    const found = covering(...args);
    if (found !== undefined && !ran) {
      ran = true;
      between();
    }
    return found;
  };
  return { ran: () => ran };
}

/** A real `VaultKeys` and a real manager joined by `wireSshAgent`, with one key loaded and the gate in hand. */
export async function lockRig(
  options: Parameters<typeof world>[0],
  /** Subscribed to the lock BEFORE `wireSshAgent` subscribes the agent — the order a second subsystem could have. */
  subscribeFirst: (onDidLock: InstanceType<VaultKeysModule['VaultKeys']>['onDidLock']) => void = () => undefined,
  /** The storage folder; a second window of the same profile is handed the first one's. */
  storageRoot: string = storageDir(),
): Promise<LockRig> {
  const w = world({ ...options, also: ['../vaultKeys', '../sshAgentWiring', '../vaultLockWiring'] });
  const [keysModule, wiring, lockWiring] = w.modules as [VaultKeysModule, Wiring, typeof import('../vaultLockWiring')];
  const log = { info: (_source: string, line: string): void => void w.logs.push(line), warn: (_source: string, line: string): void => void w.logs.push(line) };
  const vaultKeys = new keysModule.VaultKeys(secretStorage(new Map()), lockWiring.lockPlace(storageRoot, log));
  vaultKeys.unlockWithNothingToCheck(); // a window starts locked (#464); the vaults of these tests are open
  subscribeFirst(vaultKeys.onDidLock);
  const context = { subscriptions: [] as { dispose(): unknown }[] };
  const provider = {
    refreshes: 0,
    refresh(): void {
      provider.refreshes += 1;
    },
    signWindowLabel: (_accountId: string, _nodeId: string): string => '',
    promptsPaused: (_accountId: string, _nodeId: string): boolean => false,
  };
  // The real `VaultKeys`, with its presence signal counted on the world: `wireSshAgent` hands the manager
  // `vaultKeys.noteUserActivity` as the moment a human answered. The lock state and the auto-lock rule are the real
  // ones too — they are what `connectAgentToSettings` reads (#197, E3.3).
  const wiredKeys = {
    onDidLock: vaultKeys.onDidLock,
    isLocked: () => vaultKeys.isLocked(),
    dueForAutoLock: (nowMs: number, idleMinutes: number) => vaultKeys.dueForAutoLock(nowMs, idleMinutes),
    noteUserActivity: () => {
      w.presence += 1;
      vaultKeys.noteUserActivity();
    },
  };
  const agent = wiring.wireSshAgent({
    context,
    storage: agentStorage({ keys: { [KEY_ID]: realPrivateKey() } }) as never,
    storageDir: storageRoot,
    envCollection: agentEnv(w) as never,
    vaultKeys: wiredKeys,
    provider,
    onAddress: () => undefined,
  });
  await agent.load('a1', keyEntity(KEY_ID, 'prod'));
  return { w, vaultKeys, agent, context, gate: w.server() as FakeServer, provider, storageRoot };
}
