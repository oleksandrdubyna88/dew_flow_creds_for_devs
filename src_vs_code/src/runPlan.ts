import { CommandParts } from './commandLine';
import { EntityMetadata } from './types';
import { SecretRefField, findSecretRefs, parseSecretRef } from './secretRef';
import { nativeArgumentMode, shellFamily, unknownPowerShellSentence } from './hostShell';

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
  return family === 'powershell' ? `$env:${name}` : posixRead(name, 'none');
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
 * Why a secret may not be handed to this PowerShell as an ARGUMENT of a native program — or `undefined`. Windows PowerShell 5.1 and
 * PowerShell 7 before 7.3 wrap an argument that holds a space in `"…"` and escape no inner `"`: a value `a b" --upload-file C:\x "c`
 * becomes THREE arguments (measured in the review of 2026-12-06), and a value with a space that ends in a backslash eats its closing
 * quote. The values are known when this is asked, so the run is refused instead of started wrong. PowerShell 7.3 and later pass them
 * intact; a `pwsh` whose version is not known is refused with its own sentence (`nativeArgumentMode` `unknown`), not taken as new.
 */
export function legacyNativeValueRefusal(
  entryName: string,
  values: readonly string[],
  shell: { readonly shellPath: string | undefined; readonly pwshVersion?: string },
): string | undefined {
  const bad = values.some((value) => value.includes('"') || (/\s/.test(value) && value.endsWith('\\')));
  const mode = bad ? nativeArgumentMode(shell) : 'current';
  if (mode === 'unknown') {
    return unknownPowerShellSentence(shell.shellPath);
  }
  return mode === 'legacy'
    ? `"${entryName}" would hand a secret that holds a double quote, or a space and a final backslash, to a program as an argument, and this PowerShell (Windows PowerShell 5.1, or PowerShell 7 before 7.3) splits such an argument into several. Nothing was run. Install PowerShell 7.3 or newer (pwsh) and run it again.`
    : undefined;
}

/** The quote a POSIX reference stands in: outside every quote, inside double quotes, or inside single quotes. */
type QuoteState = 'none' | 'double' | 'single';

/**
 * A POSIX read of a variable that survives the quote it is written in. Outside quotes the read carries its own double quotes (one
 * word, no splitting, no globbing). INSIDE double quotes it is just `${NAME}`: the old spelling `"$NAME"` closed the user's quote and
 * left the value bare — `"Bearer "$X""` — so a value with a space, a `;` or a `*` was split, globbed or ended the word (review of
 * 2026-12-06). Inside single quotes the quote is closed around it and reopened.
 */
function posixRead(name: string, state: QuoteState): string {
  const read = '${' + name + '}';
  if (state === 'double') {
    return read;
  }
  return state === 'single' ? `'"${read}"'` : `"${read}"`;
}

/** The quote state after one character of a POSIX text. A backslash is handled by the caller. */
function afterChar(state: QuoteState, ch: string): QuoteState {
  if (state === 'none') {
    return ch === '"' ? 'double' : ch === "'" ? 'single' : 'none';
  }
  if (state === 'double') {
    return ch === '"' ? 'none' : 'double';
  }
  return ch === "'" ? 'none' : 'single';
}

/**
 * Every reference of `plan` in a POSIX text replaced by its variable's read, each written for the quote it stood in. One scan,
 * longest reference first, tracking `"…"`, `'…'` and a backslash outside single quotes.
 */
export function rewritePosixRefs(text: string, plan: RefPlan): string {
  const refs = [...plan.refs].sort((a, b) => b.length - a.length);
  let out = '';
  let state: QuoteState = 'none';
  let at = 0;
  while (at < text.length) {
    const ref = refs.find((candidate) => text.startsWith(candidate, at));
    if (ref !== undefined) {
      out += posixRead(plan.names[ref], state);
      at += ref.length;
      continue;
    }
    const ch = text[at];
    if (ch === '\\' && state !== 'single' && !refs.some((candidate) => text.startsWith(candidate, at + 1))) {
      out += text.slice(at, at + 2);
      at += 2;
      continue;
    }
    state = afterChar(state, ch);
    out += ch;
    at += 1;
  }
  return out;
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
  bash: (name) => posixRead(name, 'none'),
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
