import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { type ChildProcess, spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { killChild } from '../childKill';
import { buildSshCommand } from '../sshCommand';
import { EntityMetadata } from '../types';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The typed POSIX ssh line, OBSERVED in an interactive bash (security review 2026-12-06, finding 1).
 *
 * <p>History expansion is on only in an INTERACTIVE shell, so `bash -c` shows nothing: the line is typed into a
 * pseudo-terminal (`script -qec`, util-linux) the way `terminal.sendText(line, true)` types it. The program word is a stub
 * that records its argv and does nothing else; the payload carries a marker side effect (`touch <marker>`) that an expansion
 * would run. Two things are asserted: the marker does not exist, and the stub received the key path byte for byte.</p>
 *
 * <p>Skips, with its reason, where `script` or `bash` is not the util-linux / GNU pair this measures (Windows, macOS). The
 * Linux CI runner has both, so the case runs there.</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const SUPPORTED = process.platform === 'linux' && fs.existsSync('/usr/bin/script') && fs.existsSync('/bin/bash');

interface Typed {
  readonly output: string;
  readonly timedOut: boolean;
}

function startPty(shell: string, cwd: string): ChildProcess {
  return spawn('/usr/bin/script', ['-qec', shell, '/dev/null'], {
    cwd,
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: cwd, HISTFILE: '/dev/null', TERM: 'dumb' },
    stdio: ['pipe', 'pipe', 'pipe'],
    detached: true,
  });
}

/** The whole process group, then the child: nothing of the pty outlives the test. */
function killGroup(child: ChildProcess): void {
  killChild(child, { tree: true });
  try {
    process.kill(-(child.pid as number), 'SIGKILL');
  } catch {
    // already gone
  }
}

function collect(stream: NodeJS.ReadableStream | null, onChunk: (chunk: string) => void): void {
  stream?.setEncoding('utf8').on('data', onChunk);
}

/** Type `lines` into an interactive bash on a pty, then `exit`. Bounded; a timeout kills the whole group. */
function typeInto(lines: readonly string[], cwd: string, timeoutMs: number, shell = 'bash --norc --noprofile -i'): Promise<Typed> {
  return new Promise((resolve) => {
    const child = startPty(shell, cwd);
    let output = '';
    let timedOut = false;
    const timer = setTimeout(() => {
      timedOut = true;
      killGroup(child);
    }, timeoutMs);
    collect(child.stdout, (chunk) => void (output += chunk));
    collect(child.stderr, (chunk) => void (output += chunk));
    child.on('close', () => {
      clearTimeout(timer);
      resolve({ output, timedOut });
    });
    child.on('error', (error) => {
      output += String(error);
    });
    child.stdin?.end(`${lines.join('\n')}\nexit\n`);
  });
}

function entityWith(over: Partial<EntityMetadata>): EntityMetadata {
  return { id: 'e1', name: 'prod', host: 'example.com', user: 'deploy', isSshEnabled: true, ...over };
}

/** A stub for `ssh`: one argument per line into `<dir>/argv`, nothing else. */
function stubClient(dir: string): string {
  const stub = path.join(dir, 'stub-ssh');
  fs.writeFileSync(stub, `#!/bin/bash\nfor a in "$@"; do printf '%s\\n' "$a" >> ${JSON.stringify(path.join(dir, 'argv'))}; done\n`, { mode: 0o755 });
  return stub;
}

const PAYLOADS: readonly string[] = [
  'a!#;touch MARKER;#',
  'a!!;touch MARKER;#',
  '!#touch MARKER',
  "a'!#;touch MARKER;#",
  'a $(touch MARKER) b',
  'a`touch MARKER`b',
  'a";touch MARKER;"b',
];

test('T1 pty a_key_path_with_a_bang_does_not_run_anything_in_an_interactive_bash', { skip: SUPPORTED ? false : 'skipped: needs util-linux script and GNU bash (Linux)' }, async () => {
  for (const [index, payload] of PAYLOADS.entries()) {
    const dir = ownedDir(scope, `ptyHistory${index}`);
    const marker = path.join(dir, 'marker');
    const key = payload.split('MARKER').join(marker);
    const line = buildSshCommand(entityWith({ sshKeyPath: key }), 'linux', { program: stubClient(dir) });
    assert.ok(line !== undefined, `the line composed for ${JSON.stringify(payload)}`);
    const typed = await typeInto([line], dir, 30_000);
    assert.equal(typed.timedOut, false, `the shell ended in time: ${typed.output}`);
    const argv = fs.existsSync(path.join(dir, 'argv')) ? fs.readFileSync(path.join(dir, 'argv'), 'utf8').split('\n') : [];
    assert.deepEqual(argv.slice(0, 2), ['-i', key], `the client got the key path byte for byte for ${JSON.stringify(payload)}`);
    assert.equal(fs.existsSync(marker), false, `the payload ${JSON.stringify(payload)} ran a command in the interactive shell`);
  }
});

test('T1 pty the_scan_still_sees_history_expansion_the_old_double_quoted_spelling_ran_it', { skip: SUPPORTED ? false : 'skipped: needs util-linux script and GNU bash (Linux)' }, async () => {
  // The companion: the SAME payload in the OLD spelling (`-i "<path>"`) does run in this bash, so a green result above is
  // not a pty that cannot expand.
  const dir = ownedDir(scope, 'ptyHistoryOld');
  const marker = path.join(dir, 'marker');
  const typed = await typeInto([`${stubClient(dir)} -i "a!#;touch ${marker};#"`], dir, 30_000);
  assert.equal(typed.timedOut, false, typed.output);
  assert.equal(fs.existsSync(marker), true, `history expansion did not run in this bash, so the case above proves nothing: ${typed.output}`);
});

/**
 * Finding H1 of the re-check: a control character in a word is acted on by the terminal's line editor, whatever the quoting. The
 * payload types Ctrl-U (erases what was typed so far), so the stub program is wiped from the line and the rest runs.
 */
const CONTROLS: readonly string[] = ['x\u0015touch MARKER #', 'x\u0001touch MARKER;#', 'x\u001b\u007ftouch MARKER;#', 'x\u000btouch MARKER;#', 'x\u0085y', 'x\u2028y', 'x\u007fy'];
const SHELLS: readonly (readonly [string, string, boolean])[] = [
  ['bash', 'bash --norc --noprofile -i', fs.existsSync('/bin/bash')],
  ['dash', 'dash -i', fs.existsSync('/usr/bin/dash') || fs.existsSync('/bin/dash')],
];

test('T13 a word with a control character gives no line to type, on every platform', () => {
  for (const key of CONTROLS) {
    for (const platform of ['linux', 'win32', 'darwin'] as const) {
      assert.equal(buildSshCommand(entityWith({ sshKeyPath: key }), platform), undefined, `${JSON.stringify(key)} on ${platform}`);
    }
  }
  assert.equal(buildSshCommand(entityWith({}), 'linux', { knownHostsFile: '/k\u0015h' }), undefined, 'the pin file');
  assert.equal(buildSshCommand(entityWith({}), 'linux', { remote: { command: 'echo a\u0015b', tty: false } }), undefined, 'the remote command');
  assert.equal(buildSshCommand(entityWith({}), 'linux', { remote: { command: 'echo a\nb', tty: false } }), undefined, 'a line feed in a word');
  assert.ok(buildSshCommand(entityWith({ sshKeyPath: '~/.ssh/id é' }), 'linux') !== undefined, 'a letter above U+00A0 is a letter');
});

for (const [name, shell, present] of SHELLS) {
  test(`T13 pty ${name} a control character in a key path runs nothing: the line is not composed, and the old spelling is shown to run it`, { skip: SUPPORTED && present ? false : 'skipped: needs util-linux script and the shell (Linux)' }, async () => {
    for (const [index, payload] of CONTROLS.slice(0, 3).entries()) {
      const dir = ownedDir(scope, `ptyControl${name}${index}`);
      const marker = path.join(dir, 'marker');
      const key = payload.split('MARKER').join(marker);
      // The companion: the line the old build composed (a single-quoted word holding the control character) runs the payload.
      const old = `${stubClient(dir)} -i '${key}'`;
      const ran = await typeInto([old], dir, 30_000, shell);
      assert.equal(ran.timedOut, false, ran.output);
      const reached = fs.existsSync(marker);
      fs.rmSync(marker, { force: true });
      assert.equal(buildSshCommand(entityWith({ sshKeyPath: key }), 'linux', { program: stubClient(dir) }), undefined, 'the road composes nothing');
      assert.equal(fs.existsSync(marker), false, 'nothing was typed, so nothing ran');
      if (index === 0) {
        assert.equal(reached, true, `measured: Ctrl-U erases the typed stub and the rest runs in ${name}`);
      }
    }
  });
}
