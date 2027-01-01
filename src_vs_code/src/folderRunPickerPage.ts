import * as crypto from 'node:crypto';
import { trustTextShown } from './claudeTmux';
import { trustTextOf } from './commandTrust';
import { READ_EACH_LINE } from './dependencyRun';
import { CLOSE_AND_RUN, RUN } from './folderRun';
import type { ScopedRow } from './folderRunList';
import type { OpenRow } from './folderRunMemory';
import { escapeControl } from './transitSecretReport';
import { escapeHtml } from './webviewHtml';
import { ZOOM_CSS, zoomApplyScript, zoomButtonsScript, zoomControlHtml, zoomStyle } from './zoomControl';

/**
 * The folder run picker's page (#463): the pure half. The page is the person's
 * consent for the lines a Run types, so:
 *
 * <ul>
 * <li>every line is on the page whole, in its row's own `<pre>`, and every text that comes from the vault goes through ONE
 * function, {@link shown}: {@link pickerVisible} (a line break, a bidi control, a zero width or a space that is not U+0020 becomes
 * a visible escape), then `escapeHtml`;</li>
 * <li>the page holds no entry id: a row is its index, and only indices and one boolean come back;</li>
 * <li>the script is a constant ({@link pickerPageScript} takes no parameter), it reads the rows from the page, and its only
 * message listener is the shared zoom's;</li>
 * <li>a row whose exact line is not approved on this machine opens when it is ticked and stays open while it is (D11).</li>
 * </ul>
 *
 * <p>What a message may carry is {@link readPickerMessage}: the page is untrusted input.</p>
 */

/** The ids and classes the page writes and the script reads: one table, so the two cannot drift. */
export const PICKER_DOM = {
  root: 'picker',
  run: 'run',
  closeRun: 'closeRun',
  cancel: 'cancel',
  checkAll: 'checkAll',
  uncheckAll: 'uncheckAll',
  expandAll: 'expandAll',
  collapseAll: 'collapseAll',
  count: 'count',
  tickClass: 'tick',
  itemClass: 'item',
  headClass: 'head',
} as const;

export const CHECK_ALL = 'Check all';
export const UNCHECK_ALL = 'Uncheck all';
export const CANCEL = 'Cancel';

/** The not-awaited sentence of the picker: the chain's exclusion covers the whole scope, subfolders included. */
export const PICKER_NOT_AWAITED =
  'The lines do not wait for each other, and an entry of this folder or of its subfolders named under Depends on is not awaited. Any other dependency an entry asks to run first runs before any line, each waited for. A folder named skip below this one is left out with everything in it; this folder itself is listed even when it is named skip. No dependency in a folder named skip, or in the Trash, runs from here: an entry whose dependencies reach one cannot be ticked.';

const PICKER_CLOSING =
  'Close Open Terminals and Run closes the terminals that were open for the TICKED entries when this page was made, once the dependencies are ready, and types their lines too; the terminal of an unticked entry stays open. Closing ends whatever runs there; a tmux client only detaches, and its session goes on. Run leaves every open terminal alone.';

const NOT_APPROVED_NOTE = 'A line marked "not approved" has not been run from this entry on this machine: it opens when you tick its row.';

/** One row as the page shows it. No id: the page addresses a row by its index. */
export interface PickerRowView {
  readonly path: readonly string[];
  readonly name: string;
  /** The exact line to type, or why the row cannot run. */
  readonly text: string;
  readonly kind: 'run' | 'open' | 'notRun';
  readonly ticked: boolean;
  readonly isNew: boolean;
  /** Whether the exact line is approved on this machine (`isCommandTrusted`). */
  readonly approved: boolean;
  readonly ssh: boolean;
}

export interface PickerPageState {
  readonly folderName: string;
  /** The search the list was made for; empty for none. */
  readonly search: string;
  /** How many folders named `skip` were left out. */
  readonly skipped: number;
  readonly uiScale: number;
  readonly rows: readonly PickerRowView[];
}

export type PickerMessage =
  | { readonly type: 'run'; readonly rows: readonly number[]; readonly closing: boolean }
  | { readonly type: 'cancel' }
  | { readonly type: 'zoom'; readonly delta: unknown };

/**
 * A scoped row as the page shows it, with the memory's opening state. The entry id stays with the host. A row comes ticked
 * only when its exact line is approved here (D10), whatever the memory says.
 */
export function rowView(scoped: ScopedRow, open: OpenRow, approved: boolean): PickerRowView {
  const row = scoped.row;
  const base = { path: scoped.path, name: row.name, isNew: open.isNew };
  return row.kind === 'notRun'
    ? { ...base, text: row.reason, kind: 'notRun', ticked: false, approved: false, ssh: false }
    : { ...base, text: trustTextShown(trustTextOf({ line: row.line, terminalOs: row.details.terminalOs, remote: row.remote })), kind: row.kind, ticked: open.ticked && approved, approved, ssh: row.remote !== undefined };
}

/**
 * What `escapeControl` leaves alone and a reader still cannot see (the security review's M1): every format character (zero
 * widths, the BOM, the soft hyphen, the word joiner, the tags U+E0000-E007F), every space separator but U+0020 (U+00A0,
 * U+3000 …), the fillers that draw as blank (Hangul U+115F, U+1160, U+3164, U+FFA0, and the braille blank U+2800), the
 * combining grapheme joiner and the variation selectors. A name `skip` plus one of these is an ordinary folder; on the page it
 * must look different from `skip`.
 */
// The selectors and the joiner sit outside the class: inside one, a selector after a filler reads as one combined character.
const UNSEEN = /[\p{Cf}\p{Zs}\u115f\u1160\u2800\u3164\uffa0]|\p{Variation_Selector}|\u034f/u;

const visibleEscape = (character: string): string => `\\u${(character.codePointAt(0) ?? 0).toString(16).padStart(4, '0')}`;

/** `text` with every character a reader cannot see written as a visible `\uXXXX`; U+0020 stays a space. */
export function pickerVisible(text: string): string {
  return [...escapeControl(text)].map((character) => (character !== ' ' && UNSEEN.test(character) ? visibleEscape(character) : character)).join('');
}

/** The ONE way vault text reaches the page: what cannot be seen made visible, then HTML-escaped. */
function shown(text: string): string {
  return escapeHtml(pickerVisible(text));
}

const STYLE = `
  body { font-family: var(--vscode-font-family); color: var(--vscode-foreground);
         background: var(--vscode-editor-background); padding: 12px 20px 24px; }
  h2 { margin: 0 0 4px; font-size: 1.2em; display: flex; align-items: center; }
  .lede, .note { margin: 0 0 8px; max-width: 90ch; opacity: .85; }
  .tools, .buttons { display: flex; gap: 8px; align-items: center; flex-wrap: wrap; margin: 8px 0; }
  button { padding: 3px 10px; cursor: pointer; border: 1px solid var(--vscode-widget-border);
           background: transparent; color: var(--vscode-foreground); border-radius: 3px; }
  button.primary { background: var(--vscode-button-background); color: var(--vscode-button-foreground); border-color: transparent; }
  button[disabled] { opacity: .5; cursor: default; }
  ol.rows { list-style: none; padding: 0; margin: 0; }
  li.row { display: flex; gap: 8px; align-items: flex-start; padding: 2px 0 2px 6px; border-left: 3px solid transparent; }
  li.row.isNew { border-left-color: var(--vscode-credSshManager-newArrival, #3fb950); }
  li.row.off { opacity: .75; padding-left: 30px; }
  details.item { flex: 1; min-width: 0; }
  summary.head { cursor: pointer; }
  .path { opacity: .7; }
  .mark { font-size: .85em; padding: 0 4px; margin-left: 4px; border: 1px solid var(--vscode-widget-border); border-radius: 3px; }
  .markNew { color: var(--vscode-credSshManager-newArrival, #3fb950); border-color: currentColor; }
  .reason { opacity: .85; }
  pre.line { white-space: pre-wrap; word-break: break-all; margin: 4px 0 6px; padding: 4px 6px;
             background: var(--vscode-textCodeBlock-background); font-family: var(--vscode-editor-font-family); }
  ${ZOOM_CSS}`;

/** `text` when `on`, else nothing: the one conditional the templates below use. */
const when = (on: boolean, text: string): string => (on ? text : '');
const bit = (on: boolean): string => (on ? '1' : '0');

const notApproved = (row: PickerRowView): boolean => row.kind !== 'notRun' && !row.approved;

/** Each mark and when a row carries it. `new` is a word, so the green mark does not rest on colour alone. */
const MARKS: readonly (readonly [(row: PickerRowView) => boolean, string])[] = [
  [(row) => row.isNew, '<span class="mark markNew">new</span>'],
  [(row) => row.kind === 'open', '<span class="mark">terminal open</span>'],
  [(row) => row.ssh, '<span class="mark">over SSH</span>'],
  [notApproved, '<span class="mark">not approved</span>'],
];

function marksOf(row: PickerRowView): string {
  return MARKS.map(([applies, html]) => when(applies(row), html)).join('');
}

function nameHtml(row: PickerRowView): string {
  return `${when(row.path.length > 0, `<span class="path">${shown(row.path.join(' / '))} / </span>`)}<span class="name">${shown(row.name)}</span>`;
}

/** A row that can run: its checkbox, then its collapsed block whose body is the exact line, whole. */
function lineRowHtml(row: PickerRowView, index: number): string {
  return `<li class="row${when(row.isNew, ' isNew')}">
<input type="checkbox" class="${PICKER_DOM.tickClass}" data-row="${index}" aria-labelledby="name${index}"${when(row.ticked, ' checked')}>
<details class="${PICKER_DOM.itemClass}" data-row="${index}" data-approved="${bit(row.approved)}" data-open="${bit(row.kind === 'open')}">
<summary class="${PICKER_DOM.headClass}" data-row="${index}" id="name${index}">${nameHtml(row)}${marksOf(row)}</summary>
<pre class="line">${shown(row.text)}</pre>
</details>
</li>`;
}

/** A row that cannot run: no checkbox, and its reason in plain sight. */
function notRunRowHtml(row: PickerRowView): string {
  return `<li class="row off${when(row.isNew, ' isNew')}">
<span>${nameHtml(row)}${marksOf(row)} <span class="mark">cannot run</span> <span class="reason">${shown(row.text)}</span></span>
</li>`;
}

function searchLede(search: string): string {
  return search.trim().length === 0
    ? '<p class="lede">No search: every Terminal entry of this folder and of its subfolders.</p>'
    : `<p class="lede">The entries that match the search <b>${shown(search)}</b>, in this folder and its subfolders.</p>`;
}

function skippedNote(skipped: number): string {
  const sentence = skipped === 1 ? '1 folder named skip is left out with everything in it.' : `${skipped} folders named skip are left out with everything in them.`;
  return when(skipped > 0, `<p class="note">${sentence}</p>`);
}

function headerHtml(state: PickerPageState): string {
  return `<h2>Run in Folder: ${shown(state.folderName)} ${zoomControlHtml(state.uiScale)}</h2>
${searchLede(state.search)}
${skippedNote(state.skipped)}
<p class="note">Tick the sessions to start. Your ticks are remembered on this computer for this folder and this search. A row marked new was not in the list the last time. Open a row to read the exact line it types.</p>`;
}

function buttonsHtml(state: PickerPageState): string {
  const anyOpen = state.rows.some((row) => row.kind === 'open');
  const anyTicked = state.rows.some((row) => row.ticked);
  return `<p class="note">${READ_EACH_LINE}</p>
<p class="note">${PICKER_NOT_AWAITED}</p>
${when(state.rows.some(notApproved), `<p class="note">${NOT_APPROVED_NOTE}</p>`)}
${when(anyOpen, `<p class="note">${PICKER_CLOSING}</p>`)}
<div class="buttons"><button type="button" class="primary" id="${PICKER_DOM.run}"${anyTicked ? ' autofocus' : ' disabled'}>${RUN}</button>${when(anyOpen, ` <button type="button" id="${PICKER_DOM.closeRun}">${CLOSE_AND_RUN}</button>`)} <button type="button" id="${PICKER_DOM.cancel}">${CANCEL}</button></div>`;
}

/**
 * The page: a fresh nonce for its one style element and its one script, no inline style, no `<base>`, no form target, no
 * remote content, and every row collapsed. The zoom is the body's rule in that style element (`zoomStyle`).
 */
export function renderPickerPage(state: PickerPageState): string {
  const nonce = crypto.randomBytes(16).toString('base64url');
  const rows = state.rows.map((row, i) => (row.kind === 'notRun' ? notRunRowHtml(row) : lineRowHtml(row, i))).join('\n');
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="UTF-8">
<meta http-equiv="Content-Security-Policy"
      content="default-src 'none'; base-uri 'none'; form-action 'none'; style-src 'nonce-${nonce}'; script-src 'nonce-${nonce}';">
<style nonce="${nonce}">${STYLE}
  body { ${zoomStyle(state.uiScale)} }</style>
</head>
<body>
<main id="${PICKER_DOM.root}">
${headerHtml(state)}
<div class="tools"><button type="button" id="${PICKER_DOM.checkAll}">${CHECK_ALL}</button> <button type="button" id="${PICKER_DOM.uncheckAll}">${UNCHECK_ALL}</button> <button type="button" id="${PICKER_DOM.expandAll}">Expand all</button> <button type="button" id="${PICKER_DOM.collapseAll}">Collapse all</button> <span id="${PICKER_DOM.count}"></span></div>
<ol class="rows">
${rows}
</ol>
${buttonsHtml(state)}
</main>
<script nonce="${nonce}">
  const vscode = acquireVsCodeApi();
${pickerPageScript()}
</script>
</body>
</html>`;
}

/**
 * The page's script, everything after `acquireVsCodeApi()`. No parameter: no value reaches it; it reads the rows from the
 * page. Run posts the indices of the ticked rows and which button was pressed, once.
 */
export function pickerPageScript(): string {
  return [scriptState(), scriptActions(), scriptWiring(), scriptKeys(), zoomButtonsScript(), zoomApplyScript()].join('\n');
}

/** The rows and buttons as the page holds them, and the button states. */
function scriptState(): string {
  return `  const pickerRoot = document.getElementById('${PICKER_DOM.root}');
  const ticks = Array.from(document.querySelectorAll('input.${PICKER_DOM.tickClass}'));
  const items = Array.from(document.querySelectorAll('details.${PICKER_DOM.itemClass}'));
  const heads = Array.from(document.querySelectorAll('summary.${PICKER_DOM.headClass}'));
  const runButton = document.getElementById('${PICKER_DOM.run}');
  const closeButton = document.getElementById('${PICKER_DOM.closeRun}');
  const cancelButton = document.getElementById('${PICKER_DOM.cancel}');
  const countLabel = document.getElementById('${PICKER_DOM.count}');
  let sent = false;
  const itemOf = (row) => items.find((item) => item.dataset.row === row) || null;
  const tickOf = (row) => ticks.find((tick) => tick.dataset.row === row) || null;
  function keepOpen(tick) {
    const item = itemOf(tick.dataset.row);
    if (item !== null && tick.checked && item.dataset.approved !== '1') { item.open = true; }
  }
  function ticked() { return ticks.filter((tick) => tick.checked); }
  function refresh() {
    const on = ticked();
    runButton.disabled = sent || on.length === 0;
    if (closeButton !== null) {
      closeButton.disabled = sent || !on.some((tick) => { const item = itemOf(tick.dataset.row); return item !== null && item.dataset.open === '1'; });
    }
    countLabel.textContent = on.length + ' of ' + ticks.length + ' ticked';
  }`;
}

/** Run and Cancel, each posted once. */
function scriptActions(): string {
  return `  function post(closing) {
    const rows = ticked().map((tick) => Number(tick.dataset.row));
    if (sent || rows.length === 0) { return; }
    sent = true;
    refresh();
    vscode.postMessage({ type: 'run', rows: rows, closing: closing });
  }
  function cancel() {
    if (sent) { return; }
    sent = true;
    refresh();
    vscode.postMessage({ type: 'cancel' });
  }`;
}

/** The ticks, the row blocks and the buttons. A not-approved ticked row is open from the start and reopens whenever it is closed (D11). */
function scriptWiring(): string {
  return `  for (const tick of ticks) {
    tick.addEventListener('change', () => { keepOpen(tick); refresh(); });
  }
  for (const item of items) {
    item.addEventListener('toggle', () => { const tick = tickOf(item.dataset.row); if (tick !== null) { keepOpen(tick); } });
  }
  function setAll(checked) {
    for (const tick of ticks) { tick.checked = checked; keepOpen(tick); }
    refresh();
  }
  document.getElementById('${PICKER_DOM.checkAll}').addEventListener('click', () => setAll(true));
  document.getElementById('${PICKER_DOM.uncheckAll}').addEventListener('click', () => setAll(false));
  document.getElementById('${PICKER_DOM.expandAll}').addEventListener('click', () => { for (const item of items) { item.open = true; } });
  document.getElementById('${PICKER_DOM.collapseAll}').addEventListener('click', () => {
    for (const item of items) { item.open = false; }
    for (const tick of ticks) { keepOpen(tick); }
  });
  runButton.addEventListener('click', () => post(false));
  if (closeButton !== null) { closeButton.addEventListener('click', () => post(true)); }
  cancelButton.addEventListener('click', cancel);
  for (const tick of ticks) { keepOpen(tick); }`;
}

/** Escape cancels, Ctrl+Enter runs; on a row, Up and Down move, Right opens and Left closes. */
function scriptKeys(): string {
  return `  function onHeadKey(event, head) {
    const at = heads.indexOf(head);
    const item = itemOf(head.dataset.row);
    if (event.key === 'ArrowDown' && at + 1 < heads.length) { heads[at + 1].focus(); return true; }
    if (event.key === 'ArrowUp' && at > 0) { heads[at - 1].focus(); return true; }
    if (event.key === 'ArrowRight' && item !== null) { item.open = true; return true; }
    if (event.key === 'ArrowLeft' && item !== null) {
      item.open = false;
      const tick = tickOf(head.dataset.row);
      if (tick !== null) { keepOpen(tick); }
      return true;
    }
    return false;
  }
  pickerRoot.addEventListener('keydown', (event) => {
    if (event.key === 'Escape') { event.preventDefault(); cancel(); return; }
    if (event.key === 'Enter' && (event.ctrlKey || event.metaKey)) { event.preventDefault(); post(false); return; }
    const head = heads.indexOf(event.target) >= 0 ? event.target : null;
    if (head !== null && onHeadKey(event, head)) { event.preventDefault(); }
  });
  refresh();`;
}

const isRecord = (value: unknown): value is Record<string, unknown> => typeof value === 'object' && value !== null && !Array.isArray(value);

function hasExactly(message: Record<string, unknown>, keys: readonly string[]): boolean {
  const own = Object.keys(message);
  return own.length === keys.length && keys.every((key) => own.includes(key));
}

/** An integer index of a row that had a checkbox. `canRun[row] === true` is false for every index out of range. */
const isCheckable = (canRun: readonly boolean[]) => (row: unknown): row is number => Number.isInteger(row) && canRun[row as number] === true;

/** Indices of rows that had a checkbox, each an integer in range, none twice, at least one: sorted, or `undefined`. */
function readRows(rows: unknown, canRun: readonly boolean[]): readonly number[] | undefined {
  const list: readonly unknown[] = Array.isArray(rows) ? rows : [];
  return allCheckable(list, canRun) ? [...list].sort((a, b) => a - b) : undefined;
}

function allCheckable(list: readonly unknown[], canRun: readonly boolean[]): list is readonly number[] {
  return list.length > 0 && list.every(isCheckable(canRun)) && new Set(list).size === list.length;
}

function readRun(message: Record<string, unknown>, canRun: readonly boolean[]): PickerMessage | undefined {
  if (!hasExactly(message, ['type', 'rows', 'closing']) || typeof message.closing !== 'boolean') {
    return undefined;
  }
  const rows = readRows(message.rows, canRun);
  return rows === undefined ? undefined : { type: 'run', rows, closing: message.closing };
}

/** The zoom buttons post `{ type, delta, field: '' }` (`zoomButtonsScript`); the delta is `applyZoomDelta`'s to judge. */
function readZoom(message: Record<string, unknown>): PickerMessage | undefined {
  const shape = hasExactly(message, ['type', 'delta']) || (hasExactly(message, ['type', 'delta', 'field']) && typeof message.field === 'string');
  return shape ? { type: 'zoom', delta: message.delta } : undefined;
}

/**
 * A message from the page, read as untrusted input (D4): exactly the keys of its type, and for `run` only indices of rows
 * that had a checkbox. Anything else is `undefined`, and the host then types nothing.
 */
export function readPickerMessage(value: unknown, canRun: readonly boolean[]): PickerMessage | undefined {
  const reader = isRecord(value) && typeof value.type === 'string' ? READERS.get(value.type) : undefined;
  return reader === undefined ? undefined : reader(value as Record<string, unknown>, canRun);
}

/** One reader per message type. A `Map`, so a type such as `constructor` finds nothing on a prototype. */
const READERS: ReadonlyMap<string, (message: Record<string, unknown>, canRun: readonly boolean[]) => PickerMessage | undefined> = new Map([
  ['run', readRun],
  ['cancel', (message: Record<string, unknown>) => (hasExactly(message, ['type']) ? { type: 'cancel' as const } : undefined)],
  ['zoom', readZoom],
]);
