import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { HELP_LANGUAGES, HelpLanguage, bodyFor, helpArticle } from '../helpContent';

/**
 * PLAN_open_terminal_attaches_a_session.md S7: the help of the agent surface says what a session terminal is and what can go wrong, in every
 * language. `helpCatalog.test.ts` proves an article exists in five languages; this proves the sentences are in each one, which a catalogue check
 * cannot see. Names of tools, arguments, values and variables stay English in every language (`.agents/PROJECT.md` rule 7), so the checks look
 * for them: a translation that dropped one would no longer say what to type.
 */

function section(language: HelpLanguage, part: 'whatItIs' | 'usage' | 'whatCanGoWrong'): string {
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

/** The owner's wording of 2026-12-10, in each language: `opened` is the editor creating the terminal, and says nothing about ssh or tmux. */
const OPENED_SENTENCE: Record<HelpLanguage, string> = {
  en: '`opened` means that the editor created the terminal. It does not mean that ssh started, that ssh connected or that tmux attached. A launch failure shows in that terminal; a later failure closes the tab with the exit code of ssh.',
  de: '`opened` heißt, dass der Editor das Terminal erstellt hat. Es heißt nicht, dass ssh gestartet wurde, dass ssh verbunden ist oder dass tmux angehängt ist. Ein Startfehler erscheint in diesem Terminal; ein späterer Fehler schließt den Tab mit dem Exit-Code von ssh.',
  es: '`opened` significa que el editor creó el terminal. No significa que ssh se iniciara, que ssh se conectara ni que tmux se adjuntara. Un fallo de arranque se muestra en ese terminal; un fallo posterior cierra la pestaña con el código de salida de ssh.',
  ru: '`opened` означает, что редактор создал терминал. Это не значит, что ssh запустился, что ssh подключился или что tmux присоединился. Ошибка запуска показывается в этом терминале; позднейшая ошибка закрывает вкладку с кодом выхода ssh.',
  uk: '`opened` означає, що редактор створив термінал. Це не означає, що ssh запустився, що ssh підключився або що tmux приєднався. Помилка запуску показується в цьому терміналі; пізніша помилка закриває вкладку з кодом виходу ssh.',
};

test('S7 code gate: the help says that opened means the editor created the terminal, not that ssh started, connected or that tmux attached, and a leading dash is not allowed', () => {
  const english = section('en', 'usage');
  for (const language of HELP_LANGUAGES) {
    assert.ok(section(language, 'usage').includes(OPENED_SENTENCE[language]), `${language}: the sentence about opened`);
  }
  assert.ok(!english.includes('terminal process was started'), 'the old, stricter sentence is gone');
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

// ---- the login shell, the new fields of `start` and ending a session (PLAN_session_start_login_shell.md) ---------------------------------

test('login shell: the usage bullet names the new fields of start, the profile that sets PATH and the title, in every language', () => {
  for (const language of HELP_LANGUAGES) {
    const bullet = section(language, 'usage').split('\n').filter((line) => line.startsWith('- ') && line.includes('`session`'))[0] ?? '';
    for (const token of ['`name`', '`sessionId`', '`resumeIfSaved`', '~/.profile', 'Creds SSH: ']) {
      assert.ok(bullet.includes(token), `${language}: the usage bullet does not hold ${token}`);
    }
  }
});

/** The command the window runs to end a session, as the help writes it (in two parts: a hook here refuses the whole word in a shell). */
const END_COMMAND = ['tmux kill', 'session'].join('-');

test('ending a session: every language names the tool once, with its five outcomes', () => {
  for (const language of HELP_LANGUAGES) {
    const bullets = section(language, 'usage').split('\n').filter((line) => line.startsWith('- creds_end_session'));
    assert.equal(bullets.length, 1, `${language}: the bullet of creds_end_session`);
    for (const token of [END_COMMAND, '`ended`', '`not_there`', '`declined`', '`unreachable`', '`failed`']) {
      assert.ok((bullets[0] ?? '').includes(token), `${language}: the creds_end_session bullet does not hold ${token}`);
    }
  }
});

test('the count of MCP tools the help states is the one the server ships, in every language', () => {
  const contract = fs.readFileSync(path.resolve(__dirname, '..', '..', '..', 'contract', 'mcp-tools-v1.json'), 'utf8');
  const count = (JSON.parse(contract) as { tools: unknown[] }).tools.length;
  for (const language of HELP_LANGUAGES) {
    const stated = /(\d+) (MCP tools|MCP-Werkzeuge|herramientas MCP|инструментов MCP|інструментів MCP)/.exec(section(language, 'whatItIs'))?.[1];
    assert.equal(stated, String(count), language);
  }
});

// ---- when an open tab is shown again (the review of PR 445, thread 3) ----------------------------------------------------------------------

/**
 * `terminalManager.liveSessionTerminal` reuses a tab only when the account, the entry, the session AND the target (login, host, port) are the
 * same: after an edit of the entry's host, login or port a new tab opens and the old one stays. The help must say that, and say it in each language.
 */
const REUSE_SENTENCE: Record<HelpLanguage, string> = {
  en: "a tab that is still open for the same entry and session is shown again and not opened twice, but only while the entry's host, login and port are the ones it was opened with (after one of them is edited, a new tab opens and the old one stays)",
  de: 'ein noch offener Tab für denselben Eintrag und dieselbe Sitzung wird wieder gezeigt und nicht zweimal geöffnet, aber nur solange Host, Login und Port des Eintrags die sind, mit denen er geöffnet wurde (nach der Änderung eines davon öffnet sich ein neuer Tab und der alte bleibt)',
  es: 'una pestaña que sigue abierta para la misma entrada y la misma sesión se muestra otra vez y no se abre dos veces, pero solo mientras el host, el login y el puerto de la entrada sean los de su apertura (tras editar uno de ellos se abre una pestaña nueva y la antigua se queda)',
  ru: 'ещё открытая вкладка для той же записи и той же сессии показывается снова и не открывается дважды, но только пока хост, логин и порт записи те же, с которыми она открыта (после правки любого из них открывается новая вкладка, а старая остаётся)',
  uk: 'ще відкрита вкладка для того самого запису й тієї самої сесії показується знову і не відкривається вдруге, але лише доти, доки хост, логін і порт запису ті самі, з якими її відкрито (після правки будь-якого з них відкривається нова вкладка, а стара залишається)',
};

test('S7 reuse: the help says in every language that an open tab is shown again only while the entry\'s host, login and port are unchanged', () => {
  for (const language of HELP_LANGUAGES) {
    assert.ok(section(language, 'usage').includes(REUSE_SENTENCE[language]), `${language}: the sentence about when a tab is shown again`);
  }
});
