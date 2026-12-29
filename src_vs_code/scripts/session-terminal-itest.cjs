// Integration test of the session terminal's ssh (PLAN_open_terminal_attaches_a_session.md §8, S2): a REAL `ssh` started with the argv the
// product builds (`buildSshArgv` from `out/sshCommand.js` and `sessionRemoteCommand` from `out/sshSessionCommand.js`), a REAL `sshd -d` and a
// REAL `tmux`, with the client inside a pty (util-linux `script`), because `ssh -t` and `tmux` need a terminal on the client side.
//
//   npm run compile && node scripts/session-terminal-itest.cjs        (`npm run itest:session-terminal`)
//
// What a unit test cannot show: what the command of `creds_end_session` does on a real host:
//
//   T10 it ends exactly that session (two sessions, itest-a and itest-b, are made first by logins of the product's argv, then detached),
//       and every other session is still there.
//
// The words of the argv are the product's own. The harness adds only `-F <empty file>` in front (the person's ~/.ssh/config must not change a
// leg) and an entry whose key and pin are the rig's. Each login has its own `sshd -d` (it serves ONE connection), which sets `TMUX_TMPDIR`
// to a folder of the rig through `SetEnv` (and `HOME` to an empty one, so no ~/.tmux.conf of the person's is read), so the tmux server of this run
// is a private one and the person's own tmux is never touched.
// POSIX only. A missing `sshd`, `tmux` or `script` prints a skip.
const fs = require('node:fs');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { SSHD, launch, startSshd, endChild } = require('./itestSshd.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const { ownedDir, shortSocketRoot } = require('./lib/leftovers.cjs');
const { ME, keygen, within } = require('./itestBridgedRig.cjs');

const OUT = path.join(__dirname, '..', 'out');
/** How long one login may take to end, or to show what it waits for. A run that needs more is a failure of the run. */
const END_MS = 25_000;
const SHOW_MS = 15_000;
const DETACH = '\u0002d'; // Ctrl-B, d

let fails = 0;
function check(what, ok, extra) {
  const why = ok || extra === undefined ? '' : `  (${extra})`;
  console.log(`${ok ? '  ok' : 'FAIL'}  ${what}${why}`);
  if (!ok) {
    fails += 1;
  }
}

/** A prerequisite that is missing: a FAIL on CI, a SKIP elsewhere (`SKIP — ` is the form `run-itests.mjs` reads). `true` when the run may go on. */
function needs(what, present, fix) {
  if (present) {
    return true;
  }
  if (process.env.CI === 'true') {
    check(`${what} is there`, false, `${fix} - a skipped live check on the runner proves nothing`);
  } else {
    console.log(`SKIP — ${what} is missing: ${fix}`);
  }
  return false;
}

/** Whether a program of this name is on the PATH (a test of the file, never a run of it). */
function onPath(name) {
  return (process.env.PATH ?? '').split(path.delimiter).some((folder) => folder !== '' && fs.existsSync(path.join(folder, name)));
}

/** A single quote inside a single-quoted shell word: close, escape, reopen. */
const ESCAPED_QUOTE = String.raw`'\''`;
const shq = (word) => `'${word.replaceAll("'", ESCAPED_QUOTE)}'`;
const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Resolves true when `pattern` is in the client's output, false after `ms`, or when the client has ended without it. */
async function shows(client, pattern, ms = SHOW_MS) {
  const deadline = Date.now() + ms;
  while (Date.now() < deadline) {
    if (pattern.test(client.stdout)) {
      return true;
    }
    if (client.exited) {
      return pattern.test(client.stdout);
    }
    await sleep(100);
  }
  return false;
}

/** What the rig has: the folders, the two keys, the config that hides the person's, the private tmux. */
async function makeRig(scope) {
  const dir = ownedDir(scope, 'sessterm', { parent: shortSocketRoot() });
  const tmuxDir = path.join(dir, 'tmux');
  fs.mkdirSync(tmuxDir, { recursive: true, mode: 0o700 });
  // The host's HOME is an empty folder of the rig: tmux reads ~/.tmux.conf when its server starts, and a person's own `set -g prefix C-a` would make the
  // Ctrl-B d below do nothing. The product's own argv is not changed for it.
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { mode: 0o700 });
  const rig = { scope, dir, tmuxDir, home, key: path.join(dir, 'user_key'), hostKey: path.join(dir, 'host_key'), config: path.join(dir, 'ssh_config'), logins: 0 };
  for (const file of [rig.key, rig.hostKey]) {
    const failed = await keygen(file);
    if (failed !== undefined) {
      console.log(`rig: the throwaway key ${path.basename(file)} was not generated: ${failed}`);
    }
  }
  fs.writeFileSync(path.join(dir, 'authorized'), fs.readFileSync(`${rig.key}.pub`, 'utf8'));
  fs.writeFileSync(rig.config, 'Host *\n  IdentityAgent none\n  BatchMode yes\n  GlobalKnownHostsFile /dev/null\n');
  rig.socket = path.join(tmuxDir, `tmux-${process.getuid()}`, 'default');
  rig.env = { PATH: process.env.PATH, HOME: process.env.HOME, TERM: 'xterm', LANG: 'C', SHELL: '/bin/sh' };
  scope.after(() => tmux(rig, ['kill-server'], true));
  return rig;
}

/** One `tmux` of ours against the private server, by its socket (a `TMUX` of the person's own is never read). Failure answers `undefined`. */
function tmux(rig, args, quiet = false) {
  try {
    return execFileSync('tmux', ['-S', rig.socket, ...args], { encoding: 'utf8', env: rig.env, stdio: ['ignore', 'pipe', 'pipe'] }); // NOSONAR: the PATH's tmux is the tool under test
  } catch (error) {
    if (!quiet) {
      console.log(`       tmux ${args.join(' ')}: ${String(error.stderr ?? error).trim()}`);
    }
    return undefined;
  }
}

/** The private server's sessions, as `name id created`, one per line. */
const sessionsOf = (rig) => (tmux(rig, ['list-sessions', '-F', '#{session_name} #{session_id} #{session_created}'], true) ?? '').split('\n').filter((line) => line !== '');

/** The entry the product builds its argv from: the rig's key, the loopback address and the one `sshd -d` of this login. */
const entryOf = (rig, port) => ({ id: 'e1', name: 'the itest host', host: '127.0.0.1', port, user: ME, isSshEnabled: true, sshKeyPath: rig.key });

/**
 * One login: its own `sshd -d` (with the private tmux folder in its environment), the product's argv for `request`, and a real `ssh` of
 * that argv in a pty. Answers the client, the sshd and the argv; the caller drives the pty and reads the ending.
 */
async function login(rig, product, request) {
  rig.logins += 1;
  const sshdDir = path.join(rig.dir, `sshd-${rig.logins}`);
  fs.mkdirSync(sshdDir, { recursive: true });
  const started = await startSshd(rig.scope, sshdDir, rig.hostKey, path.join(rig.dir, 'authorized'), [`SetEnv TMUX_TMPDIR=${rig.tmuxDir} HOME=${rig.home} PATH=/usr/local/bin:/usr/bin:/bin`]);
  if (started.failure !== undefined) {
    console.log(`rig: the sshd of login ${rig.logins} did not start: ${started.failure}`);
    return undefined;
  }
  const argv = product.buildSshArgv(entryOf(rig, started.port), process.platform, {
    knownHostsFile: started.knownHosts,
    remote: { command: product.sessionRemoteCommand(request), tty: true },
  });
  if (!argv.ok) {
    console.log(`rig: the product's argv for login ${rig.logins} was not built: ${argv.reason}`);
    return undefined;
  }
  const words = [argv.program, '-F', rig.config, ...argv.args];
  const line = `stty rows 24 cols 80; exec ${words.map(shq).join(' ')}`;
  const client = launch(rig.scope, 'script', ['-qefc', line, '/dev/null'], { stdio: ['pipe', 'pipe', 'pipe'], env: rig.env });
  return { client, started, words };
}

/** Waits for the client to end; `timeout` (and the client ended by the harness) when it does not. */
const endOf = async (client) => {
  const code = await within(client.done, END_MS, 'timeout');
  await within(client.closed, 2000);
  return code;
};

/** A login that makes (or reaches) the session `name` and detaches: waits for its status bar, then Ctrl-B d. Answers the exit code. */
async function attachAndDetach(rig, product, request) {
  const one = await login(rig, product, request);
  if (one === undefined) {
    return { code: 'not started', out: '' };
  }
  if (!(await shows(one.client, new RegExp(String.raw`\[${request.session}\]`)))) {
    console.log(`rig: login ${rig.logins}: tmux did not show the status bar of "${request.session}": ${JSON.stringify(one.client.stdout.slice(-300))}`);
  }
  one.client.child.stdin.write(DETACH);
  const code = await endOf(one.client);
  await endChild(one.started.sshd);
  return { code, out: one.client.stdout };
}

/** One command on the host with no terminal, as the window runs the end of a session: its exit code and what it wrote. */
async function runOnHost(rig, product, command) {
  rig.logins += 1;
  const sshdDir = path.join(rig.dir, `sshd-${rig.logins}`);
  fs.mkdirSync(sshdDir, { recursive: true });
  const started = await startSshd(rig.scope, sshdDir, rig.hostKey, path.join(rig.dir, 'authorized'), [`SetEnv TMUX_TMPDIR=${rig.tmuxDir} HOME=${rig.home} PATH=/usr/local/bin:/usr/bin:/bin`]);
  if (started.failure !== undefined) {
    console.log(`rig: the sshd of command ${rig.logins} did not start: ${started.failure}`);
    return undefined;
  }
  const argv = product.buildSshArgv(entryOf(rig, started.port), process.platform, { knownHostsFile: started.knownHosts, remote: { command, tty: false } });
  if (!argv.ok) {
    console.log(`rig: the product's argv for command ${rig.logins} was not built: ${argv.reason}`);
    return undefined;
  }
  const client = launch(rig.scope, argv.program, ['-F', rig.config, ...argv.args], { stdio: ['ignore', 'pipe', 'pipe'], env: rig.env });
  const code = await endOf(client);
  await endChild(started.sshd);
  return { exitCode: typeof code === 'number' ? code : null, stdout: client.stdout, stderr: client.stderr, timedOut: code === 'timeout' };
}

/** T10: the end of a session, on the rig's private server: it takes that one session and no other. Two sessions are made first. */
async function endLegs(rig, product) {
  for (const session of ['itest-a', 'itest-b']) {
    await attachAndDetach(rig, product, { session, mode: 'create-or-attach' });
  }
  const others = () => sessionsOf(rig).filter((line) => !line.startsWith('itest-a '));
  const before = others();
  const ask = async () => {
    const run = await runOnHost(rig, product, product.endSessionCommand('itest-a'));
    return run === undefined ? 'not run' : product.endSessionAnswer('itest-a', { ...run, stdoutTruncated: false, stderrTruncated: false, durationMs: 0 }).outcome;
  };
  check('T10: there is a session itest-a to end', sessionsOf(rig).some((line) => line.startsWith('itest-a ')), JSON.stringify(sessionsOf(rig)));
  const first = await ask();
  console.log(`record (T10) ending it is answered ${JSON.stringify(first)}`);
  check('T10: that session is gone and every other one is still there', !sessionsOf(rig).some((line) => line.startsWith('itest-a ')) && JSON.stringify(others()) === JSON.stringify(before) && before.length > 0, JSON.stringify(sessionsOf(rig)));
}

harnessScope.run(async (scope) => {
  if (process.platform === 'win32') {
    console.log('SKIP — the session terminal harness needs sshd, tmux and a pty: POSIX only');
    return 0;
  }
  const ready = [
    needs('sshd', fs.existsSync(SSHD), 'install openssh-server'),
    needs('tmux', onPath('tmux'), 'install tmux'),
    needs('script (util-linux)', onPath('script'), 'install util-linux'),
    needs('ssh', onPath('ssh'), 'install openssh-client'),
    needs('out/sshCommand.js', fs.existsSync(path.join(OUT, 'sshCommand.js')), 'npm run compile'),
  ];
  if (!ready.every(Boolean)) {
    return 0;
  }
  const product = { ...require(path.join(OUT, 'sshCommand.js')), ...require(path.join(OUT, 'sshSessionCommand.js')), ...require(path.join(OUT, 'sshEndSession.js')) };
  const rig = await makeRig(scope);
  await endLegs(rig, product);
  console.log(fails === 0 ? '\nall checks passed' : `\n${fails} check(s) failed`);
  return fails === 0 ? 0 : 1;
});
