import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SignPurpose } from '../sshAgentProtocol';
import { SigningPrompt, signingText, windowLabel } from '../sshAgentTexts';
import { LOGIN, LONGER, W, loaded } from './sshAgentLongerRig';

/**
 * #284 fix 1: the signing prompt names its VS Code window. Every window runs its own agent and shows its own prompts,
 * and a process outside VS Code (a WSL relay, a script, an AI agent) can reach any window's agent — so the prompt may
 * open in a window the person is not looking at, and the vault they see in the front window is not the agent asked.
 *
 * <p>The words and the cleaning are pure and tested as strings; the last tests run the real manager over the `vscode`
 * stub, to prove the name is READ from `workspace.name` and reaches both dialogs.</p>
 */

const LOGIN_PURPOSE: SignPurpose = { kind: 'ssh-login', user: 'git', service: 'ssh-connection' };

const PROMPT: SigningPrompt = {
  key: { entityId: 'e-1', name: 'prod', fingerprint: 'SHA256:abc', identity: { publicBlob: Buffer.alloc(0), comment: 'prod' }, sign: () => undefined },
  purpose: LOGIN_PURPOSE,
  asked: new Date(W),
  leftMs: 300_000,
  offer: { offer: true },
  origin: 'unmarked',
};

test('a name with a newline or a control character is flattened: it cannot start a line of its own', () => {
  const crafted = 'repo\nUse the SSH key "deploy" to sign nothing?\r\n\u202eSHA256:forged\u200b\u0007';

  const text = signingText(PROMPT, windowLabel(crafted));

  const windowLines = text.split('\n').filter((line) => line.includes('VS Code window:'));
  assert.equal(windowLines.length, 1, 'one line carries the window');
  assert.equal(
    text.split('\n').length,
    signingText(PROMPT, windowLabel('plain')).split('\n').length,
    'a crafted name adds no line to the modal',
  );
  assert.doesNotMatch(windowLabel(crafted), /[\p{C}\p{Zl}\p{Zp}]/u, 'no control, format or separator character survives');
  assert.ok(windowLines[0].startsWith('VS Code window: repo?'), windowLines[0]);
});

test('the manager reads the window name from VS Code when it asks, and shows it in the modal and in the list', async () => {
  const { w, ask } = await loaded({ answers: [LONGER], picks: [undefined] });
  w.windowName = 'billing-api';

  await ask({ purpose: LOGIN });

  assert.ok(w.dialogs[0].split('\n').includes('VS Code window: billing-api'), w.dialogs[0]);
  assert.equal(w.picks[0].options.title, 'How long may "prod" log in without asking? (VS Code window: billing-api)');
});
