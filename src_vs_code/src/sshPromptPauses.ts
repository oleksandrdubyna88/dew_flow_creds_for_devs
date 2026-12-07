import { PromptBudget } from './sshPromptBudget';
import { RESUME_PROMPTS, budgetPausedLine, budgetPausedNotice, promptsResumedLine } from './sshAgentTexts';

/** What the holder needs to say things: the agent's log and its notice with a button (`SshAgentVoice`). */
export interface PauseVoice {
  log(message: string): void;
  offer(text: string, button: string, pressed: () => void): void;
}

/** A key as the holder needs it: which one, and what it is called. */
export interface PausedKey {
  readonly entityId: string;
  readonly name: string;
}

/**
 * The holder of the SSH agent's prompt budget (#260): it keeps the latest IMMUTABLE `PromptBudget` and replaces it
 * after every operation (coai code round, finding 0), and does what a verdict means — the pause's one log line and one
 * notice, the line when prompts come back. Carved out of `sshAgentManager.ts`, which is near its size limit.
 *
 * <p><b>A way back that outlives the notice</b> (finding 1): `resumeCurrent` ends the key's CURRENT pause, for the
 * command *Resume SSH Agent Prompts* and the paused key's row; `changed` is told whenever a key's pause starts or ends,
 * so the row can say *prompts paused* and stop saying it — including when a pause ends by its quiet minutes, which a
 * timer notices (no request may come to notice it).</p>
 */
export class PromptPauses {
  private budget = PromptBudget.EMPTY;
  private quietTimer: ReturnType<typeof setTimeout> | undefined;

  constructor(
    /** The manager's monotonic clock. */
    private readonly now: () => number,
    private readonly voice: PauseVoice,
    /** A click on the notice, or the command, is the person — present. */
    private readonly present: () => void,
    /** A key's pause started or ended: the row repaints. */
    private readonly changed: () => void,
  ) {}

  /**
   * May this key show a modal now? Asked at the start of the turn at the prompt — after the generation, covered-window
   * and time-floor checks, so a request they settle never reaches it. A pause's FIRST refusal writes its line and offers
   * its notice; later ones say nothing. A pause that ended by quiet is logged when the request that found it asks.
   */
  admit(key: PausedKey): boolean {
    const { budget, verdict } = this.budget.check(key.entityId, this.now());
    this.budget = budget;
    if (verdict.kind === 'ask') {
      if (verdict.resumed) {
        this.voice.log(promptsResumedLine(key.name, 'quiet'));
      }
      return true;
    }
    if (verdict.first) {
      this.voice.log(budgetPausedLine(key.name));
      this.voice.offer(budgetPausedNotice(key.name), RESUME_PROMPTS, () => this.resume(key, verdict.episode, 'pressed'));
      this.changed();
    }
    this.armQuietTimer();
    return false;
  }

  /** A modal is about to be on screen for this key: it counts, whatever its answer. */
  shown(entityId: string): void {
    this.budget = this.budget.shown(entityId, this.now());
  }

  /** The keys whose prompts are paused right now. */
  pausedIds(): string[] {
    return this.budget.pausedKeys(this.now());
  }

  /** Whether this key's prompts are paused right now. */
  isPaused(entityId: string): boolean {
    return this.budget.activePause(entityId, this.now()) !== undefined;
  }

  /** The command and the row: ends the key's CURRENT pause. `false` when it has none. */
  resumeCurrent(key: PausedKey): boolean {
    const episode = this.budget.activePause(key.entityId, this.now());
    return episode !== undefined && this.resume(key, episode, 'command');
  }

  /** The key left the agent: its budget goes, so Remove + Add starts afresh. */
  forget(entityId: string): void {
    this.budget = this.budget.forget(entityId);
  }

  /** The window is gone: everything goes, the timer too. */
  clear(): void {
    this.budget = PromptBudget.EMPTY;
    clearTimeout(this.quietTimer);
    this.quietTimer = undefined;
  }

  /** Ends the pause `episode` if it is still the key's active one: presence, a log line, the row repaints. */
  private resume(key: PausedKey, episode: number, why: 'pressed' | 'command'): boolean {
    const next = this.budget.resume(key.entityId, episode, this.now());
    if (next === undefined) {
      return false;
    }
    this.budget = next;
    this.present();
    this.voice.log(promptsResumedLine(key.name, why));
    this.changed();
    return true;
  }

  /** One timer, for the first pause that would end by quiet: the row must not keep saying *paused* after it ended. */
  private armQuietTimer(): void {
    clearTimeout(this.quietTimer);
    const end = this.budget.nextQuietEnd(this.now());
    this.quietTimer = end === undefined ? undefined : setTimeout(() => this.quietEnded(), Math.max(0, end - this.now()));
    this.quietTimer?.unref?.();
  }

  private quietEnded(): void {
    this.quietTimer = undefined;
    this.changed();
    if (this.pausedIds().length > 0) {
      this.armQuietTimer();
    }
  }
}
