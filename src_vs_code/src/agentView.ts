import { type AgentKeyFacts, type AgentState, type AgentWindow, agentBoardFs, agentBoardSignature, readAgentBoard } from './agentBoard';
import { AgentBoardPublisher } from './agentBoardPublisher';
import type { ScopeWindows } from './allowWindows';
import { type BoardFs, PolledBoard } from './bridgeBoard';
import { readEndpoints } from './cliEndpoint';
import type { ServedKey } from './sshAgentKeys';
import { WindowLock, nodeLockFs } from './windowLock';

/**
 * The SSH agents of every VS Code window, as this window knows them (#468): its own from its own manager, never from the board, so that no
 * file decides what it shows of itself; the others from the board (`agentBoard.ts`). Pure of `vscode`.
 */

/** What the view asks of this window's agent: its public reads (`SshAgentManager`). */
export interface ServedAgent {
  readonly socketPath: string | undefined;
  loadedKeys(): readonly ServedKey[];
  windowsFor(accountId: string, entityId: string): ScopeWindows;
  promptsPaused(accountId: string, entityId: string): boolean;
}

export interface AgentViewPorts {
  readonly agent: ServedAgent;
  readonly storageDir: string;
  readonly pid: number;
  /** This window's label, as its signing prompt shows it. */
  readonly label: () => string;
  /** The section must be drawn again. */
  readonly repaint: () => void;
  readonly log: (line: string) => void;
  /** The real one unless a test hands in its clock and its processes. */
  readonly io?: BoardFs;
}

export class AgentView {
  readonly publisher: AgentBoardPublisher;
  readonly watch: PolledBoard<AgentWindow>;
  private readonly io: BoardFs;
  /** This window's agent has started once: from then on the window is listed until it closes, also with no key left. */
  private started = false;

  constructor(private readonly ports: AgentViewPorts) {
    const { storageDir, pid, repaint, log } = ports;
    const io = ports.io ?? agentBoardFs();
    const lockFs = { ...nodeLockFs(), now: () => io.now() };
    const lockOf = (folder: string): WindowLock => new WindowLock(folder, lockFs, undefined, pid);
    const source = { io, storageDir, pid, lockOf, announced: () => readEndpoints(storageDir) };
    this.io = io;
    this.watch = new PolledBoard(() => readAgentBoard(source), agentBoardSignature, repaint);
    this.publisher = new AgentBoardPublisher({ io, storageDir, pid, lockOf, log, state: () => this.own(), onChange: repaint });
  }

  /** The agent of this window came up or stopped. */
  addressChanged(address: string | undefined): void {
    if (address !== undefined) {
      this.started = true;
      this.publisher.start();
    }
    this.publisher.request();
    this.ports.repaint();
  }

  /** Every window whose agent has started, this one first. */
  windows(): readonly AgentWindow[] {
    const here: AgentWindow = { kind: 'live', pid: this.ports.pid, here: true, at: this.io.now(), ...this.own() };
    return [...(this.started ? [here] : []), ...this.watch.all()];
  }

  async close(): Promise<void> {
    this.watch.dispose();
    await this.publisher.close();
  }

  /** What this window's agent holds now, every key of it. */
  private own(): AgentState {
    const { agent, label } = this.ports;
    return { window: label(), socket: agent.socketPath, keys: agent.loadedKeys().map((key) => factsOf(agent, key)), more: 0 };
  }
}

/** Picked one by one: a key object also carries the entry's name and the public key, and the report must not. */
function factsOf(agent: ServedAgent, { accountId, entityId, fingerprint, forwardedAt }: ServedKey): AgentKeyFacts {
  const { all, login } = agent.windowsFor(accountId, entityId);
  return { accountId, entityId, fingerprint, all: endOf(all), login: endOf(login), paused: agent.promptsPaused(accountId, entityId), forwardedAt };
}

/**
 * Up to the whole second. The end is computed from two clocks at every read (`withEndOnBothClocks`) and trembles below the millisecond: a
 * report that carried that would be written anew at every beat.
 */
function endOf(window: { readonly until: number } | undefined): number | undefined {
  return window === undefined ? undefined : Math.ceil(window.until / 1000) * 1000;
}
