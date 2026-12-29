import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE } from '../agentConsent';
import { SSH_PROMPT_BUDGET } from '../sshPromptBudget';
import { RESUME_PROMPTS } from '../sshAgentTexts';
import { GIT, Rig, clocks, loaded } from './sshAgentLongerRig';
import { FakeServer, KEY_ID } from './sshAgentWorld';

/**
 * The SSH agent's prompt budget through the REAL manager and the stub server (#260): six modals per key in ten minutes,
 * then the key's uncovered requests are refused without a modal — one log line and one notice with Resume Prompts per
 * pause — and an open window is never counted or refused. Both clocks are the test's (`clocks()`); the budget reads the
 * monotonic one.
 */

const KEY = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };

/** A Git signature: never covered by a login window, so only a 10-minute window or a modal lets it through. */
const sign = (r: Rig, signal?: AbortSignal): Promise<boolean> => (r.w.server() as FakeServer).confirm(KEY, GIT, undefined, signal);

const pausedLines = (r: Rig): string[] => r.w.logs.filter((line) => line.includes('further requests are refused without a prompt'));
const notices = (r: Rig): number => r.w.infoButtons.filter((buttons) => buttons.includes(RESUME_PROMPTS)).length;

/** `count` requests, each shown a modal and answered by the rig's next answer: all must sign. */
async function signEach(r: Rig, count: number): Promise<void> {
  for (let i = 0; i < count; i += 1) {
    assert.equal(await sign(r), true, `request ${i + 1} of ${count} did not sign`);
  }
}

/** A rig whose key showed its six modals (answered once) and whose seventh request started a pause. */
async function pausedRig(extraAnswers: string[] = [], notice?: Promise<string>): Promise<{ r: Rig; at: (ms: number) => void }> {
  const c = clocks();
  const r = await loaded({ answers: [...Array<string>(SSH_PROMPT_BUDGET).fill(ALLOW_ONCE), ...extraAnswers], clock: c.clock, monotonic: c.monotonic });
  if (notice !== undefined) {
    r.w.infoAnswers.push(notice);
  }
  await signEach(r, SSH_PROMPT_BUDGET);
  assert.equal(await sign(r), false, 'the seventh request was not refused');
  return { r, at: c.at };
}

test('B1 six modals, then the seventh request is refused without a modal, with one log line and one notice with Resume Prompts', async () => {
  const { r } = await pausedRig([ALLOW_ONCE]);
  assert.equal(r.w.dialogs.length, SSH_PROMPT_BUDGET, 'no seventh modal');
  assert.equal(pausedLines(r).length, 1, r.w.logs.join('\n'));
  assert.equal(notices(r), 1);
  assert.deepEqual(r.w.infoButtons.find((buttons) => buttons.length > 0), [RESUME_PROMPTS], 'the notice has one button');
});
