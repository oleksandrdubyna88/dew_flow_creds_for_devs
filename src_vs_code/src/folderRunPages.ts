import {
  FolderNotice,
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
 * `(part 99 of 99)` (the most parts a run takes, {@link MAX_PARTS}), so whether a row fits a part does not depend on how many parts
 * there are.</p>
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

/**
 * The most parts one run is asked in. A person answers every part before anything runs, so the count is bounded: 99 parts hold
 * three thousand lines, far past any folder a person keeps in one place, and a run that needs more is refused before the first
 * question ({@link partsRefusal}) with the way out (move some entries into a subfolder). The bound is also what lets every part be
 * measured with a marker of two digits.
 */
export const MAX_PARTS = 99;

/** What measures a part: the marker has the width of the most parts, so a part is never longer than its measure. */
const WIDEST = { part: String(MAX_PARTS), total: String(MAX_PARTS) } as const;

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
  const rows = fitAll(contextOf(folderName, plan, isNew), plan.rows);
  return rows.some((row, i) => row !== plan.rows[i]) ? { ...plan, rows } : plan;
}

/** How many line rows of each section come before a row (counted whether kept or dropped). */
interface Seen {
  readonly run: number;
  readonly open: number;
}

/** A row as it stays, and the counts for the row after it. */
interface Fitted {
  readonly row: FolderRow;
  readonly seen: Seen;
}

function fitAll(context: Context, rows: readonly FolderRow[]): readonly FolderRow[] {
  const fitted: FolderRow[] = [];
  let seen: Seen = { run: 0, open: 0 };
  for (const row of rows) {
    const next = fitRow(context, row, seen);
    fitted.push(next.row);
    seen = next.seen;
  }
  return fitted;
}

/**
 * The row as it stays, or as a not-run row when its line cannot fit a part by itself, with the counts for the next row. It is
 * judged at the number it would have were every row before it kept (`seen` counts them, dropped or not): a row numbered `10.` is a
 * character longer than one numbered `1.`, and dropping rows only lowers a number, so a row that passes here fits wherever packing
 * puts it.
 */
function fitRow(context: Context, row: FolderRow, seen: Seen): Fitted {
  if (row.kind === 'notRun') {
    return { row, seen };
  }
  return { row: fitsAlone(context, row, seen[row.kind]) ? row : tooLong(context, row, seen[row.kind]), seen: { ...seen, [row.kind]: seen[row.kind] + 1 } };
}

/**
 * What stops a run that would need more than {@link MAX_PARTS} parts, said before any question: how many entries it has, the most
 * a run takes, and the way out. `undefined` when the run fits (one question, or at most {@link MAX_PARTS} parts). Needs a plan that
 * went through {@link fitRows}.
 */
export function partsRefusal(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): FolderNotice | undefined {
  if (fitsWhole(folderName, plan, isNew)) {
    return undefined;
  }
  const context = contextOf(folderName, plan, isNew);
  return packed(context, plan).length > MAX_PARTS ? { text: tooManyParts(context, plan), warning: true } : undefined;
}

/** The limit is on everything the questions show: the lines, the rows that will not run, and the subfolder names. */
function tooManyParts(context: Context, plan: FolderPlan): string {
  const notRun = plan.rows.length - lineRows(plan).length;
  return (
    `"${context.titleName}" has ${lineRows(plan).length} entries with a line, ${notRun} that will not run and ${plan.subfolders.length} subfolders, ` +
    `and everything the questions show would take more than ${MAX_PARTS} questions, the most one run asks ` +
    `(a question holds at most ${MAX_FOLDER_LINES} lines and ${MAX_QUESTION_CHARACTERS} characters, all of them shown). Nothing ran. ` +
    'To run them, move some into a subfolder and run each folder; fewer entries, or fewer and shorter subfolder names and ' +
    'names of entries that will not run, also bring it under the limit.'
  );
}

/** The parts, stopping at one more than {@link MAX_PARTS}: that is already too many, and the work stays bounded. */
function packed(context: Context, plan: FolderPlan): readonly Chunk[] {
  return pack(context, itemsOf(plan), MAX_PARTS + 1);
}

/** The questions to ask, in order: one when the whole question fits. Needs a plan that went through {@link fitRows} and {@link partsRefusal}. */
export function folderPages(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): readonly FolderPage[] {
  if (fitsWhole(folderName, plan, isNew)) {
    return [{ text: folderQuestion(folderName, plan, isNew), buttons: folderButtons(plan) }];
  }
  const context = contextOf(folderName, plan, isNew);
  const chunks = packed(context, plan);
  if (chunks.length > MAX_PARTS) {
    throw new Error(`a run that needs more parts than the most one asks (${MAX_PARTS}) reached the pages: partsRefusal must run first`);
  }
  return chunks.map((chunk, i) => {
    const last = i === chunks.length - 1;
    return { text: render(context, chunk, { part: String(i + 1), total: String(chunks.length) }, last), buttons: last ? folderButtons(plan) : [NEXT] };
  });
}

function fitsWhole(folderName: string, plan: FolderPlan, isNew: (row: LineRow) => boolean): boolean {
  return lineRows(plan).length <= MAX_FOLDER_LINES && folderQuestion(folderName, plan, isNew).length <= MAX_QUESTION_CHARACTERS;
}

/**
 * The row as a not-run row, with the reason that is true: when the line alone, with no name, would still fit a part, it is the name
 * and the line together that do not fit (a long name with `ls`), and the advice is to shorten either.
 */
function tooLong(context: Context, row: LineRow, before: number): FolderRow {
  const together = fitsAlone(context, { ...row, name: '' }, before);
  const size = `${shown(row.name).length + shown(row.line).length} characters`;
  const reason = together
    ? `its name and line together are ${size}, too long to show in one question (a question holds at most ${MAX_QUESTION_CHARACTERS}): shorten the name or the line to run it here`
    : `its line is ${shown(row.line).length} characters, too long to show in one question (a question holds at most ${MAX_QUESTION_CHARACTERS}): shorten it to run it here`;
  return { kind: 'notRun', id: row.id, name: row.name, reason };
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
function pack(context: Context, items: readonly Item[], limit: number): readonly Chunk[] {
  const chunks: Chunk[] = [];
  let from = 0;
  let offsets: Offsets = { run: 0, open: 0 };
  while (chunks.length < limit && !closes(context, items, from, offsets)) {
    const next = nextChunk(context, items, from, offsets);
    chunks.push(next.chunk);
    offsets = advance(offsets, next.chunk.items);
    from += next.size;
  }
  return chunks.length < limit ? [...chunks, { items: items.slice(from), offsets }] : chunks;
}

/** The numbers the next part of each section continues from, once `taken` is on a part. */
function advance(offsets: Offsets, taken: readonly Item[]): Offsets {
  const count = (kind: 'run' | 'open'): number => taken.filter((item) => item.kind === kind).length;
  return { run: offsets.run + count('run'), open: offsets.open + count('open') };
}

/** Whether what is left from `from`, with the tail, is one part within both caps (nothing left is the tail alone, which always fits). */
function closes(context: Context, items: readonly Item[], from: number, offsets: Offsets): boolean {
  const left = items.length - from;
  if (left === 0) {
    return true;
  }
  const rest = items.slice(from, from + probeLimit(items, from));
  return rest.length === left && withinCaps(render(context, { items: rest, offsets }, WIDEST, true), lineCount(rest));
}

/**
 * How many of the items from `from` on could possibly share one part, so that no probe renders more than a part can hold (rendering
 * everything left for every part is quadratic): their bare text is within the character cap and they hold at most the line cap.
 * One at least, so that an item that fits no part alone still reaches {@link fitted}. The scan stops at the first item over a cap.
 */
function probeLimit(items: readonly Item[], from: number): number {
  let characters = 0;
  let lines = 0;
  for (let i = from; i < items.length; i += 1) {
    characters += bareLength(items[i]);
    lines += lineCount([items[i]]);
    if (characters > MAX_QUESTION_CHARACTERS || lines > MAX_FOLDER_LINES) {
      return Math.max(i - from, 1);
    }
  }
  return items.length - from;
}

/** Less than or equal to what the item takes in a part, whatever else is on it: its own words, unescaped. */
function bareLength(item: Item): number {
  return 'row' in item ? item.row.name.length + item.row.line.length : item.name.length;
}

/** The next part that is not the last, and how many items it takes from `from`: at least one (one that fits no part alone is cut first). */
function nextChunk(context: Context, items: readonly Item[], from: number, offsets: Offsets): { readonly chunk: Chunk; readonly size: number } {
  const taken = largestPrefix(context, items, from, offsets);
  const onPart = taken === 0 ? [fitted(context, items[from], offsets)] : items.slice(from, from + taken);
  return { chunk: { items: onPart, offsets }, size: onPart.length };
}

/**
 * How many of the items from `from` on one part (not the last) can hold: adding an item never shortens a part, so this is a
 * bisection, and no probe holds more than the bounded window of {@link probeLimit}.
 */
function largestPrefix(context: Context, items: readonly Item[], from: number, offsets: Offsets): number {
  const fits = (count: number): boolean => {
    const onPart = items.slice(from, from + count);
    return withinCaps(render(context, { items: onPart, offsets }, WIDEST, false), lineCount(onPart));
  };
  let low = 0;
  let high = probeLimit(items, from);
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
