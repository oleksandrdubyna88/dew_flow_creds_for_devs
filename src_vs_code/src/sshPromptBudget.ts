import { ALLOW_WINDOW_MS } from './agentConsent';
import { SlidingWindow } from './aliasThrottle';

/**
 * The SSH agent's prompt budget (#260) — pure, no `vscode`.
 *
 * <p><b>Why.</b> #197 capped the PILE-UP (one modal per key, three waiting), not the SEQUENCE: a process that reaches
 * the agent can ask, get a modal, ask again, for as long as it likes, until the person answers with a window just to
 * make it stop. So a key may show {@link SSH_PROMPT_BUDGET} modals inside a sliding {@link SSH_BUDGET_WINDOW_MS}; the
 * next request that would need one PAUSES the key's prompts instead.</p>
 *
 * <p><b>What counts</b> is a modal SHOWN ({@link PromptBudget.shown}, stamped by the manager right before it raises one),
 * never a request a window covered, never a refusal, never an answer — the broker's rule for its own tokenless route
 * (`aliasThrottle.ts`, which also gives the {@link SlidingWindow} reused here). No answer refreshes the count: an
 * answered prompt is the fatigue itself.</p>
 *
 * <p><b>A pause</b> starts at the first request refused for want of budget, and holds while requests keep coming: every
 * refused request restarts the quiet minutes. It ends after {@link SSH_BUDGET_WINDOW_MS} in which nothing reached the
 * budget, on {@link PromptBudget.resume} of THAT pause (the notice's button — each pause has an episode id, so a notice
 * left from an earlier pause resumes nothing), or on {@link PromptBudget.forget} (the key left the agent). A lock does
 * not end it. The clock is the manager's MONOTONIC one; where it stops in sleep, a pause lasts longer — the refusing
 * direction.</p>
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

/** One key's state: the modals it showed, and its pause if it has one. */
interface KeyBudget {
  readonly shown: SlidingWindow;
  readonly pause: Pause | undefined;
}

const ASK: BudgetVerdict = { kind: 'ask', resumed: false };
const RESUMED: BudgetVerdict = { kind: 'ask', resumed: true };

/** Whether a pause has had its quiet minutes at `now`. */
const quietSince = (pause: Pause, now: number): boolean => now - pause.lastRefused >= SSH_BUDGET_WINDOW_MS;

export class PromptBudget {
  private readonly keys = new Map<string, KeyBudget>();

  /** The last episode id handed out; ids are never reused in this budget's life. */
  private episodes = 0;

  /** @param now the manager's monotonic clock, in milliseconds. */
  constructor(private readonly now: () => number) {}

  /** May this request show a modal? Never stamps — a refusal is not a modal; `shown` is told when one really appears. */
  check(entityId: string): BudgetVerdict {
    const at = this.now();
    const entry = this.keys.get(entityId);
    if (entry === undefined) {
      return ASK;
    }
    if (entry.pause !== undefined) {
      return this.duringPause(entityId, entry, entry.pause, at);
    }
    return entry.shown.full(at) ? this.pauseStarts(entityId, entry, at) : this.allowed(entityId, entry, at);
  }

  /** A modal is about to be on screen for this key: count it. */
  shown(entityId: string): void {
    const entry = this.keys.get(entityId) ?? { shown: new SlidingWindow(SSH_PROMPT_BUDGET, SSH_BUDGET_WINDOW_MS), pause: undefined };
    entry.shown.stamp(this.now());
    this.keys.set(entityId, entry);
  }

  /**
   * The notice's button: ends the pause `episode` — only that one, and only while it is still active (not ended by its
   * quiet minutes, even if no request has noticed yet) — and empties the key's count. `false` when it ended nothing.
   */
  resume(entityId: string, episode: number): boolean {
    if (!this.isActive(entityId, episode)) {
      return false;
    }
    this.keys.delete(entityId);
    return true;
  }

  /** Whether the key's pause right now is `episode`, and has not had its quiet minutes yet. */
  private isActive(entityId: string, episode: number): boolean {
    const pause = this.keys.get(entityId)?.pause;
    return pause?.episode === episode && !quietSince(pause, this.now());
  }

  /** The key left the agent: everything about it goes. */
  forget(entityId: string): void {
    this.keys.delete(entityId);
  }

  /** The window is gone. */
  clear(): void {
    this.keys.clear();
  }

  /** How many stamps the key keeps — for tests, deciding nothing. */
  stored(entityId: string): number {
    return this.keys.get(entityId)?.shown.stored() ?? 0;
  }

  /** How many keys hold any state — for tests, deciding nothing. */
  size(): number {
    return this.keys.size;
  }

  /** A request during a pause: the pause ended by quiet (forget it, prompts are back), or it holds and the quiet restarts. */
  private duringPause(entityId: string, entry: KeyBudget, pause: Pause, at: number): BudgetVerdict {
    if (quietSince(pause, at)) {
      this.keys.delete(entityId);
      return RESUMED;
    }
    this.keys.set(entityId, { ...entry, pause: { ...pause, lastRefused: at } });
    return { kind: 'paused', first: false, episode: pause.episode };
  }

  private pauseStarts(entityId: string, entry: KeyBudget, at: number): BudgetVerdict {
    this.episodes += 1;
    this.keys.set(entityId, { ...entry, pause: { episode: this.episodes, lastRefused: at } });
    return { kind: 'paused', first: true, episode: this.episodes };
  }

  /** Room in the window: ask — and forget a key whose window has nothing in it any more. */
  private allowed(entityId: string, entry: KeyBudget, at: number): BudgetVerdict {
    if (entry.shown.idle(at)) {
      this.keys.delete(entityId);
    }
    return ASK;
  }
}
