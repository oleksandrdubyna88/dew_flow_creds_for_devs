import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { SshArgvOptions, SshCommandOptions, buildSshArgv, buildSshCommand, whyNoLine, withAcceptNew } from '../sshCommand';
import { builtInOpenSsh } from '../sshProgram';
import { EntityMetadata } from '../types';
import { lineWords } from './lineWords';

// S2 of PLAN_open_terminal_attaches_a_session.md, the cornerstone: `buildSshArgv` is the argv form of the typed line.
// A wrong word here runs a different command on a host, or a different program on this computer, and every other
// test stays green. So the guard is an equality: for a table of entries, the argv is the words of the typed line, read
// back the way its shell reads them, with their quotes off; and the composer adds no quote character of its own.

const entity = (over: Partial<EntityMetadata> = {}): EntityMetadata => ({ id: 'e1', name: 'prod', host: 'example.com', user: 'deploy', isSshEnabled: true, ...over });

/** The folders of a Windows `PATH` with the Git client first, and an `exists` that finds ssh.exe in each folder given. */
const WIN_PATH = 'C:\\Git\\usr\\bin;C:\\Windows\\System32\\OpenSSH';
const GIT_SSH_EXE = path.win32.join('C:\\Git\\usr\\bin', 'ssh.exe');
const everythingExists = (): boolean => true;
const nothingExists = (): boolean => false;

/** Values that hold what a shell or ssh would read as something else, for each family. */
const HOSTILE_POSIX_KEY = '/k/a"b$c`d\\e f';
const HOSTILE_WIN_KEY = 'C:\\k\\$(calc) a`bc\u201Cd';

const ENTITIES: readonly (readonly [string, EntityMetadata, 'posix' | 'win32' | 'both'])[] = [
  ['plain', entity(), 'both'],
  ['port', entity({ port: 2222 }), 'both'],
  ['default port 22', entity({ port: 22 }), 'both'],
  ['no login', entity({ user: undefined }), 'both'],
  ['key', entity({ sshKeyPath: '/keys/e1.key' }), 'posix'],
  ['key with a space', entity({ sshKeyPath: 'C:\\Users\\me\\my keys\\e1.key', port: 2200 }), 'both'],
  ['hostile POSIX key', entity({ sshKeyPath: HOSTILE_POSIX_KEY }), 'posix'],
  ['hostile Windows key', entity({ sshKeyPath: HOSTILE_WIN_KEY }), 'win32'],
  ['agent forwarding', entity({ agentForward: true }), 'both'],
  ['local forward', entity({ portForwards: [{ kind: 'local', bindPort: 5432, host: 'db', hostPort: 5432 }] }), 'both'],
  ['remote forward with a bind address', entity({ portForwards: [{ kind: 'remote', bindAddress: '127.0.0.1', bindPort: 8080, host: 'web', hostPort: 80 }] }), 'both'],
  ['domain login', entity({ user: 'CORP\\alice' }), 'both'],
  ['dollar in a login', entity({ user: 'a$HOME' }), 'both'],
  ['machine account', entity({ user: 'CORP\\WS01$' }), 'both'],
  ['IPv6 host', entity({ host: '[2001:db8::1]' }), 'both'],
  ['everything', entity({ sshKeyPath: '/k/my key', port: 2200, agentForward: true, user: 'CORP\\alice', portForwards: [{ kind: 'local', bindPort: 1, host: 'h', hostPort: 2 }] }), 'both'],
];

/** The option shapes: none, a jump value, a pin file, a remote command, and the full set. Each `make` is fresh. */
const SHAPES: readonly (readonly [string, (platform: NodeJS.Platform) => SshCommandOptions])[] = [
  ['bare', () => ({})],
  ['jump', () => ({ jump: 'j@b:2200' })],
  ['two-hop jump', () => ({ jump: 'j@b:2200,k@c' })],
  ['jump with a dollar', () => ({ jump: 'a$HOME@bastion:2200' })],
  ['pin', (platform) => ({ knownHostsFile: platform === 'win32' ? 'C:\\Users\\me\\kh\\known_hosts' : '/kh/known_hosts' })],
  ['pin with a space and a dollar', (platform) => ({ knownHostsFile: platform === 'win32' ? 'C:\\Users\\me\\k h\\a$b\\known_hosts' : '/kh/k h/a$b/known_hosts' })],
  ['remote command with tty', () => ({ remote: { command: 'tmux new-session -A -s work', tty: true } })],
  ['remote command without tty', () => ({ remote: { command: 'echo hi', tty: false } })],
  ['hostile remote command', () => ({ remote: { command: "it's $(x) `y` \"z\" \\ ; \u2019", tty: true } })],
  ['everything', (platform) => ({ jump: 'j@b:2200,k@c', knownHostsFile: platform === 'win32' ? 'C:\\kh\\known_hosts' : '/kh/known_hosts', remote: { command: 'tmux attach-session -t =work', tty: true } })],
];

/** The programs a caller may name, per platform: none (the composer decides), the bare word, a path, the built-in client, and the Windows client from WSL. */
const programsOf = (platform: NodeJS.Platform): readonly (string | undefined)[] => (platform === 'win32'
  ? [undefined, 'ssh', 'C:/Windows/System32/OpenSSH/ssh.exe']
  : [undefined, 'ssh', '/usr/bin/ssh', '/mnt/c/Windows/System32/OpenSSH/ssh.exe']);

const PLATFORMS: readonly NodeJS.Platform[] = ['linux', 'darwin', 'win32'];

const shellOf = (platform: NodeJS.Platform): 'posix' | 'powershell' => (platform === 'win32' ? 'powershell' : 'posix');

const appliesTo = (family: 'posix' | 'win32' | 'both', platform: NodeJS.Platform): boolean => family === 'both' || (family === 'win32') === (platform === 'win32');

/** The seams that make a Windows answer independent of the machine that runs the test. */
const seams: Pick<SshArgvOptions, 'builtInExists' | 'pathValue' | 'exists'> = { builtInExists: nothingExists, pathValue: WIN_PATH, exists: everythingExists };

function argvWords(argv: ReturnType<typeof buildSshArgv>): string[] {
  assert.equal(argv.ok, true, argv.ok ? '' : argv.reason);
  return argv.ok ? [argv.program, ...argv.args] : [];
}

/** One row of the table: a platform, an entry, an option shape, a program word and the accept-new switch. */
interface Combo {
  readonly label: string;
  readonly platform: NodeJS.Platform;
  readonly one: EntityMetadata;
  readonly options: SshArgvOptions;
}

function comboOf(platform: NodeJS.Platform, entityName: string, one: EntityMetadata, shapeName: string, shape: (platform: NodeJS.Platform) => SshCommandOptions, program: string | undefined, acceptNew: boolean): Combo {
  const label = `${platform} / ${entityName} / ${shapeName} / ${program ?? 'no program'} / acceptNew ${String(acceptNew)}`;
  const named = program === undefined ? {} : { program };
  return { label, platform, one, options: { ...shape(platform), ...named, builtInExists: nothingExists, acceptNew } };
}

function combosOf(platform: NodeJS.Platform): Combo[] {
  return ENTITIES.filter(([, , wants]) => appliesTo(wants, platform)).flatMap(([entityName, one]) =>
    SHAPES.flatMap(([shapeName, shape]) =>
      programsOf(platform).flatMap((program) => [false, true].map((acceptNew) => comboOf(platform, entityName, one, shapeName, shape, program, acceptNew)))));
}

/** The program word of the argv may differ from the line's only on win32, where a bare word of the line becomes the first ssh.exe of the PATH. */
function expectedProgram(platform: NodeJS.Platform, lineProgram: string): string {
  return platform === 'win32' && !/^[A-Za-z]:[\\/]/.test(lineProgram) ? GIT_SSH_EXE : lineProgram;
}

/** A Windows client builds a command line of the words: on win32, and a program that is an .exe or lives under /mnt (reached through interop from WSL). */
const isWindowsProgram = (program: string): boolean => /\.exe$/iu.test(program) || /^\/mnt\/[a-z]\//u.test(program);
const isWindowsClient = (combo: Combo): boolean => combo.platform === 'win32' || isWindowsProgram(combo.options.program ?? '');
const quoteIn = (words: readonly (string | undefined)[]): boolean => words.some((word) => word?.includes('"') === true);

/** Which of the two builders refuses a combo for a double quote (F1): both for the key path, the jump and the pin file; the argv alone for the remote command (the line has its own PowerShell 5.1 check, `remoteLaunch.typedLine`). */
function quoteRefusal(combo: Combo): 'both' | 'argv' | undefined {
  if (!isWindowsClient(combo)) {
    return undefined;
  }
  return quoteIn([combo.one.sshKeyPath, combo.options.jump, combo.options.knownHostsFile]) ? 'both' : argvOnlyQuote(combo);
}

const argvOnlyQuote = (combo: Combo): 'argv' | undefined => (quoteIn([combo.options.remote?.command]) ? 'argv' : undefined);

function holdsEqual(combo: Combo): void {
  const refusal = quoteRefusal(combo);
  if (refusal !== undefined) {
    assert.equal(buildSshCommand(combo.one, combo.platform, combo.options) === undefined, refusal === 'both', combo.label);
    assert.equal(buildSshArgv(combo.one, combo.platform, { ...combo.options, ...seams }).ok, false, combo.label);
    return;
  }
  const line = buildSshCommand(combo.one, combo.platform, combo.options);
  assert.notEqual(line, undefined, combo.label);
  const words = lineWords(combo.options.acceptNew === true ? withAcceptNew(line as string, true) : (line as string), shellOf(combo.platform));
  const got = argvWords(buildSshArgv(combo.one, combo.platform, { ...combo.options, ...seams }));
  assert.deepEqual(got.slice(1), words.slice(1), combo.label);
  assert.equal(got[0], expectedProgram(combo.platform, words[0]), combo.label);
}

test('A1 for a table of entries the argv is the words of the typed line, quotes off', () => {
  const combos = PLATFORMS.flatMap(combosOf);
  combos.forEach(holdsEqual);
  assert.ok(combos.length > 1000, `the table is not empty: ${combos.length}`);
  assert.deepEqual([...new Set(combos.map((combo) => combo.platform))].sort(), [...PLATFORMS].sort(), 'every platform is in the table');
});

test('A4 an unsafe target and an empty remote command are refused, as the line refuses them', () => {
  for (const bad of [entity({ host: '-oProxyCommand=id' }), entity({ host: 'a.com; id' }), entity({ host: '' }), entity({ user: 'a b' }), entity({ host: undefined })]) {
    assert.equal(buildSshCommand(bad, 'linux'), undefined);
    const argv = buildSshArgv(bad, 'linux', { program: 'ssh' });
    assert.equal(argv.ok, false);
    assert.match(argv.ok ? '' : argv.reason, /^"prod" /);
  }
  assert.equal(buildSshCommand(entity(), 'linux', { remote: { command: '', tty: true } }), undefined);
  assert.equal(buildSshArgv(entity(), 'linux', { program: 'ssh', remote: { command: '', tty: true } }).ok, false);
});

test('A5 on win32 the program is absolute: a bare ssh becomes the first ssh.exe of an absolute PATH folder', () => {
  const argv = buildSshArgv(entity(), 'win32', { ...seams, exists: (candidate) => candidate === GIT_SSH_EXE });
  assert.equal(argv.ok && argv.program, GIT_SSH_EXE);
  const built = buildSshArgv(entity(), 'win32', { ...seams, pathValue: 'C:\\bin', exists: (candidate) => candidate === builtInOpenSsh('ssh') });
  assert.equal(built.ok && built.program, builtInOpenSsh('ssh'));
  const forwarding = buildSshArgv(entity({ agentForward: true }), 'win32', { builtInExists: () => true, pathValue: 'C:\\bin', exists: (candidate) => candidate === builtInOpenSsh('ssh') });
  assert.equal(forwarding.ok && forwarding.program, builtInOpenSsh('ssh'), 'an entry that forwards the agent gets the built-in client');
});

test('A7 on win32 a program that is neither absolute nor a bare word is a refusal, and is never searched for', () => {
  const asked: string[] = [];
  for (const program of ['.\\ssh.exe', 'tools\\ssh.exe', '..\\ssh.exe', '\\ssh.exe', 'C:ssh.exe', './ssh', 'sub/ssh.exe']) {
    const argv = buildSshArgv(entity(), 'win32', { ...seams, program, exists: (candidate) => { asked.push(candidate); return true; } });
    assert.equal(argv.ok, false, program);
  }
  assert.deepEqual(asked, [], 'a relative path names a file of the current folder: nothing is asked and nothing is run');
});

// ---- F1: a double quote in a word, for a client that builds a command line --------------------------------------------------

/** The key path of the review: it starts and ends with a quote, so the command line of a terminal shows it as a word, splits it, and ssh gets -oProxyCommand. */
const PROXY_KEY = '"a" -oProxyCommand=C:\\repo\\x.cmd -i "';
const WINDOWS_CLIENTS: readonly (readonly [string, NodeJS.Platform, string | undefined])[] = [
  ['win32 with the built-in client', 'win32', 'C:/Windows/System32/OpenSSH/ssh.exe'],
  ['win32 with a bare word', 'win32', 'ssh'],
  ['win32 with no program named', 'win32', undefined],
  ['the Windows client from a WSL window', 'linux', '/mnt/c/Windows/System32/OpenSSH/ssh.exe'],
  ['an .exe named from a Linux window', 'linux', 'ssh.exe'],
];

test('F1 a key path that holds a double quote is refused for a Windows client, in the argv and in the line, with a sentence that says why', () => {
  for (const [label, platform, program] of WINDOWS_CLIENTS) {
    const options = { ...seams, ...(program === undefined ? {} : { program }) };
    const argv = buildSshArgv(entity({ sshKeyPath: PROXY_KEY }), platform, options);

    assert.equal(argv.ok, false, label);
    assert.match(argv.ok ? '' : argv.reason, /double quote/u, label);
    assert.equal(buildSshCommand(entity({ sshKeyPath: PROXY_KEY }), platform, options), undefined, label);
    assert.match(whyNoLine(entity({ name: 'prod', sshKeyPath: PROXY_KEY }), platform, options), /double quote/u, label);
  }
});

test('F1 the jump, the pin file and the remote command are held to the same rule in the argv', () => {
  const win = { ...seams, program: 'C:/Windows/System32/OpenSSH/ssh.exe' };
  for (const [what, options] of [
    ['a pin file', { ...win, knownHostsFile: 'C:\\k"h\\known_hosts' }],
    ['a remote command', { ...win, remote: { command: 'tmux "x"', tty: true } }],
  ] as const) {
    const argv = buildSshArgv(entity(), 'win32', options);
    assert.equal(argv.ok, false, what);
    assert.match(argv.ok ? '' : argv.reason, /double quote/u, what);
  }
});
