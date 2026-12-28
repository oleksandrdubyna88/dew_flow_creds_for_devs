// Integration test of the session terminal's ssh (PLAN_open_terminal_attaches_a_session.md §8, S2): a REAL `ssh` started with the argv the
// product builds (`buildSshArgv` from `out/sshCommand.js` and `sessionRemoteCommand` from `out/sshSessionCommand.js`), a REAL `sshd -d` and a
// REAL `tmux`, with the client inside a pty (util-linux `script`), because `ssh -t` and `tmux` need a terminal on the client side.
//
//   npm run compile && node scripts/session-terminal-itest.cjs        (`npm run itest:session-terminal`)
//
// What a unit test cannot show: how the process ENDS. The terminal tab of VS Code closes when ssh ends and shows ssh's exit code, so the
// four endings below are what a person sees:
//
//   T1  create-or-attach, then tmux detaches (Ctrl-B d): ssh ends with 0, and the session is still there;
//   T2  attach-only on a name that is not there: ssh ends with a code that is not 0 (tmux's 1), and no session was made;
//        its control: attach-only on a name that IS there attaches and detaches with 0, so T2 is not a command that always fails;
//   T3  create-or-attach twice on one name reaches the SAME session: the second login sees what the first typed, and there is still one;
//   T4  the connection is killed (the one `sshd -d` is killed): ssh ends with 255, and the session survives on the host;
//   T5  a NEW session with `start` runs `claude` (a fake one that ONLY the `~/.profile` of the host's login puts on PATH, as the default
//        install of Claude Code does; it logs its arguments and its folder) with `--resume <id>` in the folder, a folder with a space in its name;
//   T6  a second open of the same session with the same `start` only attaches: the fake is not started again, and still one session;
//   T7  a new session with `start` of the program alone runs `claude` with no argument;
//   T8  `sessionId` and `name` reach it as `--session-id` and `--name`;
//   T9  `resumeIfSaved`: a conversation that `--resume` does not find is started with `--session-id`, in the same new session;
//   T10 the command of `creds_end_session` ends exactly that session, and a second run of it is read as "not there".
//
// The words of the argv are the product's own. The harness adds only `-F <empty file>` in front (the person's ~/.ssh/config must not change a
// leg) and an entry whose key and pin are the rig's. Each login has its own `sshd -d` (it serves ONE connection), which sets `TMUX_TMPDIR`
// to a folder of the rig through `SetEnv` (and `HOME` to an empty one, so no ~/.tmux.conf of the person's is read), so the tmux server of this run
// is a private one and the person's own tmux is never touched.
// POSIX only. With `CI=true` a missing `sshd`, `tmux` or `script` FAILS; off CI it prints a skip.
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
/** The id the fake `claude` of the host does not know (T9). */
const NEVER_SAVED = '00000000-0000-4000-8000-000000000000';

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
  // The fake `claude` stands in for the real program, and only the `.profile` of the rig's HOME puts its folder on PATH: a shell that is not a
  // login shell does not find it. It is made inside this run's own folder (mode 0700, owned by this user, removed with the rig), so no other user can
  // write a program into it.
  const fakeBin = path.join(dir, 'fakebin');
  fs.mkdirSync(fakeBin, { mode: 0o700 });
  const startLog = path.join(dir, 'claude-starts.log');
  // The host's HOME is an empty folder of the rig: tmux reads ~/.tmux.conf when its server starts, and a person's own `set -g prefix C-a` would make the
  // Ctrl-B d of T1 do nothing and turn a healthy product red. The product's own argv is not changed for it.
  const home = path.join(dir, 'home');
  fs.mkdirSync(home, { mode: 0o700 });
  // The host's `claude`: it logs its arguments and its folder, says that it ran, and stays (a program that ended would close the session). Asked to
  // resume the id that was never saved, it ends with 1, as Claude Code does.
  fs.writeFileSync(path.join(fakeBin, 'claude'), `#!/bin/sh\nprintf 'args=%s|cwd=%s\\n' "$*" "$(pwd)" >> '${startLog}'\ncase "$*" in '--resume ${NEVER_SAVED}'*) exit 1;; esac\nprintf 'FAKE-CLAUDE-UP\\n'\nexec sleep 600\n`, { mode: 0o700 });
  fs.writeFileSync(path.join(home, '.profile'), `PATH=${shq(fakeBin)}:"$PATH"\nexport PATH\n`);
  const rig = { scope, dir, tmuxDir, home, fakeBin, startLog, key: path.join(dir, 'user_key'), hostKey: path.join(dir, 'host_key'), config: path.join(dir, 'ssh_config'), logins: 0 };
  for (const file of [rig.key, rig.hostKey]) {
    const failed = await keygen(file);
    check(`the throwaway key ${path.basename(file)} was generated`, failed === undefined, failed);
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

/** `ps` by its absolute path, so that no PATH lookup decides which program lists the children (Sonar S4036). */
const PS = ['/usr/bin/ps', '/bin/ps'].find((candidate) => fs.existsSync(candidate)) ?? '/usr/bin/ps';

/**
 * Kills the connection of a one-connection `sshd -d` the hard way. Since OpenSSH 10 the listener starts `sshd-session` for the login and
 * the connection is the CHILD's, so the children of the listener die first (`ps` names them), then the listener itself; an older `sshd -d`
 * serves in its own process and has no child. Answers how many children it killed (a record line).
 */
function killConnection(sshd) {
  const children = execFileSync(PS, ['-o', 'pid=', '--ppid', String(sshd.child.pid)], { encoding: 'utf8' }).split('\n').map((line) => Number(line.trim())).filter((pid) => pid > 0);
  for (const pid of children) {
    process.kill(pid, 'SIGKILL');
  }
  sshd.child.kill('SIGKILL');
  return children.length;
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
    check(`the sshd of login ${rig.logins} started`, false, started.failure);
    return undefined;
  }
  const argv = product.buildSshArgv(entryOf(rig, started.port), process.platform, {
    knownHostsFile: started.knownHosts,
    remote: { command: product.sessionRemoteCommand(request), tty: true },
  });
  if (!argv.ok) {
    check(`the product's argv for login ${rig.logins} was built`, false, argv.reason);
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

/** A login that is typed into and detached: waits for the status bar of `name`, runs `typed` (if any), then Ctrl-B d. Answers the exit code. */
async function attachAndDetach(rig, product, request, { typed, wait }) {
  const one = await login(rig, product, request);
  if (one === undefined) {
    return { code: 'not started', out: '' };
  }
  const bar = await shows(one.client, new RegExp(String.raw`\[${request.session}\]`));
  check(`login ${rig.logins}: tmux shows the status bar of "${request.session}"`, bar, JSON.stringify(one.client.stdout.slice(-300)));
  if (typed !== undefined) {
    one.client.child.stdin.write(typed);
  }
  if (wait !== undefined) {
    check(`login ${rig.logins}: the pane shows ${String(wait)}`, await shows(one.client, wait), JSON.stringify(one.client.stdout.slice(-300)));
  }
  one.client.child.stdin.write(DETACH);
  const code = await endOf(one.client);
  await endChild(one.started.sshd);
  return { code, out: one.client.stdout };
}

/** T1 and T3: a name made by the first call, reached again by the second. */
async function createThenAttach(rig, product) {
  const mine = { session: 'itest-a', mode: 'create-or-attach' };
  const first = await attachAndDetach(rig, product, mine, { typed: 'echo reached-$((20+22))\r', wait: /reached-42/ });
  check('T1: after the detach the ssh process ended with exit code 0', first.code === 0, JSON.stringify(first.code));
  check('T1: and said so (tmux\'s "[detached (from session itest-a)]")', /\[detached \(from session itest-a\)\]/.test(first.out), JSON.stringify(first.out.slice(-200)));
  const prefix = (tmux(rig, ['show-options', '-gv', 'prefix'], true) ?? '').trim();
  check('T1: the private tmux server runs with its default configuration (the person\'s own ~/.tmux.conf was not read)', prefix === 'C-b', JSON.stringify(prefix));
  const before = sessionsOf(rig);
  check('T1: the session is still on the host, one of them', before.length === 1 && before[0].startsWith('itest-a '), JSON.stringify(before));

  const second = await attachAndDetach(rig, product, mine, { wait: /reached-42/ });
  check('T3: the second create-or-attach ended with 0 as well', second.code === 0, JSON.stringify(second.code));
  check('T3: and it SAW what the first one typed (the same session)', /reached-42/.test(second.out));
  const after = sessionsOf(rig);
  check('T3: there is still one session, with the same id and the same creation time', after.length === 1 && after[0] === before[0], JSON.stringify([before, after]));
}

/** T2: attach-only on a name that is not there, and its control on a name that is. */
async function attachOnly(rig, product) {
  const missing = await login(rig, product, { session: 'itest-missing', mode: 'attach-only' });
  if (missing !== undefined) {
    const code = await endOf(missing.client);
    await endChild(missing.started.sshd);
    check('T2: attach-only on a missing name ended with a code that is not 0', typeof code === 'number' && code !== 0, JSON.stringify(code));
    console.log(`record (T2) the code is ${JSON.stringify(code)} (tmux's 1 is expected; 255 would be ssh's own failure)`);
    check('T2: and tmux said the session is not there', /can't find session/.test(missing.client.stdout), JSON.stringify(missing.client.stdout.slice(-200)));
    check('T2: and no session of that name was made', !sessionsOf(rig).some((line) => line.startsWith('itest-missing ')), JSON.stringify(sessionsOf(rig)));
  }
  const present = await attachAndDetach(rig, product, { session: 'itest-a', mode: 'attach-only' }, { wait: /reached-42/ });
  check('T2 control: attach-only on a name that IS there attaches and, detached, ends with 0', present.code === 0, JSON.stringify(present.code));
}

/** T4: the connection dies while the session is open. */
async function killedConnection(rig, product) {
  const one = await login(rig, product, { session: 'itest-b', mode: 'create-or-attach' });
  if (one === undefined) {
    return;
  }
  check('T4: tmux shows the status bar of "itest-b" before the kill', await shows(one.client, /\[itest-b\]/), JSON.stringify(one.client.stdout.slice(-300)));
  console.log(`record (T4) the connection was ${killConnection(one.started.sshd)} child process(es) of the listener, and the listener`);
  const code = await endOf(one.client);
  check('T4: the killed connection ended ssh with 255', code === 255, JSON.stringify(code));
  console.log(`record (T4) ssh said: ${JSON.stringify(one.client.stdout.trim().split(/\r?\n/).slice(-2).join(' | '))}`);
  check('T4: and the session survives on the host (tmux is not the connection)', sessionsOf(rig).some((line) => line.startsWith('itest-b ')), JSON.stringify(sessionsOf(rig)));
}

/** The lines the fake `claude` logged: one per start. */
const startsOf = (rig) => (fs.existsSync(rig.startLog) ? fs.readFileSync(rig.startLog, 'utf8').split('\n').filter((line) => line !== '') : []);

/** T5 and T6: a new session runs the fake `claude` in the folder, and a second open of it only attaches. */
async function startLegs(rig, product) {
  const folder = path.join(rig.dir, 'work dir');
  fs.mkdirSync(folder);
  const id = '123e4567-e89b-12d3-a456-426614174000';
  const request = { session: 'itest-c', mode: 'create-or-attach', start: { program: 'claude', resume: id, folder } };
  console.log(`record (T5) the remote command is ${JSON.stringify(product.sessionRemoteCommand(request))}`);
  const first = await attachAndDetach(rig, product, request, { wait: /FAKE-CLAUDE-UP/ });
  check('T5: the new session ended its login with 0 on a detach', first.code === 0, JSON.stringify(first.code));
  check('T5: the fake claude ran once, with --resume and the id, in the folder (the one with a space)', JSON.stringify(startsOf(rig)) === JSON.stringify([`args=--resume ${id}|cwd=${folder}`]), JSON.stringify(startsOf(rig)));
  const before = sessionsOf(rig).filter((line) => line.startsWith('itest-c '));

  const second = await attachAndDetach(rig, product, request, { wait: /FAKE-CLAUDE-UP/ });
  check('T6: the second open ended with 0', second.code === 0, JSON.stringify(second.code));
  check('T6: and it SAW the program of the first (the same session)', /FAKE-CLAUDE-UP/.test(second.out));
  check('T6: the fake claude was NOT started again', startsOf(rig).length === 1, JSON.stringify(startsOf(rig)));
  check('T6: there is still one session of that name, the same one', before.length === 1 && JSON.stringify(sessionsOf(rig).filter((line) => line.startsWith('itest-c '))) === JSON.stringify(before), JSON.stringify(sessionsOf(rig)));

  const bare = await attachAndDetach(rig, product, { session: 'itest-d', mode: 'create-or-attach', start: { program: 'claude' } }, { wait: /FAKE-CLAUDE-UP/ });
  check('T7: a new session with the program alone ended its login with 0 on a detach', bare.code === 0, JSON.stringify(bare.code));
  check('T7: and the fake claude ran with no argument', startsOf(rig).length === 2 && startsOf(rig)[1].startsWith('args=|cwd='), JSON.stringify(startsOf(rig)));
}

/** T8 and T9: the name and the id a new conversation gets, and the start of one that was never saved. */
async function namedStartLegs(rig, product) {
  const id = '223e4567-e89b-12d3-a456-426614174000';
  const named = await attachAndDetach(rig, product, { session: 'itest-e', mode: 'create-or-attach', start: { program: 'claude', sessionId: id, name: 'work-e' } }, { wait: /FAKE-CLAUDE-UP/ });
  check('T8: a new session with sessionId and name ended its login with 0 on a detach', named.code === 0, JSON.stringify(named.code));
  check('T8: and the fake claude got --session-id and --name', startsOf(rig).at(-1)?.startsWith(`args=--session-id ${id} --name work-e|`) === true, JSON.stringify(startsOf(rig)));

  const before = startsOf(rig).length;
  const request = { session: 'itest-f', mode: 'create-or-attach', start: { program: 'claude', sessionId: NEVER_SAVED, name: 'work-f', resumeIfSaved: true } };
  console.log(`record (T9) the remote command is ${JSON.stringify(product.sessionRemoteCommand(request))}`);
  const fallen = await attachAndDetach(rig, product, request, { wait: /FAKE-CLAUDE-UP/ });
  check('T9: a conversation that was never saved is started: the login ended with 0 on a detach', fallen.code === 0, JSON.stringify(fallen.code));
  const ran = startsOf(rig).slice(before).map((line) => line.split('|')[0]);
  check('T9: the resume was tried first, then the start with that id', JSON.stringify(ran) === JSON.stringify([`args=--resume ${NEVER_SAVED} --name work-f`, `args=--session-id ${NEVER_SAVED} --name work-f`]), JSON.stringify(ran));
}

/** One command on the host with no terminal, as the window runs the end of a session: its exit code and what it wrote. */
async function runOnHost(rig, product, command) {
  rig.logins += 1;
  const sshdDir = path.join(rig.dir, `sshd-${rig.logins}`);
  fs.mkdirSync(sshdDir, { recursive: true });
  const started = await startSshd(rig.scope, sshdDir, rig.hostKey, path.join(rig.dir, 'authorized'), [`SetEnv TMUX_TMPDIR=${rig.tmuxDir} HOME=${rig.home} PATH=/usr/local/bin:/usr/bin:/bin`]);
  if (started.failure !== undefined) {
    check(`the sshd of command ${rig.logins} started`, false, started.failure);
    return undefined;
  }
  const argv = product.buildSshArgv(entryOf(rig, started.port), process.platform, { knownHostsFile: started.knownHosts, remote: { command, tty: false } });
  if (!argv.ok) {
    check(`the product's argv for command ${rig.logins} was built`, false, argv.reason);
    return undefined;
  }
  const client = launch(rig.scope, argv.program, ['-F', rig.config, ...argv.args], { stdio: ['ignore', 'pipe', 'pipe'], env: rig.env });
  const code = await endOf(client);
  await endChild(started.sshd);
  return { exitCode: typeof code === 'number' ? code : null, stdout: client.stdout, stderr: client.stderr, timedOut: code === 'timeout' };
}

/** T10: the end of a session, on the rig's private server: it takes that one session and no other. */
async function endLegs(rig, product) {
  const others = () => sessionsOf(rig).filter((line) => !line.startsWith('itest-a '));
  const before = others();
  const ask = async () => {
    const run = await runOnHost(rig, product, product.endSessionCommand('itest-a'));
    return run === undefined ? 'not run' : product.endSessionAnswer('itest-a', { ...run, stdoutTruncated: false, stderrTruncated: false, durationMs: 0 }).outcome;
  };
  check('T10: there is a session itest-a to end', sessionsOf(rig).some((line) => line.startsWith('itest-a ')), JSON.stringify(sessionsOf(rig)));
  const first = await ask();
  check('T10: ending it is answered "ended"', first === 'ended', first);
  check('T10: that session is gone and every other one is still there', !sessionsOf(rig).some((line) => line.startsWith('itest-a ')) && JSON.stringify(others()) === JSON.stringify(before) && before.length > 0, JSON.stringify(sessionsOf(rig)));
  const second = await ask();
  check('T10: ending it again is answered "not_there"', second === 'not_there', second);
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
    return fails === 0 ? 0 : 1;
  }
  const product = { ...require(path.join(OUT, 'sshCommand.js')), ...require(path.join(OUT, 'sshSessionCommand.js')), ...require(path.join(OUT, 'sshEndSession.js')) };
  const rig = await makeRig(scope);
  await createThenAttach(rig, product);
  await attachOnly(rig, product);
  await killedConnection(rig, product);
  await startLegs(rig, product);
  await namedStartLegs(rig, product);
  await endLegs(rig, product);
  console.log(fails === 0 ? '\nall checks passed' : `\n${fails} check(s) failed`);
  return fails === 0 ? 0 : 1;
});
