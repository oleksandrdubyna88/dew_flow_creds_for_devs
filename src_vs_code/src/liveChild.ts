import { type ChildProcess, spawn } from 'node:child_process';
import { Duplex } from 'node:stream';
import { KILL_GRACE_MS, killChild } from './childKill';
import { describeError } from './describeError';
import { spawnProgram } from './programLookup';
import { notStarted } from './requestLife';

/**
 * A child whose input and output are one connection: the `ssh -W` of a database tunnel and the `socat` that joins it to a container. Beside
 * `runBounded`, which keeps a child's output instead of passing it on.
 */

export interface LiveOptions {
  readonly env: NodeJS.ProcessEnv;
  readonly cwd?: string;
  /** Any of these ends the child; one that has already fired refuses the start (`launchGuards`). */
  readonly signal: readonly AbortSignal[];
  readonly startGate?: AbortSignal;
}

export interface ChildEnd {
  readonly exitCode: number | null;
  /** The last {@link STDERR_KEPT} characters: a long banner cannot push out the reason, which comes last. */
  readonly stderr: string;
}

export interface LiveChild {
  /** The child's output to read and its input to write. It never throws an `error` nobody listens for; destroying it ends the child. */
  readonly stream: Duplex;
  /** Resolves once the program runs; rejects when it could not be started. */
  readonly started: Promise<void>;
  /** Never rejects. */
  readonly ended: Promise<ChildEnd>;
  /** Ends the child and answers when it is gone. */
  stop(): Promise<ChildEnd>;
}

export const STDERR_KEPT = 8192;

/** How long after a kill the pipes may stay open: a grandchild (the `ssh` of a jump host, the container tool's helper) can hold them. */
const PIPES_GRACE_MS = KILL_GRACE_MS + 1_000;

type Piped = ChildProcess & { readonly stdin: NonNullable<ChildProcess['stdin']>; readonly stdout: NonNullable<ChildProcess['stdout']>; readonly stderr: NonNullable<ChildProcess['stderr']> };

/** The child's two pipes as one stream, with the back-pressure and the half-close of each side kept. */
class ChildStream extends Duplex {
  private outputOver = false;

  constructor(
    private readonly child: Piped,
    private readonly stop: () => void,
  ) {
    super({ allowHalfOpen: true });
    this.on('error', () => undefined);
    child.stdin.on('error', () => undefined);
    child.stdout.on('error', () => undefined);
    child.stdout.on('data', (chunk: Buffer) => this.passOn(chunk));
    child.stdout.on('end', () => this.endOutput());
  }

  private passOn(chunk: Buffer): void {
    if (!this.destroyed && !this.outputOver && !this.push(chunk)) {
      this.child.stdout.pause();
    }
  }

  /** The child gives nothing more. Asked again, it does nothing. */
  endOutput(): void {
    if (!this.outputOver) {
      this.outputOver = true;
      this.push(null);
    }
  }

  override _read(): void {
    this.child.stdout.resume();
  }

  // A write into a child that is gone is not an error of its own: the end of the stream says it.
  override _write(chunk: Buffer, _encoding: BufferEncoding, done: (error?: Error | null) => void): void {
    this.child.stdin.write(chunk, () => done());
  }

  override _final(done: (error?: Error | null) => void): void {
    this.child.stdin.end(() => done());
  }

  /** Destroyed by its user while either side was open: nobody can use the connection any more. */
  override _destroy(_error: Error | null, done: (error?: Error | null) => void): void {
    if (!this.readableEnded || !this.writableFinished) {
      this.stop();
    }
    this.child.stdout.resume(); // what is still in the pipe is let go: a paused pipe never closes
    done(null);
  }
}

function refuseStart(options: LiveOptions): void {
  if (options.startGate?.aborted === true || options.signal.some((signal) => signal.aborted)) {
    throw notStarted();
  }
}

function spawned(program: string, argv: readonly string[], options: LiveOptions): Piped {
  const found = spawnProgram(program, false, options.env);
  if ('missing' in found) {
    throw Object.assign(new Error(`spawn ${found.missing} ENOENT: it is not in a folder of PATH`), { code: 'ENOENT' });
  }
  return spawn(found.program, [...argv], { shell: false, env: options.env, cwd: options.cwd, windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] });
}

const runs = (child: Piped): Promise<void> =>
  new Promise((resolve, reject) => {
    child.once('spawn', resolve);
    child.once('error', reject);
  });

/** Resolves when the child is over: its pipes are closed, it could not start, or `abandoned` says its pipes are not waited for any more. */
function over(child: Piped, abandoned: Promise<void>): Promise<ChildEnd> {
  let stderr = '';
  child.stderr.on('error', () => undefined);
  child.stderr.on('data', (chunk: Buffer) => {
    stderr = (stderr + chunk.toString('utf8')).slice(-STDERR_KEPT);
  });
  return new Promise((resolve) => {
    const settle = (exitCode: number | null): void => resolve({ exitCode, stderr });
    child.once('close', settle);
    child.on('error', (error) => {
      if (child.pid === undefined) {
        stderr = describeError(error);
        settle(null);
      }
    });
    void abandoned.then(() => settle(child.exitCode));
  });
}

/** Starts `program`. Throws when a signal has already fired (`notStarted`) or the program is not on `PATH`. */
export function startLive(program: string, argv: readonly string[], options: LiveOptions): LiveChild {
  refuseStart(options);
  const child = spawned(program, argv, options);
  const started = runs(child);
  started.catch(() => undefined); // `ended` says it too, for a caller that does not ask here
  let pipesTimer: NodeJS.Timeout | undefined;
  let isOver = false;
  let abandon = (): void => undefined;
  const abandoned = new Promise<void>((resolve) => {
    abandon = resolve;
  });
  const kill = (): void => {
    if (!isOver && pipesTimer === undefined) {
      pipesTimer = setTimeout(abandon, PIPES_GRACE_MS);
      killChild(child, { tree: false });
      stream.destroy();
    }
  };
  const stream = new ChildStream(child, kill);
  options.signal.forEach((signal) => signal.addEventListener('abort', kill, { once: true }));
  const ended = over(child, abandoned).then((end) => {
    isOver = true;
    clearTimeout(pipesTimer);
    options.signal.forEach((signal) => signal.removeEventListener('abort', kill));
    [child.stdin, child.stdout, child.stderr].forEach((pipe) => pipe.destroy());
    stream.endOutput();
    stream.end();
    return end;
  });
  const stop = (): Promise<ChildEnd> => {
    kill();
    return ended;
  };
  return { stream, started, ended, stop };
}
