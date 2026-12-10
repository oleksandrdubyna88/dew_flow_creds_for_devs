import { CommandParts } from './commandLine';
import { EntityMetadata } from './types';
import { SecretRefField, findSecretRefs, parseSecretRef } from './secretRef';
import { type ProgramProbe } from './programLookup';
import { nativeArgumentMode, shellFamily } from './hostShell';
import { posixRead, scanPosixRefs } from './posixRefScan';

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
 * shell reads one only where `scanPosixRefs` finds a safe read. A line with no reference in it is not asked about at all. `shellPath` is the shell the
 * line REALLY runs in.
 */
export function commandReaderRefusal(entryName: string, parts: CommandParts, plan: RefPlan, platform: NodeJS.Platform, shellPath: string | undefined): string | undefined {
  // The line the shell gets, as ONE text: the quote state runs across the join (code review of 2026-12-07).
  if (!commandHoldsReference(parts, plan)) {
    return undefined; // nothing in the line for the shell to expand: a plain line runs as it always did (CodeRabbit thread CVGKU)
  }
  const line = joinedLine(parts);
  const cmd = cmdReaderRefusal(entryName, platform, shellPath);
  return cmd !== undefined || shellFamily(platform, shellPath) !== 'posix' ? cmd : posixReferenceRefusal(entryName, [line], plan);
}

/** Whether the line the shell gets holds a reference of the plan (a reference only a disabled row holds does not). */
export function commandHoldsReference(parts: CommandParts, plan: RefPlan): boolean {
  const line = joinedLine(parts);
  return plan.refs.some((ref) => line.includes(ref));
}

/** The enabled parts of a command as one line, exactly as the shell receives them (`buildCommandLineWithRefs` rewrites this same text). */
export function joinedLine(parts: CommandParts): string {
  const base = parts.command.trim();
  const rest = parts.args.filter((arg) => arg.disabled !== true && arg.value.trim().length > 0).map((arg) => arg.value.trim());
  return base.length === 0 ? '' : [base, ...rest].join(' ');
}

/**
 * The values of the references that stand in `line` (the text the shell gets), in plan order. A reference only a disabled row holds is in
 * the plan, so its value is read and masked, but it never reaches the shell: a check of what the shell will do with the values it
 * receives (`legacyNativeValueRefusal`, `shimValueRefusal`) judges these and nothing else (CodeRabbit thread CVGIY).
 */
export function valuesInLine(line: string, plan: RefPlan, valueOf: (ref: string) => string): string[] {
  return plan.refs.filter((ref) => line.includes(ref)).map(valueOf);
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

/** The characters cmd.exe reads as syntax in an argument it re-parses: the shim of a `.cmd`/`.bat` program is run by cmd, which reads them again. */
const CMD_SYNTAX = /[&|<>^%"()!\r\n]/;

/** A PowerShell call operator at the start of a command: `& "C:\\Program Files\\x\\tool.exe" args`. */
const CALL_OPERATOR = /^&\s+/;

/**
 * The first word of a command line: a quoted program (`"C:\\Program Files\\x\\az.cmd"`) or the text up to the first space. After a call
 * operator the program is the target it calls when that is ONE static path; a computed target (`& $program`, `& (Get-Command az)`,
 * `& "$dir\\tool.exe"`) stays the operator `&`, which is not provable (CodeRabbit thread CVGKc).
 */
function programWordOf(command: string): string {
  const text = command.trim();
  const call = CALL_OPERATOR.exec(text);
  return call === null ? wordOf(text) : staticTargetOf(text.slice(call[0].length));
}

function wordOf(text: string): string {
  return text[0] === '"' || text[0] === "'" ? quotedWord(text) : (text.split(/\s/)[0] ?? '');
}

/** What can change the word a call operator calls, by how the word is written: nothing inside single quotes, `$` or a backtick inside double quotes, and those or a grouping when bare. */
const EXPANDS_IN: Readonly<Record<string, RegExp>> = { "'": /^$/, '"': /[$`]/ };
const EXPANDS_BARE = /[$`(){}]/;

/** The word a call operator calls when no expansion can change it, else the operator itself (not provable). */
function staticTargetOf(target: string): string {
  const word = wordOf(target);
  return (EXPANDS_IN[target.charAt(0)] ?? EXPANDS_BARE).test(word) ? '&' : word;
}

/** The text between the opening quote of `text` and its closing quote (or the end). */
function quotedWord(text: string): string {
  const close = text.indexOf(text[0], 1);
  return close < 0 ? text.slice(1) : text.slice(1, close);
}

/** cmd.exe by any name or path: an `.exe` that still reads its arguments again as a command line (CodeRabbit thread CVGJA). */
const REREADS_ARGUMENTS = /(?:^|[\\/])cmd(?:\.exe|\.com)?$/i;

/** A separator, a pipe, a line break or a grouping after the program word: another program may start there, and the first word proves nothing about it. */
const SECOND_PROGRAM = /[;&|\r\n(){}`]/;

function startsMoreThanOneProgram(command: string, word: string): boolean {
  return SECOND_PROGRAM.test(command.trim().slice(command.trim().indexOf(word) + word.length));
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
function isProvablyExecutable(word: string, probe: ProgramProbe): boolean {
  if (/\.(?:exe|com)$/i.test(word)) {
    return true;
  }
  return !/[\\/:]/.test(word) && !/\.[A-Za-z0-9]+$/.test(word) && firstHitIsExecutable(word, probe);
}

/** The first file `PATHEXT` order finds for a bare name in the absolute folders of `PATH` is an `.exe` or `.com`. */
function firstHitIsExecutable(word: string, probe: ProgramProbe): boolean {
  const extensions = (probe.pathExt ?? '.COM;.EXE;.BAT;.CMD').split(';').filter((extension) => extension.length > 0);
  for (const dir of absoluteFolderList(probe.pathValue)) {
    const hit = extensions.find((extension) => probe.exists(`${dir.replace(/[\\/]+$/, '')}\\${word}${extension}`));
    if (hit !== undefined) {
      return /^\.(?:exe|com)$/i.test(hit);
    }
  }
  return false;
}

/** The folders of a `;`-separated PATH that name a drive or a share, unquoted; a relative or empty entry is not one. */
function absoluteFolderList(pathValue: string | undefined): string[] {
  return (pathValue ?? '').split(';').map((folder) => unquotedFolder(folder.trim())).filter((dir) => /^[A-Za-z]:[\\/]/.test(dir) || dir.startsWith('\\\\'));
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
  if (startsMoreThanOneProgram(command, word)) {
    return `"${entryName}" runs more than one program, and a secret that holds one of & | < > ^ % " ( ) ! or a line break could reach a .cmd or .bat program among them, which Windows runs through cmd.exe: cmd.exe reads the argument again, so the value could run as a command. Nothing was run. Put one program in the command, or use a value without those characters.`;
  }
  return programRefusal(entryName, word, probe);
}

/** Why a secret with cmd syntax may not go to this program word, or `undefined` when it is provably an .exe or .com that reads its arguments once. */
function programRefusal(entryName: string, word: string, probe: ProgramProbe): string | undefined {
  if (REREADS_ARGUMENTS.test(word)) {
    return `"${entryName}" would hand a secret that holds one of & | < > ^ % " ( ) ! or a line break to cmd.exe, which reads its arguments again as a command line, so the value could run as a command. Nothing was run. Run the program itself instead of cmd.exe, or use a value without those characters.`;
  }
  return isProvablyExecutable(word, probe)
    ? undefined
    : `"${entryName}" would hand a secret that holds one of & | < > ^ % " ( ) ! or a line break to "${word}", which Windows may run through cmd.exe (a .cmd or .bat program such as az, npm or gcloud) or which could not be identified as an .exe. cmd.exe reads the argument again, so the value could run as a command. Nothing was run. Name the program's .exe in the command, or use a value without those characters.`;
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
  return rewriteRefs(joinedLine(parts), plan, platform, shellPath);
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
