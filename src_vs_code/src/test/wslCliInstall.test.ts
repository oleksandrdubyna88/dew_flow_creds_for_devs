import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { CREDS_CLI, CREDS_MCP, CredsAction } from '../credsInstall';
import {
  CONFIG_HOME_MARKER,
  OTHER_ROUTES_MARKER,
  OVERRIDE_VARIABLE,
  POINTER_DIRECTORY,
  POINTER_FILE,
  POINTER_HELP_MARKER,
  ProbeResult,
  REMOVE_FROM_WSL_CHOICE,
  RecordedCliInstall,
  SET_UP_IN_WSL,
  catArgv,
  cliHelpArgv,
  cliSetupNotice,
  configEnvArgv,
  configHomeFrom,
  isSafePath,
  loginFindsArgv,
  loginRow,
  mkdirArgv,
  mktempArgv,
  mvArgv,
  otherRoutesArgv,
  otherRoutesRow,
  plainFindsArgv,
  plainRow,
  pointerNames,
  pointerPathIn,
  pointerPathsIn,
  readsThePointer,
  rmArgv,
  roundTripArgv,
  roundTripRow,
  teeArgv,
  tempFrom,
  testArgv,
  withDistro,
  windowDistros,
  withoutCleaned,
  wslChoicesFor,
} from '../wslCliInstall';

// E2 of PLAN_creds_cli_reachable_from_every_caller.md (stories: its _E2 document, §6).

const LINUX = '/home/me/.local/bin/creds';
const POINTER = '/home/me/.config/creds/windows-binary';
const IN_WSL = '/mnt/c/Users/me/AppData/Roaming/Code/User/globalStorage/remsoftdev.creds-for-devs/bin/creds.exe';
const exited = (code: number | null, stdout = '', stderr = ''): ProbeResult => ({ kind: 'exited', code, stdout, stderr });

// --- T2: where the pointer goes — E1's rule (WindowsPointer.PointerPath, E1 document T5) ---------------------------

test('the pointer goes below an absolute XDG_CONFIG_HOME, as the Linux creds reads it', () => {
  assert.equal(pointerPathIn('/home/me/xdg', '/home/me'), '/home/me/xdg/creds/windows-binary');
  assert.equal(pointerPathIn('/home/me/xdg/', '/home/me'), '/home/me/xdg/creds/windows-binary', 'a trailing slash is not doubled');
});

test('an empty or RELATIVE XDG_CONFIG_HOME falls back to $HOME/.config, never to the working directory', () => {
  assert.equal(pointerPathIn('', '/home/me'), POINTER);
  assert.equal(pointerPathIn('cfg', '/home/me'), POINTER, 'a relative XDG_CONFIG_HOME is ignored, as the reader ignores it');
});

test('with neither absolute there is no place for the pointer', () => {
  assert.equal(pointerPathIn('', ''), undefined);
  assert.equal(pointerPathIn('cfg', 'home'), undefined);
});

test("a login shell's own XDG_CONFIG_HOME gets the pointer, and $HOME/.config a copy for a caller started without it (PR #465 review)", () => {
  // The reader takes XDG_CONFIG_HOME from ITS environment; an agent that `wsl.exe -e` starts has none, and looks in
  // $HOME/.config. Both places are written, the login shell's first.
  assert.deepEqual(pointerPathsIn('/home/me/xdg', '/home/me'), ['/home/me/xdg/creds/windows-binary', POINTER]);
  assert.deepEqual(pointerPathsIn('/home/me/.config/', '/home/me'), [POINTER], 'the same place once');
  assert.deepEqual(pointerPathsIn('', '/home/me'), [POINTER]);
  assert.deepEqual(pointerPathsIn('/xdg', 'home'), ['/xdg/creds/windows-binary'], 'no absolute HOME, no copy');
  assert.deepEqual(pointerPathsIn('', ''), []);
});

test('the login environment is read after the LAST marker, so a profile greeting is not taken for it', () => {
  const greeted = `Welcome to Ubuntu\n${CONFIG_HOME_MARKER}\0\0/home/me\0`;
  assert.deepEqual(configHomeFrom(greeted), { xdg: '', home: '/home/me' });
  assert.deepEqual(configHomeFrom(`hello${CONFIG_HOME_MARKER}\0/x\0/home/me\0`), { xdg: '/x', home: '/home/me' }, 'a greeting with no newline');
  assert.equal(configHomeFrom('Welcome\n'), undefined, 'no marker, no answer');
  // A value that ends with the marker's text is a value, not the marker (PR #465 review): fields are read by position.
  // A HOME such as /home/<that text> — built here from the constant, so no literal home path is spelled.
  const markerHome = ['', 'home', CONFIG_HOME_MARKER].join('/');
  assert.deepEqual(configHomeFrom(`${CONFIG_HOME_MARKER}\0\0${markerHome}\0`), { xdg: '', home: markerHome });
  assert.deepEqual(configHomeFrom(`${CONFIG_HOME_MARKER}\0/x/${CONFIG_HOME_MARKER}\0/home/me\0`), { xdg: `/x/${CONFIG_HOME_MARKER}`, home: '/home/me' });
  assert.equal(configHomeFrom(`${CONFIG_HOME_MARKER}\0/x`), undefined, 'a cut answer is no answer');
});

// --- the write: argv only, a refused path never quoted ------------------------------------------------------------

const SHELL_WORDS = ['sh', 'bash', '-c', '-lc'];
const WINDOWS_PATH_SHAPES = [/\/mnt\//, /[A-Za-z]:\\/, /AppData/];

test('every write step is an argv with -- before the paths, and no shell', () => {
  for (const argv of [mkdirArgv('Ubuntu', '/home/me/.config/creds'), mktempArgv('Ubuntu', '/home/me/.config/creds'), teeArgv('Ubuntu', `${POINTER}.abc123`), mvArgv('Ubuntu', `${POINTER}.abc123`, POINTER), rmArgv('Ubuntu', POINTER), catArgv('Ubuntu', POINTER)]) {
    assert.deepEqual(argv.slice(0, 5), ['-d', 'Ubuntu', '--cd', '~', '-e']);
    assert.ok(!argv.some((word) => SHELL_WORDS.includes(word)), `no shell in ${argv.join(' ')}`);
    assert.ok(argv.includes('--'), 'paths come after --, so none is read as an option');
  }
  assert.deepEqual(mktempArgv('', '/d').slice(-2), ['--', '/d/windows-binary.XXXXXX']);
  assert.deepEqual(mkdirArgv('', '/d').slice(0, 2), ['--cd', '~'], 'the default distribution gets no -d');
});

test('a path that is relative, or holds a NUL, a line break or a .. segment, is REFUSED rather than quoted', () => {
  for (const bad of ['relative/creds', '/a\nb', '/a\rb', '/a\0b', '/home/me/../root/.config']) {
    assert.equal(isSafePath(bad), false, JSON.stringify(bad));
    assert.deepEqual(rmArgv('Ubuntu', bad), []);
  }
  assert.equal(isSafePath("/home/O'Brien/.config/creds/windows-binary"), true, 'an apostrophe is fine: no shell reads it');
  assert.deepEqual(mvArgv('Ubuntu', '/ok', 'bad'), [], 'one bad path refuses the whole step');
  // `test` reads `--` as an operand (`test -e -- /etc` exits 2, measured), so its argv has none — and needs none.
  assert.deepEqual(testArgv('Ubuntu', '-L', POINTER), ['-d', 'Ubuntu', '--cd', '~', '-e', 'test', '-L', POINTER]);
  assert.deepEqual(testArgv('Ubuntu', '-e', '-n'), [], 'a relative "path" is refused, so nothing reads like an option');
});

test('the temporary file is taken only when mktemp named one in that directory with the pointer prefix', () => {
  assert.equal(tempFrom('/d/windows-binary.Ab12Cd\n', '/d'), '/d/windows-binary.Ab12Cd');
  assert.equal(tempFrom('/tmp/windows-binary.Ab12Cd\n', '/d'), '', 'elsewhere');
  assert.equal(tempFrom('', '/d'), '');
});

test('a pointer names a path by its first line, trimmed, as the reader takes it', () => {
  assert.equal(pointerNames(`${IN_WSL}\n`, IN_WSL), true);
  assert.equal(pointerNames(`${IN_WSL}\r\nlater\n`, IN_WSL), true);
  assert.equal(pointerNames('/mnt/c/other/creds.exe\n', IN_WSL), false);
});

// --- T10: the help marker is the CLI's WindowsPointer.Marker ------------------------------------------------------

test("the help marker is the Linux creds's own WindowsPointer.Marker — read from the C# source, not retyped", () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src_broker_client', 'src', 'WindowsPointer.cs'), 'utf8');
  const constant = (name: string): string => new RegExp(`const string ${name} = "([^"]*)";`).exec(source)?.[1] ?? '<absent>';
  assert.equal(constant('DirectoryName'), POINTER_DIRECTORY);
  assert.equal(constant('FileName'), POINTER_FILE);
  assert.match(source, /const string Marker = DirectoryName \+ "\/" \+ FileName;/);
  assert.equal(POINTER_HELP_MARKER, `${POINTER_DIRECTORY}/${POINTER_FILE}`);
});

test('the Linux half is asked for its help with CREDS_RELAYED_FROM_WSL set, or the Windows half would answer', () => {
  assert.deepEqual(cliHelpArgv('Ubuntu', LINUX), ['-d', 'Ubuntu', '--cd', '~', '-e', 'env', 'CREDS_RELAYED_FROM_WSL=1', LINUX, '--help']);
  assert.deepEqual(cliHelpArgv('Ubuntu', 'creds'), [], 'a bare name would be looked up on PATH');
  assert.deepEqual(cliHelpArgv('Ubuntu', '/a=b/creds'), [], 'env would read it as an assignment');
  assert.equal(readsThePointer('… by the pointer file creds/windows-binary below XDG_CONFIG_HOME …'), true);
  assert.equal(readsThePointer('creds — use a credential …'), false);
});

// --- T5: the probes start creds as a client inside the distribution does (O7) -------------------------------------

test('no probe hands creds an override, an env, a /mnt/ path or the Windows path — and each starts in ~', () => {
  const probes = [loginFindsArgv('Ubuntu'), plainFindsArgv('Ubuntu'), roundTripArgv('Ubuntu'), otherRoutesArgv('Ubuntu')];
  for (const argv of probes) {
    const text = argv.join(' ');
    assert.deepEqual(argv.slice(0, 4), ['-d', 'Ubuntu', '--cd', '~'], text);
    assert.ok(!argv.includes('env'), `no env in ${text}`);
    assert.ok(!WINDOWS_PATH_SHAPES.some((shape) => shape.test(text)), `no Windows path in ${text}`);
  }
  for (const argv of probes.slice(0, 3)) {
    assert.ok(!argv.join(' ').includes(OVERRIDE_VARIABLE), `the reachability probes do not even name ${OVERRIDE_VARIABLE}`);
  }
  // The fourth only READS the override's value, to say whether it could have carried the round trip.
  assert.match(otherRoutesArgv('Ubuntu').join(' '), /"\$\{CREDS_WINDOWS_BINARY-\}"/);
  assert.deepEqual(loginFindsArgv('Ubuntu').slice(4, 6), ['-e', 'bash'], 'a login shell, as a terminal and its clients have');
  assert.equal(loginFindsArgv('Ubuntu')[6], '-lc');
  assert.equal(roundTripArgv('Ubuntu')[6], '-lc');
  assert.deepEqual(plainFindsArgv('Ubuntu').slice(4, 7), ['-e', 'sh', '-c'], 'and a plain one, as wsl.exe -e starts things');
  assert.deepEqual(configEnvArgv('Ubuntu').slice(4, 7), ['-e', 'bash', '-lc'], 'the config home is the login environment one');
});

// --- T6, T6a: the rows ---------------------------------------------------------------------------------------------

test('a login shell finding the installed creds is OK; finding another one is not, and names it', () => {
  assert.equal(loginRow(exited(0, `motd\n${LINUX}\n`), LINUX).ok, true);
  const other = loginRow(exited(0, '/usr/local/bin/creds\n'), LINUX);
  assert.equal(other.ok, false);
  assert.match(other.fix, /\/usr\/local\/bin\/creds comes first on PATH/);
  assert.match(loginRow(exited(1), LINUX).fix, /new login shell/);
  assert.equal(loginRow({ kind: 'timeout' }, LINUX).ok, false);
});

test('the non-login row is reported and gates nothing (the owner, Q1)', () => {
  const row = plainRow(exited(0, '/usr/local/bin/creds\n'), LINUX);
  assert.equal(row.ok, false);
  assert.equal(row.reportOnly, true);
  assert.match(row.fix, /finds \/usr\/local\/bin\/creds: name \/home\/me\/\.local\/bin\/creds in full/);
  assert.equal(plainRow(exited(0, `${LINUX}\n`), LINUX).ok, true);
});

test('an override or a creds.exe on PATH could carry the round trip, so the routes row says which', () => {
  const answer = (override: string, onPath: string): ProbeResult => exited(0, `greeting\n${OTHER_ROUTES_MARKER}\0${override}\0${onPath}\0`);
  assert.equal(otherRoutesRow(answer('', '')).ok, true);
  const set = otherRoutesRow(answer('/mnt/c/x/creds.exe', ''));
  assert.equal(set.ok, false);
  assert.match(set.fix, /CREDS_WINDOWS_BINARY is set in your login environment/);
  assert.ok(!set.fix.includes('/mnt/c/x'), "the override's value is never shown");
  assert.match(otherRoutesRow(answer('', '/usr/local/bin/creds.exe')).fix, /\/usr\/local\/bin\/creds\.exe is on PATH/);
  assert.equal(otherRoutesRow(exited(0, 'no marker')).ok, false, 'no answer is not a clean answer');
});

test('each round-trip ending has its own fix', () => {
  assert.equal(roundTripRow(exited(0), POINTER, IN_WSL).ok, true);
  const missing = roundTripRow(exited(99, '', '[creds-for-devs] this looks like WSL, but the Windows binary could not be started\n'), POINTER, IN_WSL);
  assert.match(missing.fix, /creds\.exe could not be started — the pointer \/home\/me\/\.config\/creds\/windows-binary names \/mnt\/c/);
  assert.match(missing.fix, /It said: \[creds-for-devs\] this looks like WSL/);
  assert.match(roundTripRow(exited(90), POINTER, IN_WSL).fix, /no CredsForDevs window answered/);
  assert.match(roundTripRow(exited(7), POINTER, IN_WSL).fix, /exited 7/);
  assert.match(roundTripRow({ kind: 'timeout' }, POINTER, IN_WSL).fix, /did not answer in 15 s/);
});

test('the notice: information when every gating row is OK, with a failed report-only row as a note', () => {
  const record: RecordedCliInstall = { linuxBinary: LINUX, pointers: [POINTER], windowsBinary: IN_WSL };
  const ok = { label: 'x', ok: true, fix: '' };
  const plain = plainRow(exited(1), LINUX);
  const works = cliSetupNotice('Ubuntu', [ok, plain], record);
  assert.equal(works.level, 'info');
  assert.match(works.text, /^creds works in Ubuntu: a login shell finds \/home\/me\/\.local\/bin\/creds, the pointer/);
  assert.match(works.text, /Note: a program started without a login shell finds it — no:/);

  const broken = cliSetupNotice('Ubuntu', [{ label: 'the window answers', ok: false, fix: 'keep one open' }, plain], record);
  assert.equal(broken.level, 'warning');
  assert.match(broken.text, /1 thing\(s\) to fix:\n• the window answers — keep one open/);
  assert.equal(cliSetupNotice('Ubuntu', [ok], undefined).level, 'warning', 'no record means the pointer was not written');

  const copied = cliSetupNotice('Ubuntu', [ok], { ...record, pointers: ['/home/me/xdg/creds/windows-binary', POINTER] });
  assert.match(copied.text, /the pointer \/home\/me\/xdg\/creds\/windows-binary \(and its copy \/home\/me\/\.config\/creds\/windows-binary for a program started without XDG_CONFIG_HOME\) names/);
});

// --- T11 and the record ---------------------------------------------------------------------------------------------

test('Set Up in WSL… is offered for an installed creds on Windows only', () => {
  const installed: CredsAction = { kind: 'installed', version: '0.7.0' };
  const notYet: CredsAction = { kind: 'install', version: '0.7.0' };
  assert.deepEqual(wslChoicesFor(CREDS_CLI, installed, 'win32', false), [SET_UP_IN_WSL]);
  assert.deepEqual(wslChoicesFor(CREDS_CLI, installed, 'linux', false), []);
  assert.deepEqual(wslChoicesFor(CREDS_MCP, installed, 'win32', true), [], 'the MCP server has its own WSL road');
  assert.deepEqual(wslChoicesFor(CREDS_CLI, notYet, 'win32', false), [], 'nothing installed to point at');
});

test('Remove from WSL… is offered while a distribution is recorded — also after the Windows creds is gone (code gate, findings 7, 9)', () => {
  const installed: CredsAction = { kind: 'installed', version: '0.7.0' };
  const gone: CredsAction = { kind: 'install', version: '0.7.0' };
  assert.deepEqual(wslChoicesFor(CREDS_CLI, installed, 'win32', true), [SET_UP_IN_WSL, REMOVE_FROM_WSL_CHOICE]);
  assert.deepEqual(wslChoicesFor(CREDS_CLI, gone, 'win32', true), [REMOVE_FROM_WSL_CHOICE], 'Keep, a dismissal or a failed step can be retried');
  assert.deepEqual(wslChoicesFor(CREDS_CLI, gone, 'linux', true), []);
});

test("a Remote-WSL window's distribution is pre-ticked in wsl -l's spelling — the authority is lower-cased", () => {
  const listed = ['Ubuntu', 'Ubuntu-26.04', 'Debian'];
  assert.deepEqual(windowDistros(listed, ['wsl+ubuntu']), ['Ubuntu']);
  assert.deepEqual(windowDistros(listed, ['wsl+ubuntu-26.04', 'wsl+ubuntu-26.04']), ['Ubuntu-26.04'], 'two folders, one distribution');
  assert.deepEqual(windowDistros(listed, ['wsl+ubuntu', 'wsl+debian']), ['Ubuntu', 'Debian'], 'a multi-root window over two');
  assert.deepEqual(windowDistros(listed, ['ssh-remote+host', '']), [], 'not a WSL window');
  assert.deepEqual(windowDistros(listed, ['wsl+arch']), [], 'a distribution wsl -l did not list is not invented');
});

test('a cleanup clears only the records it cleaned — a setup written meanwhile stays (PR #465 review)', () => {
  const cleaned: RecordedCliInstall = { linuxBinary: LINUX, pointers: [POINTER], windowsBinary: IN_WSL };
  const rewritten: RecordedCliInstall = { linuxBinary: LINUX, pointers: [POINTER], windowsBinary: '/mnt/d/new/creds.exe' };
  const now = { Ubuntu: rewritten, Debian: { ...cleaned }, Arch: cleaned };

  assert.deepEqual(withoutCleaned(now, { Ubuntu: cleaned, Debian: cleaned }), { Ubuntu: rewritten, Arch: cleaned });
});

test('the record is replaced, never changed in place', () => {
  const one: RecordedCliInstall = { linuxBinary: LINUX, pointers: [POINTER], windowsBinary: IN_WSL };
  const empty = {};
  const added = withDistro(empty, 'Ubuntu', one);
  assert.deepEqual(empty, {}, 'the old object is untouched');
  const two = withDistro(added, 'Debian', one);
  assert.deepEqual(withoutCleaned(two, { Ubuntu: one }), { Debian: one });
  assert.deepEqual(Object.keys(two), ['Ubuntu', 'Debian'], 'and the cleanup made a new object too');
});
