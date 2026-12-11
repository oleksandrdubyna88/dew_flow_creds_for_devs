import assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { SshArgvOptions, SshCommandOptions, buildSshArgv, buildSshCommand, whyNoLine, withAcceptNew } from '../sshCommand';
import { NO_SSH_TO_SPAWN, builtInOpenSsh } from '../sshProgram';
import { EntityMetadata } from '../types';
import { parseSessionRequest, sessionRemoteCommand } from '../sshSessionCommand';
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

test('A2 the composer adds no quote character: a value that holds quotes and dollars reaches ssh as it is', () => {
  const posix = buildSshArgv(entity({ sshKeyPath: HOSTILE_POSIX_KEY, user: 'CORP\\alice' }), 'linux', {
    program: 'ssh',
    knownHostsFile: '/kh/k h',
    jump: 'j@b:2200,k@c',
    remote: { command: "tmux new-session -A -s it's", tty: true },
  });
  assert.deepEqual(argvWords(posix), [
    'ssh', '-t', '-i', HOSTILE_POSIX_KEY, '-J', 'j@b:2200,k@c', '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=/kh/k h',
    '--', 'CORP\\alice@example.com', "tmux new-session -A -s it's",
  ]);
  const win = buildSshArgv(entity({ sshKeyPath: HOSTILE_WIN_KEY, user: 'a$HOME' }), 'win32', {
    ...seams,
    program: 'C:/Windows/System32/OpenSSH/ssh.exe',
    knownHostsFile: 'C:\\k h\\a$b\\known_hosts',
    remote: { command: 'echo $env:USERNAME', tty: true },
  });
  assert.deepEqual(argvWords(win), [
    'C:/Windows/System32/OpenSSH/ssh.exe', '-t', '-i', HOSTILE_WIN_KEY, '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=C:\\k h\\a$b\\known_hosts',
    '--', 'a$HOME@example.com', 'echo $env:USERNAME',
  ]);
});

test('A3 the order is program, accept-new, -t, key, port, options, host key, then -- destination command', () => {
  const argv = buildSshArgv(entity({ sshKeyPath: '/k', port: 2222, agentForward: true }), 'linux', {
    program: 'ssh',
    acceptNew: true,
    jump: 'j@b',
    knownHostsFile: '/kh',
    remote: { command: 'echo hi', tty: true },
  });
  assert.deepEqual(argvWords(argv), [
    'ssh', '-o', 'StrictHostKeyChecking=accept-new', '-t', '-i', '/k', '-p', '2222', '-J', 'j@b', '-A',
    '-o', 'StrictHostKeyChecking=yes', '-o', 'UserKnownHostsFile=/kh', '--', 'deploy@example.com', 'echo hi',
  ]);
  const plain = buildSshArgv(entity(), 'linux', { program: 'ssh' });
  assert.deepEqual(argvWords(plain), ['ssh', 'deploy@example.com'], 'no remote command: no `--`, as the line has none');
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

test('A6 on win32 with no ssh client at all the answer is a refusal with the sentence of the program module', () => {
  const argv = buildSshArgv(entity(), 'win32', { ...seams, exists: nothingExists });
  assert.deepEqual(argv, { ok: false, reason: NO_SSH_TO_SPAWN });
});

test('A7 on win32 a program that is neither absolute nor a bare word is a refusal, and is never searched for', () => {
  const asked: string[] = [];
  for (const program of ['.\\ssh.exe', 'tools\\ssh.exe', '..\\ssh.exe', '\\ssh.exe', 'C:ssh.exe', './ssh', 'sub/ssh.exe']) {
    const argv = buildSshArgv(entity(), 'win32', { ...seams, program, exists: (candidate) => { asked.push(candidate); return true; } });
    assert.equal(argv.ok, false, program);
  }
  assert.deepEqual(asked, [], 'a relative path names a file of the current folder: nothing is asked and nothing is run');
});

test('A8 off win32 the program is kept as named, a bare word included, and nothing is searched', () => {
  const asked: string[] = [];
  const exists = (candidate: string): boolean => { asked.push(candidate); return true; };
  for (const platform of ['linux', 'darwin'] as const) {
    assert.equal(argvWords(buildSshArgv(entity(), platform, { program: 'ssh', exists }))[0], 'ssh');
    assert.equal(argvWords(buildSshArgv(entity(), platform, { exists }))[0], 'ssh');
    assert.equal(argvWords(buildSshArgv(entity(), platform, { program: '/mnt/c/Windows/System32/OpenSSH/ssh.exe', exists }))[0], '/mnt/c/Windows/System32/OpenSSH/ssh.exe');
  }
  assert.deepEqual(asked, []);
});

test('A9 the argv is a fresh array of strings: nothing of the entry is shared with the answer', () => {
  const forwards = [{ kind: 'local', bindPort: 5432, host: 'db', hostPort: 5432 }] as const;
  const one = entity({ portForwards: [...forwards] });
  const first = buildSshArgv(one, 'linux', { program: 'ssh' });
  const second = buildSshArgv(one, 'linux', { program: 'ssh' });
  assert.deepEqual(first, second);
  assert.ok(first.ok && first.args.every((word) => typeof word === 'string' && word.length > 0));
  assert.notEqual(first.ok && first.args, second.ok && second.args);
});

test('A10 the line reader of the test reads back what the composer writes, so the equality above means something', () => {
  assert.deepEqual(lineWords(`ssh -i "/a\\"b\\$c" -o 'x'"'"'y' d@h`, 'posix'), ['ssh', '-i', '/a"b$c', '-o', "x'y", 'd@h']);
  assert.deepEqual(lineWords(`ssh -i "C:\\k d\\e" -o 'UserKnownHostsFile=C:\\a$b\\k' 'it''s' `, 'powershell'), ['ssh', '-i', 'C:\\k d\\e', '-o', 'UserKnownHostsFile=C:\\a$b\\k', "it's"]);
  assert.deepEqual(lineWords(`-o UserKnownHostsFile="/kh/k h"`, 'posix'), ['-o', 'UserKnownHostsFile=/kh/k h']);
  assert.throws(() => lineWords('ssh "unterminated', 'posix'));
  assert.throws(() => lineWords("ssh 'unterminated", 'powershell'));
  assert.throws(() => lineWords('ssh a\\b', 'posix'), 'a bare backslash is never written by the composer');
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

test('F1 off Windows, with a client that is not an .exe and not under /mnt, a double quote is still one word of the argv: the POSIX argv has no command line', () => {
  for (const program of [undefined, 'ssh', '/usr/bin/ssh']) {
    const argv = buildSshArgv(entity({ sshKeyPath: PROXY_KEY }), 'linux', { ...seams, ...(program === undefined ? {} : { program }) });

    assert.equal(argv.ok, true, String(program));
    assert.deepEqual(argv.ok ? argv.args.slice(0, 2) : [], ['-i', PROXY_KEY], 'one word, whole');
  }
});

test('F1 a path with no double quote is accepted for every client, and a typographic quote is not the quote of a command line', () => {
  for (const [label, platform, program] of WINDOWS_CLIENTS) {
    const options = { ...seams, ...(program === undefined ? {} : { program }) };
    assert.equal(buildSshArgv(entity({ sshKeyPath: 'C:\\Users\\me\\my keys\\e1.key' }), platform, options).ok, true, label);
    assert.equal(buildSshArgv(entity({ sshKeyPath: 'C:\\k\\\u201Cq\u201D' }), platform, options).ok, true, label);
  }
});

test('F1 without a double quote anywhere the sentence of no host stays what it was', () => {
  assert.match(whyNoLine(entity({ host: undefined, name: 'prod' }), 'linux', {}), /no host|host/iu);
  assert.doesNotMatch(whyNoLine(entity({ host: undefined, name: 'prod' }), 'linux', {}), /double quote/u);
});

// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) ------------------------------------------------------

test('the remote command of a start request has no double quote, so a Windows client is given it and the argv ends with it as ONE word', () => {
  const command = sessionRemoteCommand({ session: 'work', mode: 'create-or-attach', start: { program: 'claude', resume: '123e4567-e89b-12d3-a456-426614174000', folder: '/srv/my app' } });
  assert.ok(!command.includes('"'), command);

  for (const [platform, program] of [['win32', undefined], ['linux', '/mnt/c/Windows/System32/OpenSSH/ssh.exe'], ['linux', undefined]] as const) {
    const argv = buildSshArgv(entity(), platform, {
      ...(program === undefined ? {} : { program }),
      pathValue: WIN_PATH,
      exists: everythingExists,
      remote: { command, tty: true },
    });
    assert.equal(argv.ok, true, `${platform} ${program}`);
    if (argv.ok) {
      assert.equal(argv.args.at(-1), command, 'the command is the last word, whole');
      assert.ok(argv.args.every((word) => !word.includes('"')), `${platform}: no word of the argv holds a double quote`);
    }
  }
});

test('the hostile folders of the review never reach the argv: the request is refused before a word is made, and a hand-built one throws', () => {
  for (const folder of ['-x', 'a#{pane_id}', "/tmp/a'b", '/tmp/$(id)', '/tmp/a\nb', 'tmp/a', '/tmp/a"b']) {
    assert.equal(parseSessionRequest('work', undefined, { program: 'claude', folder }).ok, false, folder);
    assert.throws(() => sessionRemoteCommand({ session: 'work', mode: 'create-or-attach', start: { program: 'claude', folder } }), /checked/, folder);
  }
});
