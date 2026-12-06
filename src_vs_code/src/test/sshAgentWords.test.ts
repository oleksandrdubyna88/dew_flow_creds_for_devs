import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { ALLOW_LONGER, ALLOW_WINDOW } from '../agentConsent';
import { HELP_ARTICLES, HELP_LANGUAGES, HelpArticle, HelpBody, HelpLanguage, bodyFor } from '../helpContent';
import { SIGN_ORIGINS } from '../sshAgentProtocol';
import {
  AGENT_SERVED_NOTE,
  CROSSING_NOTICE,
  KEYS_SERVED_NOTICE,
  RELAY_ROW_DETAIL,
  SigningPrompt,
  lockSignalUnreadableWarning,
  lockedElsewhereNotice,
  loginWindowsEndedNotice,
  longerItems,
  othersNotToldError,
  signingText,
} from '../sshAgentTexts';
import { REPO, assertRepoRoot, read } from './repoFiles';

/**
 * What every USER-FACING text says the signing prompt offers, now that it offers four answers (#197 E3.4, defect D5).
 *
 * <p>E1.4 made the texts name the three answers of 1.14; 1.16.0 adds <i>Allow longer…</i>, and a text that still
 * says "once, or for 10 minutes" is a promise the prompt no longer describes. This suite reads STRINGS only — help
 * fields, README and markdown paragraphs, `package.json` fields and the exported constants — never source text, so
 * rewording a code comment can neither fail it nor satisfy it (coai plan-gate finding 3). <b>The labels stay English
 * in every language</b> (CLAUDE.md rule 7): the test asks for the English label inside a German, Russian, Spanish
 * and Ukrainian sentence.</p>
 *
 * <p>Two rules, and the cases a scan could miss. <b>R-a</b>: a help field that names <i>Allow for 10 minutes</i> also
 * names <i>Allow longer…</i>. <b>R-b</b>: an English unit that talks about the 10-minute window also names the longer
 * one. <b>A scan that matches nothing proves nothing</b>, so each rule has a companion that feeds it the old sentences
 * it was written for, and every scan first asserts it read something.</p>
 */

/** The articles that describe what the prompt offers. */
const PROMPT_ARTICLES = ['ssh-agent', 'wsl-relay', 'protection'] as const;

/** One user-facing string and where it lives, so a failure names the place. */
interface Unit {
  readonly where: string;
  readonly text: string;
}

function articleOf(id: string): HelpArticle {
  const article = HELP_ARTICLES.find((one) => one.id === id);
  assert.notEqual(article, undefined, `the help has no article "${id}"`);
  return article as HelpArticle;
}

/** Every field of one article in one language, as separate units — the reader gets each field on its own. */
function helpFields(id: string, language: HelpLanguage): Unit[] {
  const { body, fallback } = bodyFor(articleOf(id), language);
  assert.equal(fallback, false, `${id} (${language}) is not translated — the reader would get English`);
  return Object.entries(body as HelpBody).map(([field, text]) => ({ where: `${id} (${language}) ${field}`, text }));
}

function articleText(id: string, language: HelpLanguage): string {
  return helpFields(id, language)
    .map((unit) => unit.text)
    .join('\n');
}

/** R-a: the units that name the 10-minute answer and not the longer one. */
function windowWithoutLonger(units: readonly Unit[]): string[] {
  return units
    .filter((unit) => unit.text.includes(ALLOW_WINDOW) && !unit.text.includes(ALLOW_LONGER))
    .map((unit) => `${unit.where} names "${ALLOW_WINDOW}" and not "${ALLOW_LONGER}"`);
}

function everyPromptField(): Unit[] {
  return HELP_LANGUAGES.flatMap((language) => PROMPT_ARTICLES.flatMap((id) => helpFields(id, language)));
}

test('R-a: a help field that names "Allow for 10 minutes" also names "Allow longer…", in every language', () => {
  const units = everyPromptField();
  assert.equal(units.length, HELP_LANGUAGES.length * PROMPT_ARTICLES.length * 6, 'the scan read fewer fields than it should');
  assert.deepEqual(windowWithoutLonger(units), []);
});

test('R-a reads something — every language has a field that names the 10-minute answer for the scan to judge', () => {
  for (const language of HELP_LANGUAGES) {
    const named = helpFields('ssh-agent', language).filter((unit) => unit.text.includes(ALLOW_WINDOW));
    assert.notEqual(named.length, 0, `ssh-agent (${language}) names no "${ALLOW_WINDOW}" — R-a would pass on nothing`);
  }
  const old = [{ where: 'old wsl-relay (en) whatItIs', text: 'a signature asks on Windows first: **Allow once**, **Allow for 10 minutes** or **Deny**.' }];
  assert.equal(windowWithoutLonger(old).length, 1, 'R-a does not see the old wsl-relay sentence it was written for');
});

const WINDOW_ANSWERS = [ALLOW_WINDOW, ALLOW_LONGER] as const;

/** R-a+: what the `protection` article of one language fails to say about the two window answers. */
function protectionGaps(language: HelpLanguage): string[] {
  const text = articleText('protection', language);
  const missing = WINDOW_ANSWERS.filter((label) => !text.includes(label));
  if (missing.length === WINDOW_ANSWERS.length) {
    return [`protection (${language}) names neither "${ALLOW_WINDOW}" nor "${ALLOW_LONGER}"`];
  }
  return missing.map((label) => `protection (${language}) does not name "${label}"`);
}

test('R-a+: the protection article names both window answers, because a lock ends a window opened with either', () => {
  assert.deepEqual(
    HELP_LANGUAGES.flatMap((language) => protectionGaps(language)),
    [],
  );
});

/** A unit that talks about the 10-minute window — "10 minutes" or "10-minute". */
const TEN_MINUTES = /\b10[- ]minutes?\b/;
/** A unit that also talks about the longer one. */
const LONGER = /Allow longer…|12 hours/;

/** R-b: the units that name the 10-minute window and not the longer one. */
function tenWithoutLonger(units: readonly Unit[]): string[] {
  return units
    .filter((unit) => TEN_MINUTES.test(unit.text) && !LONGER.test(unit.text))
    .map((unit) => `${unit.where} names the 10-minute window and not the longer one`);
}

/** A markdown file as the units a reader takes in: a blank-line paragraph, or one table row or list item. */
function markdownUnits(where: string, text: string): Unit[] {
  const units: Array<{ line: number; text: string }> = [];
  let open = false;
  text.split(/\r?\n/).forEach((line, index) => {
    if (line.trim() === '') {
      open = false;
    } else if (open && !/^\s*(\||[-*] )/.test(line)) {
      units[units.length - 1].text += ` ${line.trim()}`;
    } else {
      units.push({ line: index + 1, text: line.trim() });
      open = true;
    }
  });
  return units.map((unit) => ({ where: `${where} paragraph at line ${unit.line}`, text: unit.text }));
}

const ROOT_README = path.join(REPO, 'README.md');
const EXTENSION_README = path.join(REPO, 'src_vs_code', 'README.md');
const WALKTHROUGH = path.join(REPO, 'src_vs_code', 'media', 'walkthrough', 'use.md');
const MANIFEST = path.join(REPO, 'src_vs_code', 'package.json');

function fileUnits(file: string): Unit[] {
  assertRepoRoot([file]);
  return markdownUnits(path.relative(REPO, file).split(path.sep).join('/'), read(file));
}

/** One `package.json` setting's description, as a unit named after the setting. */
function settingUnit(key: string): Unit {
  assertRepoRoot([MANIFEST]);
  const manifest = JSON.parse(read(MANIFEST)) as {
    contributes: { configuration: { properties: Record<string, { markdownDescription: string }> } };
  };
  const text = manifest.contributes.configuration.properties[`credSshManager.${key}`]?.markdownDescription ?? '';
  assert.notEqual(text, '', `package.json has no description for credSshManager.${key}`);
  return { where: `package.json credSshManager.${key}`, text };
}

/** The three sentences that used to live in code, as the strings the person reads. */
function constantUnits(): Unit[] {
  return [
    { where: 'KEYS_SERVED_NOTICE(2)', text: KEYS_SERVED_NOTICE(2) },
    { where: 'AGENT_SERVED_NOTE', text: AGENT_SERVED_NOTE },
    { where: 'RELAY_ROW_DETAIL', text: RELAY_ROW_DETAIL },
  ];
}

function englishUnits(): Unit[] {
  return [
    ...fileUnits(ROOT_README),
    ...fileUnits(EXTENSION_README),
    ...fileUnits(WALKTHROUGH),
    settingUnit('wslAgentRelay'),
    settingUnit('autoLockMinutes'),
    ...constantUnits(),
  ];
}

test('R-b: an English text that names the 10-minute window also names the longer one', () => {
  assert.deepEqual(tenWithoutLonger(englishUnits()), []);
});

test('R-b reads something — the sources it scans hold 10-minute sentences for it to judge', () => {
  const scanned = [EXTENSION_README, WALKTHROUGH].map((file) => fileUnits(file).filter((unit) => TEN_MINUTES.test(unit.text)));
  scanned.forEach((units) => assert.notEqual(units.length, 0, 'a markdown source holds no 10-minute sentence — R-b would pass on nothing'));
  assert.equal(constantUnits().length, 3);
  assert.ok(constantUnits().every((unit) => unit.text.length > 0), 'a constant is empty');
});

test("R-b's pattern matches the old sentences it was written for, and the new ones match both halves", () => {
  const old: Unit[] = [
    {
      where: 'old src_vs_code/README.md:41',
      text: 'You answer *Allow once*, *Allow for 10 minutes* or *Deny* — and locking the vault ends the window.',
    },
    {
      where: 'old package.json wslAgentRelay',
      text: 'A signature still asks on Windows first; while a 10-minute window is open, any process in that distribution signs with the key without asking.',
    },
  ];
  assert.equal(tenWithoutLonger(old).length, old.length, 'R-b does not see an old sentence — it could pass on the very text it guards');
  for (const fresh of [settingUnit('wslAgentRelay'), { where: 'protection (en)', text: articleText('protection', 'en') }]) {
    assert.match(fresh.text, TEN_MINUTES, `${fresh.where} no longer names the 10-minute window — R-b would pass on it vacuously`);
    assert.match(fresh.text, LONGER, `${fresh.where} names the 10-minute window and not the longer one`);
  }
});

test('the auto-lock texts say a lock ends the SSH windows and that the setting is machine-wide', () => {
  const autoLockParagraph = fileUnits(EXTENSION_README).filter(
    (unit) => unit.text.includes('credSshManager.autoLockMinutes') && unit.text.includes('default 720'),
  );
  assert.equal(autoLockParagraph.length, 1, 'the extension README has no single auto-lock bullet');
  const units = [settingUnit('autoLockMinutes'), autoLockParagraph[0], { where: 'protection (en)', text: articleText('protection', 'en') }];
  const missing = units.filter((unit) => !/machine-wide/i.test(unit.text) || !/SSH/.test(unit.text));
  assert.deepEqual(
    missing.map((unit) => unit.where),
    [],
    'these auto-lock texts do not say both "machine-wide" and that the lock ends SSH windows',
  );
});

// ---- R-c (#270): a text that says a vault lock ends SSH windows says where the lock reaches ------------------------------

/**
 * The ways a sentence ties a vault lock to the end of a signing window: "a lock / locking … ends", "until the vault
 * locks / is locked", "needs a lock … to end it". `auto-lock` alone is the setting, not a lock's reach.
 */
const LOCK_ENDS_WINDOWS: readonly RegExp[] = [
  /(?<!auto-)\block(?:s|ing)?\b[^.;]{0,60}\bends\b/i,
  /\buntil\b[^.;]{0,40}\block(?:s|ed)\b/i,
  /\ba lock\b[^.;]{0,40}\bto end\b/i,
];

/** The reach since #270: every window of the profile — said as any / every / another / the other VS Code window(s). */
const PROFILE_WIDE = /any VS Code window|every (?:other )?(?:VS Code )?window of (?:this|the same) (?:VS Code )?profile|another VS Code window|other VS Code windows/i;

/** A unit's sentences, markdown emphasis removed: the reach must stand in the sentence that makes the claim. */
function sentencesOf(unit: Unit): string[] {
  return unit.text.replace(/\*/g, '').replace(/\s+/g, ' ').split(/(?<=[.;])\s+/);
}

/** R-c: the sentences that say a lock ends windows and do not say it reaches beyond this window. */
function lockWithoutReach(units: readonly Unit[]): string[] {
  return units.flatMap((unit) =>
    sentencesOf(unit)
      .filter((sentence) => LOCK_ENDS_WINDOWS.some((pattern) => pattern.test(sentence)) && !PROFILE_WIDE.test(sentence))
      .map((sentence) => `${unit.where}: "${sentence}"`),
  );
}

const SAMPLE_PROMPT: SigningPrompt = {
  key: { entityId: 'e', name: 'prod', fingerprint: 'SHA256:abc', identity: { publicBlob: Buffer.alloc(0), comment: 'prod' }, sign: () => undefined },
  purpose: { kind: 'ssh-login', user: 'git', service: 'ssh-connection' },
  asked: new Date(Date.UTC(2026, 9, 21, 9, 0, 0)),
  leftMs: 300_000,
  offer: { offer: true },
  origin: 'unmarked',
};

/** What the agent says at run time about a lock and a window: the prompt (of every origin, #271), the list of lengths and every notice. */
function lockTextUnits(): Unit[] {
  return [
    { where: 'the signing prompt', text: signingText(SAMPLE_PROMPT, 'billing-api') },
    { where: 'the list of lengths', text: longerItems(Date.UTC(2026, 9, 21, 9, 0, 0), 0, 60)[0].description },
    { where: 'CROSSING_NOTICE fenced-lock', text: CROSSING_NOTICE.get('fenced-lock') ?? '' },
    { where: 'loginWindowsEndedNotice', text: loginWindowsEndedNotice(1) },
    { where: 'lockedElsewhereNotice', text: lockedElsewhereNotice(1) },
    { where: 'othersNotToldError', text: othersNotToldError('EACCES') },
    { where: 'lockSignalUnreadableWarning', text: lockSignalUnreadableWarning('EACCES') },
    ...SIGN_ORIGINS.map((origin) => ({ where: `the signing prompt of a request that is ${origin}`, text: signingText({ ...SAMPLE_PROMPT, origin }, 'billing-api') })),
  ];
}

function englishLockUnits(): Unit[] {
  return [...englishUnits(), ...PROMPT_ARTICLES.flatMap((id) => helpFields(id, 'en')), ...lockTextUnits()];
}

test('R-c: an English text that says a vault lock ends SSH windows says it reaches every VS Code window of the profile', () => {
  assert.deepEqual(lockWithoutReach(englishLockUnits()), []);
});

test('R-c reads something — the prompt, the list, the help, the README and the setting each hold such a sentence', () => {
  const claims = (units: readonly Unit[]): number => units.flatMap(sentencesOf).filter((sentence) => LOCK_ENDS_WINDOWS.some((pattern) => pattern.test(sentence))).length;
  for (const [what, units] of [
    ['the signing prompt', lockTextUnits().slice(0, 1)],
    ['the list of lengths', lockTextUnits().slice(1, 2)],
    ['the extension README', fileUnits(EXTENSION_README)],
    ['the autoLockMinutes setting', [settingUnit('autoLockMinutes')]],
    ...PROMPT_ARTICLES.map((id) => [`help ${id} (en)`, helpFields(id, 'en')] as const),
  ] as const) {
    assert.notEqual(claims(units), 0, `${what} holds no sentence about a lock ending windows — R-c would pass on nothing`);
  }
});

test("R-c's patterns see every sentence that said a lock ends the windows of THIS VS Code window only", () => {
  const old: Unit[] = [
    'Locking the vault in this VS Code window ends every window, and so does "Ask for Every Use Again" on the key\'s row.',
    'from your pick, about 12:55, or until the vault locks in this VS Code window (idle auto-lock: 60 min)',
    'Idle auto-lock is off, so the login windows of 1 key were ended — a long window needs a lock in this VS Code window to end it.',
    'A lock — by hand or by auto-lock — also ends every SSH window opened with **Allow for 10 minutes** or **Allow longer…** in this VS Code window.',
    'A lock also ends every SSH signing window (*Allow for 10 minutes*, *Allow longer…*) in this VS Code window.',
    'You answer *Allow once*, *Allow for 10 minutes*, *Allow longer…* (SSH logins only: 1, 4, 8 or 12 hours) or *Deny* — and locking the vault in this VS Code window ends every window.',
    'any process that can reach the agent signs with that key without asking, until the time is up or the vault is locked in this VS Code window.',
    'Locking the vault **in this VS Code window** ends it, and so do **Ask for Every Use Again** and setting auto-lock to `0`',
    'Locking forgets the cached master key and ends every SSH signing window of this VS Code window (*Allow for 10 minutes* and *Allow longer…*)',
  ].map((text, index) => ({ where: `old sentence ${index + 1}`, text }));
  assert.equal(lockWithoutReach(old).length, old.length, `R-c does not see an old sentence: ${JSON.stringify(lockWithoutReach(old))}`);
});

test('M: the autoLockMinutes setting says a lock ends the SSH windows in every VS Code window of this profile on this computer', () => {
  assert.match(settingUnit('autoLockMinutes').text, /A lock also ends every SSH signing window \([^)]*\) in every VS Code window of this profile on this computer\./);
});

/** Every `.ts` file under a folder, so the guard below sees code and tests alike. */
function typescriptFiles(folder: string): string[] {
  return fs
    .readdirSync(folder, { withFileTypes: true })
    .flatMap((entry) => (entry.isDirectory() ? typescriptFiles(path.join(folder, entry.name)) : [path.join(folder, entry.name)]))
    .filter((file) => file.endsWith('.ts'));
}

test('"Allow longer" with three ASCII dots appears nowhere — the label ends in one U+2026 character', () => {
  const threeDots = ALLOW_LONGER.replace('…', '...');
  assert.notEqual(threeDots, ALLOW_LONGER, 'the label no longer ends in U+2026 — the guard below would look for the label itself');
  const files = new Set([
    ...['En', 'De', 'Es', 'Ru', 'Uk'].map((suffix) => path.join(REPO, 'src_vs_code', 'src', `help${suffix}.ts`)),
    ROOT_README,
    EXTENSION_README,
    WALKTHROUGH,
    MANIFEST,
    path.join(REPO, 'src_vs_code', 'scripts', 'ssh-agent-itest.cjs'),
    ...typescriptFiles(path.join(REPO, 'src_vs_code', 'src')),
  ]);
  assertRepoRoot([...files]);
  assert.ok(files.size > 100, 'the guard scanned too few files');
  const found = [...files].filter((file) => read(file).includes(threeDots)).map((file) => path.relative(REPO, file));
  assert.deepEqual(found, [], `these files spell the label with three dots, "${threeDots}"`);
});
