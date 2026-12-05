import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_WINDOW_MS } from '../agentConsent';
import { BudgetVerdict, PromptBudget, SSH_BUDGET_WINDOW_MS, SSH_PROMPT_BUDGET } from '../sshPromptBudget';

/**
 * The SSH agent's prompt budget (#260), pure: how many signing modals one key may show before its prompts PAUSE, what
 * ends a pause, and which notice may end which pause. The budget is an immutable value (coai code round, finding 0):
 * `Held` below keeps the latest value and replaces it after every operation, as the manager's holder does, so the
 * tests read like calls on one budget; P12 proves no operation changes the value it was called on.
 */

const MIN = 60_000;
/** The monotonic clock starts here, never at 0. */
const START = 1_000_000;
const KEY = 'key-1';

/** The latest budget and the test's clock: every call reads the clock and replaces the value with the one returned. */
class Held {
  value: PromptBudget = PromptBudget.EMPTY;
  constructor(private readonly now: () => number) {}
  check(entityId: string): BudgetVerdict {
    const { budget, verdict } = this.value.check(entityId, this.now());
    this.value = budget;
    return verdict;
  }
  shown(entityId: string): void {
    this.value = this.value.shown(entityId, this.now());
  }
  resume(entityId: string, episode: number): boolean {
    const next = this.value.resume(entityId, episode, this.now());
    this.value = next ?? this.value;
    return next !== undefined;
  }
  forget(entityId: string): void {
    this.value = this.value.forget(entityId);
  }
  clear(): void {
    this.value = PromptBudget.EMPTY;
  }
  stored(entityId: string): number {
    return this.value.stored(entityId);
  }
  size(): number {
    return this.value.size();
  }
}

function budget(): { b: Held; at: (ms: number) => void } {
  let now = START;
  return { b: new Held(() => now), at: (ms) => void (now = START + ms) };
}

/** Show `count` modals for the key, one a second from `fromMs`. */
function showMany(b: Held, at: (ms: number) => void, count: number, fromMs = 0): void {
  for (let i = 0; i < count; i += 1) {
    at(fromMs + i * 1000);
    assert.equal(b.check(KEY).kind, 'ask', `prompt ${i + 1} of ${count} was not allowed`);
    b.shown(KEY);
  }
}

const paused = (verdict: BudgetVerdict): { first: boolean; episode: number } => {
  assert.equal(verdict.kind, 'paused', `expected a pause, got ${JSON.stringify(verdict)}`);
  return verdict as { first: boolean; episode: number };
};

test('P1 six modals shown inside ten minutes pause the key: the next request starts a pause', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  at(9 * MIN);
  assert.equal(paused(b.check(KEY)).first, true);
});

test('P2 while paused every request is refused and none of them is the first again', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  const first = paused(b.check(KEY));
  const second = paused(b.check(KEY));
  const third = paused(b.check(KEY));
  assert.deepEqual([second.first, third.first], [false, false]);
  assert.deepEqual([second.episode, third.episode], [first.episode, first.episode], 'one pause, one episode');
});

test('P3 the sixth prompt is allowed: five shown leave room for one more', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET - 1);
  assert.deepEqual(b.check(KEY), { kind: 'ask', resumed: false });
});

test('P4 the count slides: a modal older than ten minutes no longer counts, so no pause starts', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  at(SSH_BUDGET_WINDOW_MS + 1); // the first stamp (at 0) is now outside the window
  assert.deepEqual(b.check(KEY), { kind: 'ask', resumed: false });
});

test('P5 ten minutes in which nothing asks end a pause: prompts come back, and the next pause is a new one', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  at(10_000);
  const one = paused(b.check(KEY));
  at(10_000 + SSH_BUDGET_WINDOW_MS);
  assert.deepEqual(b.check(KEY), { kind: 'ask', resumed: true });
  showMany(b, at, SSH_PROMPT_BUDGET, 10_000 + SSH_BUDGET_WINDOW_MS);
  const two = paused(b.check(KEY));
  assert.equal(two.first, true, 'a new pause says so again');
  assert.notEqual(two.episode, one.episode);
});

test('P6 a refused request restarts the quiet minutes: a process that keeps asking keeps the pause', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  at(MIN);
  paused(b.check(KEY));
  at(10 * MIN);
  paused(b.check(KEY)); // nine minutes later, still asking
  at(12 * MIN);
  assert.equal(b.check(KEY).kind, 'paused', 'two minutes after the last refusal is not ten quiet minutes');
  at(22 * MIN);
  assert.deepEqual(b.check(KEY), { kind: 'ask', resumed: true }, 'ten minutes after the last refusal');
});

test('P7 Resume Prompts on the pause ends it and empties the count: six more prompts before the next pause', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  const { episode } = paused(b.check(KEY));
  assert.equal(b.resume(KEY, episode), true);
  showMany(b, at, SSH_PROMPT_BUDGET, 7000);
  assert.equal(paused(b.check(KEY)).first, true);
  assert.equal(PromptBudget.EMPTY.resume(KEY, episode, START), undefined, 'a key with nothing held has nothing to resume');
});

test('P8 forget and clear drop everything: the key starts fresh', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  paused(b.check(KEY));
  b.forget(KEY);
  assert.deepEqual(b.check(KEY), { kind: 'ask', resumed: false });
  showMany(b, at, SSH_PROMPT_BUDGET, 20_000);
  paused(b.check(KEY));
  b.clear();
  assert.equal(b.size(), 0);
  assert.deepEqual(b.check(KEY), { kind: 'ask', resumed: false });
});

test('P9 keys are counted apart: one key paused, another still asks', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  paused(b.check(KEY));
  assert.deepEqual(b.check('key-2'), { kind: 'ask', resumed: false });
});

test('P10 what is kept is bounded: at most the budget per key, an idle key holds nothing, and the window is the 10-minute answer', () => {
  const { b, at } = budget();
  for (let i = 0; i < 500; i += 1) {
    at(i);
    b.shown(KEY);
  }
  assert.equal(b.stored(KEY), SSH_PROMPT_BUDGET, 'the newest stamps only, whatever the rate');
  at(500 + SSH_BUDGET_WINDOW_MS);
  b.check(KEY);
  assert.equal(b.size(), 0, 'nothing in the window and no pause: the key is forgotten');
  assert.equal(SSH_BUDGET_WINDOW_MS, ALLOW_WINDOW_MS, 'the budget is as long as the answer that relieves it');
  assert.equal(SSH_PROMPT_BUDGET, 6);
});

test('P11 a notice resumes only its own pause, and only while it is still active', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  at(10_000);
  const one = paused(b.check(KEY));
  at(10_000 + SSH_BUDGET_WINDOW_MS); // pause 1 ended by quiet, though no request has noticed yet
  assert.equal(b.resume(KEY, one.episode), false, 'a pause that ended by quiet is not resumed — even before a request saw it end');
  assert.deepEqual(b.check(KEY), { kind: 'ask', resumed: true });
  showMany(b, at, SSH_PROMPT_BUDGET, 20_000 + SSH_BUDGET_WINDOW_MS);
  const two = paused(b.check(KEY));
  assert.equal(b.resume(KEY, one.episode), false, "pause 1's notice does nothing to pause 2");
  assert.equal(b.check(KEY).kind, 'paused', 'pause 2 holds');
  assert.equal(b.stored(KEY), SSH_PROMPT_BUDGET, "and pause 2's count is untouched");
  assert.equal(b.resume(KEY, two.episode), true);
  assert.equal(b.resume(KEY, two.episode), false, 'a second press of the same notice does nothing');
  b.forget(KEY);
  showMany(b, at, SSH_PROMPT_BUDGET, 40_000 + SSH_BUDGET_WINDOW_MS);
  paused(b.check(KEY));
  assert.equal(b.resume(KEY, two.episode), false, 'a notice from before the key was removed does nothing to the key added again');
});

test('P12 the budget is an immutable value: no operation changes the budget it was called on', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  const before = b.value;
  const snapshot = JSON.stringify([before.stored(KEY), before.size(), before.check(KEY, START + MIN).verdict]);
  const paused = before.check(KEY, START + MIN);
  assert.notEqual(paused.budget, before, 'a pause is a new value');
  const episode = (paused.verdict as { episode: number }).episode;
  before.shown(KEY, START + MIN);
  before.shown('key-2', START + MIN);
  before.forget(KEY);
  paused.budget.resume(KEY, episode, START + MIN);
  paused.budget.check(KEY, START + 2 * MIN);
  assert.equal(JSON.stringify([before.stored(KEY), before.size(), before.check(KEY, START + MIN).verdict]), snapshot, 'the original reads as before');
  assert.equal(before.activePause(KEY, START + MIN), undefined, 'the original has no pause: the pause lives in the value check returned');
  assert.equal(paused.budget.activePause(KEY, START + MIN), episode);
  assert.equal(PromptBudget.EMPTY.size(), 0, 'EMPTY stays empty');
});

test('P13 the active pause and the paused keys: an ended pause is not listed, even before a request noticed', () => {
  const { b, at } = budget();
  showMany(b, at, SSH_PROMPT_BUDGET);
  at(10_000);
  const { episode } = paused(b.check(KEY));
  assert.deepEqual(b.value.pausedKeys(START + 20_000), [KEY]);
  assert.equal(b.value.activePause(KEY, START + 20_000), episode);
  assert.deepEqual(b.value.pausedKeys(START + 10_000 + SSH_BUDGET_WINDOW_MS), [], 'ten quiet minutes ended it');
  assert.equal(b.value.activePause(KEY, START + 10_000 + SSH_BUDGET_WINDOW_MS), undefined);
});
