import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_ONCE } from '../agentConsent';
import { MAX_DISPLAY, SignPurpose } from '../sshAgentProtocol';
import { NO_FOLDER_WINDOW, SigningPrompt, listTitle, signingText, windowLabel, windowLine } from '../sshAgentTexts';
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
const GIT_PURPOSE: SignPurpose = { kind: 'sshsig', namespace: 'git' };

const PROMPT: SigningPrompt = {
  key: { entityId: 'e-1', name: 'prod', fingerprint: 'SHA256:abc', identity: { publicBlob: Buffer.alloc(0), comment: 'prod' }, sign: () => undefined },
  purpose: LOGIN_PURPOSE,
  asked: new Date(W),
  leftMs: 300_000,
  offer: { offer: true },
  origin: 'unmarked',
};

test('the modal names its window on a line of its own: "VS Code window: <name>"', () => {
  const lines = signingText(PROMPT, windowLabel('billing-api')).split('\n');

  assert.ok(lines.includes('VS Code window: billing-api'), `no window line in:\n${lines.join('\n')}`);
  assert.equal(windowLine('billing-api'), 'VS Code window: billing-api');
});

test('the window line sits with the request, above the fingerprint, in every variant of the modal', () => {
  const variants: SigningPrompt[] = [
    PROMPT,
    { ...PROMPT, offer: { offer: false, why: 'Longer windows need the vault unlocked — a lock ends them' } },
    { ...PROMPT, purpose: GIT_PURPOSE },
  ];
  for (const prompt of variants) {
    const lines = signingText(prompt, windowLabel('billing-api')).split('\n');
    const at = lines.indexOf('VS Code window: billing-api');
    assert.ok(at > 0 && at < lines.indexOf('SHA256:abc'), `the window line is not above the fingerprint:\n${lines.join('\n')}`);
    assert.equal(lines.filter((line) => line.startsWith('VS Code window:')).length, 1, 'exactly one window line');
  }
});

test('a window with no folder open says so, in words that are true of it', () => {
  assert.equal(windowLabel(undefined), NO_FOLDER_WINDOW);
  assert.equal(windowLabel(''), NO_FOLDER_WINDOW, 'an empty name is no name');
  assert.equal(windowLabel('  \n\t '), NO_FOLDER_WINDOW, 'a blank name is no name');
  assert.ok(signingText(PROMPT, windowLabel(undefined)).includes(`VS Code window: ${NO_FOLDER_WINDOW}`));
  assert.match(NO_FOLDER_WINDOW, /no folder open/);
});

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

test('a quote or backslash in the name is escaped, like every name in a prompt', () => {
  assert.equal(windowLabel('a"b\\c'), 'a\\"b\\\\c');
});

test('a very long name is capped at the prompt limit, with an ellipsis', () => {
  const label = windowLabel('w'.repeat(500));

  assert.equal([...label].length, MAX_DISPLAY, 'cut at the same bound as every other name in a prompt');
  assert.ok(label.endsWith('…'), label);
  assert.equal(windowLabel('w'.repeat(MAX_DISPLAY)), 'w'.repeat(MAX_DISPLAY), 'a name at the bound is left whole');
});

test('the length list names the window too, in its title', () => {
  assert.equal(listTitle('prod', windowLabel('billing-api')), 'How long may "prod" log in without asking? (VS Code window: billing-api)');
  assert.equal(
    listTitle('prod', windowLabel(undefined)),
    `How long may "prod" log in without asking? (VS Code window: ${NO_FOLDER_WINDOW})`,
  );
});

test('the manager reads the window name from VS Code when it asks, and shows it in the modal and in the list', async () => {
  const { w, ask } = await loaded({ answers: [LONGER], picks: [undefined] });
  w.windowName = 'billing-api';

  await ask({ purpose: LOGIN });

  assert.ok(w.dialogs[0].split('\n').includes('VS Code window: billing-api'), w.dialogs[0]);
  assert.equal(w.picks[0].options.title, 'How long may "prod" log in without asking? (VS Code window: billing-api)');
});

test('the name is read each time: a window that opened a folder since says the new name', async () => {
  const { w, ask } = await loaded({ answers: [ALLOW_ONCE, ALLOW_ONCE] });

  await ask();
  w.windowName = 'now-a-folder';
  await ask();

  assert.ok(w.dialogs[0].includes(`VS Code window: ${NO_FOLDER_WINDOW}`), 'a window with no name says it has no folder');
  assert.ok(w.dialogs[1].includes('VS Code window: now-a-folder'), w.dialogs[1]);
});
