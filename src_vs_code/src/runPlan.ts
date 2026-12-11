import { CommandParts } from './commandLine';
import { EntityMetadata } from './types';
import { SecretRefField, findSecretRefs, parseSecretRef } from './secretRef';
import { type ProgramProbe } from './programLookup';
import { nativeArgumentMode, shellFamily } from './hostShell';
import { posixRead, scanPosixRefs } from './posixRefScan';
import { type ProgramToken, programTokenOf, startsAnotherProgram } from './powerShellProgram';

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
  const shell = shellReaderRefusal(entryName, platform, shellPath);
  return shell !== undefined || shellFamily(platform, shellPath) !== 'posix' ? shell : posixReferenceRefusal(entryName, [joinedLine(parts)], plan);
}

/**
 * Why no line with a reference may be read by this shell — or `undefined`: cmd.exe (`cmdReaderRefusal`), or a Windows window that has not said which
 * shell it uses. An empty `vscode.env.shell` is read as PowerShell by `shellFamily` (the rewrite writes `$env:NAME`), while the launch of an empty shell
 * is Node's `true`, which is cmd.exe, so the line would be read two ways (CodeRabbit thread Czb9L). The shell is unknown, so nothing is rewritten.
 */
export function shellReaderRefusal(entryName: string, platform: NodeJS.Platform, shellPath: string | undefined): string | undefined {
  return cmdReaderRefusal(entryName, platform, shellPath) ?? unknownShellRefusal(entryName, platform, shellPath);
}

function unknownShellRefusal(entryName: string, platform: NodeJS.Platform, shellPath: string | undefined): string | undefined {
  return platform === 'win32' && (shellPath ?? '').trim() === ''
    ? `"${entryName}" has a secret in its line, and VS Code has not told which shell your terminal uses, so the line would be written for one shell and started by another (cmd.exe starts a line when none is named). Nothing was run and no secret was read. Wait until a terminal has opened and run it again, or set "Runs on" on the entry to Windows (it then runs in PowerShell).`
    : undefined;
}

/** Whether the line the shell gets holds a reference of the plan (a reference only a disabled row holds does not). */
export function commandHoldsReference(parts: CommandParts, plan: RefPlan): boolean {
  return refsStandingIn(joinedLine(parts), plan).length > 0;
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
  return refsStandingIn(line, plan).map(valueOf);
}

/** `valuesInLine` for the texts a script runs (its body, and the values of the variables that reach its environment): a reference only a disabled variable holds is in none of them (CodeRabbit thread Czb8w). */
export function valuesInTexts(texts: readonly string[], plan: RefPlan, valueOf: (ref: string) => string): string[] {
  return refsStandingIn(texts.join('\n'), plan).map(valueOf);
}

/**
 * Every reference of the plan that stands in this text, each once, in the plan's order. Found as every rewrite finds them: leftmost, and the LONGEST reference at a
 * place, so a reference that is the start of another (`…/db/password` and `…/db/password/archive/password`) is not taken for it (CodeRabbit thread Czb9R).
 */
export function refsStandingIn(text: string, plan: RefPlan): string[] {
  const found = new Set(matchesOf(text, plan));
  return plan.refs.filter((ref) => found.has(ref));
}

function matchesOf(text: string, plan: RefPlan): string[] {
  const pattern = refPattern(plan);
  return pattern === undefined ? [] : (text.match(pattern) ?? []);
}

/** The pattern of the plan's references, longest first (an alternation takes the first that fits at a place), or none when the plan has none. */
function refPattern(plan: RefPlan): RegExp | undefined {
  return plan.refs.length === 0 ? undefined : new RegExp([...plan.refs].sort((a, b) => b.length - a.length).map(escapedForPattern).join('|'), 'g');
}

const escapedForPattern = (text: string): string => text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/** The text with each reference standing in it replaced by what `read` answers for it (the same matches as `refsStandingIn`). */
function replaceRefs(text: string, plan: RefPlan, read: (ref: string) => string): string {
  const pattern = refPattern(plan);
  return pattern === undefined ? text : text.replace(pattern, (ref) => read(ref));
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

/** cmd.exe by any name or path: an `.exe` that still reads its arguments again as a command line (CodeRabbit thread CVGJA). */
const REREADS_ARGUMENTS = /(?:^|[\\/])cmd(?:\.exe|\.com)?$/i;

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
  return programShapeRefusal(entryName, programTokenOf(command), probe);
}

/** Why the shape of the line's first word, or what follows it, refuses a secret with cmd syntax — or the verdict on the program itself. */
function programShapeRefusal(entryName: string, program: ProgramToken, probe: ProgramProbe): string | undefined {
  if (program.kind === 'ambiguous') {
    return `"${entryName}" writes the name of its program in a way that cannot be read exactly (a quote inside a quoted name, an expansion such as $ or a backtick, a quote joined to more text, or a name that is computed), and a secret that holds one of & | < > ^ % " ( ) ! or a line break could reach a .cmd or .bat program through it, which Windows runs through cmd.exe: cmd.exe reads the argument again, so the value could run as a command. Nothing was run. Write the program's path in plain quotes with no quote or $ inside it, or use a value without those characters.`;
  }
  if (startsAnotherProgram(program.rest)) {
    return `"${entryName}" runs more than one program, and a secret that holds one of & | < > ^ % " ( ) ! or a line break could reach a .cmd or .bat program among them, which Windows runs through cmd.exe: cmd.exe reads the argument again, so the value could run as a command. Nothing was run. Put one program in the command, or use a value without those characters.`;
  }
  return programRefusal(entryName, program.word, probe);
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
  return replaceRefs(text, plan, (ref) => shellRead(plan.names[ref], platform, shellPath));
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
  const translated = refsStandingIn(body, plan);
  // bash reads the quote each reference stands in (`rewritePosixRefs`); the other languages have no such split.
  const out = language === 'bash' ? rewritePosixRefs(body, plan) : replaceRefs(body, plan, (ref) => read(plan.names[ref]));
  // Same rule as resolveScriptEnv: the import is added only if something needs it.
  return needsOsImport(language, translated.length, out) ? `import os\n${out}` : out;
}

function needsOsImport(language: string, translated: number, out: string): boolean {
  return language === 'python' && translated > 0 && !/^\s*import\s+os/m.test(out);
}
