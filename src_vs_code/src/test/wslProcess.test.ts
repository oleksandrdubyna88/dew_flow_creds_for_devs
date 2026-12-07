import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import { test } from 'node:test';
import type { ChildProcess } from 'node:child_process';
import {
  TRANSLATE_TIMEOUT_MS,
  WslSpawner,
  runWslBounded,
  OUTPUT_CAP_BYTES,
  runWslOutcome,
  runWslStep,
  withoutWslenv,
  listInstalled,
  listRunning,
  runningDistros,
  translateWindowsPath,
  wslBinary,
} from '../wslProcess';

// `runWsl` never rejects, which is right for "which distributions are there" — and it also never
// gives up. On the path of a button click that is an editor that has stopped answering, with no
// error anywhere. These tests drive the bounded variant through a fake `wsl.exe`, because CI is
// Linux and a test that only runs on a Windows machine with WSL installed is a test that never runs.

/**
 * The deadline given to a run whose child ANSWERS (on the next turn of the loop). It is never meant to fire: a test
 * whose child answers is about what came back, and a short deadline made it about the speed of the machine — under a
 * full parallel run the event loop stood still for 6 s once, the deadline won, and the answer was '' (#266). The tests
 * of the deadline itself use a child that never answers, and a short, FAKE clock (below).
 */
const ANSWERS_IN_MS = 60_000;

/** A fake child that answers exactly as a real one does, and remembers being killed. */
class FakeChild extends EventEmitter {
  readonly stdout = new EventEmitter() as EventEmitter & { setEncoding(enc: string): void };
  readonly killed: string[] = [];
  pid = 4242;

  constructor() {
    super();
    this.stdout.setEncoding = () => undefined;
  }

  kill(signal?: string): boolean {
    this.killed.push(signal ?? 'SIGTERM');
    return true;
  }
}

const spawning = (
  child: FakeChild,
  seen: string[][] = [],
  ios: unknown[] = [],
): { spawn: WslSpawner; seen: string[][] } => ({
  spawn: (args, io) => {
    seen.push([...args]);
    ios.push(io);
    return child as unknown as ChildProcess;
  },
  seen,
});

const says = (child: FakeChild, text: string, code = 0): void => {
  setImmediate(() => {
    child.stdout.emit('data', text);
    child.emit('close', code);
  });
};

test('an answer comes back as the text the child printed', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);
  says(child, '/mnt/c/Users/me/key\n');

  assert.equal(await runWslBounded(['-e', 'wslpath'], ANSWERS_IN_MS, spawn), '/mnt/c/Users/me/key\n');
});

test('a NON-ZERO exit answers empty, because its complaint went to stderr', async () => {
  // Treating a failed exit as an answer would hand the caller empty stdout as though it were a path.
  const child = new FakeChild();
  const { spawn } = spawning(child);
  says(child, '', 1);

  assert.equal(await runWslBounded(['-e', 'wslpath'], ANSWERS_IN_MS, spawn), '');
});

test('a child that never starts answers empty rather than rejecting', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);
  setImmediate(() => child.emit('error', new Error('wsl.exe is not on this machine')));

  assert.equal(await runWslBounded(['-l'], ANSWERS_IN_MS, spawn), '');
});

/**
 * What `work` answered once the event loop has drained, or a failure. Used under a FAKE clock, where nothing but the
 * deadline under test can end a wait: a deadline that did not hold leaves `work` pending for ever, and this says so
 * at once instead of hanging the file (and instead of asserting how many real milliseconds went by).
 */
async function answeredByNow<T>(work: Promise<T>, what: string): Promise<T> {
  const pending = Symbol('still pending');
  const raced = await Promise.race([work, new Promise<symbol>((resolve) => setImmediate(() => resolve(pending)))]);
  assert.notEqual(raced, pending, what);
  return raced as T;
}

test('a HUNG child is bounded, and the child is actually killed', async (t) => {
  // The point of the whole story: a stopped distribution must not leave a click waiting for ever,
  // and a deadline that abandons the child rather than ending it is half a fix.
  // The clock is the test's: "bounded" is that the answer comes at the deadline GIVEN, not within some seconds of a
  // machine's real time, which a loaded run lost once (#266).
  const child = new FakeChild();
  const { spawn } = spawning(child); // says nothing, ever
  t.mock.timers.enable({ apis: ['setTimeout'] });

  const pending = runWslBounded(['-e', 'wslpath'], 60, spawn);
  t.mock.timers.tick(59);
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(child.killed, [], 'the child was killed before the deadline it was given');
  t.mock.timers.tick(1);
  const answer = await answeredByNow(pending, 'the bound did not hold');

  assert.equal(answer, '');
  assert.ok(child.killed.length > 0, 'the deadline passed but the child was left running');
});

test('the translation names the distribution and asks wslpath, never composing /mnt/c itself', async () => {
  // /mnt/c is the DEFAULT automount root, not a rule — it is configurable in /etc/wsl.conf, so a
  // composed path is a guess that breaks on the first machine that moved it.
  const child = new FakeChild();
  const { spawn, seen } = spawning(child);
  says(child, '/mnt/c/Users/me/known_hosts\n');

  const answer = await translateWindowsPath('Ubuntu', 'C:\\Users\\me\\known_hosts', ANSWERS_IN_MS, spawn);

  assert.equal(answer, '/mnt/c/Users/me/known_hosts');
  assert.deepEqual(seen, [['-d', 'Ubuntu', '-e', 'wslpath', '-a', 'C:\\Users\\me\\known_hosts']]);
});

test('the default distribution is asked without a -d, as WSL expects', async () => {
  const child = new FakeChild();
  const { spawn, seen } = spawning(child);
  says(child, '/mnt/c/x\n');

  await translateWindowsPath('', 'C:\\x', ANSWERS_IN_MS, spawn);

  assert.deepEqual(seen, [['-e', 'wslpath', '-a', 'C:\\x']]);
});

test('anything that is not ONE absolute path answers empty', async () => {
  // So the caller has one failure to handle and cannot hand a greeting to ssh.
  for (const output of ['', '\n', 'wslpath: bad usage\n', 'hello\n/mnt/c/x\n', 'C:\\x\n', '  \n']) {
    const child = new FakeChild();
    const { spawn } = spawning(child);
    says(child, output);

    assert.equal(
      await translateWindowsPath('Ubuntu', 'C:\\x', ANSWERS_IN_MS, spawn),
      '',
      `"${output.replace(/\n/g, '\\n')}" was accepted as a path`,
    );
  }
});

test('surrounding whitespace is trimmed, because wslpath ends its line', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);
  says(child, '  /mnt/c/Users/me/key  \r\n');

  assert.equal(await translateWindowsPath('Ubuntu', 'C:\\k', ANSWERS_IN_MS, spawn), '/mnt/c/Users/me/key');
});

test('a hung translation is refused within the bound, not waited on', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);

  assert.equal(await translateWindowsPath('Ubuntu', 'C:\\x', 50, spawn), '');
  assert.ok(child.killed.length > 0);
});

test('the default bound is short enough that a person does not think the editor froze', () => {
  assert.ok(TRANSLATE_TIMEOUT_MS <= 5_000, 'a click may not wait longer than five seconds');
});

// --- which binary is actually launched (CWE-426) -----------------------------------------------
//
// `spawn(name, …, { shell: false })` resolves a relative name the way CreateProcess does, and
// CreateProcess searches the CURRENT DIRECTORY before PATH. A `wsl.exe` left in the extension host's
// working directory would then run with our arguments. `sshProgram.ts` records the same defect for
// `ssh.exe`; SonarCloud flagged it here (typescript:S4036) on a new call site.

test('the launcher is named by its full path, never by a name Windows would search for', () => {
  // CWE-426: spawn(name, …, { shell: false }) resolves a relative name the way CreateProcess does,
  // and CreateProcess searches the CURRENT DIRECTORY before PATH. A wsl.exe left in the extension
  // host working directory would then run with our arguments. sshProgram.ts records the same defect
  // for ssh.exe; SonarCloud flagged it here (typescript:S4036) on one new call site.
  assert.equal(wslBinary({ SystemRoot: 'C:\\Windows' }), 'C:\\Windows\\System32\\wsl.exe');
});

test('a Windows that is not on C: is followed, not assumed', () => {
  assert.equal(wslBinary({ SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\wsl.exe');
  assert.equal(wslBinary({ windir: 'E:\\Windows' }), 'E:\\Windows\\System32\\wsl.exe', 'the older spelling counts too');
});

test('a root that names no drive or share is ignored, as for every System32 tool: the launcher stays absolute', () => {
  assert.equal(wslBinary({ SystemRoot: '\\tools' }), 'C:\\Windows\\System32\\wsl.exe');
  assert.equal(wslBinary({ SystemRoot: '', windir: 'E:\\Windows' }), 'E:\\Windows\\System32\\wsl.exe');
  assert.equal(wslBinary({ SystemRoot: 'System32' }), 'C:\\Windows\\System32\\wsl.exe');
});

test('with nothing to go on it is STILL absolute — there is no bare name to fall back to', () => {
  // A review caught the first version answering 'wsl.exe' when the file was missing, which hands the
  // search straight back to CreateProcess in the one case the guard exists for. A machine with no
  // wsl.exe in System32 has no WSL, and spawning a path that is not there emits an error event —
  // which every caller in this module already answers with the empty result it is built for.
  const answer = wslBinary({});
  assert.equal(answer, 'C:\\Windows\\System32\\wsl.exe');
  assert.equal(answer.includes('\\System32\\'), true, 'and it is a PATH, not a name');
});

// --- the same bounded run, telling a timeout from an exit (plan §5.8, E4.S2) ---------------------
//
// The stale-install check needs the difference `runWslBounded` folds away: a non-zero exit is a
// binary older than `--version` (stale), a timeout is a busy distribution (unknown). Widened from the
// one core, not a second spawner.

test('an exit is reported with its code and what it printed, even a non-zero one', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);
  says(child, 'unknown argument\n', 2);

  assert.deepEqual(await runWslOutcome(['-e', '/x', '--version'], ANSWERS_IN_MS, spawn), {
    kind: 'exited',
    code: 2,
    stdout: 'unknown argument\n',
  });
});

test('a hung child is reported as a TIMEOUT, not as an exit, and is killed', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);

  assert.deepEqual(await runWslOutcome(['-e', '/x', '--version'], 50, spawn), { kind: 'timeout' });
  assert.ok(child.killed.length > 0, 'the deadline passed but the child was left running');
});

test('a child that never starts is an exit with no code, not a timeout', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);
  setImmediate(() => child.emit('error', new Error('no wsl.exe')));

  assert.deepEqual(await runWslOutcome(['-l'], ANSWERS_IN_MS, spawn), { kind: 'exited', code: null, stdout: '' });
});

test('output that arrives as BYTES is decoded too — the core no longer relies on setEncoding', async () => {
  const child = new FakeChild();
  const { spawn } = spawning(child);
  setImmediate(() => {
    child.stdout.emit('data', Buffer.from('creds-mcp 0.12.0\n', 'utf8'));
    child.emit('close', 0);
  });

  assert.deepEqual(await runWslOutcome(['-e', '/x'], ANSWERS_IN_MS, spawn), { kind: 'exited', code: 0, stdout: 'creds-mcp 0.12.0\n' });
});

test('the running distributions are read from UTF-16, the way wsl -l answers', async () => {
  const child = new FakeChild();
  const { spawn, seen } = spawning(child);
  setImmediate(() => {
    child.stdout.emit('data', Buffer.from('Ubuntu\r\ndocker-desktop\r\n', 'utf16le'));
    child.emit('close', 0);
  });

  assert.deepEqual(await runningDistros(ANSWERS_IN_MS, spawn), ['Ubuntu']);
  assert.deepEqual(seen, [['-l', '--running', '-q']], 'asked for the RUNNING ones — listing all would not say which are up');
});

test('a listing that hangs or fails answers "none running", so nothing is then asked', async () => {
  const hung = new FakeChild();
  assert.deepEqual(await runningDistros(50, spawning(hung).spawn), []);
  assert.ok(hung.killed.length > 0);

  const failed = new FakeChild();
  says(failed, '', 1);
  assert.deepEqual(await runningDistros(ANSWERS_IN_MS, spawning(failed).spawn), []);
});

test('a child that prints without end is held to a bounded buffer, not the extension host\'s memory', async () => {
  // Code round, finding 2: the activation check runs a recorded binary unattended. Whatever it prints,
  // only the first OUTPUT_CAP_BYTES are kept — the version lines are at the very top.
  const child = new FakeChild();
  const { spawn } = spawning(child);
  setImmediate(() => {
    child.stdout.emit('data', Buffer.from('creds-mcp 0.12.0\n'));
    for (let i = 0; i < 64; i += 1) {
      child.stdout.emit('data', Buffer.alloc(64 * 1024, 0x61));
    }
    child.emit('close', 0);
  });

  const outcome = await runWslOutcome(['-e', '/x', '--version'], ANSWERS_IN_MS, spawn);

  assert.equal(outcome.kind, 'exited');
  const stdout = outcome.kind === 'exited' ? outcome.stdout : '';
  assert.ok(stdout.length <= OUTPUT_CAP_BYTES, `kept ${stdout.length} bytes of an endless answer`);
  assert.ok(stdout.startsWith('creds-mcp 0.12.0\n'), 'the top of the answer is what is kept');
});

test('a listing that FAILED is told apart from an empty one — "none running" is not a guess', async () => {
  // Pre-merge checkpoint round: a timed-out or failed `wsl -l --running -q` used to read as "no
  // distribution is running", and the command told the person to start one.
  const hung = new FakeChild();
  assert.deepEqual(await listRunning(50, spawning(hung).spawn), { kind: 'failed' });

  const empty = new FakeChild();
  says(empty, '', 0);
  assert.deepEqual(await listRunning(ANSWERS_IN_MS, spawning(empty).spawn), { kind: 'listed', distros: [] });
});

test('the installed distributions are listed through the bounded launcher: all of them, and a hang is a failure', async () => {
  // E2.6: the WSL setup's pick lists every installed distribution, not only the running ones, and a wsl.exe that
  // does not answer must not hold the Install click open.
  const seen: string[][] = [];
  const hung = new FakeChild();
  assert.deepEqual(await listInstalled(50, spawning(hung, seen).spawn), { kind: 'failed' });
  assert.ok(hung.killed.length > 0, 'the hung listing was killed');
  assert.deepEqual(seen, [['-l', '-q']]);

  const two = new FakeChild();
  setImmediate(() => {
    two.stdout.emit('data', Buffer.from('Ubuntu\r\nDebian\r\n', 'utf16le')); // wsl -l answers in UTF-16LE
    two.emit('close', 0);
  });
  assert.deepEqual(await listInstalled(ANSWERS_IN_MS, spawning(two).spawn), { kind: 'listed', distros: ['Ubuntu', 'Debian'] });
});

// --- a step: stdin in, stderr kept (E2.1 of PLAN_creds_cli_reachable_from_every_caller_E2.md) --------------------------

/** A fake child with stdin and stderr too, remembering what was written and whether stdin was closed. */
class FakeStepChild extends FakeChild {
  readonly stderr = new EventEmitter();
  readonly written: string[] = [];
  stdinEnded = false;
  readonly stdin = {
    on: () => this.stdin,
    end: (text?: string) => {
      if (text !== undefined) {
        this.written.push(text);
      }
      this.stdinEnded = true;
    },
  };
}

test('a step writes its input to the child stdin and closes it, so data never rides on the command line', async () => {
  const child = new FakeStepChild();
  const seenIo: unknown[] = [];
  const { spawn } = spawning(child, [], seenIo);
  setImmediate(() => child.emit('close', 0));

  await runWslStep(['-e', 'tee', '--', '/home/me/.config/creds/windows-binary.x'], ANSWERS_IN_MS, { input: '/mnt/c/creds.exe\n' }, spawn);

  assert.deepEqual(child.written, ['/mnt/c/creds.exe\n'], 'the path reached stdin');
  assert.equal(child.stdinEnded, true, 'and stdin was closed, so a reader sees its end');
  assert.deepEqual(seenIo, [{ input: '/mnt/c/creds.exe\n' }], 'the spawner was told there is input');
});

test('a step keeps what the child said on stderr, capped like stdout', async () => {
  const child = new FakeStepChild();
  setImmediate(() => {
    child.stderr.emit('data', Buffer.from("mktemp: failed to create file via template '/x': Permission denied\n"));
    child.stderr.emit('data', Buffer.alloc(OUTPUT_CAP_BYTES * 2, 0x61));
    child.emit('close', 1);
  });

  const outcome = await runWslStep(['-e', 'mktemp'], ANSWERS_IN_MS, {}, spawning(child).spawn);

  assert.equal(outcome.kind, 'exited');
  const stderr = outcome.kind === 'exited' ? outcome.stderr : '';
  assert.ok(stderr.startsWith('mktemp: failed'), 'the reason is kept');
  assert.equal(stderr.length, OUTPUT_CAP_BYTES, 'and an endless stderr is cut at the cap');
});

test('a hung step is a timeout and its child is killed, exactly as for the other bounded runs', async () => {
  const child = new FakeStepChild();

  assert.deepEqual(await runWslStep(['-e', 'tee'], 50, { input: 'x\n' }, spawning(child).spawn), { kind: 'timeout' });
  assert.ok(child.killed.length > 0, 'the deadline passed but the child was left running');
});

test('the probes spawn without WSLENV, so no Windows variable crosses — and the host environment is left as it is', () => {
  const host = { PATH: 'C:\\Windows', WSLENV: 'CREDS_WINDOWS_BINARY/p', wslenv: 'x', HOME: 'C:\\Users\\me' };

  assert.deepEqual(withoutWslenv(host), { PATH: 'C:\\Windows', HOME: 'C:\\Users\\me' });
  assert.equal(host.WSLENV, 'CREDS_WINDOWS_BINARY/p', 'a new object, not the host environment changed');
});
