import { HELP_ARTICLES, HelpLanguage } from './helpContent';
import { PictureUrl, articleHtml, titleOf, troubleHtml } from './helpMarkup';
import { HelpDoc, plainText, searchHelp } from './helpSearch';
import { HELP_TROUBLES, HelpTrouble, troubleText } from './helpTrouble';
import { HELP_UI } from './helpWords';
import { jsonForScript } from './webviewHtml';
import { zoomScript } from './zoomControl';

/** What the page's script works on, in the shown language. */
export interface HelpPageData {
  readonly docs: readonly HelpDoc[];
  readonly troubles: readonly HelpDoc[];
}

/** A text as one line of plain words: no marks, and a link by the title it is shown with. */
const oneLine = (text: string, language: HelpLanguage): string =>
  text.replace(/\[\[([a-z0-9-]+)\]\]/g, (_, id: string) => titleOf(id, language)).replace(/^- /gm, '').replace(/\*\*|`/g, '').replace(/\s+/g, ' ');

/** Each of the messages that share one answer: the product shows one of them, so each is searched by itself. */
const wordings = ({ message }: HelpTrouble, shown: string): string[] => message?.split(' / ') ?? [shown];

export function pageData(language: HelpLanguage): HelpPageData {
  const docs = HELP_ARTICLES.map((article) => {
    const body = article[language] ?? article.en;
    return { id: article.id, title: body.title, text: oneLine([body.whatItIs, body.why, body.setup, body.usage, body.whatCanGoWrong, ...body.pictures].join('\n'), language) };
  });
  const troubles = HELP_TROUBLES.flatMap((trouble) => {
    const { shown, cause, fix } = troubleText(trouble, language);
    const text = oneLine(`${cause}\n${fix}`, language);
    return wordings(trouble, shown).map((title) => ({ id: trouble.id, title, text }));
  });
  return { docs, troubles };
}

const byId = (rows: ReadonlyArray<readonly [string, string]>): Record<string, string> => Object.fromEntries(rows);

/** The data of the page, as script constants. */
function constants(language: HelpLanguage, url: PictureUrl): string {
  const ui = HELP_UI[language];
  const { docs, troubles } = pageData(language);
  return `
  const ARTICLES = ${jsonForScript(byId(HELP_ARTICLES.map(({ id }) => [id, articleHtml(id, language, url)])))};
  const TROUBLES = ${jsonForScript(byId(HELP_TROUBLES.map((trouble) => [trouble.id, troubleHtml(trouble, language)])))};
  const plainText = ${plainText.toString()};
  const searchHelp = ${searchHelp.toString()};
  const indexed = (docs) => docs.map((doc) => ({ id: doc.id, title: plainText(doc.title), text: plainText(doc.title + ' ' + doc.text) }));
  const DOCS = ${jsonForScript(docs)};
  const DOC_INDEX = indexed(DOCS);
  const TROUBLE_INDEX = indexed(${jsonForScript(troubles)});
  const UI = ${jsonForScript({ home: ui.home, copyOne: ui.copyOne, copyAll: ui.copyAll, copied: ui.copied, messages: ui.messages, articles: ui.articles, noHits: ui.noHits })};
  const MAX_MESSAGES = 6;`;
}

/** Opening and closing an article, and everything a click does. */
const NAVIGATION = `
  const at = (id) => document.getElementById(id);
  const show = (id, on) => at(id).classList.toggle('hidden', !on);
  const calm = () => document.body.classList.contains('vscode-reduce-motion') || matchMedia('(prefers-reduced-motion: reduce)').matches;
  let open;

  function crumb(title) {
    const home = document.createElement('a');
    home.dataset.nav = 'home';
    home.tabIndex = 0;
    home.setAttribute('role', 'link');
    home.textContent = UI.home;
    at('crumbs').replaceChildren(home, ...(title === undefined ? [] : [' › ' + title]));
  }
  function setOpen(id) {
    open = id;
    show('article', id !== undefined);
    show('back', id !== undefined);
    at('copy').textContent = id === undefined ? UI.copyAll : UI.copyOne;
  }
  function showIndex() {
    const left = open;
    setOpen(undefined);
    crumb();
    applyFilter();
    // Back to the row it was opened from, for the keyboard and for the eye.
    [...document.querySelectorAll('li[data-open]')].find((row) => row.dataset.open === left && row.offsetParent !== null)?.focus();
  }
  function showArticle(id, word) {
    if (!ARTICLES[id]) { return; }
    at('article').innerHTML = ARTICLES[id];
    for (const image of at('article').querySelectorAll('img[data-still]')) {
      if (calm()) { image.src = image.dataset.still; }
    }
    setOpen(id);
    for (const part of ['index', 'hits', 'noHits']) { show(part, false); }
    crumb(DOCS.find((doc) => doc.id === id).title);
    const heading = at('article').querySelector('h2');
    heading.tabIndex = -1;
    heading.focus({ preventScroll: true });
    window.scrollTo(0, 0);
    if (word) { goTo(word); }
  }
  /** The first paragraph or line that has the word the search was about. */
  function goTo(word) {
    const place = [...at('article').querySelectorAll('h4, p, li, figcaption')].find((node) => plainText(node.textContent).includes(word));
    if (!place) { return; }
    place.classList.add('found');
    place.scrollIntoView({ block: 'center' });
  }
  document.addEventListener('click', (event) => {
    const opener = event.target.closest('[data-open]');
    if (opener) { showArticle(opener.dataset.open, opener.dataset.word); return; }
    if (event.target.closest('[data-nav="home"]')) { at('search').value = ''; showIndex(); return; }
    event.target.closest('figure')?.classList.toggle('wide');
  });
  at('back').addEventListener('click', showIndex);
  at('copy').addEventListener('click', () => vscode.postMessage({ type: 'copyForAi', article: open ?? '', field: '' }));
  document.addEventListener('keydown', (event) => {
    if (event.key === 'Escape' && open !== undefined) { showIndex(); }
    if (event.key === 'Enter' && event.target.matches?.('[data-open], [data-nav], figure')) { event.target.click(); }
  });
  window.addEventListener('message', (event) => {
    if (event.data?.type !== 'copied') { return; }
    at('copy').textContent = UI.copied;
    setTimeout(() => setOpen(open), 2000);
  });`;

/** Typing: the index while the box is empty, otherwise the messages and the articles found, best first. */
const SEARCH = `
  function snippet(text, word) {
    const where = text.toLowerCase().indexOf(word);
    const from = Math.max(0, where - 70);
    return (from > 0 ? '… ' : '') + text.slice(from, from + 200) + ' …';
  }
  function articleHit(hit) {
    const doc = DOCS.find(({ id }) => id === hit.id);
    const row = document.createElement('li');
    row.dataset.open = hit.id;
    row.dataset.word = hit.word;
    row.tabIndex = 0;
    for (const [name, text] of [['title', doc.title], ['lead', snippet(doc.text, hit.word)]]) {
      const part = document.createElement('div');
      part.className = name;
      part.textContent = text;
      row.append(part);
    }
    return row;
  }
  function applyFilter() {
    const term = plainText(at('search').value);
    const asked = term !== '';
    const messages = asked ? searchHelp(term, TROUBLE_INDEX).slice(0, MAX_MESSAGES) : [];
    const articles = asked ? searchHelp(term, DOC_INDEX) : [];
    at('messageHits').innerHTML = messages.map(({ id }) => TROUBLES[id]).join('');
    at('articleHits').replaceChildren(...articles.map(articleHit));
    show('index', !asked);
    show('hits', messages.length + articles.length > 0);
    show('messagesFound', messages.length > 0);
    show('articlesFound', articles.length > 0);
    show('noHits', asked && messages.length + articles.length === 0);
    const counts = UI.messages + ': ' + messages.length + ', ' + UI.articles + ': ' + articles.length;
    at('count').textContent = !asked ? '' : messages.length + articles.length === 0 ? UI.noHits : counts;
  }
  at('search').addEventListener('input', () => { setOpen(undefined); crumb(); applyFilter(); });
  at('language').addEventListener('change', (event) => {
    vscode.postMessage({ type: 'language', language: event.target.value, field: '' });
  });`;

export function helpScript(nonce: string, language: HelpLanguage, url: PictureUrl): string {
  return `<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
  ${constants(language, url)}
  ${NAVIGATION}
  ${SEARCH}
  ${zoomScript()}
</script>`;
}

