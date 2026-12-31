/**
 * Whether a line does nothing but attach a terminal to a tmux session (#470): the only entries that open by themselves after a restart
 * of VS Code (with their approved dependencies, whatever those are). Pure.
 *
 * <p>An allow-list over the WHOLE line. What it does not recognise costs one click in a notice; a wrong yes would run a command that
 * nobody asked for. So a word holds letters, digits and a few safe signs, nothing that any shell reads as syntax, and quotes only
 * around a whole word:</p>
 *
 * <pre>
 * line = [ ssh OPTIONS [--] HOST ] tmux OPTIONS ( attach OPTIONS | new -A -s NAME OPTIONS )
 * </pre>
 *
 * <p>Not accepted, among others: a command after the session (it runs when the session is missing), `new` without `-A` or `-s`,
 * `ssh -o` and `-F` (they can name a program to run), a `wsl`, `sudo` or `NAME=value` in front, and a path to the program.</p>
 */
export function isReattachLine(line: string): boolean {
  const words = wordsOf(line);
  return words[0] === 'ssh' ? isRemoteAttach(words.slice(1)) : isAttach(words);
}

type Words = readonly string[];

const LINE = /^(?:'[^'"]*'|"[^'"]*"|[^ '"]+)(?: +(?:'[^'"]*'|"[^'"]*"|[^ '"]+))*$/u;
const WORD = /'[^'"]*'|"[^'"]*"|[^ '"]+/gu;
/** `@` is not first: PowerShell reads it as syntax there. Only a quoted word can hold a space. */
const SAFE = /^[\p{L}\p{M}\p{N}_.\-/:=+][\p{L}\p{M}\p{N}_.\-/:=@+ ]*$/u;

/** The words as a shell hands them over; none when any part of the line is not plain. */
function wordsOf(line: string): Words {
  const text = line.replace(/^ +| +$/gu, '');
  const words = LINE.test(text) ? (text.match(WORD) ?? []).map((word) => word.replace(/['"]/gu, '')) : [];
  return words.every((word) => SAFE.test(word)) ? words : [];
}

interface Allowed {
  readonly flags: string;
  /** Options that take a value: joined to the letter, or the next word. */
  readonly valued: string;
}

const SSH: Allowed = { flags: 't46qC', valued: 'pliJ' };
const TMUX: Allowed = { flags: 'u2', valued: 'LS' };
const ATTACH: Allowed = { flags: 'drE', valued: 'tc' };
const NEW: Allowed = { flags: 'ADE', valued: 'sncxy' };

interface Read {
  readonly seen: string;
  readonly rest: Words;
}

/** The options in front of `words`, read as `getopt` reads them; `undefined` at the first one that is not allowed. */
function options(words: Words, allowed: Allowed, seen: string): Read | undefined {
  const [head, ...rest] = words;
  if (head === undefined || !/^-[^-]/u.test(head)) {
    return { seen, rest: words };
  }
  const read = cluster(head.slice(1), rest, allowed);
  return read === undefined ? undefined : options(read.rest, allowed, seen + read.seen);
}

/** The letters of one word (`-Ad`), up to one that takes a value (`-sname`, or `-s name`). */
function cluster(letters: string, rest: Words, allowed: Allowed): Read | undefined {
  const plain = [...letters].findIndex((letter) => !allowed.flags.includes(letter));
  if (plain === -1) {
    return { seen: letters, rest };
  }
  const value = letters.slice(plain + 1);
  return allowed.valued.includes(letters[plain]) ? withValue(letters.slice(0, plain + 1), value === '' ? rest : [value, ...rest]) : undefined;
}

function withValue(seen: string, [value, ...rest]: Words): Read | undefined {
  return isValue(value) ? { seen, rest } : undefined;
}

const isValue = (word: string | undefined): boolean => word !== undefined && !word.startsWith('-');

/** `HOST` and the remote line: its words, or one quoted word, which the server's shell splits again. */
function isRemoteAttach(words: Words): boolean {
  const rest = after(words, SSH);
  const [host, ...remote] = rest[0] === '--' ? rest.slice(1) : rest;
  return isValue(host) && isAttach(remote.length === 1 ? wordsOf(remote[0]) : unspaced(remote));
}

/** What follows the options; nothing when one of them is not allowed. */
function after(words: Words, allowed: Allowed): Words {
  return options(words, allowed, '')?.rest ?? [];
}

/** ssh joins the words with spaces, so a word that holds one would be two there. */
const unspaced = (words: Words): Words => (words.some((word) => word.includes(' ')) ? [] : words);

function isAttach([program, ...words]: Words): boolean {
  const [verb, ...rest] = program === 'tmux' ? after(words, TMUX) : [];
  const does = VERBS.find(({ names }) => names.includes(verb));
  return does !== undefined && isWhole(options(rest, does.allowed, ''), does.needs);
}

/** `new` must say `-A` and `-s`, or it would start another session each time. */
const VERBS: readonly { readonly names: readonly (string | undefined)[]; readonly allowed: Allowed; readonly needs: string }[] = [
  { names: ['attach-session', 'attach', 'a'], allowed: ATTACH, needs: '' },
  { names: ['new-session', 'new'], allowed: NEW, needs: 'As' },
];

/** Nothing is left after the options, and none that is needed is missing. */
const isWhole = (read: Read | undefined, needs: string): boolean => read?.rest.length === 0 && [...needs].every((letter) => read.seen.includes(letter));
