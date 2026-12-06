import assert from 'node:assert/strict';
import { test } from 'node:test';
import { HELP_LANGUAGES, HelpLanguage, bodyFor, helpArticle } from '../helpContent';

/**
 * PLAN_open_terminal_attaches_a_session.md S7: the help of the agent surface says what a session terminal is and what can go wrong, in every
 * language. `helpCatalog.test.ts` proves an article exists in five languages; this proves the sentences are in each one, which a catalogue check
 * cannot see. Names of tools, arguments, values and variables stay English in every language (`.agents/PROJECT.md` rule 7), so the checks look
 * for them: a translation that dropped one would no longer say what to type.
 */

function section(language: HelpLanguage, part: 'usage' | 'whatCanGoWrong'): string {
  const article = helpArticle('agent-surface');
  assert.ok(article !== undefined, 'no article agent-surface');
  const shown = bodyFor(article, language);
  assert.equal(shown.fallback, false, `agent-surface: ${language} falls back to English`);
  return shown.body[part] ?? '';
}

/** What the usage bullet must carry, as written: the tool, the two arguments' words, the answer's three fields and the variable. */
const USAGE_TOKENS = ['creds_open_terminal', '`session`', 'tmux', 'create-or-attach', 'attach-only', '`terminal`', '`reused`', '`window`', '`opened`', 'CREDS_WINDOW'];

/** What the can-go-wrong bullet must carry: the exit codes the person will see, and the variable. */
const TROUBLE_TOKENS = ['127', '255', 'tmux', 'CREDS_WINDOW'];

test('S7: the agent surface says what a session terminal is, in every language', () => {
  for (const language of HELP_LANGUAGES) {
    const usage = section(language, 'usage');
    for (const token of USAGE_TOKENS) {
      assert.ok(usage.includes(token), `${language}: the usage of agent-surface does not hold ${token}`);
    }
  }
});

test('S7: and what can go wrong with one, in every language', () => {
  for (const language of HELP_LANGUAGES) {
    const trouble = section(language, 'whatCanGoWrong');
    for (const token of TROUBLE_TOKENS) {
      assert.ok(trouble.includes(token), `${language}: what can go wrong with agent-surface does not hold ${token}`);
    }
  }
});

test('S7: each language says it once, as one bullet of its own', () => {
  for (const language of HELP_LANGUAGES) {
    const usageBullets = section(language, 'usage').split('\n').filter((line) => line.startsWith('- ') && line.includes('`session`'));
    const troubleBullets = section(language, 'whatCanGoWrong').split('\n').filter((line) => line.startsWith('- ') && line.includes('CREDS_WINDOW'));

    assert.equal(usageBullets.length, 1, `${language}: the usage bullet`);
    assert.equal(troubleBullets.length, 1, `${language}: the trouble bullet`);
  }
});

test('S7 code gate: the help says that opened means a started process, not a connected ssh or an attached tmux, and a leading dash is not allowed', () => {
  const english = section('en', 'usage');
  assert.ok(english.includes('`opened` means that the terminal process was started, not that ssh connected or that tmux attached'), 'the English sentence');
  assert.ok(english.includes('VS Code, where the tab closes with the exit code of ssh'), 'where a later failure shows');
  assert.ok(english.includes('cannot begin with "-"'), 'the leading dash');
  for (const language of HELP_LANGUAGES) {
    assert.ok((section(language, 'usage').match(/"-"/gu) ?? []).length >= 2, `${language}: the dash is named in the alphabet and again as a first character`);
  }
});

// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) ------------------------------------------------------

test('S7 start: the help says in every language that a NEW session starts Claude Code with start, what its three fields are, and that an existing session is only attached', () => {
  for (const language of HELP_LANGUAGES) {
    const bullet = section(language, 'usage').split('\n').filter((line) => line.startsWith('- ') && line.includes('`session`'))[0] ?? '';
    for (const token of ['`start`', '`program`', '"claude"', '`resume`', '`folder`', 'Claude Code', '`create-or-attach`', '`session`']) {
      assert.ok(bullet.includes(token), `${language}: the usage bullet does not hold ${token}`);
    }
    assert.ok(bullet.includes('/ . _ - + @'), `${language}: the folder alphabet`);
  }
});

test('S7 start: and what goes wrong when claude is not on the host, in every language', () => {
  for (const language of HELP_LANGUAGES) {
    const bullet = section(language, 'whatCanGoWrong').split('\n').filter((line) => line.startsWith('- ') && line.includes('CREDS_WINDOW'))[0] ?? '';
    assert.ok(bullet.includes('`claude`') && bullet.includes('`start`'), `${language}: the trouble bullet does not name claude and start`);
  }
});
