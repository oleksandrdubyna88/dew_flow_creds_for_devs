import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { ProbeResult, RecordedCliInstall, STEP_TIMEOUT_MS } from '../wslCliInstall';
import { StepRunner, removeFromDistro, setUpCliInDistro, writePointer } from '../wslCliSteps';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

// E2.2–E2.6 of PLAN_creds_cli_reachable_from_every_caller_E2.md (§6: T3, T4, T7).

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

const exited = (code: number | null, stdout = '', stderr = ''): ProbeResult => ({ kind: 'exited', code, stdout, stderr });

// --- T3: the write, run for real ------------------------------------------------------------------------------------
//
// The write is argv only, so what runs inside a distribution is `mkdir`, `mktemp`, `tee` and `mv` — programs, not a
// generated script. They are run here for real, on Linux, in an owned folder, with a cleared environment (PATH only)
// and a bound; `wsl.exe` and its `-d <d> --cd ~ -e` prefix are the one part left out (the hand check covers it).

const LINUX_ONLY = process.platform === 'linux' ? false : 'the write runs POSIX programs; this platform has none to run';
const BOUND_MS = 10_000;

/** Run the argv after `-e` as `wsl.exe` would inside the distribution: a cleared environment, in `cwd`, bounded. */
function realRunner(cwd: string, pathDirs: readonly string[] = []): StepRunner {
  return (argv, _ms, input) => {
    const program = argv.slice(argv.indexOf('-e') + 1);
    return new Promise((resolve) => {
      const child = spawn(program[0], program.slice(1), {
        cwd,
        env: { PATH: [...pathDirs, '/usr/bin', '/bin'].join(':') },
        stdio: ['pipe', 'pipe', 'pipe'],
        timeout: BOUND_MS,
      });
      let stdout = '';
      let stderr = '';
      child.stdout.on('data', (chunk: Buffer) => (stdout += chunk.toString()));
      child.stderr.on('data', (chunk: Buffer) => (stderr += chunk.toString()));
      child.on('error', (error) => resolve(exited(null, '', String(error))));
      child.on('close', (code) => resolve(exited(code, stdout, stderr)));
      child.stdin.on('error', () => undefined);
      child.stdin.end(input ?? '');
    });
  };
}

const IN_WSL = '/mnt/c/Users/me/AppData/Roaming/Code/User/globalStorage/remsoftdev.creds-for-devs/bin/creds.exe';

test('the write makes a missing ~/.config, and the pointer holds the path and a newline, mode 0600', { skip: LINUX_ONLY }, async () => {
  const home = ownedDir(scope, 'wsl-pointer-new');
  const pointer = path.join(home, '.config', 'creds', 'windows-binary');

  const outcome = await writePointer(realRunner(home), 'Ubuntu', pointer, IN_WSL);

  assert.deepEqual(outcome, { kind: 'written' });
  assert.equal(fs.readFileSync(pointer, 'utf8'), `${IN_WSL}\n`);
  assert.equal(fs.statSync(pointer).mode & 0o777, 0o600, 'only its owner reads or writes it');
  assert.deepEqual(fs.readdirSync(path.dirname(pointer)), ['windows-binary'], 'no temporary file is left');
});

test('a second write replaces the pointer whole', { skip: LINUX_ONLY }, async () => {
  const home = ownedDir(scope, 'wsl-pointer-again');
  const pointer = path.join(home, '.config', 'creds', 'windows-binary');
  await writePointer(realRunner(home), 'Ubuntu', pointer, '/mnt/c/old/creds.exe');

  assert.deepEqual(await writePointer(realRunner(home), 'Ubuntu', pointer, IN_WSL), { kind: 'written' });
  assert.equal(fs.readFileSync(pointer, 'utf8'), `${IN_WSL}\n`);
});

test('a failing tee leaves the old pointer byte for byte and no temporary file', { skip: LINUX_ONLY }, async () => {
  // A read-only directory does not stop tee: mktemp already made a file it may write (plan gate, finding 4). So a
  // stub `tee` that exits 1 comes first on the PATH — the failure is the program's own.
  const home = ownedDir(scope, 'wsl-pointer-tee');
  const stubs = ownedDir(scope, 'wsl-pointer-stubs');
  fs.writeFileSync(path.join(stubs, 'tee'), '#!/bin/sh\necho "tee: write error: No space left on device" >&2\nexit 1\n', { mode: 0o755 });
  const pointer = path.join(home, '.config', 'creds', 'windows-binary');
  await writePointer(realRunner(home), 'Ubuntu', pointer, '/mnt/c/old/creds.exe');
  const before = fs.readFileSync(pointer);

  const outcome = await writePointer(realRunner(home, [stubs]), 'Ubuntu', pointer, IN_WSL);

  assert.equal(outcome.kind, 'failed');
  assert.match(outcome.kind === 'failed' ? `${outcome.step}: ${outcome.said}` : '', /^write .*windows-binary\.\w+: tee: write error: No space left on device$/);
  assert.deepEqual(fs.readFileSync(pointer), before, 'the working pointer is untouched');
  assert.deepEqual(fs.readdirSync(path.dirname(pointer)), ['windows-binary'], 'the temporary file was removed');
});

test('a pointer path that is a DIRECTORY fails the write — mv must not move the file into it (PR #465 review)', { skip: LINUX_ONLY }, async () => {
  const home = ownedDir(scope, 'wsl-pointer-dir');
  const pointer = path.join(home, '.config', 'creds', 'windows-binary');
  fs.mkdirSync(pointer, { recursive: true });

  const outcome = await writePointer(realRunner(home), 'Ubuntu', pointer, IN_WSL);

  assert.equal(outcome.kind, 'failed');
  assert.match(outcome.kind === 'failed' ? outcome.step : '', /^rename it to .*windows-binary$/);
  assert.deepEqual(fs.readdirSync(pointer), [], 'nothing was moved inside the directory');
  assert.deepEqual(fs.readdirSync(path.dirname(pointer)), ['windows-binary'], 'and the temporary file was removed');
});

test('a directory nobody may write is named with what mkdir or mktemp said, and nothing is written', { skip: LINUX_ONLY || (process.getuid?.() === 0 ? 'root writes anywhere' : false) }, async () => {
  const home = ownedDir(scope, 'wsl-pointer-locked');
  const config = path.join(home, '.config');
  fs.mkdirSync(config, { mode: 0o555 });
  try {
    const outcome = await writePointer(realRunner(home), 'Ubuntu', path.join(config, 'creds', 'windows-binary'), IN_WSL);
    assert.equal(outcome.kind, 'failed');
    assert.match(outcome.kind === 'failed' ? `${outcome.step}: ${outcome.said}` : '', /^create .*\/\.config\/creds: mkdir: .*Permission denied/);
  } finally {
    fs.chmodSync(config, 0o755);
  }
});

test('a path that cannot be passed safely is refused before anything runs', async () => {
  let ran = 0;
  const counting: StepRunner = () => {
    ran += 1;
    return Promise.resolve(exited(0));
  };
  for (const [pointer, target] of [['/home/me/../x/windows-binary', IN_WSL], ['/home/me/.config/creds/windows-binary', '/mnt/c/a\nb']]) {
    assert.equal((await writePointer(counting, 'Ubuntu', pointer, target)).kind, 'failed');
  }
  assert.equal(ran, 0);
});

// --- T4: the flow's order and its stops (a fake distribution) -------------------------------------------------------

const LINUX = '/home/me/.local/bin/creds';
const POINTER = '/home/me/.config/creds/windows-binary';
const WINDOWS = 'C:\\Users\\me\\AppData\\Roaming\\Code\\User\\globalStorage\\remsoftdev.creds-for-devs\\bin\\creds.exe';

/** What the fake distribution answers, found by a piece of the argv: [piece, override key, the healthy answer]. */
const HEALTHY: readonly (readonly [string, string, ProbeResult])[] = [
  ['bash -lc set -eu', 'install', exited(0, `installed: ${LINUX}\n`)],
  ['--help', 'help', exited(0, 'creds/windows-binary')],
  ['wslpath', 'wslpath', exited(0, `${IN_WSL}\n`)],
  ['creds-config-home', 'env', exited(0, `creds-config-home\0\0/home/me\0`)],
  ['-e mktemp', 'mktemp', exited(0, `${POINTER}.Ab12Cd\n`)],
  ['-e tee', 'tee', exited(0)],
  ['creds-other-routes', 'routes', exited(0, 'creds-other-routes\0\0\0')],
  ['creds ls', 'ls', exited(0)],
  ['-lc command -v creds', 'login', exited(0, `${LINUX}\n`)],
  ['-c command -v creds', 'plain', exited(0, `${LINUX}\n`)],
  ['-e cat', 'cat', exited(0, `${IN_WSL}\n`)],
];

/** A distribution that answers each step by what it is, and records the argv it was given. */
function fakeDistribution(overrides: Partial<Record<string, ProbeResult>> = {}): { run: StepRunner; seen: string[][]; inputs: (string | undefined)[] } {
  const seen: string[][] = [];
  const inputs: (string | undefined)[] = [];
  const answer = (argv: readonly string[]): ProbeResult => {
    const text = argv.join(' ');
    const [, key, healthy] = HEALTHY.find(([piece]) => text.includes(piece)) ?? ['', argv[argv.indexOf('-e') + 1], exited(0)];
    // mktemp names a file in the directory it was given, as the real one does.
    const minted = key === 'mktemp' ? exited(0, `${argv[argv.length - 1].replace('XXXXXX', 'Ab12Cd')}\n`) : healthy;
    return overrides[key] ?? minted;
  };
  return {
    seen,
    inputs,
    run: (argv, _ms, input) => {
      seen.push([...argv]);
      inputs.push(input);
      return Promise.resolve(answer(argv));
    },
  };
}

test('the whole setup: install, check, translate, write, probe — and the record names what was written', async () => {
  const fake = fakeDistribution();

  const result = await setUpCliInDistro(fake.run, 'Ubuntu', WINDOWS);

  assert.deepEqual(result.record, { linuxBinary: LINUX, pointers: [POINTER], windowsBinary: IN_WSL });
  assert.ok(result.rows.every((row) => row.ok), JSON.stringify(result.rows.filter((row) => !row.ok)));
  const programs = fake.seen.map((argv) => argv[argv.indexOf('-e') + 1]);
  assert.deepEqual(programs, ['bash', 'env', 'wslpath', 'bash', 'mkdir', 'mktemp', 'tee', 'mv', 'bash', 'sh', 'bash', 'bash']);
  assert.equal(fake.inputs[programs.indexOf('tee')], `${IN_WSL}\n`, 'the path went on stdin');
  assert.ok(fake.seen.every((argv) => !argv.some((word) => word.includes(IN_WSL))), 'and never into an argv');
});

test("with XDG_CONFIG_HOME in the login environment the pointer is written there AND to $HOME/.config (PR #465 review)", async () => {
  const xdgPointer = '/home/me/xdg/creds/windows-binary';
  const fake = fakeDistribution({ env: exited(0, 'creds-config-home\0/home/me/xdg\0/home/me\0') });

  const result = await setUpCliInDistro(fake.run, 'Ubuntu', WINDOWS);

  assert.deepEqual(result.record?.pointers, [xdgPointer, POINTER]);
  const renamed = fake.seen.filter((argv) => argv.includes('mv')).map((argv) => argv[argv.length - 1]);
  assert.deepEqual(renamed, [xdgPointer, POINTER], 'each replaced whole, the login one first');
});

for (const [step, answer, stops] of [
  ['install', exited(1, '', 'curl: (6) Could not resolve host'), /Could not install creds in Ubuntu/],
  ['wslpath', exited(1, '', 'wslpath: C:\\x: No such file'), /wslpath could not translate/],
  ['env', exited(0, 'no marker'), /neither an absolute XDG_CONFIG_HOME nor an absolute HOME/],
  ['mktemp', exited(1, '', 'mktemp: failed to create file: Permission denied'), /could not create a temporary file in .*: mktemp: failed/],
] as const) {
  test(`a failed ${step} stops the setup with a named row and records nothing`, async () => {
    const result = await setUpCliInDistro(fakeDistribution({ [step]: answer }).run, 'Ubuntu', WINDOWS);
    assert.equal(result.record, undefined);
    const failedRows = result.rows.filter((row) => !row.ok);
    assert.equal(failedRows.length, 1);
    assert.match(failedRows[0].fix, stops);
  });
}

test('a Linux creds that does not read the pointer yet is warned about, and the pointer is still written (Q2)', async () => {
  const result = await setUpCliInDistro(fakeDistribution({ help: exited(0, 'creds — use a credential') }).run, 'Ubuntu', WINDOWS);
  assert.ok(result.record !== undefined, 'written anyway: the next release reads it');
  const reads = result.rows.find((row) => row.label.includes('reads the pointer file'));
  assert.equal(reads?.ok, false);
  assert.match(reads?.fix ?? '', /does not read it yet/);
});

test('the probes run after the write and each reports its own row', async () => {
  const result = await setUpCliInDistro(fakeDistribution({ ls: exited(99, '', '[creds-for-devs] could not be started\n') }).run, 'Ubuntu', WINDOWS);
  assert.equal(result.rows.length, 5);
  assert.match(result.rows[4].fix, /creds\.exe could not be started — the pointer \/home\/me\/\.config\/creds\/windows-binary/);
  assert.ok(result.record !== undefined, 'the pointer was written; the row says the round trip did not work');
});

// --- T7: Remove ------------------------------------------------------------------------------------------------------

const RECORD: RecordedCliInstall = { linuxBinary: LINUX, pointers: [POINTER], windowsBinary: IN_WSL };

test('Remove deletes the pointer and the Linux half while the pointer still names what this extension wrote', async () => {
  const fake = fakeDistribution();
  assert.deepEqual(await removeFromDistro(fake.run, 'Ubuntu', RECORD), { kind: 'removed' });
  const removed = fake.seen.filter((argv) => argv.includes('rm')).map((argv) => argv[argv.length - 1]);
  assert.deepEqual(removed, [POINTER, LINUX]);
});

test('Remove takes every recorded pointer, and keeps everything when any one of them was rewritten since', async () => {
  const both: RecordedCliInstall = { ...RECORD, pointers: ['/home/me/xdg/creds/windows-binary', POINTER] };
  const fake = fakeDistribution();
  assert.deepEqual(await removeFromDistro(fake.run, 'Ubuntu', both), { kind: 'removed' });
  assert.deepEqual(fake.seen.filter((argv) => argv.includes('rm')).map((argv) => argv[argv.length - 1]), [...both.pointers, LINUX]);

  let reads = 0;
  const secondRewritten: StepRunner = (argv, ms, input) => {
    const other = argv.includes('cat') && (reads += 1) === 2;
    return other ? Promise.resolve(exited(0, '/mnt/d/other/creds.exe\n')) : fakeDistribution().run(argv, ms, input);
  };
  assert.equal((await removeFromDistro(secondRewritten, 'Ubuntu', both)).kind, 'kept');
});

test('Remove keeps both when another installation rewrote the pointer since', async () => {
  const fake = fakeDistribution({ cat: exited(0, '/mnt/c/Users/me/AppData/Roaming/Code - Insiders/User/globalStorage/x/creds.exe\n') });
  const outcome = await removeFromDistro(fake.run, 'Ubuntu', RECORD);
  assert.equal(outcome.kind, 'kept');
  assert.equal(fake.seen.filter((argv) => argv.includes('rm')).length, 0, 'nothing deleted');
});

test('Remove of an absent pointer still takes the Linux half, and a failed rm is named', async () => {
  const absent = { cat: exited(1, '', 'No such file'), test: exited(1) };
  assert.deepEqual(await removeFromDistro(fakeDistribution(absent).run, 'Ubuntu', RECORD), { kind: 'removed' });
  const failing = fakeDistribution({ rm: exited(1, '', 'rm: cannot remove: Permission denied') });
  assert.deepEqual(await removeFromDistro(failing.run, 'Ubuntu', RECORD), { kind: 'failed', step: `remove ${POINTER}`, said: 'rm: cannot remove: Permission denied' });
  assert.equal((await removeFromDistro(fakeDistribution({ cat: { kind: 'timeout' } }).run, 'Ubuntu', RECORD)).kind, 'failed', 'a timeout decides nothing');
});

test('a pointer that is there but cannot be read decides nothing: both stay, and the step is named (code gate, finding 6)', async () => {
  // cat exits 1 for "absent" and for "unreadable" alike; only `test -e` and `test -L` both saying no is absence.
  const fake = fakeDistribution({ cat: exited(1, '', 'cat: windows-binary: Permission denied'), test: exited(0) });
  const outcome = await removeFromDistro(fake.run, 'Ubuntu', RECORD);
  assert.deepEqual(outcome, { kind: 'failed', step: `read ${POINTER}`, said: 'cat: windows-binary: Permission denied' });
  assert.equal(fake.seen.filter((argv) => argv.includes('rm')).length, 0, 'nothing deleted');
  const probes = fake.seen.filter((argv) => argv.includes('test')).map((argv) => argv.slice(argv.indexOf('-e') + 1));
  assert.deepEqual(probes, [['test', '-e', POINTER]], 'it exists, so the symlink question is not asked');
});

test('a write that failed and then could not remove its temporary file says both (code gate, finding 2)', async () => {
  const fake = fakeDistribution({ tee: exited(1, '', 'tee: write error'), rm: exited(1, '', 'rm: cannot remove: Read-only file system') });
  const outcome = await writePointer(fake.run, 'Ubuntu', POINTER, IN_WSL);
  assert.equal(outcome.kind, 'failed');
  assert.equal(outcome.kind === 'failed' ? outcome.said : '', `tee: write error; the temporary file ${POINTER}.Ab12Cd stays: rm: cannot remove: Read-only file system`);
});

test('every step is bounded', async () => {
  const bounds: number[] = [];
  await setUpCliInDistro((argv, ms, input) => {
    bounds.push(ms);
    return fakeDistribution().run(argv, ms, input);
  }, 'Ubuntu', WINDOWS);
  assert.ok(bounds.every((ms) => ms > 0 && ms <= 300_000));
  assert.equal(bounds.filter((ms) => ms === STEP_TIMEOUT_MS).length, bounds.length - 1, 'only the download gets more than the step bound');
});
