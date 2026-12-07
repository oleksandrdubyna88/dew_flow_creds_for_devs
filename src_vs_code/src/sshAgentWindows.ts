import { unrefTimer } from './withTimeout';
import {
  AllowWindows,
  KeyRef,
  NO_WINDOWS,
  OpenWindow,
  ScopeWindows,
  WindowScope,
  coveringWindow,
  endAllWindows,
  nextExpiry,
  windowsFor as windowsInBook,
  withoutExpired,
} from './allowWindows';
import type { LockLook } from './lockSignal';

/**
 * How long the expiry timer may sleep (#197, E2.2). The row repaints when a window ends; a timer armed for the
 * full ten minutes would sleep through a wall clock that jumped (a laptop waking), so it looks every five at most.
 */
const EXPIRY_LOOK_MS = 5 * 60_000;

/**
 * How often a holder with a window open looks for a lock made in another VS Code window when nobody reads the book
 * (#270, Q8). It is for the row, the log and the notice only: no signature waits for it — every read of the book looks
 * first, and the decision follows the look with nothing of this window in between.
 */
export const LOCK_LOOK_MS = 2_000;

/**
 * The holder's view of the other VS Code windows of the profile (#270): was the vault locked in one of them, and whom
 * to tell when that ended the windows here. The manager hands it in; `lockSignal.ts` is what answers in production.
 */
export interface LockedElsewhere {
  /** Asked before EVERY read of the book, synchronously. */
  look(): LockLook;
  /** Told after the book was replaced because of what a look found: what it found, and how many keys had a live window. */
  ended(look: LockLook, keys: number): void;
}

/** A holder nobody wired: no other window is heard. Production always wires one (`wireSshAgent`). */
const NOT_WIRED: LockedElsewhere = { look: () => 'no', ended: () => undefined };

/**
 * The gate's yes to ONE signing request (#270): made when the request arrives (`SigningWindows.arriving`), returned by
 * the gate, handed back by the server at the last check. It says nothing by itself — what it stands for is kept by
 * the holder that made it — so there is nothing in it to copy or forge.
 */
export class Approval {
  readonly of = 'one signing request';
}

/** Both of the window book's clocks at one instant: the wall clock and the monotonic one. */
export interface Moment {
  readonly wall: number;
  readonly mono: number;
}

/**
 * The window book's second clock. `performance.now()` is libuv's `uv_hrtime`, which on Windows is
 * `QueryPerformanceCounter` — documented as counting through standby and hibernation (Microsoft Learn,
 * "Acquiring high-resolution time stamps"). Where a platform's counter pauses in sleep the wall clock still
 * ends the window: both must permit.
 */
export function monotonicSource(source: (() => number) | undefined): () => number {
  return source ?? (() => performance.now());
}

/**
 * The holder of the SSH agent's open "allow without asking" windows (#197, E3.1): the book, the two clocks it is asked
 * with, and the timer that repaints the row when the nearest window ends. `allowWindows.ts` holds the RULES; this is
 * the one place the book is replaced. No `vscode` here — the manager hands in what to do when the book changes.
 */
export class SigningWindows {
  /**
   * The open "allow without asking" windows — `allowWindows.ts` holds the rules. In memory only, by design.
   * Replaced, never mutated: the book is an immutable value.
   */
  private book: AllowWindows = NO_WINDOWS;
  /** The timer that repaints the row when the nearest window ends; re-armed by every change of the book. */
  private expiry: ReturnType<typeof setTimeout> | undefined;
  /** The timer that looks for a lock made elsewhere while a window is open and nobody reads the book (#270). */
  private watching: ReturnType<typeof setTimeout> | undefined;
  /**
   * Every approval this holder made (`arriving`), with the lock epoch its request was covered in (#270) — `undefined`
   * while no window covered it. A request a window allowed is held to that epoch until its signature is made
   * (`uncrossed`). Weak: a request that was answered or dropped leaves nothing behind.
   */
  private readonly coveredIn = new WeakMap<object, number | undefined>();

  constructor(
    /** What time it is — the manager's own clock, so a test about the prompt's time can stop it. */
    private readonly clock: () => Date,
    /** The window book's second clock (see `monotonicSource` in the manager). */
    private readonly monotonic: () => number,
    /** Told whenever the book changes, so the key's row can repaint. */
    private readonly changed: () => void,
    /** The other VS Code windows of the profile (#270). */
    private readonly elsewhere: LockedElsewhere = NOT_WIRED,
  ) {}

  /** The book as it is now — an immutable value, never to be mutated. Read AFTER a look at the other windows. */
  get current(): AllowWindows {
    return this.looked();
  }

  /**
   * THE read of the book for anything that decides (#270): first, was the vault locked in another VS Code window?
   * The read follows the look with nothing of this window in between, so no decision is made on a book that a lock
   * published BEFORE the look began had ended (a lock published once the look has begun is found by the next one) —
   * and because the manager reaches the book only through this holder, every decision is covered by construction:
   * the cover at arrival and after a wait, a prompt's ticket, the grant, the row. `sshAgentWindows.test.ts` (K5)
   * scans this class for any other read.
   */
  private looked(): AllowWindows {
    const look = this.elsewhere.look();
    if (look !== 'no') {
      this.endedElsewhere(look);
    }
    return this.book;
  }

  /**
   * A look found something. `locked`: exactly what a lock in this window does — every window ends and the epoch moves,
   * also with nothing open, because a prompt on screen must be fenced. `unreadable` (#270, Q5): nothing is known, so no
   * window is kept — FAIL CLOSED; but with nothing open nothing is replaced, or a repaint would start another repaint.
   */
  private endedElsewhere(look: LockLook): void {
    const open = this.book.open.size > 0;
    if (open || look === 'locked') {
      const keys = open ? this.keysWithWindows(this.book) : 0;
      this.set(endAllWindows(this.book));
      this.elsewhere.ended(look, keys);
    }
  }

  /** How many keys hold a window no clock has ended yet — what the person is told was ended. */
  private keysWithWindows(book: AllowWindows): number {
    const at = this.moment();
    return withoutExpired(book, at.wall, at.mono).open.size;
  }

  /**
   * A signing request arrived: the APPROVAL that stands for it from here to its signature (#270). The gate returns it
   * as its yes, the server hands it back at the last check, and that is how the request is known again — by an object
   * made for it here, never by its bytes or by the buffer they came in (the security review, 2026-12-06).
   */
  arriving(): Approval {
    const approval = new Approval();
    this.coveredIn.set(approval, undefined);
    return approval;
  }

  /**
   * The window that covers this request at `at`, if any — and the request's approval is given the lock epoch that
   * was true in, so `uncrossed` can ask again when its signature is about to be made.
   */
  covering(request: Approval, key: KeyRef, scopes: readonly WindowScope[], at: Moment): { scope: WindowScope; window: OpenWindow } | undefined {
    const book = this.looked();
    const found = coveringWindow(book, key, scopes, at.wall, at.mono);
    if (found !== undefined) {
      this.coveredIn.set(request, book.lockEpoch);
    }
    return found;
  }

  /**
   * THE SECOND LOOK, the gate's last check (#270): may the signature of this request still be made? Asked as the last
   * thing before the signature. A request a window covered is refused when a lock — in another VS Code window or in
   * this one — was published after the cover and before this check: between the two the server awaited, and a lock is
   * one rename away. A request no window covered was allowed by a person, for one signature, and is not held to the
   * epoch (#197 O3). What is handed in must be an approval THIS holder made: anything else — a request's bytes, an
   * approval of another holder — stands for no request the gate allowed, and is refused.
   *
   * <p>What is promised, exactly: a request is refused when this check SEES the lock — which it does when the lock
   * was published before the check's read of the stamp began. What is left: a check that had begun when the lock was
   * published may read the stamp as it was, and a request that passed the check may still complete — another window
   * is another process and can publish at any instant. No cross-process lock is built for it and no time is promised;
   * a lock in one window never stopped a signature already being made either.</p>
   */
  uncrossed(approval: object): boolean {
    if (!this.coveredIn.has(approval)) {
      return false;
    }
    const epoch = this.coveredIn.get(approval);
    return epoch === undefined || this.looked().lockEpoch === epoch;
  }

  /**
   * THE one place the book is replaced. A new book is a change: the row is told to repaint (`changed`, which the
   * manager silences once it is gone), and the expiry timer is armed again for whatever is nearest to ending.
   */
  set(next: AllowWindows, at?: Moment): void {
    const changed = next !== this.book;
    this.book = next;
    if (changed) {
      this.changed();
    }
    this.arm(at);
  }

  /** Both clocks, read side by side — what the book's rules are asked with. */
  moment(): Moment {
    return { wall: this.clock().getTime(), mono: this.monotonic() };
  }

  /** The windows of this key that cover a request at `at`, on BOTH clocks (the gate's own rule). */
  live(key: KeyRef, scopes: readonly WindowScope[], at: Moment): ScopeWindows {
    return windowsInBook(this.looked(), key, scopes, at.wall, at.mono);
  }

  /** How many of these keys hold a login window that covers a request now — what auto-lock set to 0 is about to end. */
  loginHolders(keys: Iterable<KeyRef>): number {
    const at = this.moment();
    return [...keys].filter((key) => this.live(key, ['login'], at).login !== undefined).length;
  }

  /** Stop both timers for good — the book is not read again. */
  dispose(): void {
    clearTimeout(this.expiry);
    clearTimeout(this.watching);
    this.expiry = undefined;
    this.watching = undefined;
  }

  /**
   * Clear the old timer, then sleep until the nearest window ends — never longer than `EXPIRY_LOOK_MS`. With no
   * window open it reads NO clock: the gate's "one reading of the clock at the click" counts reads, and a load
   * or an unload with nothing open has nothing to time. `at` is the caller's own reading when it has one.
   */
  private arm(at?: Moment): void {
    clearTimeout(this.expiry);
    this.expiry = this.book.open.size === 0 ? undefined : this.timerFor(at ?? this.moment());
    this.watch();
  }

  /**
   * The look timer (#270): armed only while a window is open, so a window with nothing to end costs nothing. It reads
   * no clock — a tick that finds nothing must not move the gate's count of clock reads.
   */
  private watch(): void {
    clearTimeout(this.watching);
    this.watching = this.book.open.size === 0 ? undefined : unrefTimer(setTimeout(() => this.watched(), LOCK_LOOK_MS));
  }

  /** The look timer fired: look (a lock made elsewhere ends the windows and repaints the row), and go on only while a window is open. */
  private watched(): void {
    this.looked();
    this.watch();
  }

  /**
   * A book that holds something always gets a look. When nothing is left to wait for (`nextExpiry` finds no end
   * ahead) yet the book still holds a window — a clock jump ended it between two looks — the look is at once, so
   * the entry is dropped and the row repainted instead of both lingering until some unrelated change (E2.2 L2).
   * It cannot loop: `expired` drops every window `nextExpiry` ignores, and an empty book arms nothing.
   */
  private timerFor(at: Moment): ReturnType<typeof setTimeout> {
    const next = nextExpiry(this.book, at.wall, at.mono);
    const delay = next === undefined ? 0 : Math.min(next - at.wall, EXPIRY_LOOK_MS);
    return unrefTimer(setTimeout(() => this.expired(), delay));
  }

  /** The timer fired: drop what ended (the same book, silently, when nothing did) and look again. */
  private expired(): void {
    const at = this.moment();
    this.set(withoutExpired(this.looked(), at.wall, at.mono), at);
  }
}
