import { TO_NUMBER } from './plainText';

/** The words of an agent's command for a cloud storage (issue #519, step 4). Pure. */

const OPTIONS = ['after', 'bytes', 'version', 'filter', 'select', 'top'] as const;
export type CloudOption = (typeof OPTIONS)[number];

export interface CloudWords {
  /** The first word, as it was written. */
  readonly verb: string;
  readonly names: readonly string[];
  readonly options: ReadonlyMap<CloudOption, string>;
  /** What stands below the first line. */
  readonly body: string | undefined;
}

export interface CloudRefusal {
  readonly refusal: string;
}

const QUOTING = 'Write a name or a value with a space or a quote in double quotes, as in JSON: "my file.txt", filter="Age gt 3". Write letters and signs as they are, not as \\u and a number.';

/** An option with its value, or a name; each in quotes, or without a quote and a blank. */
const WORD = new RegExp(String.raw`^ *(?:(${OPTIONS.join('|')})=)?(?:("(?:[^"\\]|\\.)*")|([^\s"]+))(?= |$)`);

interface Word {
  readonly option: CloudOption | undefined;
  readonly value: string;
  /** As it stands in the line. */
  readonly text: string;
}

/** Each escape as one, and the two halves of one sign together. */
const ESCAPES = /\\(?:u[dD][89abAB]..\\u[dD][c-fC-F]..|u.{4}|.)/g;

/** The person who is asked reads the command as it was written, so a number stands there only for what could not be seen. */
const ONE_UNSEEN = new RegExp(`^${TO_NUMBER}$`, 'u');
const hidesLetters = (text: string): boolean => (text.match(ESCAPES) ?? []).some((escape) => escape[1] === 'u' && !ONE_UNSEEN.test(JSON.parse(`"${escape}"`) as string));

function unquoted(text: string): string | undefined {
  try {
    const value = JSON.parse(text) as string;
    return /\p{Cs}/u.test(value) || hidesLetters(text) ? undefined : value;
  } catch {
    return undefined;
  }
}

function wordAt(rest: string): Word | undefined {
  const [all, option, quoted, bare] = WORD.exec(rest) ?? [];
  const value = quoted === undefined ? bare : unquoted(quoted);
  return value === undefined ? undefined : { option: option as CloudOption | undefined, value, text: String(all) };
}

function wordsIn(line: string): readonly Word[] | undefined {
  const words: Word[] = [];
  for (let rest = line; rest.trim() !== ''; ) {
    const word = wordAt(rest);
    if (word === undefined) {
      return undefined;
    }
    words.push(word);
    rest = rest.slice(word.text.length);
  }
  return words;
}

function optionsOf(words: readonly Word[]): ReadonlyMap<CloudOption, string> | undefined {
  const pairs = words.flatMap(({ option, value }) => (option === undefined ? [] : [[option, value] as const]));
  const options = new Map(pairs);
  return options.size === pairs.length ? options : undefined;
}

/** The first line, and what stands below it. */
function linesOf(query: string): { readonly line: string; readonly body: string | undefined } {
  const end = query.indexOf('\n');
  return end < 0 ? { line: query, body: undefined } : { line: query.slice(0, end).replace(/\r$/, ''), body: query.slice(end + 1) };
}

/** The first line in words; the body is not read. A bare word that begins with the name of an option is that option: quote a name that looks so. */
export function cloudWords(query: string): CloudWords | CloudRefusal {
  const { line, body } = linesOf(query);
  const words = wordsIn(line);
  if (words === undefined) {
    return { refusal: QUOTING };
  }
  const options = optionsOf(words);
  const [verb = '', ...names] = words.filter(({ option }) => option === undefined).map(({ value }) => value);
  return options === undefined ? { refusal: 'An option stands there twice.' } : { verb, names, options, body };
}

/** The first "/" ends the bucket or the container; what follows is the key, byte for byte. */
export function splitName(name: string): { readonly scope: string; readonly key: string | undefined } {
  const at = name.indexOf('/');
  return at < 0 ? { scope: name, key: undefined } : { scope: name.slice(0, at), key: name.slice(at + 1) };
}
