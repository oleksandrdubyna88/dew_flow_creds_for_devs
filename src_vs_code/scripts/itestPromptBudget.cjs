// Section 11 of `ssh-agent-itest.cjs` (#260, `PLAN_ssh_prompt_budget.md` §7 S6), in a file of its own so that script stays
// under the 800-line limit.
//
// The prompt budget through the REAL manager and the real client: seven `ssh-keygen -Y sign` requests, each answered
// "Allow once". The first six sign, each with its own dialog; the seventh is refused — the client fails — with NO dialog,
// one log line and one information message carrying the button "Resume Prompts". The button is pressed; the next request
// raises a dialog again and signs. No `sshd` is needed, so this runs wherever `ssh-keygen` does.
//
// The `vscode` stub of the main script answers a message WITH buttons from `global.__AGENT_INFO_ANSWER__` (a promise the
// section resolves when it "presses" the button) and records each message's buttons in `global.__AGENT_INFO_BUTTONS__`.
const fs = require('fs');
const path = require('path');

/** Lets the stub's `.then` and the manager's resume run before the section reads what they did. */
const settle = () => new Promise((resolve) => setImmediate(resolve));

/**
 * @param {object} rig `check`, `run`, `sshKeygen` and `OUT` of the main script, the section's own `dir`, the key's `pem`,
 *   its `publicPath`, and `storage` (the main script's `itestStorage(pem)`).
 */
async function promptBudgetResumes(rig) {
  const { SshAgentManager } = require(path.join(rig.OUT, 'sshAgentManager.js'));
  const { ALLOW_ONCE } = require(path.join(rig.OUT, 'agentConsent.js'));
  const { RESUME_PROMPTS } = require(path.join(rig.OUT, 'sshAgentTexts.js'));
  const { SSH_PROMPT_BUDGET } = require(path.join(rig.OUT, 'sshPromptBudget.js'));
  const published = {};
  let presence = 0;
  const manager = new SshAgentManager(
    rig.storage,
    path.join(rig.dir, 'b'),
    { replace: (name, value) => { published[name] = value; }, delete: () => undefined, set description(_v) {} },
    () => { presence += 1; },
  );
  try {
    const loaded = await manager.load('a1', { id: 'e-budget', name: 'itest key', isSshEnabled: false, isSshKey: true });
    rig.check('the real manager loads and serves the key for the budget section', loaded.ok === true, loaded.reason);
    if (loaded.ok !== true) {
      return;
    }
    await budgetThenResume(rig, published.SSH_AUTH_SOCK, { ALLOW_ONCE, RESUME_PROMPTS, SSH_PROMPT_BUDGET }, () => presence);
  } finally {
    manager.dispose();
  }
}

async function budgetThenResume(rig, socket, words, presence) {
  const { ALLOW_ONCE, RESUME_PROMPTS, SSH_PROMPT_BUDGET } = words;
  global.__AGENT_DIALOGS__.length = 0;
  global.__AGENT_INFOS__.length = 0;
  global.__AGENT_INFO_BUTTONS__.length = 0;
  global.__AGENT_ANSWER__ = Array(SSH_PROMPT_BUDGET + 2).fill(ALLOW_ONCE);
  let press;
  global.__AGENT_INFO_ANSWER__ = new Promise((resolve) => { press = resolve; });
  const sign = (name) => {
    const messagePath = path.join(rig.dir, name);
    fs.writeFileSync(messagePath, `signed under the budget section: ${name}\n`);
    return rig.run(rig.sshKeygen, ['-Y', 'sign', '-f', rig.publicPath, '-n', 'git', messagePath], {
      env: { ...process.env, SSH_AUTH_SOCK: socket },
    });
  };
  const codes = [];
  for (let i = 1; i <= SSH_PROMPT_BUDGET; i += 1) {
    codes.push((await sign(`budget-${i}.txt`)).code);
  }
  rig.check(`the first ${SSH_PROMPT_BUDGET} signatures, each answered "Allow once", sign`, codes.every((code) => code === 0), `exits ${codes.join(',')}`);
  rig.check(`with ${SSH_PROMPT_BUDGET} dialogs`, global.__AGENT_DIALOGS__.length === SSH_PROMPT_BUDGET, `${global.__AGENT_DIALOGS__.length} dialogs`);

  const seventh = await sign('budget-7.txt');
  rig.check('the next one is refused: the real client fails', seventh.code !== 0, `exit ${seventh.code}`);
  rig.check('with no dialog', global.__AGENT_DIALOGS__.length === SSH_PROMPT_BUDGET, `${global.__AGENT_DIALOGS__.length} dialogs`);
  const offered = global.__AGENT_INFO_BUTTONS__.filter((buttons) => buttons.includes(RESUME_PROMPTS)).length;
  rig.check(`and one notice with "${RESUME_PROMPTS}"`, offered === 1, `${offered} notices: ${global.__AGENT_INFOS__.join(' | ')}`);
  const paused = global.__AGENT_LOG__.filter((line) => /further requests are refused without a prompt/.test(line)).length;
  rig.check('and one log line for the pause', paused === 1, global.__AGENT_LOG__.slice(-4).join(' | '));

  const before = presence();
  press(RESUME_PROMPTS);
  await settle();
  rig.check(`pressing "${RESUME_PROMPTS}" counts as presence and is logged`,
    presence() === before + 1 && global.__AGENT_LOG__.some((line) => /prompts resume — Resume Prompts was pressed/.test(line)),
    `presence ${before} -> ${presence()}; ${global.__AGENT_LOG__.slice(-2).join(' | ')}`);
  const after = await sign('budget-8.txt');
  rig.check('after it, the next request asks again', global.__AGENT_DIALOGS__.length === SSH_PROMPT_BUDGET + 1, `${global.__AGENT_DIALOGS__.length} dialogs`);
  rig.check('and, answered "Allow once", signs (exit 0)', after.code === 0, `exit ${after.code}: ${after.stderr.trim()}`);
}

module.exports = { promptBudgetResumes };
