import * as fs from 'node:fs';
import * as nodePath from 'node:path';
import { type AgentState, REPORT_FILE, agentWindowFolder, reportText } from './agentBoard';
import { type BoardFs, writeAtomic } from './bridgeBoard';
import { describeError } from './describeError';
import { HEARTBEAT_MS, type Holding, type WindowLock } from './windowLock';

/**
 * This window's half of the board of the SSH agents (`agentBoard.ts`, #468): it holds the lock of its folder and keeps `report.json` true.
 *
 * <p><b>The lock is beaten only when the report on disk is right.</b> A report that cannot be written stops the heartbeat too, so the other
 * windows say "stopped reporting" after {@link LOCK_TTL_MS}, and an old report never looks live for longer. Every beat builds the whole
 * report and compares it with the file, so a change that nobody announced, a deleted file and a replaced one are all repaired by one step.</p>
 */

/** How long after a change the report is written: a burst of changes is one write. */
const EARLY_MS = 250;

export interface PublisherPorts {
  readonly io: BoardFs;
  readonly storageDir: string;
  readonly pid: number;
  readonly lockOf: (folder: string) => WindowLock;
  /** What this window's agent holds now. It can end signing windows, and so ask for another run. */
  readonly state: () => AgentState;
  /** Told when what this window's agent holds changed since the last beat, whoever noticed it. */
  readonly onChange: () => void;
  readonly log: (line: string) => void;
}

export class AgentBoardPublisher {
  private readonly folder: string;
  private readonly lock: WindowLock;
  private readonly file: string;
  private held: Holding | undefined;
  private timer: ReturnType<typeof setInterval> | undefined;
  private early: ReturnType<typeof setTimeout> | undefined;
  private running: Promise<void> | undefined;
  /** A run was asked for while one was running. */
  private again = false;
  private closed = false;
  /** One episode of failed beats is one line in the log. */
  private failing = false;
  private last = '';

  constructor(private readonly ports: PublisherPorts) {
    this.folder = agentWindowFolder(ports.storageDir, ports.pid);
    this.lock = ports.lockOf(this.folder);
    this.file = nodePath.join(this.folder, REPORT_FILE);
  }

  /** At the first address of the agent; a window that never loaded a key never gets here, and writes nothing. */
  start(): void {
    if (this.timer !== undefined || this.closed) {
      return;
    }
    this.timer = setInterval(() => void this.run(), HEARTBEAT_MS);
    this.timer.unref?.();
    void this.run();
  }

  /** Something changed: a run soon, one for a burst. Nothing before the start and after the close. */
  request(): void {
    if (this.timer === undefined || this.closed) {
      return;
    }
    this.early ??= setTimeout(() => this.runEarly(), EARLY_MS).unref();
  }

  private runEarly(): void {
    this.early = undefined;
    void this.run();
  }

  /** One beat; never two at a time. Never rejects. */
  run(): Promise<void> {
    if (this.running !== undefined) {
      this.again = true;
      return this.running;
    }
    this.running = this.beats().finally(() => {
      this.running = undefined;
    });
    return this.running;
  }

  /**
   * The window closes: no beat starts, the one that runs ends first, and the release of the lock removes the folder. VS Code waits for
   * none of this, and a folder left behind would show a closed window as live for {@link LOCK_TTL_MS}: so the folder, which is this
   * process's own by its name, is removed at once, and the rest is for a beat that was running. Never rejects.
   */
  async close(): Promise<void> {
    this.closed = true;
    clearInterval(this.timer);
    clearTimeout(this.early);
    this.removeNow();
    await this.running;
    await this.letGo().catch(() => undefined); // what is left goes stale, and the next window that looks removes it
  }

  private removeNow(): void {
    if (this.timer === undefined) {
      return; // never started: there is nothing of this window on disk
    }
    try {
      fs.rmSync(this.folder, { recursive: true, force: true });
    } catch {
      // a file of a beat that is running is open: the release removes it
    }
  }

  private async letGo(): Promise<void> {
    const held = this.held;
    this.held = undefined;
    if (held !== undefined) {
      await this.lock.release(held);
    }
  }

  private async beats(): Promise<void> {
    do {
      this.again = false;
      await this.beat().then(() => this.worked(), (error: unknown) => this.failed(error));
    } while (this.again && !this.closed);
  }

  private worked(): void {
    this.failing = false;
  }

  private failed(error: unknown): void {
    if (!this.failing && !this.closed) {
      this.failing = true;
      this.ports.log(`the other VS Code windows cannot see this agent, its report could not be written: ${describeError(error)}`);
    }
  }

  private async beat(): Promise<void> {
    if (!this.closed && (await this.stillHeld())) {
      await this.reported(this.held as Holding);
      await this.beatLock();
      return;
    }
    await this.join();
  }

  /** `false` when the lock was lost or its folder is gone. One that cannot be read says nothing of whose it is: kept. */
  private async stillHeld(): Promise<boolean> {
    if (this.held !== undefined && !(await this.lock.holds(this.held).catch(() => true))) {
      this.held = undefined;
    }
    return this.held !== undefined;
  }

  private async beatLock(): Promise<void> {
    if (!this.closed && this.held !== undefined) {
      await this.lock.beat(this.held);
    }
  }

  /** The lock first: it makes the folder and gives the id. A first report that cannot be written gives it back. */
  private async join(): Promise<void> {
    if (this.closed) {
      return;
    }
    this.held = await this.lock.take();
    const held = this.held;
    if (held === undefined) {
      return;
    }
    try {
      await this.reported(held);
    } catch (error) {
      await this.letGo();
      throw error;
    }
  }

  /** The report on disk is what this window's agent holds: written when it differs, or cannot be read. */
  private async reported(held: Holding): Promise<void> {
    if (this.closed) {
      return;
    }
    const state = this.ports.state();
    this.tell(JSON.stringify(state));
    const text = reportText(held.id, state);
    const onDisk = await this.ports.io.readFile(this.file).catch(() => undefined);
    if (onDisk !== text && !this.closed) {
      await writeAtomic(this.ports.io, this.file, held.id, text);
    }
  }

  /** By the whole state and not by the report: this window shows every key, and the report can only count some. */
  private tell(state: string): void {
    if (state !== this.last) {
      this.last = state;
      this.ports.onChange();
    }
  }
}
