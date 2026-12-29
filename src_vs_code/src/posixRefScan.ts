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
  /** The level of a `$(( … ))`: a reference written inside it cannot be read safely (the value would be evaluated as an expression). */
  readonly isArith?: boolean;
  /** The quote a backtick span returns to when it ends: none, or double when it was opened inside double quotes. */
  readonly back?: Quote;
  /** The here-documents declared at THIS level and waiting for their bodies: a newline inside a `$( )` that stands in a line declaring one does not start it (CodeRabbit thread Czb9A). */
  readonly pending: Pending[];
  /** The plain parentheses open at this level, outermost first: `'word'` where the word goes on after the `)` (`a=(x)`, `<(x)`), `'group'` where the `)` ends it (`(x)`). */
  readonly parens: ParenKind[];
}

/** What a plain `(` opened: an array value or a process substitution (the word it stands in goes on after the `)`), or a group or subshell (it does not). */
type ParenKind = 'word' | 'group';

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
  /** The text every reference starts with: a place that does not start with it holds no reference, so no reference is tried there (CodeRabbit thread Czb83). */
  readonly prefix: string;
  out: string;
  refused: string | undefined;
  /** A construct inside `$( )` that the scan cannot follow was seen (`case`, a `)` inside `${…}`): a reference anywhere in the text is then refused. */
  unfollowable: boolean;
  /** Where the last backslash pair ended: a character right after it is part of the escaped word, not the start of a new one. */
  escapedEnd: number;
  /** The last answer of `nextOf`, per character: asked again while `at` has not passed the place it found, it is not searched again. */
  readonly next: Map<string, { readonly from: number; readonly at: number }>;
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

/** The characters that end a word of the shell (its metacharacters): a `#` right after one starts a comment (CodeRabbit thread Czb8y). `)` and the redirections end a word too, but a word such as `case` before a `)` is still an argument (`isBlank`). */
const WORD_ENDS: readonly string[] = [...BLANKS, ')', '<', '>'];
const endsWord = (ch: string | undefined): boolean => ch === undefined || WORD_ENDS.includes(ch);

/** Where a quote closes: the characters that end a literal span. */
const CLOSER: Record<string, string> = { single: "'", ansi: "'", backtick: '`' };

/** What `$'` and `$"` open. */
const AFTER_DOLLAR: Record<string, Quote | undefined> = { "'": 'ansi', '"': 'double' };

/** What a character outside quotes opens (a backtick returns to no quote). */
const OPENS: Record<string, Partial<Level> | undefined> = { '"': { quote: 'double' }, "'": { quote: 'single' }, '`': { quote: 'backtick', back: 'none' } };

/** What a character inside double quotes does: the quote ends, or a backtick span starts (returning to double quotes). */
const IN_DOUBLE: Record<string, Partial<Level> | undefined> = { '"': { quote: 'none' }, '`': { quote: 'backtick', back: 'double' } };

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
    levels: [newLevel({ depth: 0, isSubstitution: false })],
    prefix: commonPrefix(plan.refs),
    out: '',
    refused: undefined,
    unfollowable: false,
    escapedEnd: -1,
    next: new Map(),
    at: 0,
  };
  while (scan.at < text.length) {
    HANDLERS.some((handle) => handle(scan));
  }
  refuseWhen(scan, scan.unfollowable && holdsReference(scan, text), WHERE.unfollowable);
  return scan.refused === undefined ? { text: scan.out } : { text: scan.out, refused: scan.refused };
}

/** A level outside quotes, with nothing pending and no parenthesis open. */
function newLevel(level: Pick<Level, 'depth' | 'isSubstitution'> & Partial<Level>): Level {
  return { quote: 'none', pending: [], parens: [], ...level };
}

/** The longest text every one of these starts with (empty when there is none or the list is empty). */
function commonPrefix(refs: readonly string[]): string {
  return refs.reduce((prefix, ref) => {
    let length = 0;
    while (length < prefix.length && prefix[length] === ref[length]) {
      length += 1;
    }
    return prefix.slice(0, length);
  }, refs[0] ?? '');
}

const top = (scan: Scan): Level => scan.levels[scan.levels.length - 1];

/** The longest reference of the plan that starts at `index`; the search runs only where the text starts the way every reference does. */
const refAt = (scan: Scan, index: number): string | undefined => (scan.text.startsWith(scan.prefix, index) ? scan.refs.find((candidate) => scan.text.startsWith(candidate, index)) : undefined);

/** Whether a reference stands anywhere in this text (a cheap look for the shared start first). */
const holdsReference = (scan: Scan, text: string): boolean => text.includes(scan.prefix) && scan.refs.some((ref) => text.includes(ref));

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

/** An earlier answer of `nextOf` still serves a question asked at `at`: nothing between where it was asked and where it found the character. */
function stillHolds(memo: { readonly from: number; readonly at: number }, at: number): boolean {
  return memo.from <= at && (memo.at < 0 || at <= memo.at);
}

/**
 * Where `ch` next stands at or after `at`, or -1. An earlier answer still holds while `at` lies between where it was asked and where it
 * found the character, so a text with no `}` is searched once and not at every character (CodeRabbit thread CVGJl).
 */
function nextOf(scan: Scan, ch: string): number {
  const memo = scan.next.get(ch);
  if (memo !== undefined && stillHolds(memo, scan.at)) {
    return memo.at;
  }
  const at = scan.text.indexOf(ch, scan.at);
  scan.next.set(ch, { from: scan.at, at });
  return at;
}

/** `${…}` at `at` whose body holds a `)`: inside `$( )` that parenthesis would be taken for the end of the substitution. */
function parameterHoldsParenthesis(scan: Scan): boolean {
  if (!scan.text.startsWith('${', scan.at)) {
    return false;
  }
  const close = nextOf(scan, '}');
  const paren = close < 0 ? -1 : nextOf(scan, ')');
  return paren >= 0 && paren < close;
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
  return top(scan).isArith === true ? refusedAsWritten(scan, ref, WHERE.arith) : readOrRefuse(scan, ref);
}

function readOrRefuse(scan: Scan, ref: string): boolean {
  const quote = top(scan).quote;
  if (quote === 'none' || quote === 'double') {
    return take(scan, posixRead(scan.plan.names[ref], quote === 'double'), ref.length);
  }
  return refusedAsWritten(scan, ref, WHERE[quote]);
}

/** A reference no read can serve here: refused, and left as written. */
function refusedAsWritten(scan: Scan, ref: string, where: string): boolean {
  refuse(scan, where);
  return take(scan, ref, ref.length);
}

/** The newline that starts the bodies of the here-documents waiting for them. */
function onHeredocBody(scan: Scan): boolean {
  if (scan.text[scan.at] !== '\n' || top(scan).quote !== 'none' || top(scan).pending.length === 0) {
    return false;
  }
  const body = heredocBody(scan.text, scan.at + 1, top(scan).pending, (line) => holdsReference(scan, line));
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
  scan.escapedEnd = scan.at + width;
  return take(scan, scan.text.slice(scan.at, scan.at + width), width);
}

function escapeWidth(quote: Quote, next: string | undefined): number {
  return quote === 'double' && !'"\\$`\n'.includes(next ?? '') ? 1 : 2;
}

/** A `#` that starts a word outside quotes: a comment to the end of the line, where nothing is read. A blank that a backslash escaped is part of the word before it. */
function startsComment(scan: Scan): boolean {
  return top(scan).quote === 'none' && scan.text[scan.at] === '#' && startsWord(scan);
}

function startsWord(scan: Scan): boolean {
  return scan.at !== scan.escapedEnd && (scan.at === 0 || endsWord(scan.text[scan.at - 1]));
}

function onComment(scan: Scan): boolean {
  if (!startsComment(scan)) {
    return false;
  }
  const end = scan.text.indexOf('\n', scan.at);
  const stop = end < 0 ? scan.text.length : end;
  return take(scan, scan.text.slice(scan.at, stop), stop - scan.at);
}

/** `<<<` outside quotes: a here-string, which has no body and no delimiter; taken whole so its last two characters are not read as `<<` (CodeRabbit thread CVGJ3). */
function onHereString(scan: Scan): boolean {
  return top(scan).quote === 'none' && scan.text.startsWith('<<<', scan.at) && take(scan, '<<<', 3);
}

/** `<<` outside quotes (a `<<<` was taken by `onHereString` first). */
function startsHeredocOperator(scan: Scan): boolean {
  return top(scan).quote === 'none' && scan.text.startsWith('<<', scan.at);
}

function onHeredocStart(scan: Scan): boolean {
  if (!startsHeredocOperator(scan)) {
    return false;
  }
  const heredoc = readHeredocStart(scan.text, scan.at);
  if (heredoc === undefined) {
    return false;
  }
  top(scan).pending.push(heredoc.pending);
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

/** `$((`: arithmetic, where no read is safe; its own level, so only a reference INSIDE it is refused (`onReference`). */
function onArith(scan: Scan): boolean {
  if (!scan.text.startsWith('$((', scan.at)) {
    return false;
  }
  scan.levels.push(newLevel({ depth: 2, isSubstitution: true, isArith: true }));
  return take(scan, '$((', 3);
}

/** `$(`: a command substitution, a level of its own where quoting restarts. */
function onSubstitution(scan: Scan): boolean {
  if (!scan.text.startsWith('$(', scan.at)) {
    return false;
  }
  scan.levels.push(newLevel({ depth: 1, isSubstitution: true }));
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

/** A parenthesis outside quotes: it keeps the depth of a `$( )` level, and says whether the word goes on after a `)` (CodeRabbit thread Czb8y). */
function countParenthesis(scan: Scan, ch: string): void {
  if (ch === '(') {
    openParenthesis(scan);
  } else if (ch === ')') {
    closeParenthesis(scan);
  }
}

function openParenthesis(scan: Scan): void {
  const level = top(scan);
  level.parens.push(isWordParenthesis(scan) ? 'word' : 'group');
  if (level.isSubstitution) {
    change(scan, { depth: level.depth + 1 });
  }
}

/** What a `(` right after one of these is: `a=(…)` an array value, `<(…)` and `>(…)` a process substitution. */
const WORD_PAREN_AFTER = '=<>';

function isWordParenthesis(scan: Scan): boolean {
  const before = scan.text[scan.at - 1];
  return before !== undefined && WORD_PAREN_AFTER.includes(before);
}

function closeParenthesis(scan: Scan): void {
  const level = top(scan);
  if (closesSubstitution(level)) {
    scan.levels.pop();
    scan.escapedEnd = scan.at + 1; // the `)` of `$( )` is inside a word: a `#` after it is a character
    return;
  }
  endPlainParenthesis(scan, level);
}

const closesSubstitution = (level: Level): boolean => level.isSubstitution && level.depth === 1;

function endPlainParenthesis(scan: Scan, level: Level): void {
  if (level.parens.pop() === 'word') {
    scan.escapedEnd = scan.at + 1;
  }
  if (level.isSubstitution) {
    change(scan, { depth: level.depth - 1 });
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
  onHereString,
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

/**
 * The delimiter word at `i`, as the shell reads it: up to a character that ends a word, with the quotes removed from the WHOLE word
 * (`E"OF"`, `'E'OF`, `\EOF` all name `EOF`). A quote that never closes gives no delimiter (CodeRabbit thread CVGKL).
 */
function readDelimiter(text: string, i: number): { word: string; end: number } | undefined {
  let word = '';
  let end = i;
  while (end < text.length && !/[\s;&|<>()]/.test(text[end])) {
    const piece = readDelimiterPiece(text, end);
    if (piece === undefined) {
      return undefined;
    }
    word += piece.text;
    end = piece.end;
  }
  return { word, end };
}

/** One quoted span, one escaped character or one plain character of a delimiter word, without its quotes. */
function readDelimiterPiece(text: string, at: number): { text: string; end: number } | undefined {
  const ch = text[at];
  if (ch === "'") {
    return readSingleQuotedPiece(text, at);
  }
  if (ch === '"') {
    return readDoubleQuotedPiece(text, at);
  }
  return ch === '\\' ? readEscapedPiece(text, at) : { text: ch, end: at + 1 };
}

/** A backslash outside quotes in a delimiter: the next character, literally; before a newline it is a line continuation and both vanish (CodeRabbit thread Czb9I). */
function readEscapedPiece(text: string, at: number): { text: string; end: number } {
  const next = text[at + 1] ?? '';
  return { text: next === '\n' ? '' : next, end: Math.min(at + 2, text.length) };
}

/** A `'…'` span of a delimiter: everything inside is literal. */
function readSingleQuotedPiece(text: string, at: number): { text: string; end: number } | undefined {
  const close = text.indexOf("'", at + 1);
  return close < 0 ? undefined : { text: text.slice(at + 1, close), end: close + 1 };
}

/** A `"…"` span of a delimiter: a backslash before `"`, `\`, `$` or a backtick is dropped, before a newline both vanish, any other stays. */
function readDoubleQuotedPiece(text: string, at: number): { text: string; end: number } | undefined {
  const span = /"((?:[^"\\]|\\[\s\S])*)"/y;
  span.lastIndex = at;
  const match = span.exec(text);
  return match === null ? undefined : { text: match[1].replace(/\\(["\\$`\n])/g, (_whole, escaped: string) => (escaped === '\n' ? '' : escaped)), end: span.lastIndex };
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
function heredocBody(text: string, from: number, pending: Pending[], holds: (line: string) => boolean): { end: number; hasReference: boolean } {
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
  return { end: endOf(consumed, from), hasReference: consumed.some((line) => holds(line.text)) };
}

function endOf(lines: readonly DocLine[], from: number): number {
  return lines.length === 0 ? from : lines[lines.length - 1].end;
}
