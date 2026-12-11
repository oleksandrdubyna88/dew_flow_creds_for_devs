import { POWERSHELL_DOUBLE_QUOTE_CHARS, POWERSHELL_SINGLE_QUOTE_CHARS } from './hostShell';

/**
 * Reading the program a PowerShell line starts, exactly as PowerShell reads it, for a decision about a secret (code review of PR #467, CodeRabbit
 * threads Czb9c and Czb9j). `vscode`-free.
 *
 * <p>The decision "is this program provably an `.exe`" is made on the NAME the line writes, so the name must be the one PowerShell sees. A
 * single-quoted word writes an apostrophe as two (`'C:\Tools\good.exe''.cmd'` names `C:\Tools\good.exe'.cmd`, a `.cmd`); a double-quoted word
 * writes a quote as two, escapes with a backtick and expands `$`. A reader that stops at the first closing quote takes the first for the
 * whole. So the reader here follows the quoting rules, and anything it cannot follow exactly is AMBIGUOUS and refused (fail closed): an
 * expansion, a backtick escape, two different quote characters side by side, a quote joined to more text, an unterminated quote.</p>
 */

/** What the first word of a line is: its name and the text after it, or a name that cannot be read exactly. */
export type ProgramToken = { readonly kind: 'word'; readonly word: string; readonly rest: string } | { readonly kind: 'ambiguous' };

/** A quoted span as PowerShell reads it: its text, where it ends, and whether anything inside could make the text differ from what is written. */
interface Span {
  readonly text: string;
  readonly end: number;
  /** No expansion, no escape, no mixed pair of quote characters: the text is the word. */
  readonly exact: boolean;
  /** `$(` inside double quotes: a sub-expression that runs code. */
  readonly runsCode: boolean;
}

/** What a span has read so far (one span, one reading: it is not shared). */
interface Reading {
  out: string;
  exact: boolean;
  runsCode: boolean;
}

type Family = (ch: string | undefined) => boolean;

const isSingle: Family = (ch) => ch !== undefined && POWERSHELL_SINGLE_QUOTE_CHARS.includes(ch);
const isDouble: Family = (ch) => ch !== undefined && POWERSHELL_DOUBLE_QUOTE_CHARS.includes(ch);
const isQuote: Family = (ch) => isSingle(ch) || isDouble(ch);

/** A separator, a pipe, a line break or a grouping outside quotes: another program may start there. */
const SECOND_PROGRAM = /[;&|\r\n(){}`]/;

/** Every character PowerShell takes for a line break (CR, LF, NEL, LS, PS). A line break ends a comment and a `--%` line, and starts a command; where one stands is not traced, so the line is refused. */
const LINE_BREAK = /[\r\n\u0085\u2028\u2029]/;

/** In a bare program word: what makes the name something other than the text (a quote, an expansion, a grouping, an operator, a comment). */
const NOT_A_PLAIN_NAME = /[;&|(){}`$,<>@[\]\s\u2018-\u201F'"]|^#/;

/** A call operator at the start of a line (`& `): the program is what it calls. Only ASCII blanks follow it; another character is no operator here. */
const CALL_OPERATOR = /^&[ \t]+/;

/** The blank that ends a bare word. */
const BLANK = /[ \t\r\n]/;

// ---- a quoted span ----------------------------------------------------------------------------------------------------------------------

/** The span that starts at `at` (its opening quote), or `undefined` when it never closes. */
function spanAt(text: string, at: number): Span | undefined {
  const family = isSingle(text[at]) ? isSingle : isDouble;
  const reading: Reading = { out: '', exact: true, runsCode: false };
  let i = at + 1;
  while (i < text.length) {
    if (closesSpan(text, i, family)) {
      return { text: reading.out, end: i + 1, exact: reading.exact, runsCode: reading.runsCode };
    }
    i = takeInside(text, i, family, reading);
  }
  return undefined;
}

/** A quote character of the span's family that is not the first of a pair: the span ends. */
const closesSpan = (text: string, i: number, family: Family): boolean => family(text[i]) && !family(text[i + 1]);

/** One step inside a span: where the next one starts. */
function takeInside(text: string, i: number, family: Family, reading: Reading): number {
  if (family(text[i])) {
    return takePair(text, i, reading);
  }
  if (isExpansionStart(family, text[i])) {
    return takeEscapeOrExpansion(text, i, reading);
  }
  reading.out += text[i];
  return i + 1;
}

/** A pair of quote characters of one family is ONE quote of the text (the second one); two different characters side by side are not read exactly. */
function takePair(text: string, i: number, reading: Reading): number {
  reading.exact = reading.exact && text[i] === text[i + 1];
  reading.out += text[i + 1];
  return i + 2;
}

/** Inside double quotes a backtick escapes and a `$` expands; single quotes have neither. */
const isExpansionStart = (family: Family, ch: string): boolean => family === isDouble && (ch === '`' || ch === '$');

function takeEscapeOrExpansion(text: string, i: number, reading: Reading): number {
  reading.exact = false;
  if (text[i] === '`') {
    return i + 2;
  }
  reading.runsCode = reading.runsCode || text[i + 1] === '(';
  return i + 1;
}

// ---- the program word ------------------------------------------------------------------------------------------------------------------------

const isGap = (ch: string | undefined): boolean => ch === undefined || ' \t\r\n'.includes(ch);

/**
 * The first word of a PowerShell line: after a call operator the target it calls, else the word itself. A quoted word is read by the quoting rules
 * and must be followed by a blank or the end; a bare word must hold nothing PowerShell would expand or group. Else the word is ambiguous.
 */
export function programTokenOf(command: string): ProgramToken {
  const text = command.trim();
  const call = CALL_OPERATOR.exec(text);
  return tokenAt(call === null ? text : text.slice(call[0].length));
}

function tokenAt(text: string): ProgramToken {
  return isQuote(text[0]) ? quotedToken(text) : bareToken(text);
}

/** A span whose text is the word: no expansion, no mixed pair, no line break. */
const readExactly = (span: Span): boolean => span.exact && !LINE_BREAK.test(span.text);

function quotedToken(text: string): ProgramToken {
  const span = spanAt(text, 0);
  return span !== undefined && readExactly(span) && isGap(text[span.end]) ? { kind: 'word', word: span.text, rest: text.slice(span.end) } : { kind: 'ambiguous' };
}

function bareToken(text: string): ProgramToken {
  const end = text.search(BLANK);
  const word = end < 0 ? text : text.slice(0, end);
  return NOT_A_PLAIN_NAME.test(word) ? { kind: 'ambiguous' } : { kind: 'word', word, rest: text.slice(word.length) };
}

// ---- what follows the program word -----------------------------------------------------------------------------------------------------

/**
 * Whether the text after a program word may start another program. FAIL CLOSED: a line break ANYWHERE (inside a quote too: where a comment or a
 * `--%` line ends, and whether a quote opens, depends on it); a `;`, a pipe, `&`, a grouping or a backtick OUTSIDE quotes; `--%` (stop-parsing: the rest
 * is read verbatim, so no quote after it opens) and `<#` (a block comment) outside quotes; a quoted span that runs code (`"$(…)"`), a here-string, a
 * quote that never closes. A `#` that starts a comment outside quotes ends the scan: what follows is text, so its apostrophe opens nothing
 * (code review of PR #467, CodeRabbit threads of 2026-12-11 on lines 152 and 154). What stands inside a quoted argument is data (`--label 'a;b'`).
 */
export function startsAnotherProgram(rest: string): boolean {
  if (LINE_BREAK.test(rest)) {
    return true;
  }
  let i = 0;
  while (i < rest.length) {
    i = stepOutside(rest, i);
    if (i < 0) {
      return true;
    }
  }
  return false;
}

/** One step outside quotes: where the next starts (`rest.length` ends the scan), or -1 when another program may start here or the text cannot be followed. */
function stepOutside(rest: string, i: number): number {
  return isQuote(rest[i]) ? skipQuoted(rest, i) : stepBare(rest, i);
}

function stepBare(rest: string, i: number): number {
  if (SECOND_PROGRAM.test(rest[i]) || untraceableAt(rest, i)) {
    return -1;
  }
  return rest[i] === '#' ? afterHash(rest, i) : i + 1;
}

/** `--%` and `<#`: after the first the line is verbatim, the second opens a comment that can hide a quote; neither is followed. */
const untraceableAt = (rest: string, i: number): boolean => rest.startsWith('--%', i) || rest.startsWith('<#', i);

const isBlankOrStart = (ch: string | undefined): boolean => ch === undefined || ' \t'.includes(ch);

/** A `#` after a space or a tab starts a comment to the end (there is no line break here); after another blank it is refused, after any other character it is part of a word. */
function afterHash(rest: string, i: number): number {
  const before = rest[i - 1];
  if (isBlankOrStart(before)) {
    return rest.length;
  }
  return before !== undefined && /\s/.test(before) ? -1 : i + 1;
}

/** Past a quoted span, or -1 when it holds code, never closes, or is a here-string. */
function skipQuoted(rest: string, i: number): number {
  const span = hereStringAt(rest, i) ? undefined : spanAt(rest, i);
  return span === undefined || span.runsCode ? -1 : span.end;
}

/** `@'` or `@"`: a here-string, whose body runs to a line of its own, which this reader does not follow. */
const hereStringAt = (text: string, at: number): boolean => text[at - 1] === '@';
