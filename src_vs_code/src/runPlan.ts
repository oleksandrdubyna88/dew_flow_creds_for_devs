import { CommandParts } from './commandLine';
import { EntityMetadata } from './types';
import { SecretRefField, findSecretRefs, parseSecretRef } from './secretRef';
import { type ProgramProbe } from './programLookup';
import { nativeArgumentMode, shellFamily } from './hostShell';

/**
 * Turning a stored command or script into something runnable with secrets, without putting a
 * secret anywhere it can be read afterwards.
 *
 * <p>Two shapes, one rule. A `creds://…` reference becomes an environment variable name in the
 * text that runs, and the value goes only into the child's environment — exactly the trade
 * `resolveScriptEnv` already makes for a script's own variables, extended to references and to
 * command arguments, which had no mechanism at all.</p>
 *
 * <p><b>Why the argument is rewritten rather than substituted.</b> A command line is visible in
 * the process list to every user on the machine (`ps`, Task Manager), so a resolved password
 * pasted into argv would be readable by anyone while it ran. The argument becomes the shell's
 * own read — `"$CREDS_REF_1"` or `%CREDS_REF_1%` — so what argv carries is a name.</p>
 *
 * <p>Pure and `vscode`-free.</p>
 */

/** The variable name a reference is given, numbered in the order they appear. */
export function refVarName(index: number): string {
  return `CREDS_REF_${index + 1}`;
}

// The shell-family detector lives in `hostShell.ts` since issue #103 — one, not a copy per module.

/**
 * The read of a variable in the shell's own syntax, for a reference that stands ALONE in a word (a POSIX reference inside a
 * quote is `rewritePosixRefs`'s business: it reads the quote the reference stood in).
 *
 * <p>The cmd.exe form is kept for the tests that name it, and NO road may use it: cmd expands `%NAME%` BEFORE it parses the
 * line, so a value holding `&`, `|` or `>` is read as syntax (`x&calc.exe&rem ` ran a program, measured in the review of
 * 2026-12-06). `cmdReaderRefusal` stops every road that could meet it.</p>
 */
export function shellRead(name: string, platform: NodeJS.Platform, shellPath?: string): string {
  const family = shellFamily(platform, shellPath);
  if (family === 'cmd') {
    return `%${name}%`;
  }
  return family === 'powershell' ? `$env:${name}` : posixRead(name, false);
}

/**
 * Why a command may not be run by this shell with a secret in its environment — or `undefined`. cmd.exe expands `%NAME%` before it
 * parses, and has no way to keep an expanded value inside one word, so a resolved value such as `x&calc.exe&rem ` breaks out of its
 * argument and runs a program. Never spelled for cmd: the entry runs in PowerShell (set "Runs on" to Windows) or in a shell of
 * another family.
 */
export function cmdReaderRefusal(entryName: string, platform: NodeJS.Platform, shellPath?: string): string | undefined {
  return shellFamily(platform, shellPath) === 'cmd'
    ? `"${entryName}" would be read by cmd.exe, which expands a secret into the line before it reads the line, so a value holding & | > or a quote would run as a command. Nothing was run and no secret was read. Set "Runs on" on the entry to Windows (it then runs in PowerShell), or make PowerShell your default terminal profile.`
    : undefined;
}

/**
 * Why a command's references may not be read by this shell — or `undefined`: the ONE check both roads that resolve a command's references
 * ask BEFORE a value is read or a process starts (Run with Secrets, and the bridge's laptop road). cmd.exe never reads a reference, and a POSIX
 * shell reads one only where `scanPosixRefs` finds a safe read. `shellPath` is the shell the line REALLY runs in.
 */
export function commandReaderRefusal(entryName: string, parts: CommandParts, plan: RefPlan, platform: NodeJS.Platform, shellPath: string | undefined): string | undefined {
  const cmd = cmdReaderRefusal(entryName, platform, shellPath);
  if (cmd !== undefined || shellFamily(platform, shellPath) !== 'posix') {
    return cmd;
  }
  const enabled = parts.args.filter((arg) => arg.disabled !== true && arg.value.trim().length > 0).map((arg) => arg.value.trim());
  return posixReferenceRefusal(entryName, [parts.command.trim(), ...enabled], plan);
}

/**
 * Why a secret may not be handed to this PowerShell as an ARGUMENT of a native program — or `undefined`. Windows PowerShell 5.1 and
 * PowerShell 7 before 7.3 wrap an argument that holds a space in `"…"` and escape no inner `"`: a value `a b" --upload-file C:\x "c`
 * becomes THREE arguments (measured in the review of 2026-12-06), and a value with a space that ends in a backslash eats its closing
 * quote. The values are known when this is asked, so the run is refused instead of started wrong. PowerShell 7.3 and later pass them
 * intact by default, but a profile can set the old mode back and nothing here can see it, so EVERY PowerShell is refused (`nativeArgumentMode`).
 */
export function legacyNativeValueRefusal(
  entryName: string,
  values: readonly string[],
  shell: { readonly shellPath: string | undefined },
): string | undefined {
  const bad = values.some((value) => value.includes('"') || (/\s/.test(value) && value.endsWith('\\')));
  return bad && nativeArgumentMode(shell) === 'legacy'
    ? `"${entryName}" would hand a secret that holds a double quote, or a space and a final backslash, to a program as an argument, and PowerShell may split such an argument into several (Windows PowerShell 5.1 and PowerShell before 7.3 always do; a profile can set the old mode in a newer one). Nothing was run. Change the secret so it holds no double quote and does not end in a backslash after a space, or run the command in a shell that is not PowerShell.`
    : undefined;
}

/**
 * A POSIX read of a variable that survives the quote it is written in. Outside quotes the read carries its own double quotes (one
 * word, no splitting, no globbing). INSIDE double quotes it is just `${NAME}`: the old spelling `"$NAME"` closed the user's quote and
 * left the value bare — `"Bearer "$X""` — so a value with a space, a `;` or a `*` was split, globbed or ended the word (review of
 * 2026-12-06). Nowhere else is a read written: the scan refuses every other place a reference may stand.
 */
function posixRead(name: string, inDouble: boolean): string {
  const read = '${' + name + '}';
  return inDouble ? read : `"${read}"`;
}

/** The characters cmd.exe reads as syntax in an argument it re-parses: the shim of a `.cmd`/`.bat` program is run by cmd, which reads them again. */
const CMD_SYNTAX = /[&|<>^%"()!\r\n]/;

/** The first word of a command line: a quoted program (`"C:\\Program Files\\x\\az.cmd"`) or the text up to the first space. */
// eslint-disable-next-line complexity
function programWordOf(command: string): string {
  const text = command.trim();
  const quote = text[0] === '"' || text[0] === "'" ? text[0] : undefined;
  if (quote !== undefined) {
    const close = text.indexOf(quote, 1);
    return close < 0 ? text.slice(1) : text.slice(1, close);
  }
  return text.split(/\s/)[0] ?? '';
}

/** A PATH entry may be written inside double quotes; the quotes are not part of the folder. */
function unquotedFolder(text: string): string {
  return text.length >= 2 && text.startsWith('"') && text.endsWith('"') ? text.slice(1, -1) : text;
}

/**
 * Whether the program a PowerShell command starts is PROVABLY an `.exe` or `.com` file: named with that extension, or a name that
 * resolves, by `PATHEXT` order in the absolute folders of `PATH`, to one. A `.cmd`/`.bat` (`az`, `npm`, `gcloud`), a cmdlet, an alias or
 * a name found nowhere is not provable.
 */
// eslint-disable-next-line complexity
function isProvablyExecutable(word: string, probe: ProgramProbe): boolean {
  if (/\.(?:exe|com)$/i.test(word)) {
    return true;
  }
  if (/[\\/:]/.test(word) || /\.[A-Za-z0-9]+$/.test(word)) {
    return false;
  }
  const extensions = (probe.pathExt ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((extension) => extension.length > 0);
  for (const folder of (probe.pathValue ?? '').split(';')) {
    const dir = unquotedFolder(folder.trim());
    if (!/^[A-Za-z]:[\\/]/.test(dir) && !dir.startsWith('\\\\')) {
      continue;
    }
    const hit = extensions.find((extension) => probe.exists(`${dir.replace(/[\\/]+$/, '')}\\${word}${extension}`));
    if (hit !== undefined) {
      return /^\.(?:exe|com)$/i.test(hit);
    }
  }
  return false;
}

/**
 * Why a secret may not be handed to the program of this PowerShell command — or `undefined` (review of 2026-12-06, finding H4). PowerShell
 * starts a `.cmd`/`.bat` program (`az`, `npm`, `gcloud`) through cmd.exe, which READS the argument again: a value `x&echo.PWNED` runs a second
 * command. The program is looked up as Windows would; when it is not provably an `.exe`/`.com`, a value holding `& | < > ^ % " ( ) !` or a line
 * break is refused. A value without those characters is passed intact either way.
 */
export function shimValueRefusal(entryName: string, command: string, values: readonly string[], probe: ProgramProbe): string | undefined {
  if (!values.some((value) => CMD_SYNTAX.test(value))) {
    return undefined;
  }
  const word = programWordOf(command);
  return isProvablyExecutable(word, probe)
    ? undefined
    : `"${entryName}" would hand a secret that holds one of & | < > ^ % " ( ) ! or a line break to "${word}", which Windows may run through cmd.exe (a .cmd or .bat program such as az, npm or gcloud) or which could not be identified as an .exe. cmd.exe reads the argument again, so the value could run as a command. Nothing was run. Name the program's .exe in the command, or use a value without those characters.`;
}

/** What a scan of a POSIX text found: the rewritten text, and the first place a reference stood that no read can serve. */
interface PosixScan {
  readonly text: string;
  readonly refused?: string;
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

const WHERE: Record<string, string> = {
  single: 'inside single quotes',
  ansi: "inside $'…'",
  backtick: 'inside backticks',
  heredoc: 'inside a here-document',
  escape: 'right after a backslash',
  arith: 'inside $(( … ))',
};

/** A here-document waiting for its body: the word that ends it and whether leading tabs are ignored (`<<-`). */
interface Pending {
  readonly word: string;
  readonly stripTabs: boolean;
}

// eslint-disable-next-line complexity
const isBlank = (ch: string | undefined): boolean => ch === undefined || ch === ' ' || ch === '\t' || ch === '\n' || ch === ';' || ch === '&' || ch === '|' || ch === '(';

/**
 * The text of a POSIX shell with each reference replaced by its variable's read — and the first place a reference stood where NO read
 * is safe. One scan that models what the shell reads: `'…'`, `"…"`, `$'…'`, backslashes, `# comments`, here-documents, backticks and
 * `$( … )` (a level of its own, where quoting restarts), so the quote state never loses its place. A reference outside quotes becomes
 * `"${NAME}"`, inside double quotes `${NAME}`; inside single quotes, `$'…'`, backticks, a here-document, `$(( … ))` or right after a
 * backslash it is REFUSED (the value would reach another program as its code, or the quoting cannot be followed). A reference in a
 * comment is not read and is left as written.
 */
// eslint-disable-next-line complexity, max-lines-per-function
export function scanPosixRefs(text: string, plan: RefPlan): PosixScan {
  const refs = [...plan.refs].sort((a, b) => b.length - a.length);
  const levels: Level[] = [{ quote: 'none', depth: 0, isSubstitution: false }];
  const pending: Pending[] = [];
  let out = '';
  let refused: string | undefined;
  let at = 0;
  const top = (): Level => levels[levels.length - 1];
  const refAt = (index: number): string | undefined => refs.find((candidate) => text.startsWith(candidate, index));
  while (at < text.length) {
    const ref = refAt(at);
    const ch = text[at];
    const quote = top().quote;
    if (ref !== undefined) {
      if (quote === 'none' || quote === 'double') {
        out += posixRead(plan.names[ref], quote === 'double');
      } else {
        refused ??= WHERE[quote];
        out += ref;
      }
      at += ref.length;
      continue;
    }
    if (ch === '\n' && quote === 'none' && pending.length > 0) {
      const body = heredocBody(text, at + 1, pending, refs);
      out += text.slice(at, body.end);
      refused ??= body.hasReference ? WHERE.heredoc : undefined;
      at = body.end;
      continue;
    }
    if (ch === '\\' && quote !== 'single') {
      const next = at + 1;
      if (refAt(next) !== undefined) {
        refused ??= WHERE.escape;
      }
      const width = quote === 'double' && !'"\\$`\n'.includes(text[next] ?? '') ? 1 : 2;
      out += text.slice(at, at + width);
      at += width;
      continue;
    }
    if (quote === 'none' && ch === '#' && (at === 0 || isBlank(text[at - 1]))) {
      const end = text.indexOf('\n', at);
      const stop = end < 0 ? text.length : end;
      out += text.slice(at, stop);
      at = stop;
      continue;
    }
    if (quote === 'none' && text.startsWith('<<', at) && text[at + 2] !== '<') {
      const heredoc = readHeredocStart(text, at);
      if (heredoc !== undefined) {
        pending.push(heredoc.pending);
        out += text.slice(at, heredoc.end);
        at = heredoc.end;
        continue;
      }
    }
    at = step(text, at, levels, (more) => void (out += more), (value) => void (refused ??= value));
  }
  return refused === undefined ? { text: out } : { text: out, refused };
}

/** One character that is not a reference, a backslash, a comment or a here-document: the quote and the command level move. */
// eslint-disable-next-line complexity
function step(text: string, at: number, levels: Level[], emit: (more: string) => void, refuse: (where: string) => void): number {
  const level = levels[levels.length - 1];
  const ch = text[at];
  const set = (quote: Quote): void => void levels.splice(levels.length - 1, 1, { ...level, quote });
  if (level.quote === 'single' || level.quote === 'ansi' || level.quote === 'backtick') {
    emit(ch);
    if (((level.quote === 'single' || level.quote === 'ansi') && ch === "'") || (level.quote === 'backtick' && ch === '`')) {
      set(level.quote === 'backtick' ? (level.back ?? 'none') : 'none');
    }
    return at + 1;
  }
  if (ch === '$' && text.startsWith('$((', at)) {
    refuse(WHERE.arith);
    emit('$((');
    levels.push({ quote: 'none', depth: 2, isSubstitution: true });
    return at + 3;
  }
  if (ch === '$' && text[at + 1] === '(') {
    emit('$(');
    levels.push({ quote: 'none', depth: 1, isSubstitution: true });
    return at + 2;
  }
  if (level.quote === 'none') {
    return stepOutside(text, at, levels, level, emit);
  }
  // inside double quotes
  if (ch === '"') {
    set('none');
  } else if (ch === '`') {
    levels.splice(levels.length - 1, 1, { ...level, quote: 'backtick', back: 'double' });
  }
  emit(ch);
  return at + 1;
}

// eslint-disable-next-line complexity
function stepOutside(text: string, at: number, levels: Level[], level: Level, emit: (more: string) => void): number {
  const ch = text[at];
  const set = (quote: Quote): void => void levels.splice(levels.length - 1, 1, { ...level, quote });
  if (ch === '$' && text[at + 1] === "'") {
    emit("$'");
    set('ansi');
    return at + 2;
  }
  if (ch === '$' && text[at + 1] === '"') {
    emit('$"');
    set('double');
    return at + 2;
  }
  if (ch === '"') {
    set('double');
  } else if (ch === "'") {
    set('single');
  } else if (ch === '`') {
    levels.splice(levels.length - 1, 1, { ...level, quote: 'backtick', back: 'none' });
  } else if (level.isSubstitution && (ch === '(' || ch === ')')) {
    const depth = level.depth + (ch === '(' ? 1 : -1);
    if (depth === 0) {
      levels.pop();
    } else {
      levels.splice(levels.length - 1, 1, { ...level, depth });
    }
  }
  emit(ch);
  return at + 1;
}

/** `<<WORD`, `<<-WORD`, `<<'WORD'`, `<<"WORD"` at `at`: the delimiter and where the operator and its word end. */
// eslint-disable-next-line complexity
function readHeredocStart(text: string, at: number): { pending: Pending; end: number } | undefined {
  let i = at + 2;
  const stripTabs = text[i] === '-';
  if (stripTabs) {
    i += 1;
  }
  while (text[i] === ' ' || text[i] === '\t') {
    i += 1;
  }
  let word = '';
  const quoted = text[i] === "'" || text[i] === '"' ? text[i] : undefined;
  const start = i;
  if (quoted !== undefined) {
    const close = text.indexOf(quoted, i + 1);
    if (close < 0) {
      return undefined;
    }
    word = text.slice(i + 1, close);
    i = close + 1;
  } else {
    while (i < text.length && !/[\s;&|<>()]/.test(text[i])) {
      word += text[i] === '\\' ? '' : text[i];
      i += 1;
    }
  }
  return i > start ? { pending: { word, stripTabs }, end: i } : undefined;
}

/** The lines after a newline that make the bodies of the pending here-documents: where they end, and whether a reference stands in one. */
// eslint-disable-next-line complexity
function heredocBody(text: string, from: number, pending: Pending[], refs: readonly string[]): { end: number; hasReference: boolean } {
  let at = from;
  let hasReference = false;
  while (pending.length > 0 && at <= text.length) {
    const newline = text.indexOf('\n', at);
    const stop = newline < 0 ? text.length : newline;
    const line = text.slice(at, stop);
    hasReference ||= refs.some((ref) => line.includes(ref));
    const doc = pending[0];
    if ((doc.stripTabs ? line.replace(/^\t+/, '') : line) === doc.word) {
      pending.shift();
    }
    at = newline < 0 ? text.length : stop + 1;
    if (newline < 0) {
      break;
    }
  }
  pending.length = 0;
  return { end: at, hasReference };
}

/** Every reference of `plan` in a POSIX text replaced by its variable's read; a reference no read can serve is left as written (`posixReferenceRefusal` says so). */
export function rewritePosixRefs(text: string, plan: RefPlan): string {
  return scanPosixRefs(text, plan).text;
}

/**
 * Why a POSIX text may not be run with its references read from the environment — or `undefined`. A reference inside single quotes,
 * `$'…'`, backticks, a here-document or `$(( … ))`, or right after a backslash cannot be handed its value by the shell without the value
 * becoming code of another program or the quoting becoming unfollowable; the run is refused instead (review of 2026-12-06, findings H3, M7).
 */
export function posixReferenceRefusal(entryName: string, texts: readonly string[], plan: RefPlan): string | undefined {
  for (const text of texts) {
    const where = scanPosixRefs(text, plan).refused;
    if (where !== undefined) {
      return `"${entryName}" writes a creds:// reference ${where}, where the shell cannot give it a value safely: the value would reach another program as its code, or the quoting cannot be followed. Nothing was run and no secret was read. Write the reference outside quotes or inside double quotes.`;
    }
  }
  return undefined;
}

export interface RefPlan {
  /** Every distinct reference found, in order — index i is `refVarName(i)`. */
  refs: string[];
  /** reference -> the variable name it will be read from. */
  names: Record<string, string>;
}

/** Assign a variable name to every reference in these texts. */
export function planRefs(texts: readonly string[]): RefPlan {
  const refs: string[] = [];
  for (const text of texts) {
    for (const ref of findSecretRefs(text)) {
      if (!refs.includes(ref)) {
        refs.push(ref);
      }
    }
  }
  const names: Record<string, string> = {};
  refs.forEach((ref, index) => {
    names[ref] = refVarName(index);
  });
  return { refs, names };
}

/**
 * Where a reference may be written: the texts `commands/runCommands.ts` searches for one — the script body and
 * every variable, or the command and every argument. Every row, disabled ones too: a person can switch one back on,
 * and a check that skipped it would pass a call the next edit makes unsafe.
 */
export function referenceTextsOf(
  details: Pick<EntityMetadata, 'isScript' | 'script' | 'scriptVars' | 'command' | 'commandArgs'>,
): string[] {
  return details.isScript === true ? scriptTexts(details) : commandTexts(details);
}

function scriptTexts(details: Pick<EntityMetadata, 'script' | 'scriptVars'>): string[] {
  return [details.script ?? '', ...(details.scriptVars ?? []).map((row) => row.value)];
}

function commandTexts(details: Pick<EntityMetadata, 'command' | 'commandArgs'>): string[] {
  return [details.command ?? '', ...(details.commandArgs ?? []).map((row) => row.value)];
}

/** The field a reference names, for a summary a person reads before allowing a run. */
export function refField(ref: string): SecretRefField | undefined {
  return parseSecretRef(ref)?.field;
}

/** Replace every reference in a text with the shell's read of its variable. */
export function rewriteRefs(
  text: string,
  plan: RefPlan,
  platform: NodeJS.Platform,
  shellPath?: string,
): string {
  if (shellFamily(platform, shellPath) === 'posix') {
    return rewritePosixRefs(text, plan);
  }
  let out = text;
  for (const ref of plan.refs) {
    out = out.split(ref).join(shellRead(plan.names[ref], platform, shellPath));
  }
  return out;
}

/**
 * A command line whose referencing arguments read their value from the environment.
 *
 * <p>Disabled rows are left out, as `buildCommandLine` does — the same rule, because this is
 * the same command with a different value channel. The parts are `resolveCommand`'s, `{name}` already filled.</p>
 */
export function buildCommandLineWithRefs(parts: CommandParts, plan: RefPlan, platform: NodeJS.Platform, shellPath?: string): string {
  const base = rewriteRefs(parts.command.trim(), plan, platform, shellPath);
  if (base.length === 0) {
    return '';
  }
  const rest = parts.args
    .filter((arg) => arg.disabled !== true && arg.value.trim().length > 0)
    .map((arg) => rewriteRefs(arg.value.trim(), plan, platform, shellPath));
  return [base, ...rest].join(' ');
}

/**
 * A script body's references rewritten into that language's own environment read.
 *
 * <p>Deliberately the language's syntax, not the shell's: a Python script reading `"$NAME"`
 * would get a literal string. The four runnable languages are the four `resolveScriptEnv`
 * knows, and the mapping is the same one — a fifth language would break in both places at
 * once, which is the correct coupling.</p>
 */
const LANGUAGE_READS: Record<string, (name: string) => string> = {
  bash: (name) => posixRead(name, false),
  powershell: (name) => `$env:${name}`,
  javascript: (name) => `process.env.${name}`,
  python: (name) => `os.environ.get('${name}', '')`,
};

export function rewriteScriptRefs(body: string, plan: RefPlan, language: string): string {
  const read = LANGUAGE_READS[language];
  if (read === undefined) {
    return body;
  }
  const translated = plan.refs.filter((ref) => body.includes(ref));
  // bash reads the quote each reference stands in (`rewritePosixRefs`); the other languages have no such split.
  const out = language === 'bash' ? rewritePosixRefs(body, plan) : translated.reduce((text, ref) => text.split(ref).join(read(plan.names[ref])), body);
  // Same rule as resolveScriptEnv: the import is added only if something needs it.
  return needsOsImport(language, translated.length, out) ? `import os\n${out}` : out;
}

function needsOsImport(language: string, translated: number, out: string): boolean {
  return language === 'python' && translated > 0 && !/^\s*import\s+os/m.test(out);
}
