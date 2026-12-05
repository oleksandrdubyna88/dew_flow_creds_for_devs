import { ALLOW_WINDOW_MS } from './agentConsent';

/**
 * The SSH agent's prompt budget (#260) — pure, no `vscode`, and an IMMUTABLE value: every operation returns a new budget
 * (or the same one when nothing changed) and never changes the one it was called on; the holder (`sshPromptPauses.ts`)
 * replaces the value it keeps. The time is an argument, read from the manager's MONOTONIC clock by the holder.
 *
 * <p><b>Why.</b> #197 capped the PILE-UP (one modal per key, three waiting), not the SEQUENCE: a process that reaches
 * the agent can ask, get a modal, ask again, for as long as it likes, until the person answers with a window just to
 * make it stop. So a key may show {@link SSH_PROMPT_BUDGET} modals inside a sliding {@link SSH_BUDGET_WINDOW_MS}; the
 * next request that would need one PAUSES the key's prompts instead.</p>
 *
 * <p><b>What counts</b> is a modal SHOWN ({@link PromptBudget.shown}, stamped by the manager right before it raises one),
 * never a request a window covered, never a refusal, never an answer — the broker's rule for its own tokenless route
 * (`aliasThrottle.ts`; its `SlidingWindow` is the model of the count here, with the same bounds). No answer refreshes
 * the count: an answered prompt is the fatigue itself.</p>
 *
 * <p><b>A pause</b> starts at the first request refused for want of budget, and holds while requests keep coming: every
 * refused request restarts the quiet minutes. It ends after {@link SSH_BUDGET_WINDOW_MS} in which nothing reached the
 * budget, on {@link PromptBudget.resume} of THAT pause (each pause has an episode id, so a notice left from an earlier
 * pause resumes nothing), or on {@link PromptBudget.forget} (the key left the agent). A lock does not end it. Where the
 * monotonic clock stops in sleep, a pause lasts longer — the refusing direction.</p>
 */

/** How many signing modals one key may show inside {@link SSH_BUDGET_WINDOW_MS} — the most a person who never opens a window needs. */
export const SSH_PROMPT_BUDGET = 6;

/** The window the count slides over, and the quiet that ends a pause: as long as *Allow for 10 minutes*, the answer that relieves it. */
export const SSH_BUDGET_WINDOW_MS = ALLOW_WINDOW_MS;

export type BudgetVerdict =
  | { readonly kind: 'ask'; readonly resumed: boolean }
  | { readonly kind: 'paused'; readonly first: boolean; readonly episode: number };

/** A pause: which one it is, and when a request last reached the budget during it. */
interface Pause {
  readonly episode: number;
  readonly lastRefused: number;
}

/** One key's state: the newest modals it showed (at most the budget), and its pause if it has one. */
interface KeyBudget {
  readonly stamps: readonly number[];
  readonly pause: Pause | undefined;
}

/** A verdict and the budget after it. */
export interface Checked {
  readonly budget: PromptBudget;
  readonly verdict: BudgetVerdict;
}

const ASK: BudgetVerdict = { kind: 'ask', resumed: false };
const RESUMED: BudgetVerdict = { kind: 'ask', resumed: true };
const FRESH: KeyBudget = { stamps: [], pause: undefined };

/** A stamp inside the window that ends at `now`, both bounds as the broker's (`aliasThrottle.ts`). */
const inWindow = (at: number, now: number): boolean => now - at >= 0 && now - at < SSH_BUDGET_WINDOW_MS;

/** The stamps still inside the window at `now`. */
const live = (stamps: readonly number[], now: number): readonly number[] => stamps.filter((at) => inWindow(at, now));

/** Whether a pause has had its quiet minutes at `now`. */
const quietSince = (pause: Pause, now: number): boolean => now - pause.lastRefused >= SSH_BUDGET_WINDOW_MS;

export class PromptBudget {
  /** No key has shown a modal; no pause has ever started. */
  static readonly EMPTY = new PromptBudget(new Map(), 0);

  private constructor(
    private readonly keys: ReadonlyMap<string, KeyBudget>,
    /** The last episode id handed out; ids are never reused in this budget's line of values. */
    private readonly episodes: number,
  ) {}

  /** May this request show a modal? Never counts one — a refusal is not a modal; `shown` is told when one really appears. */
  check(entityId: string, now: number): Checked {
    const entry = this.keys.get(entityId);
    if (entry === undefined) {
      return { budget: this, verdict: ASK };
    }
    if (entry.pause !== undefined) {
      return this.duringPause(entityId, entry, entry.pause, now);
    }
    return live(entry.stamps, now).length >= SSH_PROMPT_BUDGET ? this.pauseStarts(entityId, entry, now) : this.allowed(entityId, entry, now);
  }

  /** A modal is about to be on screen for this key: count it. Only the newest `SSH_PROMPT_BUDGET` stamps are kept. */
  shown(entityId: string, now: number): PromptBudget {
    const entry = this.keys.get(entityId) ?? FRESH;
    return this.with(entityId, { ...entry, stamps: [...live(entry.stamps, now), now].slice(-SSH_PROMPT_BUDGET) });
  }

  /**
   * The key's pause that is active at `now` — not ended by its quiet minutes, even if no request has noticed yet — or
   * `undefined` when it has none.
   */
  activePause(entityId: string, now: number): number | undefined {
    const pause = this.keys.get(entityId)?.pause;
    return pause === undefined || quietSince(pause, now) ? undefined : pause.episode;
  }

  /** When the first pause still ACTIVE at `now` would end by quiet, if no request reaches the budget before then; `undefined`: none. */
  nextQuietEnd(now: number): number | undefined {
    const ends = [...this.keys.values()].flatMap((entry) => (entry.pause === undefined || quietSince(entry.pause, now) ? [] : [entry.pause.lastRefused + SSH_BUDGET_WINDOW_MS]));
    return ends.length === 0 ? undefined : Math.min(...ends);
  }

  /** The keys with an active pause at `now`. */
  pausedKeys(now: number): string[] {
    return [...this.keys.keys()].filter((entityId) => this.activePause(entityId, now) !== undefined);
  }

  /**
   * Resume Prompts: ends the pause `episode` — only that one, and only while it is still active — and empties the key's
   * count. `undefined` when it ended nothing (the caller keeps the budget it had).
   */
  resume(entityId: string, episode: number, now: number): PromptBudget | undefined {
    return this.activePause(entityId, now) === episode ? this.forget(entityId) : undefined;
  }

  /** The key left the agent: everything about it goes. */
  forget(entityId: string): PromptBudget {
    if (!this.keys.has(entityId)) {
      return this;
    }
    const keys = new Map(this.keys);
    keys.delete(entityId);
    return new PromptBudget(keys, this.episodes);
  }

  /** How many stamps the key keeps — for tests, deciding nothing. */
  stored(entityId: string): number {
    return this.keys.get(entityId)?.stamps.length ?? 0;
  }

  /** How many keys hold any state — for tests, deciding nothing. */
  size(): number {
    return this.keys.size;
  }

  private with(entityId: string, entry: KeyBudget, episodes: number = this.episodes): PromptBudget {
    return new PromptBudget(new Map(this.keys).set(entityId, entry), episodes);
  }

  /** A request during a pause: the pause ended by quiet (forget it, prompts are back), or it holds and the quiet restarts. */
  private duringPause(entityId: string, entry: KeyBudget, pause: Pause, now: number): Checked {
    if (quietSince(pause, now)) {
      return { budget: this.forget(entityId), verdict: RESUMED };
    }
    return { budget: this.with(entityId, { ...entry, pause: { ...pause, lastRefused: now } }), verdict: { kind: 'paused', first: false, episode: pause.episode } };
  }

  private pauseStarts(entityId: string, entry: KeyBudget, now: number): Checked {
    const episode = this.episodes + 1;
    return { budget: this.with(entityId, { ...entry, pause: { episode, lastRefused: now } }, episode), verdict: { kind: 'paused', first: true, episode } };
  }

  /** Room in the window: ask — and forget a key whose window has nothing in it any more. */
  private allowed(entityId: string, entry: KeyBudget, now: number): Checked {
    return { budget: live(entry.stamps, now).length === 0 ? this.forget(entityId) : this, verdict: ASK };
  }
}
