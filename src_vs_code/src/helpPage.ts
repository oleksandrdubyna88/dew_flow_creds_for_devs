import * as crypto from 'node:crypto';
import { HELP_GROUPS, HELP_LANGUAGES, HELP_LANGUAGE_LABELS, HelpLanguage, bodyFor, helpArticle } from './helpContent';
import { PictureUrl, bodyHtml } from './helpMarkup';
import { helpScript } from './helpPageScript';
import { HELP_UI } from './helpWords';
import { escapeHtml } from './webviewHtml';
import { ZOOM_CSS, zoomControlHtml, zoomStyle } from './zoomControl';

/**
 * The help page, as pure markup (tails T21): the index under its headings, one article view with
 * breadcrumbs and Back, a search box at the top centre, the language switch, and the ± zoom
 * every page carries. Routing is client-side page STATE — index ↔ article — never a panel
 * re-creation, so Back is instant and the search box keeps its text.
 *
 * <p>`vscode`-free, like every other page module: what the index lists, in what order, and what
 * an article renders is asserted directly.</p>
 */
export type HelpPictures = { readonly url: PictureUrl; readonly source: string };

export interface HelpPageOptions {
  readonly language: HelpLanguage;
  readonly uiScale?: number;
  /** Where the pictures are, and the source the page may load them from. Without it the page shows none. */
  readonly pictures?: HelpPictures;
}

const NO_PICTURES: HelpPictures = { url: (file) => file, source: "'none'" };

export function renderHelpHtml(options: HelpPageOptions): string {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const { language, pictures = NO_PICTURES, uiScale = 0 } = options;
  return `<!DOCTYPE html>
<html lang="${language}">
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; style-src 'unsafe-inline'; script-src 'nonce-${nonce}'; img-src ${pictures.source};">
<style>
${helpStyles(uiScale)}
</style>
</head>
<body>
${topBar(language, uiScale)}
${indexHtml(language)}
${resultsHtml(language)}
<div id="article" class="hidden"></div>
${helpScript(nonce, language, pictures.url)}
</body>
</html>`;
}

/** The colours, the boxes and the index. */
const PAGE_CSS = `
  .topBar { display: flex; align-items: center; gap: 12px; margin-bottom: 14px; }
  .topBar .crumbs { flex: 1; min-width: 0; opacity: .8; }
  a { color: var(--vscode-textLink-foreground); cursor: pointer; text-decoration: underline; }
  .searchRow { display: flex; justify-content: center; margin: 4px 0 18px; }
  #search { width: min(620px, 100%); padding: 8px 12px; font-size: 1.05em;
            background: var(--vscode-input-background); color: var(--vscode-input-foreground);
            border: 1px solid var(--vscode-input-border, transparent); border-radius: 4px; }
  select { background: var(--vscode-dropdown-background); color: var(--vscode-dropdown-foreground);
           border: 1px solid var(--vscode-dropdown-border, transparent); padding: 4px 6px; }
  button { padding: 6px 14px; border: none; border-radius: 3px; cursor: pointer;
           background: var(--vscode-button-background); color: var(--vscode-button-foreground); }
  button.secondary { background: var(--vscode-button-secondaryBackground);
                     color: var(--vscode-button-secondaryForeground);
                     border: 1px solid var(--vscode-button-border, var(--vscode-widget-border, #666)); }
  h2.group { margin: 22px 0 8px; font-size: 1.1em; }
  ul.index { list-style: none; padding: 0; margin: 0; }
  ul.index li { padding: 10px 12px; border: 1px solid var(--vscode-widget-border, #3c3c3c);
                border-radius: 4px; margin-bottom: 8px; cursor: pointer; }
  ul.index li:hover, ul.index li:focus { background: var(--vscode-list-hoverBackground); }
  ul.index li .lead, ul.index li .lead p { opacity: .85; font-size: .96em; margin: 3px 0 0; }
  .hidden { display: none; }
  .spoken { position: absolute; width: 1px; height: 1px; margin: 0; overflow: hidden; clip-path: inset(50%); }
  .empty { opacity: .7; font-style: italic; }`;

/** An article, its pictures and the messages. */
const ARTICLE_CSS = `
  article h2 { margin: 0 0 6px; outline: none; }
  article h3 { margin: 22px 0 4px; font-size: 1.05em; }
  article p { margin: 0 0 8px; line-height: 1.5; }
  article li { margin-bottom: 4px; line-height: 1.5; }
  code { font-family: var(--vscode-editor-font-family); background: var(--vscode-textCodeBlock-background); padding: 1px 4px; border-radius: 3px; }
  figure { margin: 14px 0 18px; cursor: zoom-in; }
  figure img { display: block; max-width: min(100%, 640px); max-height: 420px; border: 1px solid var(--vscode-widget-border, #3c3c3c); border-radius: 4px; }
  figure.wide { cursor: zoom-out; }
  figure.wide img { max-width: 100%; max-height: none; }
  figcaption { margin-top: 6px; opacity: .85; font-size: .94em; max-width: 640px; }
  .trouble { border-left: 3px solid var(--vscode-textLink-foreground); padding: 2px 0 2px 12px; margin: 0 0 16px; }
  .trouble h4 { margin: 0 0 6px; font-family: var(--vscode-editor-font-family); font-weight: 600; overflow-wrap: anywhere; }
  .trouble p { margin: 0 0 4px; line-height: 1.5; }
  .found { background: var(--vscode-editor-findMatchHighlightBackground); }
  .fallback { color: var(--vscode-editorWarning-foreground, #cca700); font-style: italic; }`;

const helpStyles = (uiScale: number): string => `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground);
         background: var(--vscode-editor-background); padding: 16px 24px; max-width: 900px;
         margin: 0 auto; ${zoomStyle(uiScale)} }
  ${PAGE_CSS}
  ${ARTICLE_CSS}
  ${ZOOM_CSS}`;

const option = (code: HelpLanguage, chosen: HelpLanguage): string =>
  `<option value="${code}"${code === chosen ? ' selected' : ''}>${escapeHtml(HELP_LANGUAGE_LABELS[code])}</option>`;

function topBar(language: HelpLanguage, uiScale: number): string {
  const ui = HELP_UI[language];
  return `
  <div class="topBar">
    <div class="crumbs" id="crumbs"><a data-nav="home" role="link" tabindex="0">${escapeHtml(ui.home)}</a></div>
    <button type="button" id="back" class="secondary hidden">${escapeHtml(ui.back)}</button>
    <button type="button" id="copy" class="secondary">${escapeHtml(ui.copyAll)}</button>
    <select id="language" aria-label="Help language">${HELP_LANGUAGES.map((code) => option(code, language)).join('')}</select>
    ${zoomControlHtml(uiScale)}
  </div>
  <div class="searchRow">
    <input id="search" type="search" placeholder="${escapeHtml(ui.search)}" aria-label="${escapeHtml(ui.search)}" autofocus>
  </div>`;
}

function indexRow(id: string, language: HelpLanguage): string {
  const article = helpArticle(id);
  if (article === undefined) {
    return '';
  }
  const { body } = bodyFor(article, language);
  const lead = body.whatItIs.split(/\n\s*\n/)[0] ?? '';
  return `<li data-open="${escapeHtml(id)}" tabindex="0"><div class="title">${escapeHtml(body.title)}</div><div class="lead">${bodyHtml(lead, language).replace(/<\/?a\b[^>]*>/g, '')}</div></li>`;
}

const indexHtml = (language: HelpLanguage): string => `<div id="index">${HELP_GROUPS.map(
  (group) => `<h2 class="group">${escapeHtml(HELP_UI[language].groups[group.id])}</h2>
  <ul class="index">${group.articles.map((id) => indexRow(id, language)).join('\n')}</ul>`,
).join('\n')}</div>`;

function resultsHtml(language: HelpLanguage): string {
  const ui = HELP_UI[language];
  return `<div id="hits" class="hidden">
    <h2 class="group" id="messagesFound">${escapeHtml(ui.messages)}</h2><div id="messageHits"></div>
    <h2 class="group" id="articlesFound">${escapeHtml(ui.articles)}</h2><ul class="index" id="articleHits"></ul>
  </div>
  <p id="count" class="spoken" role="status"></p>
  <p id="noHits" class="empty hidden">${escapeHtml(ui.noHits)}</p>`;
}
