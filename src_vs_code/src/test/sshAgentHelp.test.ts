import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { SIGNING_BUTTONS } from '../agentConsent';
import { SESSION_BIND_SINCE } from '../sshAgentProtocol';
import { FORWARDED_REQUEST_LINE, RESUME_COMMAND, RESUME_PROMPTS, UNREADABLE_MARK_LINE } from '../sshAgentTexts';
import { SSH_BUDGET_WINDOW_MS, SSH_PROMPT_BUDGET } from '../sshPromptBudget';
import { HELP_ARTICLES, HELP_LANGUAGES, HelpBody, HelpLanguage, bodyFor } from '../helpContent';
import { REPO, assertRepoRoot, read } from './repoFiles';

/**
 * What every text says the SSH signing prompt does (#197 E1.4, defect D5).
 *
 * <p>The help said <i>"a dialog per signature is the feature"</i>, the menu said <i>"(confirm every use)"</i>
 * and the README said <i>"every single use asks"</i> — all of it false since the ten-minute window shipped,
 * and all of it nowhere near a test, because a sentence is not something a compiler or a behaviour test
 * reads. The prompt now offers three answers and the help must name each of them, in every language, or a
 * person reads a promise the product does not keep.</p>
 *
 * <p>Three kinds of check, because each fails for a different reason. <b>Positive</b>: the help names every
 * button the dialog offers — the list comes from the code (`SIGNING_BUTTONS`), never from a copy, so the day
 * a button is added this goes red by itself. <b>Pattern</b>: the English texts that ship say no variant of
 * "every use asks". <b>Quoted</b>: each sentence this story replaced is absent, per language, from the file
 * that held it — a translation is the place an old promise survives longest, because nobody who reads English
 * opens it.</p>
 *
 * <p>A scan that matches nothing is the failure this file is built against, so the pattern has its own test,
 * fed each old English sentence verbatim, and every scan first asserts that it read something.</p>
 *
 * <p>Deliberately NOT scanned: `agentDoors.ts` line 87, the CLI door, which really does ask every time — it
 * mints a fresh grant per call — and whose sentence `agentDoors.test.ts` pins.</p>
 */

const SSH_AGENT = 'ssh-agent';
const WSL_RELAY = 'wsl-relay';

/** One article, in one language, as the reader gets it: every field, in one string. */
function articleText(id: string, language: HelpLanguage): string {
  const article = HELP_ARTICLES.find((one) => one.id === id);
  assert.notEqual(article, undefined, `the help has no article "${id}"`);
  const { body, fallback } = bodyFor(article as (typeof HELP_ARTICLES)[number], language);
  assert.equal(fallback, false, `${id} (${language}) is not translated — the reader would get English`);
  return Object.values(body as HelpBody).join('\n');
}

test('the help names every answer the signing prompt offers, in every language', () => {
  const missing: string[] = [];
  for (const language of HELP_LANGUAGES) {
    const text = articleText(SSH_AGENT, language);
    for (const button of SIGNING_BUTTONS) {
      if (!text.includes(button)) {
        missing.push(`${SSH_AGENT} (${language}) does not name "${button}"`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

/**
 * Every variant of "each signature asks" the old texts used. Case-insensitive; whitespace is collapsed
 * before matching because the READMEs are hard-wrapped.
 */
const EVERY_USE_ASKS: readonly RegExp[] = [
  /asks every time/i,
  /every single use/i,
  /confirm(?:ing)? every use/i,
  /(?:dialog|prompt) per signature/i,
  /every use (?:of the key )?asks/i,
  /every signature (?:still )?(?:asks|raises|is confirmed)/i,
];

/** The old English sentences, verbatim, from where each one lived. The pattern must match every one. */
const OLD_ENGLISH: readonly string[] = [
  'The SSH agent that asks every time', // helpEn.ts:184
  'and every single use opens a dialog naming the key and what it is signing', // helpEn.ts:185
  'Add to SSH Agent (confirm every use)', // package.json:756, helpEn.ts:187 and :300, README.md:1208
  'A dialog per signature is the feature', // helpEn.ts:189
  'with a confirmation dialog per signature', // helpEn.ts:209, README.md:73
  'Every signature asks you first, naming the key and what it signs.', // helpEn.ts:212
  'so `ssh` and `git` there use vault keys with a dialog per signature', // README.md:1114
  'serve from an agent with a prompt per signature', // README.md:123
  '**Every single use asks.**', // README.md:285
  '**SSH agent, confirming every use**', // README.md:41
  'every use asks first, and no `0600` file', // media/walkthrough/use.md:4
  'Every signature still asks on Windows.', // package.json:110
];

test('the scan matches every old English sentence — a scan that matches nothing proves nothing', () => {
  const unmatched = OLD_ENGLISH.filter((sentence) => !EVERY_USE_ASKS.some((pattern) => pattern.test(sentence)));
  assert.deepEqual(unmatched, [], 'these old sentences would pass the scan below unseen');
});

/** The English texts that ship: the two articles that describe the prompt, the manifest, the READMEs, the walkthrough. */
function shippedEnglishTexts(): Array<{ where: string; text: string }> {
  const files = [
    path.join(REPO, 'src_vs_code', 'package.json'),
    path.join(REPO, 'README.md'),
    path.join(REPO, 'src_vs_code', 'README.md'),
    path.join(REPO, 'src_vs_code', 'media', 'walkthrough', 'use.md'),
  ];
  assertRepoRoot(files);
  return [
    { where: `help article ${SSH_AGENT} (en)`, text: articleText(SSH_AGENT, 'en') },
    { where: `help article ${WSL_RELAY} (en)`, text: articleText(WSL_RELAY, 'en') },
    ...files.map((file) => ({ where: path.relative(REPO, file).split(path.sep).join('/'), text: read(file) })),
  ];
}

test('no shipped text says every signature asks', () => {
  const found: string[] = [];
  for (const { where, text } of shippedEnglishTexts()) {
    assert.notEqual(text.trim(), '', `${where}: read nothing — the scan below would pass on empty text`);
    const flat = text.replace(/\s+/g, ' ');
    for (const pattern of EVERY_USE_ASKS) {
      const hit = pattern.exec(flat);
      if (hit !== null) {
        found.push(`${where} still says "${hit[0]}"`);
      }
    }
  }
  assert.deepEqual(found, []);
});

/**
 * The sentences this story replaced, quoted per language. A translation keeps an old promise longest, so
 * each of the five help files is checked against ITS OWN wording — a pattern written in English cannot see
 * "jedes Mal".
 */
const REPLACED_IN_HELP: Readonly<Record<HelpLanguage, readonly string[]>> = {
  en: [
    'The SSH agent that asks every time',
    'every single use opens a dialog naming the key and what it is signing',
    'Add to SSH Agent (confirm every use)',
    'A dialog per signature is the feature',
    'with a confirmation dialog per signature',
    'Every signature asks you first, naming the key and what it signs.',
  ],
  de: [
    'Der SSH-Agent, der jedes Mal fragt',
    'jede einzelne Verwendung öffnet einen Dialog, der den Schlüssel nennt und das, was er signiert',
    'Add to SSH Agent (confirm every use)',
    'Ein Dialog pro Signatur IST die Funktion',
    'mit einem Bestätigungsdialog pro Signatur',
    'Jede Signatur fragt Sie zuerst und nennt den Schlüssel und das, was er signiert.',
  ],
  es: [
    'El agente SSH que pregunta cada vez',
    'cada uso, uno por uno, abre un diálogo que nombra la clave y lo que está firmando',
    'Add to SSH Agent (confirm every use)',
    'Un diálogo por firma ES la función',
    'con un diálogo de confirmación por firma',
    'Cada firma le pregunta antes, nombrando la clave y lo que firma.',
  ],
  ru: [
    'SSH-агент, который каждый раз спрашивает',
    'каждое использование открывает диалог с именем ключа и тем, что подписывается',
    'Add to SSH Agent (confirm every use)',
    'Диалог на каждую подпись — это и есть фича',
    'с диалогом подтверждения на каждую подпись',
    'Каждая подпись сперва спрашивает вас, называя ключ и что подписывается.',
  ],
  uk: [
    'SSH-агент, який питає щоразу',
    'кожне окреме використання відкриває діалог, який називає ключ і те, що він підписує',
    'Add to SSH Agent (confirm every use)',
    'Діалог на кожен підпис — це і є можливість',
    'з діалогом підтвердження на кожен підпис',
    'Кожен підпис спершу питає вас, називаючи ключ і те, що він підписує.',
  ],
};

const HELP_FILES: Readonly<Record<HelpLanguage, string>> = {
  en: 'helpEn.ts',
  de: 'helpDe.ts',
  es: 'helpEs.ts',
  ru: 'helpRu.ts',
  uk: 'helpUk.ts',
};

/** The old wording of the strings and comments outside the help, from where each one lived. */
const REPLACED_IN_CODE: ReadonlyArray<{ file: string; old: string }> = [
  { file: 'extension.ts', old: 'Every use asks first; see "CredsForDevs: SSH Agent" for the record.' }, // :584
  { file: 'extension.ts', old: 'keys served from memory, every use confirmed' }, // :566
  // The block moved to sshAgentWiring.ts (E2.1): the same old strings must not come back in its new home.
  { file: 'sshAgentWiring.ts', old: 'Every use asks first; see "CredsForDevs: SSH Agent" for the record.' },
  { file: 'sshAgentWiring.ts', old: 'keys served from memory, every use confirmed' },
  { file: 'agentDoors.ts', old: 'ssh and git inside WSL can use this key, with a dialog per signature.' }, // :103
  { file: 'commands/agentCommands.ts', old: 'every use of the key asks first.' }, // :679
  { file: 'sshProgram.ts', old: 'serving keys from memory with a dialog per signature' }, // :10
  { file: 'sshAgentServer.ts', old: 'asking a human before every signature' }, // :20
  { file: 'sshAgentManager.ts', old: 'The dialog in front of every signature.' }, // :319
  // The prompt moved to sshSignPrompt.ts (E3.1): the same old string must not come back in its new home.
  { file: 'sshSignPrompt.ts', old: 'The dialog in front of every signature.' },
];

test('no replaced sentence survives, in any language of the help', () => {
  const survivors: string[] = [];
  for (const language of HELP_LANGUAGES) {
    const file = path.join(REPO, 'src_vs_code', 'src', HELP_FILES[language]);
    assertRepoRoot([file]);
    const source = read(file);
    assert.match(source, /ssh-agent/, `${HELP_FILES[language]}: read nothing of the help — wrong file?`);
    for (const old of REPLACED_IN_HELP[language]) {
      if (source.includes(old)) {
        survivors.push(`${HELP_FILES[language]} still says "${old}"`);
      }
    }
  }
  assert.deepEqual(survivors, []);
});

test('no replaced sentence survives in the code that shows or documents the prompt', () => {
  const survivors: string[] = [];
  for (const { file, old } of REPLACED_IN_CODE) {
    const target = path.join(REPO, 'src_vs_code', 'src', file);
    assertRepoRoot([target]);
    const source = read(target).replace(/\s*\r?\n\s*(?:\/\/|\*)?\s*/g, ' ');
    assert.notEqual(source.trim(), '', `${file}: read nothing`);
    if (source.includes(old)) {
      survivors.push(`${file} still says "${old}"`);
    }
  }
  assert.deepEqual(survivors, []);
});

/**
 * A command title must not promise what a window can switch off (#197 E1.4 review, M1). "Add to SSH Agent
 * (asks before signing)" was read as "every signature asks" — false while a 10-minute window is open. The
 * title is the plain command name; what the prompt offers is said in the help, once.
 */
const TITLE_PROMISES_ASKING = /Add to SSH Agent \([^)]*(?:asks|confirm)[^)]*\)/i;

test('the guard on command titles matches the two promises the title once made', () => {
  assert.match('Add to SSH Agent (asks before signing)', TITLE_PROMISES_ASKING);
  assert.match('Add to SSH Agent (confirm every use)', TITLE_PROMISES_ASKING);
  assert.doesNotMatch('Add to SSH Agent', TITLE_PROMISES_ASKING);
});

test('no command title, README or help language puts "asks before signing" after Add to SSH Agent', () => {
  const found: string[] = [];
  const manifest = path.join(REPO, 'src_vs_code', 'package.json');
  const files = [
    manifest,
    path.join(REPO, 'README.md'),
    path.join(REPO, 'src_vs_code', 'README.md'),
    ...HELP_LANGUAGES.map((language) => path.join(REPO, 'src_vs_code', 'src', HELP_FILES[language])),
  ];
  assertRepoRoot(files);
  for (const file of files) {
    const text = read(file);
    assert.notEqual(text.trim(), '', `${file}: read nothing — the scan below would pass on empty text`);
    const hit = TITLE_PROMISES_ASKING.exec(text);
    if (hit !== null) {
      found.push(`${path.relative(REPO, file).split(path.sep).join('/')} still says "${hit[0]}"`);
    }
  }
  assert.deepEqual(found, []);
  const commands = (JSON.parse(read(manifest)) as { contributes: { commands: Array<{ title: string }> } }).contributes
    .commands;
  assert.ok(commands.some((command) => command.title === 'Add to SSH Agent'), 'the command is not in the manifest');
});

/**
 * H1 (#260): the prompt budget is a behaviour a person meets — a key that stops asking — so every language of the
 * article names its button and its number, read from the code, and says a window is not affected by it.
 */
test('H1 the help names the prompt budget — Resume Prompts and the number of prompts — in every language', () => {
  const budget = new RegExp(String.raw`(?<!\d)${SSH_PROMPT_BUDGET}(?!\d)`);
  const minutes = new RegExp(String.raw`(?<!\d)${SSH_BUDGET_WINDOW_MS / 60_000}(?!\d)`);
  const missing: string[] = [];
  for (const language of HELP_LANGUAGES) {
    const text = articleText(SSH_AGENT, language);
    for (const [what, found] of [
      [RESUME_PROMPTS, text.includes(RESUME_PROMPTS)],
      [`the number ${SSH_PROMPT_BUDGET}`, budget.test(text)],
      [`the number ${SSH_BUDGET_WINDOW_MS / 60_000}`, minutes.test(text)],
    ] as const) {
      if (!found) {
        missing.push(`${SSH_AGENT} (${language}) does not name ${what}`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

/**
 * H3 (#270): a vault lock in ANY VS Code window of the profile ends the SSH windows of every window. Each of the three
 * articles that says what a lock ends names the PROFILE, in every language — the word a reader needs to tell "this
 * window" from "every window of mine" — and names it in a sentence that names the lock. One pattern per language; none
 * of the three articles named a profile before.
 *
 * <p>What this proves, exactly: in each language each article HOLDS such a sentence. It does not prove that the
 * article holds no other sentence that says "this window only": that scan is R-c of `sshAgentWords.test.ts`, and R-c
 * reads the English texts alone.</p>
 */
const PROFILE_WORD: Readonly<Record<HelpLanguage, RegExp>> = {
  en: /\bprofile\b/,
  de: /Profils?\b/,
  es: /\bperfil\b/,
  ru: /профил[ья]/,
  uk: /профіл[юь]/,
};

/** The stem of "lock", "locking", "auto-lock" per language. */
const LOCK_WORD: Readonly<Record<HelpLanguage, RegExp>> = {
  en: /\block/i,
  de: /sperr/i,
  es: /bloque/i,
  ru: /блокир/i,
  uk: /блокув/i,
};

/** Does ONE sentence of the text name the lock and the profile together? Emphasis is removed, as a reader sees it. */
function lockNamesTheProfile(text: string, language: HelpLanguage): boolean {
  const sentences = text.replace(/\*/g, '').split(/(?<=[.;])\s+/);
  return sentences.some((sentence) => PROFILE_WORD[language].test(sentence) && LOCK_WORD[language].test(sentence));
}

test('H3 the help says a lock reaches every VS Code window of the profile — protection, ssh-agent and wsl-relay, in every language', () => {
  const missing: string[] = [];
  for (const language of HELP_LANGUAGES) {
    for (const id of ['protection', SSH_AGENT, WSL_RELAY]) {
      if (!lockNamesTheProfile(articleText(id, language), language)) {
        missing.push(`${id} (${language}) has no sentence that names the lock and the profile it reaches`);
      }
    }
  }
  assert.deepEqual(missing, []);
});

test('H3c the profile named in ANOTHER sentence than the lock is not the claim — in every language', () => {
  // The word "profile" also stands where it has nothing to do with a lock (sync: "one file per profile").
  const apart: Readonly<Record<HelpLanguage, string>> = {
    en: 'A lock ends the windows. Sync merges one file per profile.',
    de: 'Eine Sperre beendet die Fenster. Eine Datei pro Profil.',
    es: 'Un bloqueo cierra las ventanas. Un archivo por perfil.',
    ru: 'Блокировка закрывает окна. Один файл на профиль.',
    uk: 'Блокування закриває вікна. Один файл на профіль.',
  };
  for (const language of HELP_LANGUAGES) {
    assert.equal(lockNamesTheProfile(apart[language], language), false, `${language}: two sentences were read as one claim`);
    assert.equal(lockNamesTheProfile(apart[language].replace('. ', ', '), language), true, `${language}: the patterns do not see the claim in one sentence`);
  }
});

test('H3b the ssh-agent article says to reload every VS Code window after an update, in every language', () => {
  // An older window neither tells the others nor hears them (#270, Q7): the one sentence that names the limit.
  const reload: Readonly<Record<HelpLanguage, RegExp>> = {
    en: /reload every VS Code window/,
    de: /jedes VS-Code-Fenster neu/,
    es: /recargue todas las ventanas de VS Code/,
    ru: /перезагрузите каждое окно VS Code/,
    uk: /перезавантажте кожне вікно VS Code/,
  };
  const missing = HELP_LANGUAGES.filter((language) => !reload[language].test(articleText(SSH_AGENT, language)));
  assert.deepEqual(missing, []);
});

/** H2 (#260, coai code round finding 1): the way back after the notice is closed is named in every language. */
test('H2 the help names Resume SSH Agent Prompts, the way back once the notice is closed, in every language', () => {
  const missing = HELP_LANGUAGES.filter((language) => !articleText(SSH_AGENT, language).includes(RESUME_COMMAND));
  assert.deepEqual(missing, []);
});

/** One field of one article in one language. */
function fieldText(id: string, field: keyof HelpBody, language: HelpLanguage): string {
  const article = HELP_ARTICLES.find((one) => one.id === id);
  assert.notEqual(article, undefined, `the help has no article "${id}"`);
  const { body, fallback } = bodyFor(article as (typeof HELP_ARTICLES)[number], language);
  assert.equal(fallback, false, `${id} (${language}) is not translated — the reader would get English`);
  return (body as HelpBody)[field];
}

/**
 * The three paragraphs that say what a long login window covers (#271). Each must state the exclusion of a request
 * marked as forwarded AND what carries no mark — the plan round's finding 0: no text promises more than the mark gives.
 */
const FORWARDED_PARAGRAPHS: ReadonlyArray<{ id: string; field: keyof HelpBody }> = [
  { id: SSH_AGENT, field: 'usage' },
  { id: SSH_AGENT, field: 'whatCanGoWrong' },
  { id: WSL_RELAY, field: 'usage' },
];

/**
 * What every one of them names, in every language: the forwarding that is marked, whose mark it is (the version is
 * read from the code), and the two written-out ways a socket travels with no mark. Commands are not translated.
 */
const FORWARDED_NAMES: readonly string[] = ['`ssh -A`', `OpenSSH ${SESSION_BIND_SINCE}`, '`ssh -R`', '`socat`'];

test('H7 every language says a long window does not cover a request marked as forwarded, whose mark it is, and what carries none', () => {
  const missing: string[] = [];
  for (const language of HELP_LANGUAGES) {
    for (const { id, field } of FORWARDED_PARAGRAPHS) {
      const text = fieldText(id, field, language);
      missing.push(...FORWARDED_NAMES.filter((name) => !text.includes(name)).map((name) => `${id}.${field} (${language}) does not name ${name}`));
    }
  }
  assert.deepEqual(missing, []);
});

/**
 * H3 (#440): the agent reads the format `ssh-keygen` writes. Every language names that format by the line a person sees
 * in the file, and gives the step for a key under its own passphrase — on a copy — with the menu's own name for the PIN.
 */
const KEY_FORMAT_NAMES: readonly string[] = ['BEGIN OPENSSH PRIVATE KEY', 'ssh-keygen -p -f', 'Protect with a PIN…'];

test('H3 the help names the OpenSSH key format, the passphrase step and Protect with a PIN…, in every language', () => {
  const missing: string[] = [];
  for (const language of HELP_LANGUAGES) {
    const text = articleText(SSH_AGENT, language);
    missing.push(...KEY_FORMAT_NAMES.filter((name) => !text.includes(name)).map((name) => `${SSH_AGENT} (${language}) does not name ${name}`));
  }
  assert.deepEqual(missing, []);
});

test('H8 every language names the line a forwarded request\'s prompt carries, in the prompt\'s own English', () => {
  const missing = HELP_LANGUAGES.filter((language) => !fieldText(SSH_AGENT, 'usage', language).includes('*Forwarded request*'));
  assert.deepEqual(missing, []);
  assert.ok(FORWARDED_REQUEST_LINE.startsWith('Forwarded request:'), 'the words the help quotes are the words the prompt begins with');
});

test('H8b every language names the line of a connection whose mark could not be read, and English says it is asked the same way', () => {
  const missing = HELP_LANGUAGES.filter((language) => !fieldText(SSH_AGENT, 'usage', language).includes('*Unreadable session mark*'));
  assert.deepEqual(missing, []);
  assert.ok(UNREADABLE_MARK_LINE.startsWith('Unreadable session mark:'), 'the words the help quotes are the words the prompt begins with');
  assert.ok(
    fieldText(SSH_AGENT, 'usage', 'en').includes('A connection that sends a mark the agent cannot read is asked the same way: its prompt says *Unreadable session mark*.'),
    fieldText(SSH_AGENT, 'usage', 'en'),
  );
});

test('H9 the English help says the exclusion, its limit and its exceptions in so many words', () => {
  const usage = fieldText(SSH_AGENT, 'usage', 'en');
  assert.ok(usage.includes('is never covered by a long window either'), usage);
  assert.ok(usage.includes('**Allow for 10 minutes** still covers it. That mark is written by'), 'the short window still covers a forwarded request');
  for (const { id, field } of FORWARDED_PARAGRAPHS) {
    const text = fieldText(id, field, 'en');
    assert.match(text, /an older `ssh`, another client/i, `${id}.${field}: the clients that send no mark`);
    assert.match(text, /container mount/, `${id}.${field}: a socket mounted into a container`);
    assert.match(text, /no mark/, `${id}.${field}: says why they are covered`);
  }
});

/** The WSL article's unconditional promise, per language: "any SSH login with it", straight into the lock sentence. */
const ANY_LOGIN_UNCONDITIONAL: Readonly<Record<HelpLanguage, string>> = {
  en: 'any SSH login with it. Locking',
  de: 'jeden SSH-Login mit diesem Schlüssel. Das Sperren',
  es: 'cualquier inicio de sesión SSH con ella. Bloquear',
  ru: 'любой вход по SSH с ним. Блокировка',
  uk: 'будь-який вхід по SSH із ним. Блокування',
};

test('H10 no language still says a login window covers ANY SSH login through the relay', () => {
  const survivors = HELP_LANGUAGES.filter((language) => fieldText(WSL_RELAY, 'usage', language).includes(ANY_LOGIN_UNCONDITIONAL[language]));
  assert.deepEqual(survivors, []);
  for (const language of HELP_LANGUAGES) {
    assert.match(fieldText(WSL_RELAY, 'usage', language), /SSH/, `${language}: read nothing of the article`);
  }
});

test('H3 the Russian and the Ukrainian paragraph on key formats call the vault «сейф»', () => {
  for (const language of ['ru', 'uk'] as const) {
    const paragraph = articleText(SSH_AGENT, language).split('\n').find((one) => one.includes('BEGIN OPENSSH PRIVATE KEY')) ?? '';
    assert.match(paragraph, /сейф/, `${language}: the paragraph that names the format does not say «сейф»`);
    assert.doesNotMatch(paragraph, /хранилищ|сховищ/, `${language}: the vault is «сейф» in this product`);
  }
});

/**
 * The command as every text shows it: whole, with a quoted example path. `-f <the copy>` pasted into a shell is a
 * redirection. And with no `-N ""`: Windows PowerShell 5.1 drops an empty argument on the way to a program (measured:
 * `ssh-keygen` then ends with "Too many arguments" and its usage text), so the command asks, and the text says what to answer.
 */
const PASSPHRASE_COMMAND = 'ssh-keygen -p -f "id_ed25519-copy"';
const ANGLE_PLACEHOLDER = /ssh-keygen -p[^`\n]*-f\s+</;
const EMPTY_ARGUMENT = /ssh-keygen -p[^`\n]*-N/;
/** The key to press when `ssh-keygen` asks for the new passphrase; its name is the same word in every language. */
const ENTER_KEY = /\bEnter\b/;

/** The texts that show the passphrase step: the SSH agent article in every language, and the extension's README. */
function passphraseStepTexts(): Array<{ where: string; text: string }> {
  const readme = path.join(REPO, 'src_vs_code', 'README.md');
  assertRepoRoot([readme]);
  return [
    ...HELP_LANGUAGES.map((language) => ({ where: `help article ${SSH_AGENT} (${language})`, text: articleText(SSH_AGENT, language) })),
    { where: 'src_vs_code/README.md', text: read(readme) },
  ];
}

/** What follows the command, up to the end of its paragraph (a README paragraph is wrapped: up to the next list item). */
const afterTheCommand = (text: string): string => (text.split(PASSPHRASE_COMMAND)[1] ?? '').split(/\n\s*\n|\n- /)[0];

test('H3 the passphrase step can be pasted: a quoted example path in the help of every language and in the README, never a <placeholder>', () => {
  assert.match('run `ssh-keygen -p -f <the copy>`', ANGLE_PLACEHOLDER, 'the scan matches the form it bans');
  assert.match('run `ssh-keygen -p -N "" -f <the copy>`', ANGLE_PLACEHOLDER, 'and the older form');
  const wrong = passphraseStepTexts().flatMap(({ where, text }) => {
    const rows: Array<[boolean, string]> = [
      [text.includes(PASSPHRASE_COMMAND), `${where} does not show ${PASSPHRASE_COMMAND}`],
      [!ANGLE_PLACEHOLDER.test(text), `${where} shows the command with a <placeholder>`],
      [/`id_ed25519-copy`/.test(text), `${where} does not say what the example path stands for`],
    ];
    return rows.filter(([holds]) => !holds).map(([, said]) => said);
  });
  assert.deepEqual(wrong, []);
});

test('H3 the passphrase step works in every shell: no empty argument, and the text says what to answer when ssh-keygen asks', () => {
  assert.match('with `ssh-keygen -p -N "" -f "id_ed25519-copy"`', EMPTY_ARGUMENT, 'the scan matches the form it bans');
  const wrong = passphraseStepTexts().flatMap(({ where, text }) => {
    const rows: Array<[boolean, string]> = [
      [!EMPTY_ARGUMENT.test(text), `${where} shows the command with -N: Windows PowerShell 5.1 drops the empty argument after it`],
      [ENTER_KEY.test(afterTheCommand(text)), `${where} does not say, after the command, to press Enter for an empty new passphrase`],
    ];
    return rows.filter(([holds]) => !holds).map(([, said]) => said);
  });
  assert.deepEqual(wrong, []);
});

/**
 * The advice the agent gave until #440, and the sentence around it. `ssh-keygen -p -m PKCS8` leaves an Ed25519 key in
 * the OpenSSH format (measured 2026-12-06: OpenSSH 10.2p1, and OpenSSH for Windows 9.5p2), so no text may send a
 * person there again.
 */
const OLD_FORMAT_ADVICE: readonly RegExp[] = [/-m PKCS8/, /which this agent\s+cannot read/, /To convert a\s+copy/];
const OLD_FORMAT_REFUSAL =
  'it is stored in the OpenSSH format (`-----BEGIN OPENSSH PRIVATE KEY-----`), which this agent cannot read — `ssh-keygen` ' +
  'has written that format by default since OpenSSH 7.8, so most keys are in it. To convert a copy: save the key to a ' +
  'file, run `ssh-keygen -p -m PKCS8 -N "" -f <file>`, and paste the result back into this entry with Edit.';

test('H3 the scan matches the old refusal with each of its patterns — a scan that matches nothing proves nothing', () => {
  assert.deepEqual(OLD_FORMAT_ADVICE.filter((pattern) => !pattern.test(OLD_FORMAT_REFUSAL)).map(String), []);
});

test('H3 no shipped text and no reader of key text keeps the advice to convert the key', () => {
  const sources = ['sshKeyParse.ts', 'sshKeyOpenSsh.ts'].map((file) => path.join(REPO, 'src_vs_code', 'src', file));
  assertRepoRoot(sources);
  const texts = [
    ...shippedEnglishTexts(),
    ...HELP_LANGUAGES.map((language) => ({ where: `help article ${SSH_AGENT} (${language})`, text: articleText(SSH_AGENT, language) })),
    ...sources.map((file) => ({ where: path.relative(REPO, file).split(path.sep).join('/'), text: read(file) })),
  ];
  const found: string[] = [];
  for (const { where, text } of texts) {
    assert.notEqual(text.trim(), '', `${where}: read nothing — the scan would pass on empty text`);
    found.push(...OLD_FORMAT_ADVICE.filter((pattern) => pattern.test(text)).map((pattern) => `${where} still matches ${String(pattern)}`));
  }
  assert.deepEqual(found, []);
});
