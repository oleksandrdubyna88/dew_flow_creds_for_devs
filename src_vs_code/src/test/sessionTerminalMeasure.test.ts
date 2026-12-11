import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { spawnSync } from 'node:child_process';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { recordRestored, runMeasure } from '../../scripts/session-terminal-measure/driver.cjs';
import type { FakeableTerminal, MeasureDeps, MeasureVscode } from '../../scripts/session-terminal-measure/driver.cjs';
import {
  ARG_SAMPLES, MARKER_COMMAND, SEEN_OPTIONS, UNRESOLVABLE_HOST, WSL_WINDOWS_SSH,
  argMismatches, buildCases, draftJson, editorArgs, editorCommand, exitReasonName, manifestFor, markerMatches, newResults, parseArgs, redact, render, restoredRefusal,
} from '../../scripts/session-terminal-measure/measure.cjs';
import type { CaseContext, MeasureCase } from '../../scripts/session-terminal-measure/measure.cjs';
import { labelOf, prepare, sshProgramOf } from '../../scripts/session-terminal-measure/start.cjs';

// S0 of PLAN_open_terminal_attaches_a_session.md: the measuring tool that the owner runs on Windows. It cannot be run here, so what is proven here
// is everything around the editor: the case table (which program, which words), the refusals of its own arguments, the redaction of the draft, the
// reading back of the marker, and the whole driver against a fake editor with a virtual clock. What the editor does with a terminal is what the
// owner's run measures.

const scope = cleanupScope();
after(() => scope.close());

const SSH_EXE = 'C:\\Windows\\System32\\OpenSSH\\ssh.exe';
const NODE_EXE = 'C:\\Users\\me\\AppData\\Roaming\\fnm\\node-versions\\v26.14.0\\installation\\node.exe';
const SPACE_DIR = 'C:\\Users\\me\\creds-session-measure\\out\\run-1\\space dir';

const windowsContext = (over: Partial<CaseContext> = {}): CaseContext => ({ remote: undefined, platform: 'win32', target: undefined, sshProgram: SSH_EXE, nodeProgram: NODE_EXE, spaceDir: SPACE_DIR, ...over });
const byId = (cases: MeasureCase[], id: string): MeasureCase => cases.find((one) => one.id === id) as MeasureCase;

// ---- the case table ---------------------------------------------------------------------------------------------------

test('M1 on Windows the table has the 255 row, the two awkward-argument rows, and the two host rows that say "needs a host" without a target', () => {
  const cases = buildCases(windowsContext());

  assert.deepEqual(cases.map((one) => one.id), ['m2-255', 'm2-exit0', 'm2-exit1', 'm3-node-args', 'm3-ssh-F']);
  assert.deepEqual(byId(cases, 'm2-255').shellArgs, ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', UNRESOLVABLE_HOST]);
  assert.equal(byId(cases, 'm2-255').shellPath, SSH_EXE, 'an absolute program, never a bare ssh');
  assert.equal(byId(cases, 'm2-255').expectCode, 255);
  for (const id of ['m2-exit0', 'm2-exit1']) {
    assert.equal(byId(cases, id).skip, 'needs a host: run again with --target NAME');
    assert.equal(byId(cases, id).shellPath, undefined);
  }
});

test('M2 with a target the host rows run ssh -t with the remote command as ONE word, and the target is one argument', () => {
  const cases = buildCases(windowsContext({ target: 'my-box' }));

  assert.deepEqual(byId(cases, 'm2-exit0').shellArgs, ['-t', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', 'my-box', 'exit 0']);
  assert.deepEqual(byId(cases, 'm2-exit1').shellArgs, ['-t', '-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', 'my-box', 'exit 1']);
  assert.equal(byId(cases, 'm2-exit1').expectCode, 1);
  assert.equal(byId(cases, 'm2-exit0').skip, undefined);
});

test('M3 the space rows use a folder with a space, a script of node and a harmless config; ssh -G prints and never connects', () => {
  const cases = buildCases(windowsContext());
  const node = byId(cases, 'm3-node-args');
  const ssh = byId(cases, 'm3-ssh-F');

  assert.equal(node.shellPath, NODE_EXE);
  assert.equal(node.shellArgs?.[0], `${SPACE_DIR}\\args-check.cjs`);
  assert.deepEqual(node.shellArgs?.slice(1), ARG_SAMPLES.map(([, value]) => value));
  assert.deepEqual(ssh.shellArgs, ['-F', `${SPACE_DIR}\\ssh config`, '-G', 'probe']);
  assert.ok(ssh.shellArgs?.includes('-G'), 'only prints the settings: no connection is made');
  assert.ok(SPACE_DIR.includes(' '), 'the folder of the rows has a space in its name');
  assert.ok(ARG_SAMPLES.some(([, value]) => value === 'tmux new-session -A -s work'), 'the remote tmux command is one of the words');
  assert.equal(ARG_SAMPLES.length, 12);
  assert.ok(ARG_SAMPLES.some(([, value]) => value === '"a" -oUser=x -i "'), 'the word of the review: it starts and ends with a quote, and a command line would split it into options');
});

test('M4 in a WSL window the rows are ssh -V and the unresolvable host for the bare word and the Windows client under /mnt/c, and no Windows path is used', () => {
  const cases = buildCases({ ...windowsContext(), remote: 'wsl', platform: 'win32' });

  assert.deepEqual(cases.map((one) => one.id), ['m4-bare-version', 'm4-bare-255', 'm4-exe-version', 'm4-exe-255', 'm4-exit0', 'm4-exit1']);
  assert.equal(byId(cases, 'm4-bare-version').shellPath, 'ssh');
  assert.equal(byId(cases, 'm4-exe-version').shellPath, WSL_WINDOWS_SSH);
  assert.equal(WSL_WINDOWS_SSH, '/mnt/c/Windows/System32/OpenSSH/ssh.exe');
  assert.deepEqual(byId(cases, 'm4-exe-version').shellArgs, ['-V']);
  assert.ok(cases.every((one) => one.shellPath === undefined || !/^[A-Za-z]:\\/.test(one.shellPath)), 'a Windows path is not a program in a WSL terminal');
  assert.equal(byId(cases, 'm4-exit0').skip, 'needs a host: run again with --target NAME');
});

test('M5 with no ssh program the table says so and starts nothing', () => {
  const cases = buildCases(windowsContext({ sshProgram: undefined }));

  assert.equal(cases.length, 1);
  assert.match(cases[0].skip ?? '', /--ssh/);
});

const FORBIDDEN_WORD = /creds|key|\.pem|id_rsa|password|ProxyCommand|LocalCommand/iu;

test('no case holds a secret, a creds word, a key path or a flag that could run a local command', () => {
  const wsl: CaseContext = { ...windowsContext({ target: 'my-box' }), remote: 'wsl' };
  const cases = [windowsContext(), windowsContext({ target: 'my-box' }), wsl].flatMap((context) => buildCases(context));
  const words = cases.flatMap((one) => [one.shellPath ?? '', ...(one.shellArgs ?? [])]).map((word) => word.replace(SPACE_DIR, ''));
  assert.ok(words.length > 30, 'the table is not empty');
  assert.deepEqual(words.filter((word) => FORBIDDEN_WORD.test(word)), []);
});

// ---- the arguments of the tool --------------------------------------------------------------------------------------------

test('parseArgs reads the options and refuses a typo, a bad label, a target that starts with a dash and a relative path', () => {
  assert.deepEqual(parseArgs(['--target', 'my-box', '--label', 'windows', '--remote-wsl', 'Ubuntu', '--prepare-only']), { target: 'my-box', label: 'windows', remoteWsl: 'Ubuntu', prepareOnly: true });
  assert.throws(() => parseArgs(['--tragte', 'x']), /Unknown or incomplete argument: --tragte/);
  assert.throws(() => parseArgs(['--target']), /incomplete/);
  assert.throws(() => parseArgs(['--label', '../x']), /--label/);
  assert.throws(() => parseArgs(['--label', 'A']), /--label/);
  for (const bad of ['-oProxyCommand=id', 'a b', 'a;b', '', '$(id)', 'a\nb']) {
    assert.throws(() => parseArgs(['--target', bad]), /--target/, JSON.stringify(bad));
  }
  assert.throws(() => parseArgs(['--remote-wsl', '../x']), /--remote-wsl/);
  assert.throws(() => parseArgs(['--ssh', 'ssh']), /full \(absolute\) path/);
  assert.throws(() => parseArgs(['--code', 'code']), /full \(absolute\) path/);
  assert.deepEqual(parseArgs(['--ssh', SSH_EXE, '--code', '/usr/bin/code']), { ssh: SSH_EXE, code: '/usr/bin/code' });
});

test('the editor is an executable with an argument list, never cmd.exe, and a missing Code.exe stops the run with the fix', () => {
  const env = { LOCALAPPDATA: 'C:\\Users\\me\\AppData\\Local', PATH: 'C:\\Windows' };
  const found = editorCommand({}, ['--new-window'], env, (file) => file === 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe', 'win32');
  assert.deepEqual(found, { target: 'C:\\Users\\me\\AppData\\Local\\Programs\\Microsoft VS Code\\Code.exe', args: ['--new-window'] });
  assert.throws(() => editorCommand({}, [], env, () => false, 'win32'), /No Code\.exe found.*--code/);
  assert.equal(editorCommand({ code: '/opt/code' }, ['x'], env, () => false, 'linux').target, '/opt/code');
  assert.equal(editorCommand({}, ['x'], {}, () => false, 'linux').target, 'code');
});

test('the editor arguments name the extension folder, and a WSL run adds --remote wsl+NAME and a WSL folder', () => {
  assert.deepEqual(editorArgs({}, 'C:\\run\\ext', 'C:\\run\\workspace'), ['--new-window', '--disable-workspace-trust', '--extensionDevelopmentPath=C:\\run\\ext', 'C:\\run\\workspace']);
  assert.deepEqual(editorArgs({ remoteWsl: 'Ubuntu' }, 'C:\\run\\ext', 'C:\\run\\workspace'), ['--new-window', '--disable-workspace-trust', '--extensionDevelopmentPath=C:\\run\\ext', '--remote', 'wsl+Ubuntu', '/tmp']);
  assert.equal(editorArgs({ remoteWsl: 'Ubuntu', wslFolder: '/home/<you>' }, 'e', 'w').at(-1), '/home/<you>');
});

test('the manifest asks for the UI side only for the WSL route, and declares untrusted workspaces supported', () => {
  assert.deepEqual(manifestFor('ui').extensionKind, ['ui']);
  assert.equal('extensionKind' in manifestFor('default'), false);
  assert.deepEqual(manifestFor('default').capabilities, { untrustedWorkspaces: { supported: true } });
});

// ---- redaction and the draft ---------------------------------------------------------------------------------------------

test('redact writes ~ for the home folder in both slash styles and takes out the user name and the host name', () => {
  const who = { home: 'C:\\Users\\<you>', user: '<you>', hostname: 'DESKTOP-ABC' };
  const text = 'C:\\Users\\<you>\\x C:/Users/<you>/y c:\\users\\<you>\\z user <you> on DESKTOP-ABC and desktop-abc';

  assert.equal(redact(text, who), '~\\x ~/y ~\\z user <user> on <host> and <host>');
  assert.equal(redact(undefined, who), '');
  assert.equal(redact('a', { home: '/' }), 'a', 'a one-character home would eat every slash');
});

test('the draft names no user and no host, escapes its table cells, and says "needs a host" for the rows that need one', () => {
  const results = newResults('windows', '2026-12-05T10:00:00.000Z');
  results.host['ssh program for the rows that name one'] = 'C:\\Users\\<you>\\tools\\ssh.exe';
  results.cases.push(...buildCases(windowsContext()).map((one) => ({ ...one })));
  Object.assign(results.cases[0], { closed: true, code: 255, reason: 'Process', ms: 812, seen: 'a | b <x>' });
  results.m5['the terminal opened BEFORE the variable shows a mark that its environment changed'] = 'Yes';
  const text = render(results, { home: 'C:\\Users\\<you>', user: '<you>', hostname: 'DESKTOP-ABC' });

  assert.ok(!text.includes('<you>') && !text.includes('DESKTOP-ABC'));
  assert.match(text, /\| ~\\\\tools\\\\ssh\.exe \|/, 'the home folder is ~ (and the backslash of a path is escaped in a table cell)');
  assert.match(text, /needs a host: run again with --target NAME/);
  assert.match(text, /the tab closed after 812 ms, exitStatus\.code 255, reason Process/);
  assert.match(text, /\| yes \|/, 'the code of the plan came back');
  assert.ok(text.includes('a \\| b \\<x\\>'), 'a pipe and angle brackets of an answer cannot end a cell or make markup');
  assert.match(text, /## M5/);
});

test('an outcome says what happened for a tab that stayed, a code that differs and a terminal that could not be made', () => {
  const results = newResults('windows', 'now');
  results.cases.push(
    { id: 'a', row: 'M2', title: 'a', expectCode: 255, closed: false, waitedMs: 20000, exitStatusSeen: { code: 255, reason: 'Process' } },
    { id: 'b', row: 'M2', title: 'b', expectCode: 1, closed: true, code: 0, reason: 'Process', ms: 5 },
    { id: 'c', row: 'M2', title: 'c', createError: 'no such program' },
  );
  const text = render(results, {});

  assert.match(text, /did NOT close within 20000 ms; exitStatus code 255, reason Process/);
  assert.match(text, /yes \(tab stayed\)/);
  assert.match(text, /NO \(expected 1\)/);
  assert.match(text, /createTerminal threw: no such program/);
});

test('exit reasons have names, and an unknown number is said as it is', () => {
  assert.deepEqual([0, 1, 2, 3, 4, 9, undefined].map(exitReasonName), ['Unknown', 'Shutdown', 'Process', 'User', 'Extension', 'unknown(9)', 'undefined']);
});

// ---- the marker and the arguments read back ---------------------------------------------------------------------------------

test('the marker matches only when the digits equal the window number, in the bash and the PowerShell spelling', () => {
  assert.equal(markerMatches('[1234:CREDS_WINDOW]', 1234), true, 'bash: $env is empty, the rest is text');
  assert.equal(markerMatches('\u001b[0m[1234]\r\n', 1234), true, 'PowerShell');
  assert.equal(markerMatches('\u001b[32m[1234:CREDS_WINDOW]\u001b[0m\u001b]633;D;0\u0007', 1234), true, 'colour and shell-integration sequences are taken out');
  assert.equal(markerMatches('echo "[$CREDS_WINDOW$env:CREDS_WINDOW]"\r\n[1234]', 1234), true, 'the echoed command has no digits');
  assert.equal(markerMatches('\u001b[0m', 0), false, 'a colour code is not a number');
  assert.equal(markerMatches('[12345]', 1234), false);
  assert.equal(markerMatches('[4321]', 1234), false);
  assert.equal(markerMatches('[]', 1234), false, 'nothing came back');
  assert.equal(markerMatches(undefined, 1234), false);
  assert.match(MARKER_COMMAND, /\$CREDS_WINDOW\$env:CREDS_WINDOW/);
});

test('argMismatches names the words that did not arrive and every word when there is no list', () => {
  const sent = ARG_SAMPLES.map(([, value]) => value);
  assert.deepEqual(argMismatches(ARG_SAMPLES, sent), []);
  assert.deepEqual(argMismatches(ARG_SAMPLES, sent.map((word, at) => (at === 4 || at === 7 ? `${word}X` : word))), ['double quote', 'trailing backslash']);
  assert.deepEqual(argMismatches(ARG_SAMPLES, sent.slice(0, 9)), ['semicolon', 'empty', 'quote at both ends']);
  assert.equal(argMismatches(ARG_SAMPLES, 'nope').length, ARG_SAMPLES.length);
});

// ---- start.cjs: the run folder -------------------------------------------------------------------------------------------------

test('prepare writes the run folder: the extension, the two modules, the config, and a folder with a space that holds the script and the config of ssh', () => {
  const out = ownedDir(scope, 'measure-run');
  const here = path.join(__dirname, '..', '..', 'scripts', 'session-terminal-measure');
  const { config, extDir, runDir } = prepare({ out, target: 'my-box' }, here, '2026-12-05T10-00-00-000Z');

  for (const file of ['extension.cjs', 'measure.cjs', 'driver.cjs', 'package.json', 'config.json']) { assert.ok(fs.existsSync(path.join(extDir, file)), file); }
  assert.ok(fs.existsSync(path.join(config.spaceDir, 'args-check.cjs')));
  assert.equal(fs.readFileSync(path.join(config.spaceDir, 'ssh config'), 'utf8'), 'Host probe\n  HostName 127.0.0.1\n  User nobody\n');
  assert.ok(path.basename(config.spaceDir).includes(' '));
  assert.equal(config.target, 'my-box');
  assert.equal(path.dirname(config.spaceDir), runDir);
  const manifest = JSON.parse(fs.readFileSync(path.join(extDir, 'package.json'), 'utf8')) as { extensionKind?: string[]; main: string };
  assert.equal(manifest.extensionKind, undefined);
  assert.equal(manifest.main, './extension.cjs');
  const wsl = prepare({ out, remoteWsl: 'Ubuntu' }, here, '2026-12-05T10-00-00-001Z');
  assert.deepEqual((JSON.parse(fs.readFileSync(path.join(wsl.extDir, 'package.json'), 'utf8')) as { extensionKind: string[] }).extensionKind, ['ui']);
  assert.equal(wsl.config.label, 'wsl-ui');
  const written = JSON.parse(fs.readFileSync(path.join(extDir, 'config.json'), 'utf8')) as Record<string, unknown>;
  assert.deepEqual(Object.keys(written).filter((key) => !['label', 'nodeProgram', 'outBase', 'runDir', 'spaceDir', 'sshProgram', 'target'].includes(key)), [], 'the config holds only these names: no secret, no key and no creds program (a name with no value is left out of JSON)');
});

test('the label and the ssh program follow the options, and a bare ssh is never chosen', () => {
  assert.equal(labelOf({ label: 'x' }), 'x');
  assert.equal(labelOf({ remoteWsl: 'Ubuntu' }), 'wsl-ui');
  assert.equal(sshProgramOf({ ssh: SSH_EXE }, () => false), SSH_EXE);
  assert.notEqual(sshProgramOf({}, () => true), 'ssh');
});

test('an editor that cannot be started stops the command at once, with the message and a non-zero exit (it did wait 30 minutes)', () => {
  const out = ownedDir(scope, 'measure-start');
  const missing = path.join(out, 'no-such-editor');
  const started = Date.now();
  // The wait is 30 minutes, so a command that does not stop is cut off here and the test fails on the missing status.
  const result = spawnSync(process.execPath, [path.join(__dirname, '..', '..', 'scripts', 'session-terminal-measure', 'start.cjs'), '--code', missing, '--out', out], { encoding: 'utf8', timeout: 20_000, windowsHide: true });

  assert.equal(result.error, undefined, `the command did not stop by itself: ${result.error?.message ?? ''}`);
  assert.equal(result.status, 1, `exit status ${String(result.status)}, stderr: ${result.stderr}`);
  assert.match(result.stderr, /Could not start the editor/u);
  assert.ok(result.stderr.includes('ENOENT'), result.stderr);
  assert.ok(!result.stdout.includes('Finished.') && !result.stdout.includes('not finished'), result.stdout);
  assert.ok(Date.now() - started < 15_000, 'it stopped at once');
});

// ---- the driver against a fake editor and a virtual clock --------------------------------------------------------------------

/** Virtual time: a timer fires only when the test says so, so a run that waits 20 s takes no time. */
class VirtualClock {
  private time = 0;
  private timers: { at: number; fire: () => void }[] = [];
  now = (): number => this.time;
  sleep = (ms: number): Promise<void> => new Promise((resolve) => { this.timers.push({ at: this.time + ms, fire: resolve }); });
  after(ms: number, fire: () => void): void { this.timers.push({ at: this.time + ms, fire }); }
  /** Fires the earliest timer; false when there is none. */
  step(): boolean {
    this.timers.sort((a, b) => a.at - b.at);
    const next = this.timers.shift();
    if (next === undefined) { return false; }
    this.time = Math.max(this.time, next.at);
    next.fire();
    return true;
  }
}

const settle = (): Promise<void> => new Promise((resolve) => { setImmediate(resolve); });

async function drive<T>(run: Promise<T>, clock: VirtualClock): Promise<T> {
  let done = false;
  void run.finally(() => { done = true; });
  while (!done) {
    await settle();
    if (!done && !clock.step()) { await settle(); }
  }
  return run;
}

/** What a fake terminal does: ends after `endAfterMs` with a code, and closes the tab or leaves it. Missing: it never ends. */
interface Behaviour { readonly endAfterMs?: number; readonly code?: number; readonly closes?: boolean; readonly throws?: string }

class FakeEditor {
  readonly created: { name: string; shellPath?: string; shellArgs?: string[] }[] = [];
  readonly disposed: string[] = [];
  private readonly closeListeners: ((terminal: FakeableTerminal) => void)[] = [];
  /** Whether the collection already held CREDS_WINDOW when a terminal of this name was made (the last time it was made). */
  readonly collectionAtCreate = new Map<string, boolean>();
  readonly collection = { values: new Map<string, string>(), description: undefined as string | undefined, replace: (name: string, value: string): void => { this.collection.values.set(name, value); }, delete: (name: string): void => { this.collection.values.delete(name); } };

  constructor(private readonly clock: VirtualClock, private readonly behave: (name: string) => Behaviour, private readonly integration: 'marker' | 'wrong' | 'none', private readonly pid: number, readonly remoteName: string | undefined) {}

  readonly vscode: MeasureVscode = {
    version: '1.99.0',
    env: { remoteName: undefined },
    window: {
      createTerminal: (options) => this.createTerminal(options),
      onDidCloseTerminal: (listener) => { this.closeListeners.push(listener); return { dispose: () => undefined }; },
    },
  };

  private createTerminal(options: { name: string; shellPath?: string; shellArgs?: string[] }): FakeableTerminal {
    this.created.push(options);
    this.collectionAtCreate.set(options.name, this.collection.values.has('CREDS_WINDOW'));
    const behaviour = this.behave(options.name);
    if (behaviour.throws !== undefined) { throw new Error(behaviour.throws); }
    const terminal = { exitStatus: undefined as { code: number | undefined; reason: number | undefined } | undefined, show: () => undefined, dispose: () => { this.disposed.push(options.name); }, shellIntegration: this.shellIntegration(options.name) };
    if (behaviour.endAfterMs !== undefined) {
      this.clock.after(behaviour.endAfterMs, () => {
        terminal.exitStatus = { code: behaviour.code, reason: 2 };
        if (behaviour.closes === true) { this.closeListeners.forEach((listener) => listener(terminal)); }
      });
    }
    return terminal;
  }

  private shellIntegration(name: string): FakeableTerminal['shellIntegration'] {
    if (name !== 'creds-measure new' || this.integration === 'none') { return undefined; }
    const text = this.integration === 'marker' ? `[${this.pid}:CREDS_WINDOW]\r\nSECRET-LOOKING-OUTPUT\r\n` : '[1:CREDS_WINDOW]\r\n';
    return { executeCommand: () => ({ read: async function* () { yield text; } }) };
  }
}

interface World { readonly editor: FakeEditor; readonly clock: VirtualClock; readonly asked: string[]; readonly saved: { count: number }; readonly deps: MeasureDeps }

function world(options: { behave?: (name: string) => Behaviour; integration?: 'marker' | 'wrong' | 'none'; remote?: string; answers?: Record<string, string>; target?: string; argsFile?: string } = {}): World {
  const clock = new VirtualClock();
  const pid = 4242;
  const editor = new FakeEditor(clock, options.behave ?? (() => ({ endAfterMs: 700, code: 255, closes: true })), options.integration ?? 'marker', pid, options.remote);
  (editor.vscode.env as { remoteName: string | undefined }).remoteName = options.remote;
  const asked: string[] = [];
  const saved = { count: 0 };
  const deps: MeasureDeps = {
    vscode: editor.vscode,
    ui: {
      tell: () => undefined,
      choose: async (question) => { asked.push(question); return Object.entries(options.answers ?? {}).find(([key]) => question.includes(key))?.[1] ?? SEEN_OPTIONS[0]; },
    },
    config: { label: 'windows', sshProgram: SSH_EXE, nodeProgram: NODE_EXE, spaceDir: SPACE_DIR, target: options.target, outBase: 'x' },
    collection: editor.collection,
    pid,
    extensionKind: 1,
    save: async () => { saved.count += 1; },
    readFile: () => options.argsFile ?? JSON.stringify(ARG_SAMPLES.map(([, value]) => value)),
    removeFile: () => undefined,
    clock,
  };
  return { editor, clock, asked, saved, deps };
}

test('D1 a terminal that ends with 255 and closes is recorded with its code, reason and time, the person is asked once for the 255 case, and the draft is saved after every case', async () => {
  const w = world();
  const results = await drive(runMeasure(w.deps), w.clock);
  const first = results.cases[0];

  assert.deepEqual([first.id, first.closed, first.code, first.reason, first.ms], ['m2-255', true, 255, 'Process', 700]);
  assert.equal(first.seen, SEEN_OPTIONS[0]);
  assert.equal(w.asked.filter((question) => question.includes('m2-255')).length, 1);
  assert.equal(w.asked.filter((question) => question.startsWith('Case ')).length, 1, 'only the 255 row asks what the person saw');
  assert.ok(w.saved.count >= results.cases.length + 1);
  assert.ok(results.finishedAt !== undefined);
  assert.deepEqual(w.editor.created.slice(0, 1), [{ name: 'creds-measure m2-255', shellPath: SSH_EXE, shellArgs: ['-o', 'BatchMode=yes', '-o', 'ConnectTimeout=5', UNRESOLVABLE_HOST] }]);
  assert.match(String(results.host['VS Code version']), /1\.99/);
  assert.equal(results.host['remote name (env.remoteName)'], '(none: a local window)');
});

test('D2 a tab that stays after its process ended is recorded as not closed, with the exit status it kept, and the driver closes it', async () => {
  const w = world({ behave: (name) => (name === 'creds-measure m2-255' ? { endAfterMs: 500, code: 255, closes: false } : { endAfterMs: 100, code: 0, closes: true }) });
  const results = await drive(runMeasure(w.deps), w.clock);
  const first = results.cases[0];

  assert.equal(first.closed, false);
  assert.deepEqual(first.exitStatusSeen, { code: 255, reason: 'Process' });
  assert.deepEqual(w.editor.disposed, ['creds-measure m2-255']);
});

test('D3 a terminal that never ends is recorded as not closed with no exit status, and a createTerminal that throws is recorded with its message', async () => {
  const w = world({ behave: (name) => (name === 'creds-measure m2-255' ? {} : name === 'creds-measure m3-ssh-F' ? { throws: 'The terminal process failed to launch' } : { endAfterMs: 50, code: 0, closes: true }) });
  const results = await drive(runMeasure(w.deps), w.clock);

  assert.deepEqual([results.cases[0].closed, results.cases[0].exitStatusSeen], [false, undefined]);
  assert.equal(byId(results.cases, 'm3-ssh-F').createError, 'The terminal process failed to launch');
});

test('D4 the arguments the script wrote are compared with the words that were sent, and the labels of the ones that differ are kept', async () => {
  const mangled = JSON.stringify(ARG_SAMPLES.map(([label, value]) => (label === 'double quote' ? 'say \\"hi\\"' : value)));
  const w = world({ argsFile: mangled, behave: () => ({ endAfterMs: 50, code: 0, closes: true }) });
  const results = await drive(runMeasure(w.deps), w.clock);

  assert.deepEqual(byId(results.cases, 'm3-node-args').argCheck, ['double quote']);
  const clean = world({ behave: () => ({ endAfterMs: 50, code: 0, closes: true }) });
  assert.deepEqual(byId((await drive(runMeasure(clean.deps), clean.clock)).cases, 'm3-node-args').argCheck, []);
  const missing = world({ behave: () => ({ endAfterMs: 50, code: 1, closes: true }) });
  missing.deps.readFile = () => { throw new Error('ENOENT'); };
  assert.match(String(byId((await drive(runMeasure(missing.deps), missing.clock)).cases, 'm3-node-args').argCheck?.[0]), /no result file/);
});

test('D5 the variable is set after the old terminal, a new terminal reads it back, and only YES is kept, never the output', async () => {
  const w = world({ answers: { 'creds-measure old': 'Yes' } });
  const results = await drive(runMeasure(w.deps), w.clock);

  assert.equal(w.editor.collection.values.get('CREDS_WINDOW'), '4242');
  const names = w.editor.created.map((one) => one.name);
  assert.ok(names.indexOf('creds-measure old') < names.indexOf('creds-measure new'), 'the old terminal exists before the variable');
  assert.equal(results.m5['a new terminal sees CREDS_WINDOW equal to the window number'], 'yes (read through shell integration)');
  assert.equal(results.m5['the terminal opened BEFORE the variable shows a mark that its environment changed'], 'Yes');
  const text = JSON.stringify(results);
  assert.ok(!text.includes('SECRET-LOOKING-OUTPUT') && !text.includes('CREDS_WINDOW]'), 'the text that was read back is not kept');
});

test('D6 another value read back is NO, and with no shell integration the person is asked and the draft says it was not read back', async () => {
  const wrong = world({ integration: 'wrong' });
  assert.match(String((await drive(runMeasure(wrong.deps), wrong.clock)).m5['a new terminal sees CREDS_WINDOW equal to the window number']), /^NO/);
  const none = world({ integration: 'none', answers: { 'type: echo': 'Yes' } });
  const results = await drive(runMeasure(none.deps), none.clock);

  assert.match(String(results.m5['a new terminal sees CREDS_WINDOW equal to the window number']), /not read back/);
  assert.equal(results.m5['a new terminal sees CREDS_WINDOW (the person looked)'], 'Yes');
  assert.ok(none.asked.some((question) => question.includes('4242')), 'the question names the number to look for');
});

test('D7 in a WSL window only the M4 rows and M5 run, with the bare word and the /mnt/c client as shellPath', async () => {
  const w = world({ remote: 'wsl', behave: () => ({ endAfterMs: 100, code: 0, closes: true }) });
  const results = await drive(runMeasure(w.deps), w.clock);

  assert.deepEqual(results.cases.map((one) => one.id), ['m4-bare-version', 'm4-bare-255', 'm4-exe-version', 'm4-exe-255', 'm4-exit0', 'm4-exit1']);
  assert.deepEqual(w.editor.created.filter((one) => one.shellPath !== undefined).map((one) => one.shellPath), ['ssh', 'ssh', WSL_WINDOWS_SSH, WSL_WINDOWS_SSH]);
  assert.equal(results.host['remote name (env.remoteName)'], 'wsl');
  assert.ok(byId(results.cases, 'm4-exit0').skip !== undefined);
});

test('D8 with a target the host rows open ssh with exit 0 and exit 1 as ONE word', async () => {
  const w = world({ target: 'my-box', behave: (name) => ({ endAfterMs: 100, code: name.endsWith('exit1') ? 1 : 0, closes: true }) });
  const results = await drive(runMeasure(w.deps), w.clock);

  assert.deepEqual(w.editor.created.find((one) => one.name === 'creds-measure m2-exit1')?.shellArgs?.slice(-2), ['my-box', 'exit 1']);
  assert.equal(byId(results.cases, 'm2-exit1').code, 1);
  assert.equal(byId(results.cases, 'm2-exit0').code, 0);
  assert.equal(render(results, {}).includes('needs a host'), false, 'no row waits for a host');
});

test('D9 the second command adds the answer about the restored terminals to the draft and saves it', async () => {
  const results = newResults('windows', 'now');
  let saved = 0;
  await recordRestored({ ui: { tell: () => undefined, choose: async () => 'They came back with a mark that the environment changed' }, save: async () => { saved += 1; } }, results);

  assert.equal(results.m5['restored terminals after Reload Window'], 'They came back with a mark that the environment changed');
  assert.equal(saved, 1);
  await recordRestored({ ui: { tell: () => undefined, choose: async () => undefined }, save: async () => undefined }, results);
  assert.equal(results.m5['restored terminals after Reload Window'], 'no answer');
});

test('D10 a terminal that could not be made leaves no result of an earlier run to be read: the check says the script did not run', async () => {
  let removed = false;
  const w = world({ behave: (name) => (name === 'creds-measure m3-node-args' ? { throws: 'The terminal process failed to launch' } : { endAfterMs: 50, code: 0, closes: true }) });
  w.deps.removeFile = () => { removed = true; };
  w.deps.readFile = () => {
    if (removed) { throw new Error('ENOENT'); }
    return JSON.stringify(ARG_SAMPLES.map(([, value]) => value));
  };

  const results = await drive(runMeasure(w.deps), w.clock);

  const row = byId(results.cases, 'm3-node-args');
  assert.equal(row.createError, 'The terminal process failed to launch');
  assert.match(String(row.argCheck?.[0]), /did not run/, `the args-result.json of an earlier run was read: ${JSON.stringify(row.argCheck)}`);
});

test('D11 a second run in the same extension host starts from a collection without CREDS_WINDOW, so the old terminal really precedes the variable', async () => {
  const w = world();
  await drive(runMeasure(w.deps), w.clock);
  assert.equal(w.editor.collection.values.get('CREDS_WINDOW'), '4242', 'the fixture: the first run left the variable in the collection');

  await drive(runMeasure({ ...w.deps, results: undefined }), w.clock);

  assert.equal(w.editor.collectionAtCreate.get('creds-measure old'), false, 'the second run\'s old terminal was made with the first run\'s variable already set');
  assert.equal(w.editor.collection.values.get('CREDS_WINDOW'), '4242', 'and the variable is set again for the new terminal');
});

test('D12 the question about the restored terminals waits for a finished run: an unfinished draft or a running measure is refused', () => {
  const done = { ...newResults('windows', 'now'), finishedAt: 'later' };

  assert.equal(restoredRefusal(done, false), undefined);
  assert.match(String(restoredRefusal(done, true)), /running/);
  assert.match(String(restoredRefusal(newResults('windows', 'now'), false)), /not finished/);
});

test('D12b an unfinished draft with no measure running is a run that a reload ended: it says to start a new run with start.cjs, and never to wait or reload again', () => {
  const stopped = newResults('windows', 'now');

  const why = String(restoredRefusal(stopped, false));

  assert.match(why, /not finished/);
  assert.match(why, /no measure is running/);
  assert.match(why, /start\.cjs/);
  assert.match(why, /its own folder/);
  assert.ok(!/wait|let the run end|reload the window/iu.test(why), `the advice that cannot help is gone: ${why}`);
});

test('D12c the lock of a running measure is kept: running wins over an unfinished draft, and the sentence does not send anyone to start.cjs', () => {
  const why = String(restoredRefusal(newResults('windows', 'now'), true));

  assert.match(why, /A measure is running now/);
  assert.ok(!why.includes('start.cjs'), why);
});

test('R1 redact finds the home folder and the user name whatever the letter case: Windows paths are not case sensitive', () => {
  const who = { home: 'C:\\Users\\Bob', user: 'Bob', hostname: 'DESKTOP-ABC' };

  assert.equal(redact('--ssh C:\\USERS\\BOB\\tools\\ssh.exe', who), '--ssh ~\\tools\\ssh.exe');
  assert.equal(redact('c:/users/bOb/x and Desktop-Abc and BOB', who), '~/x and <host> and <user>');
});

test('R2 the saved JSON keeps its keys whatever the user or the host is called: only the values are redacted', () => {
  const results = newResults('windows', 'now');
  results.host['note'] = 'run by host on cases';

  const parsed = JSON.parse(draftJson(results, { user: 'host', hostname: 'cases' })) as { host?: Record<string, string>; cases?: unknown[] };

  assert.ok(typeof parsed.host === 'object' && Array.isArray(parsed.cases), 'a key of the draft was rewritten, so the restored command cannot read it');
  assert.equal(parsed.host?.note, 'run by <user> on <host>', 'the values are still redacted');
});

test('M6 on a POSIX machine the folder with a space is joined with a slash, whatever path.win32 thinks of a rooted POSIX path', () => {
  const cases = buildCases(windowsContext({ platform: 'linux', sshProgram: '/usr/bin/ssh', nodeProgram: '/usr/bin/node', spaceDir: '/tmp/measure/space dir' }));

  assert.equal(byId(cases, 'm3-node-args').shellArgs?.[0], '/tmp/measure/space dir/args-check.cjs');
  assert.deepEqual(byId(cases, 'm3-ssh-F').shellArgs?.slice(0, 2), ['-F', '/tmp/measure/space dir/ssh config']);
});
