import { HELP_ARTICLES, HelpArticle, HelpBody, HelpLanguage, bodyFor, helpArticle } from './helpContent';
import { HelpPicture, HelpSection } from './helpPictures';
import { HELP_TROUBLES, HelpTrouble, troubleText } from './helpTrouble';
import { HELP_UI, SECTION_LABELS } from './helpWords';
import { escapeHtml } from './webviewHtml';

/** How an article becomes HTML. Pure: no `vscode`, no state. */

/** Where a picture is served from, given its file name. The page gets webview addresses; a test gives anything. */
export type PictureUrl = (file: string) => string;

const SECTIONS: readonly HelpSection[] = ['whatItIs', 'why', 'setup', 'usage', 'whatCanGoWrong'];

/** The article the list of messages is shown in. */
export const TROUBLE_ARTICLE = 'messages-for-ai';

/**
 * One section's text, as paragraphs, bullets and emphasis.
 *
 * <p><b>Escaped first, marked up second, and the order is the whole safety of it.</b> Every
 * character that could open a tag is gone before any tag of ours is added, so the markup below
 * can only ever produce the elements it names.</p>
 *
 * <p>Five constructs, deliberately: a blank line starts a paragraph, a line beginning "- " is a bullet, `**text**` is emphasis,
 * a word between backquotes is code, and `[[article-id]]` is a link that reads as that article's title. Anything more would be a
 * markdown parser, and this is a help page.</p>
 */
export function bodyHtml(text: string, language: HelpLanguage = 'en'): string {
  return blocks(text)
    .map((block) => (block.bullets ? list(block.lines, language) : `<p>${inline(block.lines.join(' '), language)}</p>`))
    .join('\n');
}

interface Block {
  bullets: boolean;
  lines: string[];
}

/** Blank lines separate blocks; a block of "- " lines is a list, anything else a paragraph. */
function blocks(text: string): Block[] {
  return text
    .split(/\n\s*\n/)
    .map((raw) => raw.split('\n').map((line) => line.trim()).filter((line) => line.length > 0))
    .filter((lines) => lines.length > 0)
    .map((lines) => ({ bullets: lines.every((line) => line.startsWith('- ')), lines }));
}

function list(lines: readonly string[], language: HelpLanguage): string {
  return `<ul>${lines.map((line) => `<li>${inline(line.slice(2), language)}</li>`).join('')}</ul>`;
}

/**
 * Escaped, then the inline constructs. Nothing here can widen what the escape allowed. Code is set aside first, so a `*` inside it
 * stays, and put back last, so a label with code in it can be emphasised as a whole.
 */
function inline(text: string, language: HelpLanguage): string {
  const code: string[] = [];
  const rest = escapeHtml(text).replace(/`([^`]+)`/g, (_, inside: string) => `\u0000${code.push(inside) - 1}\u0000`);
  // The mark cannot be in an article, which is why it was chosen.
  return emphasis(rest, language).replace(/\u0000(\d+)\u0000/g, (_, at: string) => `<code>${code[Number(at)] ?? ''}</code>`);
}

const emphasis = (text: string, language: HelpLanguage): string =>
  text
    .replace(/\*\*([^*]+)\*\*/g, '<strong>$1</strong>')
    .replace(/\[\[([a-z0-9-]+)\]\]/g, (_, id: string) => `<a data-open="${id}" role="link" tabindex="0">${escapeHtml(titleOf(id, language))}</a>`);

/** An article's title in the shown language; an id nobody has reads as itself. */
export function titleOf(id: string, language: HelpLanguage): string {
  const article = helpArticle(id);
  return article === undefined ? id : bodyFor(article, language).body.title;
}

function pictureHtml(picture: HelpPicture, caption: string, url: PictureUrl): string {
  const source = escapeHtml(url(`${picture.file}.webp`));
  const calm = picture.moves === true ? ` data-still="${escapeHtml(url(`${picture.file}-still.webp`))}"` : '';
  const words = escapeHtml(caption);
  return `<figure tabindex="0"><img src="${source}"${calm} alt="${words}" loading="lazy"><figcaption>${words}</figcaption></figure>`;
}

function picturesAfter(section: HelpSection, article: HelpArticle, body: HelpBody, url: PictureUrl): string {
  return article.pictures.map((picture, at) => (picture.after === section ? pictureHtml(picture, body.pictures[at] ?? '', url) : '')).join('');
}

/** One message of the product: its words, why it is shown, and what to do. */
export function troubleHtml(trouble: HelpTrouble, language: HelpLanguage): string {
  const { shown, cause, fix } = troubleText(trouble, language);
  const ui = HELP_UI[language];
  return `<section class="trouble" data-trouble="${escapeHtml(trouble.id)}"><h4>${escapeHtml(shown)}</h4>
<p><strong>${escapeHtml(ui.cause)}</strong> ${inline(cause, language)}</p>
<p><strong>${escapeHtml(ui.fix)}</strong> ${inline(fix, language)}</p>
<p class="more">${inline(`[[${trouble.article}]]`, language)}</p></section>`;
}

/** Every message, under the title of the article it belongs to, in the order of the index. */
function allTroubles(language: HelpLanguage): string {
  return HELP_ARTICLES.map(({ id }) => {
    const mine = HELP_TROUBLES.filter((trouble) => trouble.article === id);
    return mine.length === 0 ? '' : `<h3>${escapeHtml(titleOf(id, language))}</h3>${mine.map((trouble) => troubleHtml(trouble, language)).join('')}`;
  }).join('\n');
}

const messagesOf = (id: string, language: HelpLanguage): string[] => (id === TROUBLE_ARTICLE ? [allTroubles(language)] : []);

/** The article markup: five labelled sections in the fixed order with their pictures, plus the fallback note. */
export function articleHtml(id: string, language: HelpLanguage, url: PictureUrl = (file) => file): string {
  const article = helpArticle(id);
  if (article === undefined) {
    return '';
  }
  const { body, fallback } = bodyFor(article, language);
  const note = fallback ? `<p class="fallback">${escapeHtml(HELP_UI[language].fallback)}</p>` : '';
  const sections = SECTIONS.map((key) => `<h3>${escapeHtml(SECTION_LABELS[language][key])}</h3>${bodyHtml(body[key], language)}${picturesAfter(key, article, body, url)}`);
  return `<article data-article="${escapeHtml(id)}">
    <h2>${escapeHtml(body.title)}</h2>
    ${[note, ...sections, ...messagesOf(id, language)].join('\n')}
  </article>`;
}
