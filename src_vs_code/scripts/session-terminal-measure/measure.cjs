'use strict';
// The pure parts of the session-terminal measuring tool (S0 of todo/PLAN_open_terminal_attaches_a_session.md, rows M2 to M5 of its section 3).
// Nothing here starts a process or reads the editor: the case table, the checks, the redaction and the results draft are functions of their
// arguments, so the unit tests (src/test/sessionTerminalMeasure.test.ts) hold them. The editor side is `driver.cjs`, with the editor passed in.
//
// The tool uses NO secret and NO creds key. It never starts the creds extension, the vault or the creds MCP. The only remote name it may
// name is the one the owner gives with --target, and the draft holds no user name and no host name except that target.
const path = require('node:path');

/** The name of a run: lower case letters, digits and `-`, at most 20. It becomes part of a file name. */
const LABEL = /^[a-z0-9-]{1,20}$/u;

/** A host or ssh-config alias that is safe as ONE ssh argument: no leading `-`, no space, no control character. */
const TARGET = /^\w[A-Za-z0-9._@:-]{0,254}$/u;

/** The Linux distribution name as `code --remote wsl+<name>` takes it. */
const DISTRO = /^[A-Za-z0-9][A-Za-z0-9._-]{0,63}$/u;

/** The name that ssh cannot resolve (RFC 6761 `.invalid`): the exit code 255 needs no network and no key. */
const UNRESOLVABLE_HOST = 'invalid.invalid';

/** The options that make ssh end by itself: no prompt, no long wait. */
const SAFE_OPTIONS = ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5'];

/** The Windows client, as the plan names it for a WSL window. */
const WSL_WINDOWS_SSH = '/mnt/c/Windows/System32/OpenSSH/ssh.exe';

/** The harmless ssh config of case m3-ssh-F: one alias that points at the local machine. Nothing connects: `ssh -G` only prints the settings. */
const PROBE_CONFIG = 'Host probe\n  HostName 127.0.0.1\n  User nobody\n';

/**
 * The arguments that case m3-node-args sends to a small node script. Each one is a shape that a joining of `shellArgs` into one Windows
 * command line can break: a space, a double quote, a trailing backslash, an apostrophe, `$`, `;`, an empty word, the remote tmux command as one word.
 */
const ARG_SAMPLES = Object.freeze([
  ['space', 'a b'],
  ['remote tmux command', 'tmux new-session -A -s work'],
  ['plain', 'plain'],
  ['path with space', String.raw`C:\Program Files\k z`],
  ['double quote', 'say "hi"'],
  ['apostrophe', "it's"],
  ['dollar', 'dollar $HOME'],
  ['trailing backslash', 'ends with backslash\\'],
  ['trailing backslash and space', 'C:\\dir with space\\'],
  ['semicolon', 'x;y'],
  ['empty', ''],
  // The word of the security review (F1), with a harmless option name in place of the dangerous one: it starts and ends with a quote, so a command line
  // that is built without escaping shows it as one word, and the program that reads the command line splits it into three, one of them an option.
  // The row says whether the editor's terminal does that. It goes to the node script of the row, never to ssh.
  ['quote at both ends', '"a" -oUser=x -i "'],
]);

/** The exit reasons of `vscode.TerminalExitReason`, by number. */
const EXIT_REASONS = Object.freeze({ 0: 'Unknown', 1: 'Shutdown', 2: 'Process', 3: 'User', 4: 'Extension' });

const exitReasonName = (reason) => (reason === undefined ? 'undefined' : (EXIT_REASONS[reason] ?? `unknown(${String(reason)})`));

const isAbsolutePath = (value, platform = process.platform) =>
  typeof value === 'string' && value !== '' && (platform === 'win32' ? path.win32.isAbsolute(value) : path.posix.isAbsolute(value));

/** `--name value` and `--flag` words into an object. An unknown word is an error: a typo must not start a run. */
function parseArgs(argv) {
  const known = { '--target': 'target', '--label': 'label', '--out': 'out', '--code': 'code', '--ssh': 'ssh', '--remote-wsl': 'remoteWsl', '--wsl-folder': 'wslFolder' };
  const flags = { '--prepare-only': 'prepareOnly', '--help': 'help' };
  const options = {};
  for (let at = 0; at < argv.length; at += 1) {
    const word = argv[at];
    if (word in flags) {
      options[flags[word]] = true;
    } else if (word in known && argv[at + 1] !== undefined) {
      options[known[word]] = argv[at + 1];
      at += 1;
    } else {
      throw new Error(`Unknown or incomplete argument: ${word}. Run with --help.`);
    }
  }
  if (options.label !== undefined && !LABEL.test(options.label)) {
    throw new Error('--label: use lower case letters, digits and -, at most 20 characters.');
  }
  if (options.target !== undefined && !TARGET.test(options.target)) {
    throw new Error('--target: one host name or ssh-config alias: letters, digits, "." "_" "@" ":" "-", not starting with "-".');
  }
  if (options.remoteWsl !== undefined && !DISTRO.test(options.remoteWsl)) {
    throw new Error('--remote-wsl: the distribution name, for example Ubuntu.');
  }
  for (const name of ['code', 'ssh']) {
    if (options[name] !== undefined && !isAbsolutePath(options[name]) && !isAbsolutePath(options[name], 'win32')) {
      throw new Error(`--${name}: give a full (absolute) path.`);
    }
  }
  return options;
}

const HELP = String.raw`Usage: node start.cjs [options]
  --target NAME        your own ssh host or ssh-config alias that needs NO key from the vault (your own ssh-agent or key is fine); adds the exit 0 and exit 1 rows.
                       Without it those two rows say "needs a host".
  --remote-wsl NAME    open a Remote-WSL window of the distribution NAME (for example Ubuntu) from Windows. The tool then runs on the Windows side, like CredsForDevs.
  --wsl-folder PATH    the folder to open in that WSL window (default /tmp)
  --label NAME         names the results file (default: windows, wsl-ui, wsl-inside or the system name)
  --ssh PATH           the ssh program for the Windows rows, a full path (default C:\Windows\System32\OpenSSH\ssh.exe)
  --code PATH          the editor program, a full path (default: found by the system)
  --out FOLDER         where the run folder goes (default ./out next to this file)
  --prepare-only       make the run folder, do not open the editor`;

/** The text as a pattern that matches only itself. */
const escapeRegExp = (text) => text.replaceAll(/[.*+?^${}()|[\]\\]/gu, String.raw`\$&`);

/** The text of a results draft with the home folder, the user name and the host name taken out. Never throws on odd input. */
function redact(text, who) {
  let out = String(text ?? '');
  const swaps = [];
  const home = who?.home;
  if (typeof home === 'string' && home.length > 1) {
    swaps.push([home, '~'], [home.replaceAll('\\', '/'), '~'], [home.replaceAll('/', '\\'), '~'], [home.replaceAll('\\', '\\\\'), '~']);
  }
  for (const [value, token] of [[who?.user, '<user>'], [who?.hostname, '<host>']]) {
    if (typeof value === 'string' && value.length > 1) { swaps.push([value, token]); }
  }
  // One pass over the text, longest word first at each place: a token that was just written (`<host>`) is never searched again, so a user called `host` cannot
  // turn it into `<<user>>`. The match is case-blind (Windows paths and host names are not case sensitive); the token is the first one given for that word.
  const tokens = new Map();
  for (const [value, token] of swaps) {
    if (!tokens.has(value.toLowerCase())) { tokens.set(value.toLowerCase(), token); }
  }
  if (tokens.size === 0) { return out; }
  const any = new RegExp([...tokens.keys()].sort((x, y) => y.length - x.length).map(escapeRegExp).join('|'), 'giu');
  out = out.replaceAll(any, (found) => tokens.get(found.toLowerCase()) ?? found);
  return out;
}

/** One Markdown table cell: the words come from other programs, and `|`, `<`, `>`, `[`, a backtick and `\` would make markup or end the row. */
const cell = (value) => String(value ?? '').replaceAll(/[\\|<>[\]`]/gu, (one) => `\\${one}`).replaceAll(/\r\n|\r|\n/gu, ' ');
const row = (...cells) => `| ${cells.map(cell).join(' | ')} |`;

/** Colour and cursor sequences (CSI) and title or shell-integration sequences (OSC) of a terminal's output. */
const ESC = String.fromCodePoint(27);
const BEL = String.fromCodePoint(7);
const ANSI = new RegExp(String.raw`${ESC}\[[0-9;?]*[ -/]*[@-~]|${ESC}\][^${BEL}${ESC}]*(?:${BEL}|${ESC}\\)`, 'gu');

/**
 * Whether the read-back of the marker line holds the window's number: some `[<digits>]` or `[<digits>:CREDS_WINDOW]` equals the pid, after the escape
 * sequences of the terminal are taken out. Only that yes or no is kept, never the text that was read. bash prints `[1234:CREDS_WINDOW]` (`$env` is empty
 * there, the rest is text); PowerShell prints `[1234]`. The echoed command (`[$CREDS_WINDOW$env:CREDS_WINDOW]`) has no digits, so it never matches.
 */
function markerMatches(output, pid) {
  const text = String(output ?? '').replace(ANSI, '');
  return [...text.matchAll(/\[(\d+)(?::CREDS_WINDOW)?\]/gu)].some((found) => found[1] === String(pid));
}

/** The one line typed into the terminal's shell for M5, valid in bash, zsh and PowerShell: the digits come out in `[...]`. */
const MARKER_COMMAND = 'echo "[$CREDS_WINDOW$env:CREDS_WINDOW]"';

/** Whether `actual` words equal `expected`: the list of the labels that did not survive. */
function argMismatches(expected, actual) {
  if (!Array.isArray(actual)) { return expected.map(([label]) => label); }
  return expected.filter(([, value], at) => actual[at] !== value).map(([label]) => label);
}

/**
 * The cases of one run. Each is a terminal whose OWN process is a program: no shell, no typed line.
 * `rows` M2..M5 are the rows of section 3 of the plan. A case that cannot run says why in `skip`.
 *
 *   context = { remote: 'wsl' | undefined, platform, target, sshProgram, nodeProgram, spaceDir }
 */
function buildCases(context) {
  const { remote, platform, target, sshProgram, nodeProgram, spaceDir } = context;
  const cases = [];
  if (remote === 'wsl') {
    for (const [tag, program] of [['bare', 'ssh'], ['exe', WSL_WINDOWS_SSH]]) {
      cases.push({ id: `m4-${tag}-version`, row: 'M4', title: `WSL window, shellPath ${program === 'ssh' ? '"ssh"' : 'the Windows ssh.exe under /mnt/c'}, ssh -V`, shellPath: program, shellArgs: ['-V'], expectCode: 0, ask: false }, { id: `m4-${tag}-255`, row: 'M4', title: `WSL window, shellPath ${program === 'ssh' ? '"ssh"' : 'the Windows ssh.exe under /mnt/c'}, an unresolvable host`, shellPath: program, shellArgs: [...SAFE_OPTIONS, UNRESOLVABLE_HOST], expectCode: 255, ask: tag === 'bare' });
    }
    return withHostCases(cases, 'M4', target, 'ssh', null);
  }
  if (sshProgram === undefined) {
    return [{ id: 'm2-255', row: 'M2', title: 'ssh as the terminal process, an unresolvable host', skip: 'no ssh program: give --ssh with a full path' }];
  }
  cases.push({ id: 'm2-255', row: 'M2', title: 'ssh as the terminal process, an unresolvable host (exit 255)', shellPath: sshProgram, shellArgs: [...SAFE_OPTIONS, UNRESOLVABLE_HOST], expectCode: 255, ask: true });
  withHostCases(cases, 'M2', target, sshProgram, null);
  if (nodeProgram !== undefined && spaceDir !== undefined) {
    const sep = platform === 'win32' ? '\\' : '/'; // by the machine's own platform: path.win32 calls a rooted POSIX path absolute too
    cases.push({ id: 'm3-node-args', row: 'M3', title: 'shellArgs through a node script in a folder with a space: do twelve awkward words arrive as they are', shellPath: nodeProgram, shellArgs: [`${spaceDir}${sep}args-check.cjs`, ...ARG_SAMPLES.map(([, value]) => value)], expectCode: 0, ask: false }, { id: 'm3-ssh-F', row: 'M3', title: 'ssh -F with a config file in a folder with a space (ssh -G reads it and prints; exit 0 only when the whole path arrived)', shellPath: sshProgram, shellArgs: ['-F', `${spaceDir}${sep}ssh config`, '-G', 'probe'], expectCode: 0, ask: false });
  } else {
    cases.push({ id: 'm3-node-args', row: 'M3', title: 'shellArgs through a node script', skip: 'no node program or no folder with a space' });
  }
  return cases;
}

/** The two rows that need a host the owner names: `exit 0` and `exit 1` as the remote command (with -t, as the session terminal runs). */
function withHostCases(cases, rowName, target, program, _unused) {
  for (const code of [0, 1]) {
    if (target === undefined) {
      cases.push({ id: `${rowName.toLowerCase()}-exit${code}`, row: rowName, title: `a reachable host, remote command exit ${code}`, skip: 'needs a host: run again with --target NAME' });
    } else {
      cases.push({ id: `${rowName.toLowerCase()}-exit${code}`, row: rowName, title: `your target, remote command "exit ${code}" with -t`, shellPath: program, shellArgs: ['-t', ...SAFE_OPTIONS, target, `exit ${code}`], expectCode: code, ask: false });
    }
  }
  return cases;
}

/** The fixed answers the person may give for what they saw; the draft keeps one of these words and nothing else. */
const SEEN_OPTIONS = Object.freeze([
  'The tab closed at once and nothing else came',
  'The tab closed and a message with the exit code came',
  'The tab stayed open and showed a message',
  'The tab stayed open and was empty',
  'I did not see it',
]);

/** The results object, empty. */
function newResults(label, startedAt) {
  return { label, startedAt, host: {}, cases: [], m5: {}, notes: [] };
}

/** The outcome of one case as the draft says it. */
function outcomeText(one) {
  if (one.skip !== undefined) { return `not run: ${one.skip}`; }
  if (one.createError !== undefined) { return `createTerminal threw: ${one.createError}`; }
  if (one.closed === true) { return `the tab closed after ${one.ms} ms, exitStatus.code ${one.code === undefined ? 'undefined' : one.code}, reason ${one.reason}`; }
  if (one.closed === false) { return `the tab did NOT close within ${one.waitedMs} ms; exitStatus ${one.exitStatusSeen === undefined ? 'undefined (the process may be alive or the tab stayed)' : `code ${String(one.exitStatusSeen.code)}, reason ${one.exitStatusSeen.reason}`}`; }
  return 'not started';
}

/** Whether the code the plan expects came back: yes, no, or `-` when there was nothing to compare. */
function codeMatch(one) {
  if (one.skip !== undefined || one.expectCode === undefined) { return '-'; }
  if (one.closed === true) { return one.code === one.expectCode ? 'yes' : `NO (expected ${one.expectCode})`; }
  if (one.exitStatusSeen !== undefined) { return one.exitStatusSeen.code === one.expectCode ? 'yes (tab stayed)' : `NO (expected ${one.expectCode})`; }
  return 'NO (no exit status)';
}

/** The markdown of the draft. `who` is the redaction input: { home, user, hostname }. */
/** The part of the draft's first line that says whether the run is over. */
function finishedNote(results) {
  return results.finishedAt === undefined ? ' (the run is not finished)' : `, finished ${results.finishedAt}`;
}

function render(results, who) {
  const row = (...cells) => `| ${cells.map((one) => cell(redact(one, who))).join(' | ')} |`;
  const lines = [`# Session-terminal measuring draft (${results.label})`, '', `Started ${results.startedAt}${finishedNote(results)}. A draft written by the tool; the lead copies it into section 3 of the plan.`, ''];
  lines.push('## The host', '', row('Fact', 'Value'), row('---', '---'));
  for (const [key, value] of Object.entries(results.host)) { lines.push(row(key, value)); }
  lines.push('', '## Cases (M2, M3, M4)', '', row('Row', 'Case', 'What it did', 'Outcome', 'Code as expected', 'The person saw'), row('---', '---', '---', '---', '---', '---'));
  for (const one of results.cases) { lines.push(row(one.row, one.id, one.title, outcomeText(one), codeMatch(one), one.seen ?? '')); }
  const argCase = results.cases.find((one) => one.id === 'm3-node-args');
  if (argCase?.argCheck !== undefined) {
    lines.push('', '### M3: the words that did not arrive as they were sent', '', argCase.argCheck.length === 0 ? 'None: all twelve arrived intact.' : argCase.argCheck.map((label) => `- ${cell(label)}`).join('\n'));
  }
  lines.push('', '## M5: a variable of the environment collection', '', row('Question', 'Answer'), row('---', '---'));
  for (const [key, value] of Object.entries(results.m5)) { lines.push(row(key, value)); }
  if (results.notes.length > 0) { lines.push('', '## Notes', '', ...results.notes.map((note) => `- ${cell(note)}`)); }
  lines.push('');
  return redact(lines.join('\n'), who);
}

/** The editor command: an executable and an argument list, NEVER through `cmd.exe` (a `&` or `%NAME%` in a path would run a second command). */
function editorCommand(options, args, env, exists, platform) {
  if (options.code !== undefined) { return { target: options.code, args }; }
  if (platform === 'win32') {
    const dirs = String(env.PATH ?? env.Path ?? '').split(';').filter((one) => one !== '');
    const shim = dirs.map((dir) => path.win32.join(dir, 'code.cmd')).find((one) => exists(one));
    const install = shim === undefined ? '' : path.win32.join(path.win32.dirname(path.win32.dirname(shim)), 'Code.exe');
    const usual = [path.win32.join(env.LOCALAPPDATA ?? '', 'Programs', 'Microsoft VS Code', 'Code.exe'), path.win32.join(env.ProgramFiles ?? '', 'Microsoft VS Code', 'Code.exe'), install];
    const found = usual.find((one) => path.win32.isAbsolute(one) && exists(one));
    if (found === undefined) {
      throw new Error(String.raw`No Code.exe found. Give its full path with --code, for example --code "C:\Users\<you>\AppData\Local\Programs\Microsoft VS Code\Code.exe".`);
    }
    return { target: found, args };
  }
  return { target: 'code', args };
}

/** The arguments of the editor for a run: a new window, the tool as a development extension, and a folder (a WSL one for --remote-wsl). */
function editorArgs(options, extDir, workspace) {
  const base = ['--new-window', '--disable-workspace-trust', `--extensionDevelopmentPath=${extDir}`];
  return options.remoteWsl === undefined
    ? [...base, workspace]
    : [...base, '--remote', `wsl+${options.remoteWsl}`, options.wslFolder ?? '/tmp'];
}

/** The manifest of the measuring extension. `kind` ui puts its host on the UI side, like CredsForDevs, which matters in a Remote-WSL window. */
function manifestFor(kind) {
  return {
    name: 'creds-session-measure', displayName: 'creds session measure (temporary, never published)', version: '0.0.1', publisher: 'creds-measure', private: true,
    description: 'S0 of todo/PLAN_open_terminal_attaches_a_session.md. Started by start.cjs as a development extension; not part of the product.',
    engines: { vscode: '^1.93.0' }, main: './extension.cjs', activationEvents: ['onStartupFinished'],
    ...(kind === 'ui' ? { extensionKind: ['ui'] } : {}),
    capabilities: { untrustedWorkspaces: { supported: true } },
    contributes: { commands: [{ command: 'credsSessionMeasure.run', title: 'creds session measure: run the measures' }, { command: 'credsSessionMeasure.restored', title: 'creds session measure: record the restored terminals' }] },
  };
}

/** `value` with `redact` applied to every string in it. The KEYS stay: a user called `host` must not rename the draft's `host` table. */
function redactValues(value, who) {
  if (typeof value === 'string') {
    return redact(value, who);
  }
  if (Array.isArray(value)) {
    return value.map((one) => redactValues(one, who));
  }
  if (value !== null && typeof value === 'object') {
    return Object.fromEntries(Object.entries(value).map(([key, one]) => [key, redactValues(one, who)]));
  }
  return value;
}

/** The text of the saved JSON draft: the results with the home folder, the user name and the host name taken out of the values. */
function draftJson(results, who) {
  return JSON.stringify(redactValues(results, who), null, 2);
}

/**
 * The draft has no `finishedAt` and no measure is running in this window: a Reload Window ended the run in the middle, and `auto()` of ext/extension.cjs
 * never starts one again in a folder that holds a draft. Waiting or reloading again cannot change that; a new run has its own folder.
 */
const UNFINISHED_DRAFT = 'The draft of the run is not finished and no measure is running now: a reload in the middle of the run ended it, and nothing starts again in this folder. Start a new run with start.cjs, which makes its own folder.';

/** Why the question about the restored terminals must wait, or `undefined` when it may be asked. A measure that is running wins: its lock is kept. */
function restoredRefusal(results, running) {
  if (running) {
    return 'A measure is running now. Answer this after it has finished: the saved draft would lose the rows the run is adding.';
  }
  return results?.finishedAt === undefined ? UNFINISHED_DRAFT : undefined;
}

module.exports = {
  ARG_SAMPLES, DISTRO, EXIT_REASONS, HELP, LABEL, MARKER_COMMAND, PROBE_CONFIG, SAFE_OPTIONS, SEEN_OPTIONS, TARGET, UNRESOLVABLE_HOST, WSL_WINDOWS_SSH,
  argMismatches, buildCases, cell, codeMatch, editorArgs, editorCommand, exitReasonName, isAbsolutePath, manifestFor, markerMatches, newResults, outcomeText, parseArgs, redact, render, draftJson, restoredRefusal,
};
