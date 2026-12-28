import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { TestContext, test } from 'node:test';
import { sessionRemoteCommand } from '../sshSessionCommand';
import { SHELL_TIMEOUT_MS, dirOf, shellPath, skipUnless } from './remoteShellHarness';

// PLAN_session_start_login_shell.md D1: the command of a start, run by REAL shells. ssh hands the text to the account's shell,
// tmux runs the words after `--`, and only the login shell reads `~/.profile`. The `tmux` here is a script that executes those
// words, on a PATH of its own with a `HOME` of its own and a cleared environment: no tmux server is reached.

const ID = '123e4567-e89b-12d3-a456-426614174000';
const POSIX_ONLY = process.platform === 'win32' ? 'a POSIX host runs this command: no /bin/sh on Windows' : false;

/** `claude` records its words, one call a line, and ends with `resumeCode` when it was asked to resume. */
const CLAUDE = '#!/bin/sh\nprintf \'%s \' "$@" >> "$HOME/calls"\nprintf \'|%s\\n\' "$PWD" >> "$HOME/calls"\ncase "$*" in *--resume*) exit $(cat "$HOME/resume-code");; esac\n';
const TMUX = '#!/bin/sh\nwhile [ "$1" != -- ]; do [ "$1" = -c ] && cd "$2"; shift; done\nshift\nexec "$@"\n';

interface Host {
  home: string;
  run: (start: Record<string, unknown>, shell?: string, outer?: string) => { status: number | null; calls: string[]; stderr: string };
}

/** A host whose `claude` is on the PATH of `~/.profile` only — the native install of Claude Code. */
function host(t: TestContext, claude = true): Host {
  const home = dirOf(t, 'home');
  const bin = dirOf(t, 'tmux');
  const own = path.join(home, '.local', 'bin');
  fs.mkdirSync(own, { recursive: true });
  fs.writeFileSync(path.join(home, '.profile'), 'PATH="$HOME/.local/bin:$PATH"\n');
  fs.writeFileSync(path.join(home, 'resume-code'), '0');
  fs.writeFileSync(path.join(bin, 'tmux'), TMUX, { mode: 0o755 });
  if (claude) {
    fs.writeFileSync(path.join(own, 'claude'), CLAUDE, { mode: 0o755 });
  }
  const run: Host['run'] = (start, shell = '/bin/sh', outer = '/bin/sh') => {
    const command = sessionRemoteCommand({ session: 'work', mode: 'create-or-attach', start: { program: 'claude', ...start } });
    const env = { HOME: home, PATH: `${bin}:/usr/bin:/bin`, SHELL: shell, TMUX_TMPDIR: home };
    const done = spawnSync(outer, ['-c', command], { env, cwd: home, encoding: 'utf8', timeout: SHELL_TIMEOUT_MS });
    const log = path.join(home, 'calls');
    const calls = fs.existsSync(log) ? fs.readFileSync(log, 'utf8').split('\n').filter((line) => line !== '') : [];
    return { status: done.status, calls, stderr: done.stderr };
  };
  return { home, run };
}

test('claude that only ~/.profile puts on PATH is started, in the folder, with the id and the name', { skip: POSIX_ONLY }, (t) => {
  const h = host(t);
  const folder = path.join(h.home, 'my app');
  fs.mkdirSync(folder);

  const result = h.run({ sessionId: ID, name: 'work', folder });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [`--session-id ${ID} --name work |${folder}`]);
});

for (const shell of ['bash', 'zsh']) {
  test(`the login shell ${shell} starts it too`, { skip: POSIX_ONLY || skipUnless(shell) }, (t) => {
    const h = host(t);
    // zsh reads ~/.zprofile as a login shell, not ~/.profile.
    fs.copyFileSync(path.join(h.home, '.profile'), path.join(h.home, '.zprofile'));

    const result = h.run({ name: 'n' }, shellPath(shell) as string);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.calls.length, 1);
  });
}

test('an empty SHELL falls back to sh', { skip: POSIX_ONLY }, (t) => {
  const result = host(t).run({}, '');

  assert.equal(result.status, 0, result.stderr);
  assert.equal(result.calls.length, 1);
});

for (const outer of ['bash', 'zsh', 'fish', 'tcsh']) {
  test(`an account whose shell is ${outer} reads the same words`, { skip: POSIX_ONLY || skipUnless(outer) }, (t) => {
    const result = host(t).run({ sessionId: ID, resumeIfSaved: true }, '/bin/sh', shellPath(outer) as string);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.calls.length, 1);
  });
}

// tcsh and csh take `-l` only as their sole flag, so for an account on one of them the login shell of a start is sh. The stand-in refuses as they do.
for (const name of ['tcsh', 'csh']) {
  test(`an account whose SHELL is ${name} still has claude started, through sh as the login shell`, { skip: POSIX_ONLY }, (t) => {
    const fake = path.join(dirOf(t, name), name);
    fs.writeFileSync(fake, '#!/bin/sh\necho "Unknown option: -l" >&2\nexit 1\n', { mode: 0o700 });

    const result = host(t).run({ name: 'n' }, fake);

    assert.equal(result.status, 0, result.stderr);
    assert.equal(result.calls.length, 1);
  });
}

test('a host without claude ends with 127', { skip: POSIX_ONLY }, (t) => {
  assert.equal(host(t, false).run({}).status, 127);
  assert.equal(host(t, false).run({ sessionId: ID, resumeIfSaved: true }).status, 127);
});

test('resumeIfSaved: a conversation that resumes is the only call', { skip: POSIX_ONLY }, (t) => {
  const h = host(t);

  const result = h.run({ sessionId: ID, resumeIfSaved: true, name: 'n' });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [`--resume ${ID} --name n |${h.home}`]);
});

test('resumeIfSaved: when the resume ends with an error, a new conversation is started with that id and name', { skip: POSIX_ONLY }, (t) => {
  const h = host(t);
  fs.writeFileSync(path.join(h.home, 'resume-code'), '1');

  const result = h.run({ sessionId: ID, resumeIfSaved: true, name: 'n' });

  assert.equal(result.status, 0, result.stderr);
  assert.deepEqual(result.calls, [`--resume ${ID} --name n |${h.home}`, `--session-id ${ID} --name n |${h.home}`]);
});
