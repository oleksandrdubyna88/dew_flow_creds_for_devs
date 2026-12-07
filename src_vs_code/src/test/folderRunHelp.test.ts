import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { HELP_LANGUAGES, HelpLanguage, bodyFor, helpArticle } from '../helpContent';
import { articleHtml } from '../helpPage';

/**
 * The folder run in the help, in every language it claims (S4 of `PLAN_terminal_folder_run.md`).
 *
 * <p>`bodyFor` marks a MISSING translation and never a stale one, so a language still silent about the folder run is a
 * complete, non-fallback body that every other test rewards. UI labels and commands stay English and byte-exact in all
 * five (`CLAUDE.md` rule 7): somebody reading German still has to find the button, and to paste the command.</p>
 */

const ID = 'basics';

function whole(language: HelpLanguage): string {
  const article = helpArticle(ID);
  assert.ok(article !== undefined, `no article ${ID}`);
  const shown = bodyFor(article, language);
  assert.equal(shown.fallback, false, `${language} falls back to English`);
  return Object.values(shown.body).join('\n\n');
}

const VERBATIM: readonly string[] = [
  'Run in Folder…',
  '**Run**',
  'Close Open Terminals and Run',
  'Check all',
  'Uncheck all',
  'Expand all',
  '`skip`',
  'not approved',
  'Type It Anyway',
  'Depends on',
  'Execute what is executable first',
  'Started by',
  'Runs on',
  '{name}',
  "{na''me}",
  'tmux new -A -s {name}',
  "tmux attach -t '={name}'",
  '-t foo',
  'foobar',
  'a.b:c',
  'a_b_c',
  'tmux 3.6',
  'pwsh',
  'PowerShell 7',
  'Windows PowerShell 5.1',
  'Creds: before <folder>',
];

/** What the native question said and the picker does not (#463, D15): no language may still say it. */
const GONE: readonly string[] = ['32 lines', '4000', 'part 1 of 4', '*Next*', '99'];

/**
 * A control character · the lines do not wait · our own line seen to finish · without integration every time · a dependency never
 * exits · tmux only detaches; and since #463: the subfolders are listed · `skip` · only the search's matches · remembered on
 * this computer · green until a Run · a line not approved opens when ticked. (The by-hand `ssh -t <host> …` paragraph and its "local
 * window on Windows" pins left with E2.S1, which replaced that advice with the *Runs over SSH* field.)
 */
const OWN_WORDS: Readonly<Record<HelpLanguage, readonly RegExp[]>> = {
  en: [/control character/, /do not wait for each other/, /typed a line there and saw that command finish/, /without shell integration it asks every time/, /never exits/, /only detaches/, /and of its subfolders, at any depth/, /named exactly `skip` is left out/, /only the entries the tree shows for it are listed/, /remembered on this computer/, /marked green and \*new\* until/, /opens itself when you tick it/],
  de: [/Steuerzeichen/, /warten nicht aufeinander/, /Zeile getippt und diesen Befehl hat enden sehen/, /ohne Shell-Integration jedes Mal/, /nie endet/, /trennt sich nur/, /und seiner Unterordner, in jeder Tiefe/, /genau `skip` heißt, bleibt mit allem darin weg/, /nur die Einträge aufgeführt, die der Baum dafür zeigt/, /auf diesem Computer gemerkt/, /grün und \*new\* markiert, bis/, /öffnet sich selbst, wenn Sie sie ankreuzen/],
  es: [/carácter de control/, /no se esperan entre sí/, /escribió allí una línea y vio terminar ese comando/, /sin integración de shell, cada vez/, /nunca termina/, /solo se desconecta/, /y de sus subcarpetas, a cualquier profundidad/, /se llama exactamente `skip` queda fuera/, /solo se listan las entradas que el árbol muestra para ella/, /se recuerdan en este equipo/, /se marca en verde y \*new\* hasta/, /se abre sola cuando la marca/],
  ru: [/управляющим символом/, /не ждут друг друга/, /ввело там строку и увидело завершение этой команды/, /без интеграции с оболочкой — каждый раз/, /никогда не завершается/, /только отсоединяется/, /и всех её подпапок, на любой глубине/, /называется ровно `skip`, пропускается/, /перечислены только записи, которые дерево показывает для него/, /запоминаются на этом компьютере/, /отмечается зелёным и \*new\*, пока/, /раскрывается сама, когда вы её отмечаете/],
  uk: [/керувальним символом/, /не чекають один на одного/, /ввело там рядок і побачило завершення цієї команди/, /без інтеграції з оболонкою — щоразу/, /ніколи не завершується/, /лише від'єднується/, /і всіх її підпапок, на будь-якій глибині/, /називається саме `skip`, пропускається/, /перелічено лише записи, які дерево показує для нього/, /запам'ятовуються на цьому комп'ютері/, /позначається зеленим і \*new\*, доки/, /розгортається сам, коли ви його позначаєте/],
};

/** The security review of #463: nothing in skip runs, not as a dependency either, and a look-alike name is shown as one. */
const SKIP_RULE: Readonly<Record<HelpLanguage, readonly RegExp[]>> = {
  en: [/not even as a dependency/, /only looks like `skip`/],
  de: [/auch nicht als Abhängigkeit/, /nur wie `skip` aussieht/],
  es: [/ni siquiera como dependencia/, /solo parece `skip`/],
  ru: [/даже как зависимость/, /только похоже на `skip`/],
  uk: [/навіть як залежність/, /лише схоже на `skip`/],
};

/** The CodeRabbit review of #469: a new row stays green until a Run (Cancel saves nothing); a lock or a sign-out after Run types nothing. */
const RUN_ONLY: Readonly<Record<HelpLanguage, readonly RegExp[]>> = {
  en: [/marked green and \*new\* until you press \*\*Run\*\* again; \*Cancel\* saves nothing/, /even one undone before the lines are typed, and a sign-out type none of the ticked lines/, /no dependency step starts after it; a step already typed is not taken back/],
  de: [/grün und \*new\* markiert, bis Sie wieder \*\*Run\*\* drücken; \*Cancel\* speichert nichts/, /auch eine, die vor dem Tippen wieder aufgehoben wurde, und eine Abmeldung tippen keine der angekreuzten Zeilen/, /danach startet kein Schritt der Abhängigkeiten mehr/],
  es: [/se marca en verde y \*new\* hasta que vuelva a pulsar \*\*Run\*\*; \*Cancel\* no guarda nada/, /aunque se deshaga antes de escribir las líneas, y un cierre de sesión no escriben ninguna de las líneas marcadas/, /después no empieza ningún paso de las dependencias/],
  ru: [/отмечается зелёным и \*new\*, пока вы снова не нажмёте \*\*Run\*\*; \*Cancel\* ничего не сохраняет/, /даже снятая до ввода строк, и выход из аккаунта не вводят ни одной отмеченной строки/, /после этого не начинается ни один шаг зависимостей/],
  uk: [/позначається зеленим і \*new\*, доки ви знову не натиснете \*\*Run\*\*; \*Cancel\* нічого не зберігає/, /навіть зняте до введення рядків, і вихід з облікового запису не вводять жодного позначеного рядка/, /після цього не починається жоден крок залежностей/],
};

test('every_language_says_that_only_run_saves_the_ticks_and_that_a_lock_or_sign_out_after_run_types_nothing', () => {
  for (const language of HELP_LANGUAGES) {
    const text = whole(language);
    assert.deepEqual(RUN_ONLY[language].filter((words) => !words.test(text)).map(String), [], language);
  }
});

test('every_language_says_that_nothing_in_skip_runs_not_even_as_a_dependency', () => {
  for (const language of HELP_LANGUAGES) {
    const text = whole(language);
    assert.deepEqual(SKIP_RULE[language].filter((words) => !words.test(text)).map(String), [], language);
  }
});

test('no_language_still_describes_the_question_in_parts', () => {
  for (const language of HELP_LANGUAGES) {
    const text = whole(language);
    assert.deepEqual(GONE.filter((words) => text.includes(words)), [], language);
  }
});

test('every_language_holds_the_labels_and_the_commands_byte_for_byte', () => {
  assert.ok(HELP_LANGUAGES.length >= 5, 'the catalog lost a language');
  for (const language of HELP_LANGUAGES) {
    const text = whole(language);
    assert.deepEqual(VERBATIM.filter((label) => !text.includes(label)), [], language);
  }
});

test('every_language_says_it_in_its_own_words', () => {
  for (const language of HELP_LANGUAGES) {
    const text = whole(language);
    assert.deepEqual(OWN_WORDS[language].filter((words) => !words.test(text)).map(String), [], language);
  }
});

test('every_language_renders_the_two_headings_as_emphasis', () => {
  for (const language of HELP_LANGUAGES) {
    const html = articleHtml(ID, language);
    assert.ok(html.includes('<strong>Run in Folder…</strong>'), language);
    assert.ok(html.includes('<strong>tmux.</strong>'), language);
  }
});

test('the_title_is_covered_by_the_article_and_no_excuse_is_left', () => {
  assert.ok(whole('en').toLowerCase().includes('run in folder'), 'the words helpCoverage looks for');
  const coverage = fs.readFileSync(path.resolve(__dirname, '..', '..', 'src', 'test', 'helpCoverage.test.ts'), 'utf8');
  assert.equal(coverage.includes('credSshManager.runFolder'), false, 'so an entry here would excuse the title');
});
