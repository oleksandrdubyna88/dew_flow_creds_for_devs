import {
  FolderPlan,
  FolderRow,
  LineRow,
  MAX_FOLDER_LINES,
  MAX_QUESTION_CHARACTERS,
  OPEN_TITLE,
  RUN_TITLE,
  disclosureTexts,
  disclosures,
  folderButtons,
  folderQuestion,
  lineRows,
  lineSection,
  notRunText,
  subfolderSentence,
} from './folderRun';
import { escapeControl } from './transitSecretReport';

/**
 * A folder run that does not fit ONE question is asked in parts (#430, `research/PLAN_folder_run_pages.md`): the pure half. One native
 * question vouches for every line it shows and must show each in full, and a native dialog does not scroll, so each part is held to
 * both caps of one question ({@link MAX_FOLDER_LINES} lines, {@link MAX_QUESTION_CHARACTERS} characters, as shown). Nothing is typed until
 * every part is accepted; the run is chosen on the LAST part, whose buttons are the single question's own.
 *
 * <p>A question that fits is ONE part and is `folderQuestion`, byte for byte. A part is measured as if its marker were
 * `(part 9999 of 9999)`, so whether a row fits a part does not depend on how many parts there are.</p>
 */

/** The one button of a part that is not the last (the run is chosen on the last part). */
export const NEXT = 'Next';

/** One question of the folder run: its text and its buttons. */
export interface FolderPage {
  readonly text: string;
  readonly buttons: readonly string[];
}

const shown = escapeControl;

/** The folder's name in a part's title: the title repeats on every part, so it is bounded; the whole name goes on the last part. */
const TITLE_NAME_MAX = 60;
const FULL_NAME_MAX = 500;

/** What measures a part: the marker has its widest form, so a part is never longer than its measure. */
const WIDEST = { part: '9999', total: '9999' } as const;

interface Mark {
  readonly part: string;
  readonly total: string;
}

type Item =
  | { readonly kind: 'run' | 'open'; readonly row: LineRow }
  | { readonly kind: 'notRun'; readonly name: string; readonly reason: string }
  | { readonly kind: 'subfolder'; readonly name: string };

/** What a part is written from besides its items. */
interface Context {
  readonly titleName: string;
  /** The sentence that gives the whole folder name once, on the last part; empty when the title shows it whole. */
  readonly fullName: string;
  readonly isNew: (row: LineRow) => boolean;
  readonly run: readonly LineRow[];
  readonly open: readonly LineRow[];
}

/** How many rows of each section are on the parts before: a section's numbering goes on from there. */
interface Offsets {
  readonly run: number;
  readonly open: number;
}

interface Chunk {
  readonly items: readonly Item[];
  readonly offsets: Offsets;
}

/**
 * The plan for the question(s) that will be asked. A row whose line, alone on a part, still does not fit is made a not-run row
 * with its reason (never cut, never typed); the others are untouched. A question that fits as one is left alone.
 */
export function fitRows(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): FolderPlan {
  if (fitsWhole(folderName, plan, isNew)) {
    return plan;
  }
  const context = contextOf(folderName, plan, isNew);
  const seen = { run: 0, open: 0 };
  const rows = plan.rows.map((row) => fitRow(context, row, seen));
  return rows.some((row, i) => row !== plan.rows[i]) ? { ...plan, rows } : plan;
}

/**
 * The row as it stays, or as a not-run row when its line cannot fit a part by itself. It is judged at the number it would have
 * were every row before it kept (`seen` counts them, dropped or not): a row numbered `10.` is a character longer than one
 * numbered `1.`, and dropping rows only lowers a number, so a row that passes here fits wherever packing puts it.
 */
function fitRow(context: Context, row: FolderRow, seen: { run: number; open: number }): FolderRow {
  if (row.kind === 'notRun') {
    return row;
  }
  const before = seen[row.kind];
  seen[row.kind] += 1;
  return fitsAlone(context, row, before) ? row : tooLong(row);
}

/** The questions to ask, in order: one when the whole question fits. Needs a plan that went through {@link fitRows}. */
export function folderPages(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): readonly FolderPage[] {
  if (fitsWhole(folderName, plan, isNew)) {
    return [{ text: folderQuestion(folderName, plan, isNew), buttons: folderButtons(plan) }];
  }
  const context = contextOf(folderName, plan, isNew);
  const chunks = pack(context, itemsOf(plan));
  return chunks.map((chunk, i) => {
    const last = i === chunks.length - 1;
    return { text: render(context, chunk, { part: String(i + 1), total: String(chunks.length) }, last), buttons: last ? folderButtons(plan) : [NEXT] };
  });
}

function fitsWhole(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): boolean {
  return lineRows(plan).length <= MAX_FOLDER_LINES && folderQuestion(folderName, plan, isNew).length <= MAX_QUESTION_CHARACTERS;
}

function tooLong(row: LineRow): FolderRow {
  return {
    kind: 'notRun',
    id: row.id,
    name: row.name,
    reason: `its line is ${shown(row.line).length} characters, too long to show in one question (a question holds at most ${MAX_QUESTION_CHARACTERS}): shorten it to run it here`,
  };
}

/** Whether the row, alone on a part that is not the last, numbered `before + 1` in its section, is within both caps. */
function fitsAlone(context: Context, row: LineRow, before: number): boolean {
  const offsets: Offsets = row.kind === 'run' ? { run: before, open: 0 } : { run: 0, open: before };
  return withinCaps(render(context, { items: [{ kind: row.kind, row }], offsets }, WIDEST, false), 1);
}

function contextOf(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): Context {
  const name = shown(folderName);
  const cut = name.length > TITLE_NAME_MAX;
  const rows = lineRows(plan);
  return {
    titleName: cut ? `${keep(name, TITLE_NAME_MAX)}…` : name,
    fullName: cut ? `The folder's full name: "${name.length > FULL_NAME_MAX ? cutAfter(name, FULL_NAME_MAX) : name}".` : '',
    isNew,
    run: rows.filter((row) => row.kind === 'run'),
    open: rows.filter((row) => row.kind === 'open'),
  };
}

/** Run rows, then open rows, then the rows not run, then the subfolders: the order the single question shows them. */
function itemsOf(plan: FolderPlan): readonly Item[] {
  const rows = lineRows(plan);
  return [
    ...rows.filter((row) => row.kind === 'run').map((row): Item => ({ kind: 'run', row })),
    ...rows.filter((row) => row.kind === 'open').map((row): Item => ({ kind: 'open', row })),
    ...plan.rows.flatMap((row): Item[] => (row.kind === 'notRun' ? [{ kind: 'notRun', name: row.name, reason: row.reason }] : [])),
    ...plan.subfolders.map((name): Item => ({ kind: 'subfolder', name })),
  ];
}

function lineCount(items: readonly Item[]): number {
  return items.filter((item) => item.kind === 'run' || item.kind === 'open').length;
}

function withinCaps(text: string, lines: number): boolean {
  return text.length <= MAX_QUESTION_CHARACTERS && lines <= MAX_FOLDER_LINES;
}

function partsSentence(total: string): string {
  return `This question has ${total} parts. Nothing is typed until every part is accepted, and Cancel on any part types nothing.`;
}

/** One part, as it is shown. Its disclosures are the single question's own list (`disclosures`), placed as that list says. */
function render(context: Context, chunk: { readonly items: readonly Item[]; readonly offsets: Offsets }, mark: Mark, last: boolean): string {
  const { items, offsets } = chunk;
  const run = items.flatMap((item) => (item.kind === 'run' ? [item.row] : []));
  const open = items.flatMap((item) => (item.kind === 'open' ? [item.row] : []));
  return [
    `Run the entries of "${context.titleName}"? (part ${mark.part} of ${mark.total})`,
    partsSentence(mark.total),
    lineSection(RUN_TITLE, run, context.isNew, offsets.run + 1),
    lineSection(OPEN_TITLE, open, context.isNew, offsets.open + 1),
    notRunText(items.flatMap((item) => (item.kind === 'notRun' ? [item] : []))),
    subfolderSentence(items.flatMap((item) => (item.kind === 'subfolder' ? [item.name] : []))),
    ...disclosureTexts(disclosures(context, [...run, ...open], context.isNew, { fullName: context.fullName }), last),
  ]
    .filter((section) => section.length > 0)
    .join('\n\n');
}

/**
 * Consecutive parts, as many items on each as both caps allow. The last part carries the tail (what the run does and what the
 * closing button does); when the tail does not fit with the items left, it is a part of its own with no line on it.
 */
function pack(context: Context, items: readonly Item[]): readonly Chunk[] {
  const chunks: Chunk[] = [];
  let rest = items;
  let offsets: Offsets = { run: 0, open: 0 };
  while (!closes(context, { items: rest, offsets })) {
    const next = nextChunk(context, rest, offsets);
    chunks.push(next.chunk);
    offsets = { run: offsets.run + count(next.chunk.items, 'run'), open: offsets.open + count(next.chunk.items, 'open') };
    rest = next.rest;
  }
  chunks.push({ items: rest, offsets });
  return chunks;
}

function count(items: readonly Item[], kind: 'run' | 'open'): number {
  return items.filter((item) => item.kind === kind).length;
}

/** Whether what is left, with the tail, is one part within both caps (nothing left is the tail alone, which always fits). */
function closes(context: Context, chunk: Chunk): boolean {
  const { items } = chunk;
  return items.length === 0 || (probeLimit(items) === items.length && withinCaps(render(context, chunk, WIDEST, true), lineCount(items)));
}

/**
 * How many of the first items could possibly share one part, so that no probe renders more than a part can hold (rendering
 * everything left for every part is quadratic): their bare text is within the character cap and they hold at most the line cap.
 * One at least, so that an item that fits no part alone still reaches {@link fitted}.
 */
function probeLimit(rest: readonly Item[]): number {
  let characters = 0;
  let lines = 0;
  const over = rest.findIndex((item) => {
    characters += bareLength(item);
    lines += lineCount([item]);
    return characters > MAX_QUESTION_CHARACTERS || lines > MAX_FOLDER_LINES;
  });
  return over < 0 ? rest.length : Math.max(over, 1);
}

/** Less than or equal to what the item takes in a part, whatever else is on it: its own words, unescaped. */
function bareLength(item: Item): number {
  return 'row' in item ? item.row.name.length + item.row.line.length : item.name.length;
}

/** The next part that is not the last, and what is left: at least one item goes (one that fits no part alone is cut first). */
function nextChunk(context: Context, rest: readonly Item[], offsets: Offsets): { readonly chunk: Chunk; readonly rest: readonly Item[] } {
  const taken = largestPrefix(context, rest, offsets);
  const items = taken === 0 ? [fitted(context, rest[0], offsets), ...rest.slice(1)] : rest;
  const size = Math.max(taken, 1);
  return { chunk: { items: items.slice(0, size), offsets }, rest: items.slice(size) };
}

/** How many of the first items one part (not the last) can hold: adding an item never shortens a part, so this is a bisection. */
function largestPrefix(context: Context, rest: readonly Item[], offsets: Offsets): number {
  const fits = (count: number): boolean => {
    const items = rest.slice(0, count);
    return withinCaps(render(context, { items, offsets }, WIDEST, false), lineCount(items));
  };
  let low = 0;
  let high = probeLimit(rest);
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    if (fits(mid)) {
      low = mid;
    } else {
      high = mid - 1;
    }
  }
  return low;
}

/**
 * An item that fits no part alone. A line never does after {@link fitRows}: a plan that did not go through it is refused here,
 * before anything is asked, rather than shown cut. A not-run name, a reason or a subfolder name is cut, and says how much.
 */
function fitted(context: Context, item: Item, offsets: Offsets): Item {
  refuseLine(item);
  return cutToFit(context, item, offsets);
}

function refuseLine(item: Item): void {
  if (item.kind === 'run' || item.kind === 'open') {
    throw new Error('a line that fits no question reached the parts: fitRows must run first, so that the row is not run instead of cut');
  }
}

function cutToFit(context: Context, item: Item, offsets: Offsets): Item {
  let remove = 0;
  for (let round = 0; round < 40; round += 1) {
    const candidate = cutBy(item, remove);
    const text = render(context, { items: [candidate], offsets }, WIDEST, false);
    if (text.length <= MAX_QUESTION_CHARACTERS) {
      return candidate;
    }
    remove += text.length - MAX_QUESTION_CHARACTERS + 40;
  }
  throw new Error('a name that cannot be cut to fit a question');
}

function cutBy(item: Item, remove: number): Item {
  if (item.kind === 'subfolder') {
    return { kind: 'subfolder', name: cutRaw(item.name, remove) };
  }
  if (item.kind !== 'notRun') {
    return item;
  }
  const fromName = Math.min(remove, item.name.length);
  return { kind: 'notRun', name: cutRaw(item.name, fromName), reason: cutRaw(item.reason, remove - fromName) };
}

/** `text` without its last `remove` characters, and the words that say how many are missing. */
function cutRaw(text: string, remove: number): string {
  return remove <= 0 ? text : cutAfter(text, Math.max(0, text.length - remove));
}

function cutAfter(text: string, length: number): string {
  const kept = keep(text, length);
  return `${kept}… (${text.length - kept.length} more characters)`;
}

/** The first `length` characters, never half of a surrogate pair. */
function keep(text: string, length: number): string {
  const splits = length > 0 && length < text.length && isHighSurrogate(text.charCodeAt(length - 1));
  return text.slice(0, splits ? length - 1 : length);
}

function isHighSurrogate(code: number): boolean {
  return code >= 0xd800 && code <= 0xdbff;
}
