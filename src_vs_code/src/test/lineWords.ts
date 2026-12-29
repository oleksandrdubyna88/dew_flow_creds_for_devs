/**
 * Reads a typed ssh line back into its words, the way the shell that parses it would, with the quotes taken off. A test
 * helper: `sshArgv.test.ts` holds the argv of `buildSshArgv` against it, so the two composers of one command cannot drift.
 *
 * <p>It reads only the spellings the composer writes, and fails loudly on anything else (an unterminated quote, a backslash
 * in a place the composer never writes one), so a new quoting style cannot pass unread.</p>
 * <ul>
 * <li><b>posix</b>: a bare character is itself, except a backslash, which the composer never writes bare; `"…"` takes `\\`, `\"`,
 *   `\$` and a backslash-backtick as escapes and nothing else; `'…'` is literal and ends at the next `'`; a word is the join
 *   of its adjacent pieces (`a'b'"c"` is `abc`).</li>
 * <li><b>powershell</b>: a bare character is itself (a backslash is literal); `"…"` is literal up to the next `"` and holds no `$`
 *   and no backtick; `'…'` is literal, and a quote of the single-quote class (`'`, U+2018, U+2019, U+201A, U+201B) written twice
 *   is one literal quote.</li>
 * </ul>
 */
export type LineShell = 'posix' | 'powershell';

interface Dialect {
  /** One piece of a word, at the sticky position: a double-quoted, a single-quoted or a bare run. */
  readonly piece: RegExp;
  readonly double: (inside: string) => string;
  readonly single: (inside: string) => string;
}

const DIALECTS: Record<LineShell, Dialect> = {
  posix: {
    piece: /"(?<dq>(?:[^"\\]|\\[\\"$`])*)"|'(?<sq>[^']*)'|(?<bare>[^\s"'\\]+)/uy,
    double: (inside) => inside.replace(/\\([\\"$`])/gu, '$1'),
    single: (inside) => inside,
  },
  powershell: {
    piece: /"(?<dq>[^"$`]*)"|'(?<sq>(?:[^'\u2018\u2019\u201A\u201B]|(?<q>['\u2018\u2019\u201A\u201B])\k<q>)*)'|(?<bare>[^\s"'\u2018\u2019\u201A\u201B]+)/uy,
    double: (inside) => inside,
    single: (inside) => inside.replace(/(['\u2018\u2019\u201A\u201B])\1/gu, '$1'),
  },
};

/** The text of the piece that matched, with its own quotes off and its own escapes undone. */
function unquoted(groups: Record<string, string | undefined>, dialect: Dialect): string {
  return groups.dq !== undefined ? dialect.double(groups.dq) : groups.sq !== undefined ? dialect.single(groups.sq) : (groups.bare as string);
}

function readPiece(line: string, at: number, dialect: Dialect): { text: string; end: number } {
  const piece = new RegExp(dialect.piece.source, dialect.piece.flags);
  piece.lastIndex = at;
  const found = piece.exec(line);
  if (found === null) {
    throw new Error(`cannot read a word at ${at} of: ${line}`);
  }
  return { text: unquoted(found.groups ?? {}, dialect), end: piece.lastIndex };
}

/** One word from `at`: the join of the adjacent pieces up to the next space. */
function readWord(line: string, from: number, dialect: Dialect): { text: string; end: number } {
  let text = '';
  let at = from;
  while (at < line.length && line[at] !== ' ') {
    const piece = readPiece(line, at, dialect);
    text += piece.text;
    at = piece.end;
  }
  return { text, end: at };
}

/** The words of `line`, quotes off. */
export function lineWords(line: string, shell: LineShell): string[] {
  const words: string[] = [];
  let at = 0;
  while (at < line.length) {
    const word = line[at] === ' ' ? { text: undefined, end: at + 1 } : readWord(line, at, DIALECTS[shell]);
    words.push(...(word.text === undefined ? [] : [word.text]));
    at = word.end;
  }
  return words;
}
