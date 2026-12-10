/**
 * The scan of a POSIX shell's text that puts each `creds://` reference where the shell can read its variable safely — and says where
 * it cannot (review of 2026-12-06, findings H3 and M7). `vscode`-free.
 *
 * <p>One pass that models what the shell reads: `'…'`, `"…"`, `$'…'`, backslashes, `# comments`, here-documents, backticks and
 * `$( … )` (a level of its own, where quoting restarts), so the quote state never loses its place. Each character is handled by the
 * FIRST handler of `HANDLERS` that takes it; every handler is one small rule, and `onDouble` takes whatever is left, so the pass
 * always moves.</p>
 */

/** What a scan of a POSIX text found: the rewritten text, and the first place a reference stood that no read can serve. */
export interface PosixScan {
  readonly text: string;
  readonly refused?: string;
}

/** The references of a plan and the variable each is read from (the part of a `RefPlan` the scan needs). */
export interface ScanPlan {
  readonly refs: readonly string[];
  readonly names: Readonly<Record<string, string>>;
}

/** The kind of text the scan is inside, in the innermost command level. */
type Quote = 'none' | 'double' | 'single' | 'ansi' | 'backtick';

/** One command level: the top of the text, or the inside of a `$( … )`, where quoting starts afresh. */
interface Level {
  readonly quote: Quote;
  /** Open parentheses of a `$( … )` level (its own `(` … `)` pairs), so the closing one is found. */
  readonly depth: number;
  readonly isSubstitution: boolean;
  /** The quote a backtick span returns to when it ends: none, or double when it was opened inside double quotes. */
  readonly back?: Quote;
}

/** A here-document waiting for its body: the word that ends it and whether leading tabs are ignored (`<<-`). */
interface Pending {
  readonly word: string;
  readonly stripTabs: boolean;
}

/** The scan's working state: where it is, what it has written, and what it has found. */
interface Scan {
  readonly text: string;
  readonly plan: ScanPlan;
  /** The references, longest first, so one that is a prefix of another does not take its place. */
  readonly refs: readonly string[];
  readonly levels: Level[];
  readonly pending: Pending[];
  out: string;
  refused: string | undefined;
  /** A construct inside `$( )` that the scan cannot follow was seen (`case`, a `)` inside `${…}`): a reference anywhere in the text is then refused. */
  unfollowable: boolean;
  at: number;
}

type Handler = (scan: Scan) => boolean;

const WHERE: Record<string, string> = {
  single: 'inside single quotes',
  ansi: "inside $'…'",
  backtick: 'inside backticks',
  heredoc: 'inside a here-document',
  escape: 'right after a backslash',
  arith: 'inside $(( … ))',
  unfollowable: 'in a text with a case statement, or a ")" inside ${…}, inside $( ), which cannot be followed',
};

/**
 * A POSIX read of a variable that survives the quote it is written in. Outside quotes the read carries its own double quotes (one
 * word, no splitting, no globbing). INSIDE double quotes it is just `${NAME}`: the old spelling `"$NAME"` closed the user's quote and
 * left the value bare — `"Bearer "$X""` — so a value with a space, a `;` or a `*` was split, globbed or ended the word (review of
 * 2026-12-06). Nowhere else is a read written: the scan refuses every other place a reference may stand.
 */
export function posixRead(name: string, inDouble: boolean): string {
  const read = '${' + name + '}';
  return inDouble ? read : `"${read}"`;
}

const BLANKS: readonly string[] = [' ', '\t', '\n', ';', '&', '|', '('];
const isBlank = (ch: string | undefined): boolean => ch === undefined || BLANKS.includes(ch);

/** Where a quote closes: the characters that end a literal span. */
const CLOSER: Record<string, string> = { single: "'", ansi: "'", backtick: '`' };

/** What `$'` and `$"` open. */
const AFTER_DOLLAR: Record<string, Quote | undefined> = { "'": 'ansi', '"': 'double' };

/** What a character outside quotes opens (a backtick returns to no quote). */
const OPENS: Record<string, Partial<Level> | undefined> = { '"': { quote: 'double' }, "'": { quote: 'single' }, '`': { quote: 'backtick', back: 'none' } };

/** What a character inside double quotes does: the quote ends, or a backtick span starts (returning to double quotes). */
const IN_DOUBLE: Record<string, Partial<Level> | undefined> = { '"': { quote: 'none' }, '`': { quote: 'backtick', back: 'double' } };

/** How a parenthesis changes the depth of a `$( … )` level. */
const PAREN_DELTA: Record<string, number | undefined> = { '(': 1, ')': -1 };

/**
 * The text of a POSIX shell with each reference replaced by its variable's read — and the first place a reference stood where NO read
 * is safe. A reference outside quotes becomes `"${NAME}"`, inside double quotes `${NAME}`; inside single quotes, `$'…'`, backticks, a
 * here-document, `$(( … ))` or right after a backslash it is REFUSED (the value would reach another program as its code, or the quoting
 * cannot be followed). A reference in a comment is not read and is left as written.
 */
export function scanPosixRefs(text: string, plan: ScanPlan): PosixScan {
  const scan: Scan = {
    text,
    plan,
    refs: [...plan.refs].sort((a, b) => b.length - a.length),
    levels: [{ quote: 'none', depth: 0, isSubstitution: false }],
    pending: [],
    out: '',
    refused: undefined,
    unfollowable: false,
    at: 0,
  };
  while (scan.at < text.length) {
    HANDLERS.some((handle) => handle(scan));
  }
  refuseWhen(scan, scan.unfollowable && scan.refs.some((ref) => text.includes(ref)), WHERE.unfollowable);
  return scan.refused === undefined ? { text: scan.out } : { text: scan.out, refused: scan.refused };
}

const top = (scan: Scan): Level => scan.levels[scan.levels.length - 1];

const refAt = (scan: Scan, index: number): string | undefined => scan.refs.find((candidate) => scan.text.startsWith(candidate, index));

/** The first refusal stands; later ones are not reported over it. */
function refuse(scan: Scan, where: string): void {
  scan.refused ??= where;
}

/** Refuse here only when the condition holds. */
function refuseWhen(scan: Scan, condition: boolean, where: string): void {
  if (condition) {
    refuse(scan, where);
  }
}

/** The top level replaced by itself with these changes (the quote it is in, or its depth). */
function change(scan: Scan, changes: Partial<Level>): void {
  scan.levels.splice(scan.levels.length - 1, 1, { ...top(scan), ...changes });
}

/** Write `more` and move past `width` characters. */
function take(scan: Scan, more: string, width: number): boolean {
  scan.out += more;
  scan.at += width;
  return true;
}

/** A word of this name starts at `at` (the previous character ends a command, the next one ends a word). */
function wordAt(scan: Scan, word: string): boolean {
  return scan.text.startsWith(word, scan.at) && isBlank(scan.text[scan.at - 1]) && isBlank(scan.text[scan.at + word.length]);
}

/** `${…}` at `at` whose body holds a `)`: inside `$( )` that parenthesis would be taken for the end of the substitution. */
function parameterHoldsParenthesis(scan: Scan): boolean {
  const close = scan.text.indexOf('}', scan.at);
  return scan.text.startsWith('${', scan.at) && close >= 0 && scan.text.slice(scan.at, close).includes(')');
}

/**
 * Not a handler of the character: it only NOTES a construct the scan cannot follow inside `$( )` — a `case` statement, whose patterns end in
 * `)`, and a `)` inside `${…}` — and always lets the character go on to the real handlers. A text that holds one is refused when it
 * holds a reference at all (prefer refusing to parsing what is not supported).
 */
function noteUnfollowable(scan: Scan): boolean {
  if (insideSubstitution(scan) && (wordAt(scan, 'case') || parameterHoldsParenthesis(scan))) {
    scan.unfollowable = true;
  }
  return false;
}

/** Outside quotes, in the command level of a `$( )`. */
function insideSubstitution(scan: Scan): boolean {
  const level = top(scan);
  return level.isSubstitution && level.quote === 'none';
}

// ---- the handlers, in the order they are tried ---------------------------------------------------------------------------------------

/** A reference: read outside quotes and inside double quotes, refused everywhere else. */
function onReference(scan: Scan): boolean {
  const ref = refAt(scan, scan.at);
  if (ref === undefined) {
    return false;
  }
  const quote = top(scan).quote;
  if (quote === 'none' || quote === 'double') {
    return take(scan, posixRead(scan.plan.names[ref], quote === 'double'), ref.length);
  }
  refuse(scan, WHERE[quote]);
  return take(scan, ref, ref.length);
}

/** The newline that starts the bodies of the here-documents waiting for them. */
function onHeredocBody(scan: Scan): boolean {
  if (scan.text[scan.at] !== '\n' || top(scan).quote !== 'none' || scan.pending.length === 0) {
    return false;
  }
  const body = heredocBody(scan.text, scan.at + 1, scan.pending, scan.refs);
  refuseWhen(scan, body.hasReference, WHERE.heredoc);
  return take(scan, scan.text.slice(scan.at, body.end), body.end - scan.at);
}

/** A backslash: it takes the next character with it (inside double quotes only before `"`, `\`, `$`, a backtick or a newline). */
function onBackslash(scan: Scan): boolean {
  if (scan.text[scan.at] !== '\\' || top(scan).quote === 'single') {
    return false;
  }
  refuseWhen(scan, refAt(scan, scan.at + 1) !== undefined, WHERE.escape);
  const width = escapeWidth(top(scan).quote, scan.text[scan.at + 1]);
  return take(scan, scan.text.slice(scan.at, scan.at + width), width);
}

function escapeWidth(quote: Quote, next: string | undefined): number {
  return quote === 'double' && !'"\\$`\n'.includes(next ?? '') ? 1 : 2;
}

/** A `#` that starts a word outside quotes: a comment to the end of the line, where nothing is read. */
function startsComment(scan: Scan): boolean {
  return top(scan).quote === 'none' && scan.text[scan.at] === '#' && (scan.at === 0 || isBlank(scan.text[scan.at - 1]));
}

function onComment(scan: Scan): boolean {
  if (!startsComment(scan)) {
    return false;
  }
  const end = scan.text.indexOf('\n', scan.at);
  const stop = end < 0 ? scan.text.length : end;
  return take(scan, scan.text.slice(scan.at, stop), stop - scan.at);
}

/** `<<` outside quotes (not `<<<`, a here-string). */
function startsHeredocOperator(scan: Scan): boolean {
  return top(scan).quote === 'none' && scan.text.startsWith('<<', scan.at) && scan.text[scan.at + 2] !== '<';
}

function onHeredocStart(scan: Scan): boolean {
  if (!startsHeredocOperator(scan)) {
    return false;
  }
  const heredoc = readHeredocStart(scan.text, scan.at);
  if (heredoc === undefined) {
    return false;
  }
  scan.pending.push(heredoc.pending);
  return take(scan, scan.text.slice(scan.at, heredoc.end), heredoc.end - scan.at);
}

/** A character inside a literal span (`'…'`, `$'…'`, a backtick span): copied, and the span ends at its closer. */
function onLiteral(scan: Scan): boolean {
  const level = top(scan);
  const closer = CLOSER[level.quote];
  if (closer === undefined) {
    return false;
  }
  if (scan.text[scan.at] === closer) {
    change(scan, { quote: afterLiteral(level) });
  }
  return take(scan, scan.text[scan.at], 1);
}

function afterLiteral(level: Level): Quote {
  return level.quote === 'backtick' ? (level.back ?? 'none') : 'none';
}

/** `$((`: arithmetic, where no read is safe; its own level. */
function onArith(scan: Scan): boolean {
  if (!scan.text.startsWith('$((', scan.at)) {
    return false;
  }
  refuse(scan, WHERE.arith);
  scan.levels.push({ quote: 'none', depth: 2, isSubstitution: true });
  return take(scan, '$((', 3);
}

/** `$(`: a command substitution, a level of its own where quoting restarts. */
function onSubstitution(scan: Scan): boolean {
  if (!scan.text.startsWith('$(', scan.at)) {
    return false;
  }
  scan.levels.push({ quote: 'none', depth: 1, isSubstitution: true });
  return take(scan, '$(', 2);
}

/** `$'` and `$"` outside quotes. */
function onDollarQuote(scan: Scan): boolean {
  const opened = scan.text[scan.at] === '$' ? AFTER_DOLLAR[scan.text[scan.at + 1]] : undefined;
  if (top(scan).quote !== 'none' || opened === undefined) {
    return false;
  }
  change(scan, { quote: opened });
  return take(scan, scan.text.slice(scan.at, scan.at + 2), 2);
}

/** Any other character outside quotes: a quote or a backtick opens, a parenthesis of a substitution counts. */
function onOutside(scan: Scan): boolean {
  if (top(scan).quote !== 'none') {
    return false;
  }
  const ch = scan.text[scan.at];
  const opened = OPENS[ch];
  if (opened === undefined) {
    countParenthesis(scan, ch);
  } else {
    change(scan, opened);
  }
  return take(scan, ch, 1);
}

function countParenthesis(scan: Scan, ch: string): void {
  const level = top(scan);
  const delta = PAREN_DELTA[ch];
  if (!level.isSubstitution || delta === undefined) {
    return;
  }
  if (level.depth + delta === 0) {
    scan.levels.pop();
  } else {
    change(scan, { depth: level.depth + delta });
  }
}

/** Whatever is left is inside double quotes: the closing quote, or a backtick span that returns here. */
function onDouble(scan: Scan): boolean {
  const ch = scan.text[scan.at];
  const changes = IN_DOUBLE[ch];
  if (changes !== undefined) {
    change(scan, changes);
  }
  return take(scan, ch, 1);
}

const HANDLERS: readonly Handler[] = [
  noteUnfollowable,
  onReference,
  onHeredocBody,
  onBackslash,
  onComment,
  onHeredocStart,
  onLiteral,
  onArith,
  onSubstitution,
  onDollarQuote,
  onOutside,
  onDouble,
];

// ---- here-documents ------------------------------------------------------------------------------------------------------------------

/** `<<WORD`, `<<-WORD`, `<<'WORD'`, `<<"WORD"` at `at`: the delimiter and where the operator and its word end. */
function readHeredocStart(text: string, at: number): { pending: Pending; end: number } | undefined {
  const stripTabs = text[at + 2] === '-';
  const start = skipBlanks(text, at + (stripTabs ? 3 : 2));
  const delimiter = readDelimiter(text, start);
  return delimiter === undefined || delimiter.end <= start ? undefined : { pending: { word: delimiter.word, stripTabs }, end: delimiter.end };
}

function skipBlanks(text: string, from: number): number {
  let i = from;
  while (text[i] === ' ' || text[i] === '\t') {
    i += 1;
  }
  return i;
}

/** The delimiter word at `i`: quoted (up to its closing quote) or bare (up to a character the shell ends a word at, backslashes dropped). */
function readDelimiter(text: string, i: number): { word: string; end: number } | undefined {
  const quote = text[i] === "'" || text[i] === '"' ? text[i] : undefined;
  return quote === undefined ? readBareDelimiter(text, i) : readQuotedDelimiter(text, i, quote);
}

function readQuotedDelimiter(text: string, i: number, quote: string): { word: string; end: number } | undefined {
  const close = text.indexOf(quote, i + 1);
  return close < 0 ? undefined : { word: text.slice(i + 1, close), end: close + 1 };
}

function readBareDelimiter(text: string, i: number): { word: string; end: number } {
  let word = '';
  let end = i;
  while (end < text.length && !/[\s;&|<>()]/.test(text[end])) {
    word += text[end] === '\\' ? '' : text[end];
    end += 1;
  }
  return { word, end };
}

/** One line of the text and where the next begins (`last`: no newline follows). */
interface DocLine {
  readonly text: string;
  readonly end: number;
  readonly last: boolean;
}

function lineAt(text: string, at: number): DocLine {
  const newline = text.indexOf('\n', at);
  return newline < 0 ? { text: text.slice(at), end: text.length, last: true } : { text: text.slice(at, newline), end: newline + 1, last: false };
}

function* linesFrom(text: string, from: number): Generator<DocLine> {
  let at = from;
  while (at <= text.length) {
    const line = lineAt(text, at);
    yield line;
    if (line.last) {
      return;
    }
    at = line.end;
  }
}

/** Whether this line ends the here-document (leading tabs ignored for `<<-`). */
function closesDocument(line: string, doc: Pending): boolean {
  return (doc.stripTabs ? line.replace(/^\t+/, '') : line) === doc.word;
}

/** The lines after a newline that make the bodies of the pending here-documents: where they end, and whether a reference stands in one. */
function heredocBody(text: string, from: number, pending: Pending[], refs: readonly string[]): { end: number; hasReference: boolean } {
  const consumed: DocLine[] = [];
  for (const line of linesFrom(text, from)) {
    if (pending.length === 0) {
      break;
    }
    if (closesDocument(line.text, pending[0])) {
      pending.shift();
    }
    consumed.push(line);
  }
  pending.length = 0;
  return { end: endOf(consumed, from), hasReference: consumed.some((line) => refs.some((ref) => line.text.includes(ref))) };
}

function endOf(lines: readonly DocLine[], from: number): number {
  return lines.length === 0 ? from : lines[lines.length - 1].end;
}
