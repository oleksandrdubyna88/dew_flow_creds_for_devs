import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { EntityMetadata } from '../types';
import type { SpawnLaunch, SshRoad, SshRoadDeps } from '../sshRoad';
import type { ReadySsh } from '../sshSession';
import { E3_INHERITED_DROP, NO_AGENT_TO_FORWARD } from '../sshProgram';
import { storage } from './sshConnectWorld';
import { loadWithVscode } from './vscodeStub';
import { fakePath } from './fakePaths';

/**
 * The road host of the SSH roads (E2.S1 of `PLAN_terminal_command_over_ssh.md`, `sshRoad.ts`): how a road prepares, how it
 * says a refusal, and how ONE terminal owns ONE session (E2-D4, lead amendment A1). The seam under it is
 * `sshSession.test.ts`'s; here `prepareSshSession` is a recorder.
 */

type Road = typeof import('../sshRoad');

const SSH = { id: 's1', name: 'prod box', isSshEnabled: true, host: 'prod.example' } as EntityMetadata;

interface Listeners {
  readonly list: ((closed: unknown) => void)[];
}

/** The `vscode` the owner sees: `onDidCloseTerminal` with a listener list a test can count and fire. */
function closeEvents(): { listeners: Listeners; vscode: Record<string, unknown>; fire(terminal: unknown): void } {
  const list: ((closed: unknown) => void)[] = [];
  const onDidCloseTerminal = (listener: (closed: unknown) => void): { dispose(): void } => {
    list.push(listener);
    return {
      dispose: () => {
        const at = list.indexOf(listener);
        if (at >= 0) {
          list.splice(at, 1);
        }
      },
    };
  };
  return { listeners: { list }, vscode: { window: { onDidCloseTerminal } }, fire: (terminal) => [...list].forEach((l) => l(terminal)) };
}

function loadRoad(vscode: Record<string, unknown>, mocks: Record<string, unknown> = {}): Road {
  return loadWithVscode<Road>('../sshRoad', vscode, { './sshSession': {}, './sshConnect': {}, './remoteConnectHost': {}, ...mocks });
}

/** The deps of a road over a fresh typed storage (these tests never read it): a typed partial, so a field added to `SshRoadDeps` is a compile error here and not a cast. */
function roadDeps(over: Partial<SshRoadDeps> = {}): SshRoadDeps {
  return { storage: storage(), storageDir: '/storage', ...over };
}

/** A ready whose `cleanup()` is counted. */
function counted(): { ready: ReadySsh; cleaned(): number } {
  let n = 0;
  return { ready: { cleanup: () => void (n += 1) } as unknown as ReadySsh, cleaned: () => n };
}

const terminal = (): { exitStatus: undefined } => ({ exitStatus: undefined });

// H3
test('owned_sessions_clean_what_is_not_handed_over_and_hand_over_the_rest', () => {
  const events = closeEvents();
  const { ownedSessions } = loadRoad(events.vscode);

  const unsent = counted();
  const first = ownedSessions();
  first.own(unsent.ready);
  first.cleanAll();
  assert.equal(unsent.cleaned(), 1, 'nothing was handed over: the owner cleans');
  first.cleanAll();
  assert.equal(unsent.cleaned(), 1, 'the list is empty after cleanAll: nothing is cleaned twice');

  const before = events.listeners.list.length;
  const handed = counted();
  const other = counted();
  const t = terminal();
  const owner = ownedSessions();
  owner.own(handed.ready);
  owner.own(other.ready);
  owner.handOver(handed.ready, t as never);
  owner.cleanAll();
  assert.equal(handed.cleaned(), 0, 'handed over: the terminal owns it now, and cleanAll leaves it');
  assert.equal(other.cleaned(), 1, 'not handed over: cleanAll cleans it');
  assert.equal(events.listeners.list.length, before + 1);
  events.fire(terminal());
  assert.equal(handed.cleaned(), 0, 'ANOTHER terminal closing does not clean it');
  events.fire(t);
  assert.equal(handed.cleaned(), 1, 'THAT terminal closing does');
  events.fire(t);
  assert.equal(handed.cleaned(), 1, 'fired again: still one');
  assert.equal(events.listeners.list.length, before, 'the listener is gone');
});

// ---- E3.S1: the spawn use of the road, the spawn launch and the hand-over to a run (H6-H10 of the E3 stories) ---------------


test('spawn_launch_says_whether_the_agent_is_ours', () => {
  const road = (socket: string | undefined): SshRoad => loadRoad(closeEvents().vscode).sshRoadOf(roadDeps({ agentSocket: () => socket }));
  const spawned = (ssh: EntityMetadata, socket: string | undefined): Extract<SpawnLaunch, { kind: 'spawn' }> => {
    const launch = road(socket).spawnLaunch(ssh, undefined);
    assert.equal(launch.kind, 'spawn', JSON.stringify(launch));
    return launch as Extract<SpawnLaunch, { kind: 'spawn' }>;
  };
  const forwarding = { ...SSH, agentForward: true } as EntityMetadata;

  const ours = spawned(forwarding, fakePath('agent.sock'));
  assert.equal(ours.ownAgent, true, 'the entry forwards and the extension agent is up');
  assert.equal(ours.env.SSH_AUTH_SOCK, fakePath('agent.sock'));

  const down = spawned(forwarding, undefined);
  assert.equal(down.ownAgent, false, 'the entry forwards and the agent is not up');
  assert.equal(down.warning, NO_AGENT_TO_FORWARD);
  assert.equal('SSH_AUTH_SOCK' in down.env, false);

  const quiet = spawned(SSH, fakePath('agent.sock'));
  assert.equal(quiet.ownAgent, false, 'an entry that does not forward: the agent is not ours to hand over');
  assert.equal(quiet.warning, undefined);

  for (const launch of [ours, down, quiet]) {
    assert.deepEqual(launch.withoutEnv, E3_INHERITED_DROP, 'every answer takes the host\'s socket and the CREDS_REF_ names out of the inheritance');
  }
});

/** A ready whose `cleanup()` counts EVERY call (the real one is idempotent: this one is not, so a double clean is visible). */
function everyCall(): { ready: ReadySsh; calls(): number } {
  let n = 0;
  return { ready: { cleanup: () => void (n += 1) } as unknown as ReadySsh, calls: () => n };
}

test('hand_over_to_run_leaves_the_list_only_after_the_run_exists_and_shares_one_end', () => {
  const { ownedSessions } = loadRoad(closeEvents().vscode);
  const r = everyCall();
  const owner = ownedSessions();
  owner.own(r.ready);
  let ended: (() => void) | undefined;
  owner.handOverToRun(r.ready, (e) => {
    ended = e;
  });
  owner.cleanAll();
  assert.equal(r.calls(), 0, 'the run owns it now');
  assert.ok(ended !== undefined);
  ended();
  ended();
  assert.equal(r.calls(), 1, 'the run\'s end is once-only');
});
