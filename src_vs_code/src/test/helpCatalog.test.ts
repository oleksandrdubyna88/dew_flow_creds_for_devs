import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as vm from 'node:vm';
import { HELP_ARTICLES, HELP_LANGUAGES, HelpBody, HelpLanguage, bodyFor, helpArticle } from '../helpContent';
import { helpForAi, publicHelp } from '../helpMarkdown';
import { HELP_ARTICLE_IDS } from '../helpOrder';
import { renderHelpHtml } from '../helpPage';
import { pageData } from '../helpPageScript';
import { HELP_PICTURES, filesOf } from '../helpPictures';
import { plainText, searchHelp } from '../helpSearch';
import { HELP_TROUBLES, troubleText } from '../helpTrouble';

const ROOT = path.join(__dirname, '..', '..');
const MEDIA = path.join(ROOT, 'media', 'help');
const MANIFEST = JSON.parse(fs.readFileSync(path.join(ROOT, 'package.json'), 'utf8')) as {
  contributes: { commands: Array<{ title: string }>; configuration: { properties: Record<string, unknown> } };
};

/** What a translation must keep: links, and what is typed. */
const fixedParts = (text: string): string[] => (text.replace(/Strg\+/g, 'Ctrl+').match(/\[\[[a-z0-9-]+\]\]|`[^`]+`/g) ?? []).sort();

/** One line for each problem, so a red test lists all of them and not the first. */
const none = (problems: string[], what: string): void => assert.deepEqual(problems, [], what);

const partsOf = (body: HelpBody): string[] => [body.title, body.whatItIs, body.why, body.setup, body.usage, body.whatCanGoWrong, ...body.pictures];
const textOf = (body: HelpBody): string => partsOf(body).join('\n');
const sameFixed = (one: string, other: string): boolean => fixedParts(one).join() === fixedParts(other).join();
/** The sentences of the checks that failed. */
const failed = (checks: ReadonlyArray<readonly [ok: boolean, what: string]>): string[] => checks.filter(([ok]) => !ok).map(([, what]) => what);

function articleGaps(id: string, language: HelpLanguage): string[] {
  const article = helpArticle(id), body = article?.[language];
  if (article === undefined || body === undefined) return [`${id}: no ${language}`];
  return failed([
    [partsOf(body).every((part) => part.trim() !== ''), `${id}: an empty part in ${language}`],
    [body.pictures.length === article.pictures.length, `${id}: ${body.pictures.length} captions in ${language} for ${article.pictures.length} pictures`],
    [sameFixed(textOf(body), textOf(article.en)), `${id}: links or code differ in ${language}`],
  ]);
}

function troubleGaps(trouble: (typeof HELP_TROUBLES)[number], language: HelpLanguage): string[] {
  const text = troubleText(trouble, language), english = troubleText(trouble, 'en');
  return failed([
    [![text.cause, text.fix].includes('') && text.shown !== trouble.id, `${trouble.id}: no text in ${language}`],
    [language === 'en' || text.fix !== english.fix, `${trouble.id}: not translated into ${language}`],
    [sameFixed(text.cause + text.fix, english.cause + english.fix), `${trouble.id}: links or code differ in ${language}`],
  ]);
}

test('every article is whole in every language, and a translation keeps the links and what is typed', () => {
  none(HELP_LANGUAGES.flatMap((language) => [
    ...HELP_ARTICLE_IDS.flatMap((id) => articleGaps(id, language)),
    ...HELP_TROUBLES.flatMap((trouble) => troubleGaps(trouble, language)),
  ]), 'the catalog has gaps');
});

test('every link and every message leads to an article that exists', () => {
  const texts = [...HELP_ARTICLES.map(({ id, en }) => [id, textOf(en)]), ...HELP_TROUBLES.map((trouble) => [trouble.id, `[[${trouble.article}]] ${troubleText(trouble, 'en').cause} ${troubleText(trouble, 'en').fix}`])];
  none(texts.flatMap(([id, text]) => [...(text ?? '').matchAll(/\[\[([^\]]+)\]\]/g)].filter(([, to]) => helpArticle(to ?? '') === undefined).map(([link]) => `${id}: ${link}`)), 'dead links');
  assert.equal(new Set(HELP_TROUBLES.map(({ id }) => id)).size, HELP_TROUBLES.length, 'an id is used twice');
});

test('every command and every setting of the product is named in the English help', () => {
  const all = [...HELP_ARTICLES.map(({ en }) => textOf(en)), ...HELP_TROUBLES.map((trouble) => troubleText(trouble, 'en').fix)].join('\n').replace(/\*\*|`/g, '');
  const settings = textOf(helpArticle('settings-list')?.en as HelpBody);
  none(MANIFEST.contributes.commands.map(({ title }) => title).filter((title) => !all.includes(title.replace(/`/g, '').replace(/(…|\.\.\.)$/, ''))), 'commands nobody can read about');
  none(Object.keys(MANIFEST.contributes.configuration.properties).filter((key) => !settings.includes(`\`${key}\``)), 'settings that settings-list does not have');
});

test('every article has a picture, every picture is in the package, and the package stays small', () => {
  const named = Object.values(HELP_PICTURES).flat().flatMap(filesOf).sort();
  none(HELP_ARTICLES.filter(({ pictures }) => pictures.length === 0).map(({ id }) => id), 'articles without a picture');
  assert.deepEqual(fs.readdirSync(MEDIA).sort(), [...new Set(named)], 'media/help holds what the articles name, and nothing else');
  const sizes = named.map((file) => ({ file, kb: fs.statSync(path.join(MEDIA, file)).size / 1024 }));
  none(sizes.filter(({ kb }) => kb > 500).map(({ file, kb }) => `${file}: ${Math.round(kb)} KB`), 'pictures over 500 KB');
  assert.ok(sizes.reduce((sum, { kb }) => sum + kb, 0) < 8 * 1024, 'all pictures together stay under 8 MB');
});

type Shelf = 'docs' | 'troubles';
const indexOf = (what: Shelf, language: HelpLanguage): Parameters<typeof searchHelp>[1] =>
  pageData(language)[what].map((doc) => ({ id: doc.id, title: plainText(doc.title), text: plainText(`${doc.title} ${doc.text}`) }));
const found = (query: string, what: Shelf, language: HelpLanguage = 'en', index = indexOf(what, language)): string[] => searchHelp(plainText(query), index).map(({ id }) => id);

test('a pasted message is found although it holds the names of a person, and two words find an article', () => {
  const pinned = 'THE HOST KEY FOR "my-box-77" HAS CHANGED. Somebody may be in between.';
  assert.equal(HELP_TROUBLES.find(({ id }) => id === found(pinned, 'troubles')[0])?.article, 'host-key');
  assert.equal(HELP_TROUBLES.find(({ id }) => id === found(pinned, 'troubles', 'ru')[0])?.article, 'host-key', 'the message is English in every language');
  assert.ok(found('security key', 'docs').includes('protection'));
  assert.deepEqual(found('zzqx', 'docs'), []);
});

test('every message of the product, with names in it, is found as itself', () => {
  // `Permission denied` alone is the message of two articles: both are shown.
  const shared = ['exec-permission-denied'];
  const index = indexOf('troubles', 'en');
  const shown = HELP_TROUBLES.filter(({ id }) => !shared.includes(id)).flatMap(({ id, message }) => (message?.split(' / ') ?? []).map((words) => ({ id, words: words.replace(/…/g, ' my-box-7 ') })));
  const astray = (pasted: string, id: string): boolean => found(pasted, 'troubles', 'en', index)[0] !== id;
  none(shown.filter(({ id, words }) => astray(words, id) || astray(`${words} zzqx`, id)).map(({ id, words }) => `${id}: ${words}`), 'messages that lead somewhere else');
});

test('the page allows nothing from the network, and its script is valid in every language', () => {
  for (const language of HELP_LANGUAGES) {
    const html = renderHelpHtml({ language, pictures: { url: (file) => `webview:/${file}`, source: 'webview:' } });
    assert.match(html, /default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-[\w-]+'; img-src webview:;/);
    const script = /<script nonce="[^"]+">([\s\S]*)<\/script>/.exec(html)?.[1] ?? '';
    assert.ok(script.includes('searchHelp'), `the ${language} page has its script`);
    assert.doesNotThrow(() => new vm.Script(script), `the script of the ${language} page`);
  }
});

test('a missing translation shows the English text and says so', () => {
  const article = { ...(HELP_ARTICLES[0] as (typeof HELP_ARTICLES)[number]), de: undefined };
  assert.deepEqual(bodyFor(article, 'de'), { body: article.en, fallback: true });
});

test('the whole help for an AI has every article and every message once', () => {
  const text = helpForAi('', 'en', '1.0.0');
  const times = (line: string): number => text.split('\n').filter((one) => one === line).length;
  none(HELP_ARTICLES.filter(({ en }) => times(`## ${en.title}`) !== 1).map(({ id }) => id), 'articles');
  none(HELP_TROUBLES.filter((trouble) => times(`- **${troubleText(trouble, 'en').shown}**`) < 1).map(({ id }) => id), 'messages');
  const messagesIn = (one: string): number => one.match(/^- \*\*.*\*\*\n {2}- /gm)?.length ?? 0;
  assert.equal(messagesIn(text), HELP_TROUBLES.length);
  assert.equal(messagesIn(helpForAi('messages-for-ai', 'en', '1.0.0')), HELP_TROUBLES.length, 'the article of the messages has them all');
  const one = helpForAi('clipboard', 'en', '1.0.0');
  assert.deepEqual([one.match(/^## /gm)?.length, messagesIn(one)], [1, HELP_TROUBLES.filter(({ article }) => article === 'clipboard').length], 'one article, and its own messages');
});

test('HELP.md in the repository is the English help of this build', () => {
  assert.equal(fs.readFileSync(path.join(ROOT, '..', 'HELP.md'), 'utf8').replace(/\r\n/g, '\n'), publicHelp(), 'run `npm run help:md`');
});
