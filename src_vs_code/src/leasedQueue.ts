import { AsyncLocalStorage } from 'node:async_hooks';
import { SerialQueue } from './serialQueue';
import { HEARTBEAT_MS, Holding, LOCK_TTL_MS, WindowLock } from './windowLock';

/**
 * `SerialQueue`, plus the other windows.
 *
 * <p>Same `run` shape on purpose. `storageManager.ts` sits at its size-ratchet baseline and may not
 * grow, so the five call sites that already say `this.writes.run(…)` are not touched at all — the
 * field changes type and nothing else does. That was a review finding on the plan and it is the
 * reason this file exists rather than a wrapper at each call.</p>
 *
 * <p><b>Without a lock it IS a `SerialQueue`</b>, which is what every test that builds a
 * `StorageManager` with two arguments gets, and what a build with no writable storage directory
 * falls back to. The degradation is the behaviour this extension had until now, not a failure.</p>
 */

/** What waiting looks like to a person. Returns the way to take the notice down again. */
export type WaitNotice = () => () => void;

export interface LeaseDeps {
  /** Shown while this window waits for another to finish. Never names a window id — see below. */
  readonly notice?: WaitNotice;
  readonly wait?: (ms: number) => Promise<void>;
  readonly every?: (ms: number, tick: () => void) => { stop: () => void };
  /** Told each time the lease was taken, before the work: what was read until then may be older than another window's last write (#582). */
  readonly taken?: () => void;
}

const POLL_MS = 250;

/**
 * Thrown by work that cannot go on before something arrives from another window (#582). The queue lets the lease go, waits for `ready`
 * outside it, and runs the work again from its start: nobody waits while holding the lease.
 */
export class RunAgain extends Error {
  constructor(readonly ready: () => Promise<void>) {
    super('Another window is still storing a value. Try again in a moment.');
    this.name = 'RunAgain';
  }
}

export class LeasedQueue {
  private readonly inner = new SerialQueue();

  /**
   * The queue a nested call's SIBLINGS share — present only inside this queue's own work.
   *
   * <p>Named for what it holds rather than for the question it answers, because a reviewer read
   * `inside` and expected a boolean. Its presence is the re-entrancy answer; its value is the level.</p>
   *
   * <p>Without it a nested `run` DEADLOCKS, and the shape is reachable: the inner call queues behind
   * the outer one (`SerialQueue` is `tail.then(work)`) while the outer one waits for the inner to
   * finish. Neither ever does. `createEntityWithSecrets` already runs inside the lease and the node
   * writes joined it, so this stopped being hypothetical.</p>
   *
   * <p><b>A boolean was tried first and is wrong</b>, which the control test in
   * `crossWindowWrites.test.ts` caught on the first run: while the holder is suspended at an
   * `await`, an UNRELATED caller can enter `run`, and a flag cannot tell that caller apart from a
   * nested one. It let an import run inside a removal — the exact interleaving this class exists to
   * prevent. `AsyncLocalStorage` answers the question actually being asked: is this call in the
   * async context of the work that holds the lease?</p>
   */
  private readonly siblings = new AsyncLocalStorage<Level>();

  constructor(
    private readonly lock: WindowLock | undefined,
    private readonly deps: LeaseDeps = {},
  ) {}

  /**
   * Run after everything this window has queued, and after every other window has let go.
   *
   * <p>Waits INDEFINITELY rather than on a timeout, which the review round settled: a bounded wait
   * abandons a command the person asked for while another window is still mutating the same data,
   * and that is a worse state than waiting. What makes it bearable is that the wait is visible.</p>
   *
   * <p>Called from INSIDE, it runs inline. Inline is the correct answer rather than the convenient
   * one: the caller is already the exclusive holder — of this queue and of the cross-window lock —
   * so waiting would be waiting for itself, and running now preserves exactly the exclusivity the
   * outer call took.</p>
   */
  async run<T>(work: () => Promise<T>): Promise<T> {
    const level = this.siblings.getStore();
    if (level?.open === true) {
      return level.queue.run(() => this.enter(work));
    }
    return this.untilReady(() => this.inner.run(() => this.enter(() => this.holding(work, true)))) as Promise<T>;
  }

  private async untilReady<T>(turn: () => Promise<T>): Promise<T> {
    for (;;) {
      try {
        return await turn();
      } catch (error) {
        if (!(error instanceof RunAgain)) {
          throw error;
        }
        await error.ready();
      }
    }
  }

  /** Whether the caller runs inside a turn of this lease: what it reads may be what it writes back. */
  inside(): boolean {
    return this.siblings.getStore()?.open === true;
  }

  /**
   * Run `work` with a FRESH queue for whatever it starts in turn.
   *
   * <p>The level matters. Nested work goes on its PARENT's queue, so siblings take their turns; and
   * it gets a new queue of its own, so a child awaiting a grandchild is never queued behind itself.
   * Both tests exist, and the first was red before this: `AsyncLocalStorage` is inherited by every
   * task the holder starts, so a naive "run inline" let two writes fired with `Promise.all` from
   * inside the lease execute at once — each reading before either wrote. That is the very defect the
   * lease was being extended to close, reintroduced one level down.</p>
   */
  private async enter<T>(work: () => Promise<T>): Promise<T> {
    const level: Level = { queue: new SerialQueue(), open: true };
    try {
      return await this.siblings.run(level, work);
    } finally {
      // Closed with the work, because `AsyncLocalStorage` outlives it: anything the holder
      // SCHEDULED keeps the store, so a `setTimeout(() => void run(...))` fired inside would still
      // see the context long after the lock was released, and write unserialized. A reviewer found
      // this and proposed holding the lease until such work finishes — which is worse, because a
      // forgotten timer would then hold the lock for ever against a design whose TTL exists so a
      // dead holder cannot. A spent context sends the late caller down the ordinary path instead.
      level.open = false;
    }
  }

  /**
   * Run it, or answer `skipped()` because another window holds the lock.
   *
   * <p>For the startup sweep and nothing else: another window holding the lock IS the other window
   * doing that work. Everything a person asked for waits — an operation that reports success having
   * done nothing is the failure the reproduction already named.</p>
   */
  runOrSkip<T>(work: () => Promise<T>, skipped: () => T): Promise<T> {
    return this.untilReady(() =>
      this.inner.run(async () => {
        const done = await this.enter(() => this.holding(work, false));
        return done === UNHELD ? skipped() : (done as T);
      }),
    );
  }

  /** Take the lock (or not), keep it alive while the work runs, and let it go on every path out. */
  private async holding<T>(work: () => Promise<T>, patient: boolean): Promise<T | typeof UNHELD> {
    if (this.lock === undefined) {
      return work();
    }
    const held = patient ? await this.await(this.lock) : await this.lock.take();
    return held === undefined ? UNHELD : this.during(this.lock, held, work);
  }

  private async during<T>(lock: WindowLock, held: Holding, work: () => Promise<T>): Promise<T> {
    const beat = this.beating(lock, held);
    this.deps.taken?.();
    try {
      return await work();
    } finally {
      beat.stop();
      await lock.release(held);
    }
  }

  /** Poll until it is ours, telling the person what we are waiting for while we do. */
  private async await(lock: WindowLock): Promise<Holding> {
    const first = await lock.take();
    if (first !== undefined) {
      return first;
    }
    const hide = this.deps.notice?.() ?? ((): void => undefined);
    try {
      return await this.poll(lock);
    } finally {
      hide();
    }
  }

  private async poll(lock: WindowLock): Promise<Holding> {
    const pause = this.deps.wait ?? ((ms: number) => new Promise<void>((go) => setTimeout(go, ms)));
    for (;;) {
      await pause(POLL_MS);
      const held = await lock.take();
      if (held !== undefined) {
        return held;
      }
    }
  }

  /**
   * The heartbeat, for as long as the work runs.
   *
   * <p>This is what makes the TTL a liveness signal rather than a deadline: an operation may take as
   * long as it takes, and a window that dies stops saying so within one interval.</p>
   */
  private beating(lock: WindowLock, held: Holding): { stop: () => void } {
    const start = this.deps.every ?? defaultEvery;
    return start(HEARTBEAT_MS, () => void lock.beat(held).catch(() => undefined));
  }
}

/** Answered by `holding` when the lock was not free and the caller asked not to wait. */
const UNHELD = Symbol('lock held by another window');

function defaultEvery(ms: number, tick: () => void): { stop: () => void } {
  const timer = setInterval(tick, ms);
  // Never hold the host open for a heartbeat; the work does that on its own account.
  timer.unref?.();
  return { stop: () => clearInterval(timer) };
}

/**
 * The sweep: skip while another window has the lock, and COME BACK.
 *
 * <p>Skipping is right — the other window is doing this work — and on its own it is a leak. The sweep
 * runs once, at startup: if the holder is then killed, the removal it had half-finished is left for
 * nobody, which is the state the sweep exists to clean up. So a skip schedules another attempt after
 * the lock's own TTL, by which time a dead holder's lock is breakable.</p>
 *
 * <p>Bounded, because an unbounded retry against a window that is simply busy for an hour is a timer
 * nobody asked for. After the attempts are spent the work stays undone and stays SAFE: the record it
 * reads is durable, and the next window to start will find it.</p>
 */
export function sweepWithRetry(
  queue: LeasedQueue,
  work: () => Promise<readonly string[]>,
  deps: { after?: (ms: number, run: () => void) => void; attempts?: number } = {},
): Promise<readonly string[]> {
  const later = deps.after ?? ((ms, run) => void setTimeout(run, ms).unref?.());
  const left = deps.attempts ?? 3;
  return queue.runOrSkip(work, () => {
    if (left > 0) {
      // Caught: a detached retry whose storage write fails would otherwise be an unhandled
      // rejection in the extension host, reported as a crash of something unrelated. The sweep
      // failing is not fatal — the record it reads is durable and the next window finds it.
      later(LOCK_TTL_MS, () => {
        void sweepWithRetry(queue, work, { ...deps, attempts: left - 1 }).catch(() => undefined);
      });
    }
    return [];
  });
}

/** One nesting level: the queue its children share, and whether that level is still running. */
interface Level {
  readonly queue: SerialQueue;
  open: boolean;
}
