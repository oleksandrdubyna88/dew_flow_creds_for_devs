// Section 9 of `ssh-agent-itest.cjs` (G2, `PLAN_bridge_no_connection_sharing.md` §7.4), in a file of its own so that script stays
// under the 800-line limit.
//
// The extension's own `ssh` calls must share no connection, whatever the laptop's `~/.ssh/config` says. The product sends
// `NO_CONNECTION_SHARING` (`sshExecCommand.ts`: `ControlPath=none`, `ControlMaster=no`) in the tunnel of a Remote Bridge and in every
// run, and a unit test can only show that the options are IN the argv (`testing.md`: a sent option is not a measured protection).
// So this asks a real `ssh` and real `sshd -d` runs, under a config file with `ControlMaster auto`, a FIXED `ControlPath` and a
// finite `ControlPersist`:
//   P-B  the production tunnel: it serves the forward while it runs, and `stop()` ends the forward;
//   P-D1 with a master on sshd A up (opened as a person would, a plain `ssh`), the production tunnel for an sshd B of its own: the
//        forward is served, `stop()` ends it.
//
// POSIX only, like sections 5, 7 and 8; with `CI=true` a missing sshd FAILS. `sshd -d` serves one connection, so every leg that
// connects has an sshd of its own. A tunnel is started by the product's own `SshBridgeManager` and `bridgeSpawner`, so `stop()` is
// the product's. Teardown: the tunnels, the master, every sshd by its pid, the listener, the folder. A master that outlives a killed run ends by itself: `ControlPersist` is 60 s here, never `yes`.
const fs = require('fs');
const net = require('node:net');
const os = require('os');
const path = require('path');
const { execFile } = require('node:child_process');
const { SSHD, launch, startSshd, endChild, checkedPinOf } = require('./itestSshd.cjs');
const { ownedDir, shortSocketRoot } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');

/** What the test's listener answers: a forward is SERVED when this line is read through the remote socket. */
const LINE = 'creds-g2-forward\n';

const destination = `${os.userInfo().username}@127.0.0.1`;

/** The PATH's OpenSSH tool with `args`; resolves its trimmed stderr on failure, `undefined` on success. */
function tool(name, args, env) {
  return new Promise((resolve) => {
    // The PATH lookup is on purpose, as in section 8: the PATH's OpenSSH tools are the ones the extension starts.
    execFile(name, args, { timeout: 15_000, env }, (error, _out, stderr) => { // NOSONAR: a CI rig, the PATH's OpenSSH is the tool under test (see above)
      resolve(error ? String(stderr).trim() || String(error) : undefined);
    });
  });
}

/** Resolves `true` when `probe()` is true, `false` when `ms` have passed first. Polls every 50 ms. */
async function within(ms, probe) {
  const deadline = Date.now() + ms;
  while (!(await probe())) {
    if (Date.now() >= deadline) {
      return false;
    }
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return true;
}

/** One connect to the remote end of a forward: the text read through it, or the error's code. Bounded: 5 s. */
function readThrough(socketPath) {
  return new Promise((resolve) => {
    const socket = net.connect(socketPath);
    let text = '';
    const timer = setTimeout(() => socket.destroy(new Error('timeout')), 5_000);
    socket.on('data', (chunk) => {
      text += chunk;
    });
    socket.on('error', (error) => {
      text = `error: ${error.code ?? error.message}`;
    });
    socket.on('close', () => {
      clearTimeout(timer);
      resolve(text);
    });
  });
}

/** Whether the forward behind `socketPath` is served now. */
const served = async (socketPath) => (await readThrough(socketPath)) === LINE;

/** The last lines of a started sshd's stderr, for a failure message. */
const sshdTail = (started) => started.sshd.stderr.trim().split(/\r?\n/).slice(-12).join('\n');

/** The entry the production argv is built for: the loopback address, this user and the sshd's port. */
const entityOn = (port) => ({ id: 'e-nsh', name: 'nsh', host: '127.0.0.1', user: os.userInfo().username, port, isSshEnabled: true });

/** A throwaway sshd in a folder of its own; a rig that cannot start one throws (the legs it serves would otherwise print nothing). */
async function sshdFor(rig, name) {
  const dir = path.join(rig.dir, name);
  fs.mkdirSync(dir);
  const started = await startSshd(rig.scope, dir, rig.hostKey, rig.authorizedKeys);
  if (started.failure !== undefined) {
    await endChild(started.sshd);
    throw new Error(`rig: the sshd of ${name} did not start: ${started.failure}`);
  }
  return started;
}

/** A config as a laptop that shares connections has it, with a control path of its own. `ControlPersist` is finite on purpose. */
function sharingConfig(rig, name) {
  const config = path.join(rig.dir, `${name}.config`);
  const control = path.join(rig.dir, `${name}.cm`);
  fs.writeFileSync(config, `Host *\n  ControlMaster auto\n  ControlPath ${control}\n  ControlPersist 60\n`);
  return { config, control };
}

/** The production argv of a tunnel to `started`, whose forward ends at the test's listener. */
async function tunnelArgv(rig, started, remote) {
  const { buildBridgeArgv } = require(path.join(rig.out, 'sshBridge.js'));
  const { isSafeSshTarget } = require(path.join(rig.out, 'sshCommand.js'));
  const options = { port: rig.listenerPort, remote: { path: remote }, keyPath: rig.userKey, knownHostsFile: await checkedPinOf(rig.out, started.knownHosts), auth: 'key' };
  return buildBridgeArgv(entityOn(started.port), options, isSafeSshTarget);
}

/**
 * A tunnel started as the product starts one: `SshBridgeManager.start` over `bridgeSpawner`. The fixture is built whole and
 * never assigned to: `exit()` reads `'running'` until `exited` settles; what the reporter is told is printed as an info line.
 */
function startTunnel(rig, config, argv, remote) {
  const { SshBridgeManager } = require(path.join(rig.out, 'sshBridgeManager.js'));
  const { bridgeSpawner } = require(path.join(rig.out, 'bridgeSpawner.js'));
  let exitCode = 'running'; // a number or null once `exited` settles (compared as text, so a static reader sees no constant)
  const manager = new SshBridgeManager(bridgeSpawner({ report: (error) => console.log(`info  the tunnel reported: ${error}`) }));
  rig.scope.after(() => manager.dispose()); // a signal in the middle of a leg ends the tunnel too
  const bridge = manager.start('nsh', remote, 'ssh', ['-F', config, ...argv], rig.env);
  const exited = bridge.process.exited.then((code) => {
    exitCode = code;
  });
  return { remote, manager, exited, exit: () => exitCode };
}

/** Resolves when `promise` has, or `ms` after this call — whichever is first; the timer does not outlive the race. */
function settledAfter(promise, ms) {
  let timer;
  const bound = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, bound]).finally(() => clearTimeout(timer));
}

/** A production tunnel that is up: the forward is served WHILE the spawned ssh runs, and `stop()` ends both. Used by P-B and P-D1. */
async function tunnelLivesAndDies(check, rig, name, config, started) {
  const remote = path.join(rig.dir, `${name}.sock`);
  const tunnel = startTunnel(rig, config, await tunnelArgv(rig, started, remote), remote);
  const up = await within(10_000, () => tunnel.exit() !== 'running' || served(remote));
  check(`${name}: the production tunnel serves the forward while its ssh runs`, up && tunnel.exit() === 'running' && (await served(remote)), `exit ${tunnel.exit()}; read ${JSON.stringify(await readThrough(remote))}\n${sshdTail(started)}`);
  tunnel.manager.stop('nsh');
  await settledAfter(tunnel.exited, 5_000);
  check(`${name}: and after stop() the forward is not served`, await within(3_000, async () => !(await served(remote))), await readThrough(remote));
}

/** P-B: no master before. */
async function productionTunnel(check, rig) {
  const started = await sshdFor(rig, 'p-b');
  const { config } = sharingConfig(rig, 'p-b');
  try {
    await tunnelLivesAndDies(check, rig, 'P-B', config, started);
  } finally {
    await endChild(started.sshd);
  }
}

/**
 * The master: a plain ssh to A under the sharing config, as a person opens one, held open until the group is over. Its remote command is
 * `cat` and its stdin is a pipe that this process holds: the command ends when that pipe or the connection ends, so no remote process of the
 * rig outlives the leg (a `sleep` would be reparented when its sshd goes, and live on for its whole time).
 */
async function startMaster(rig, a, mux) {
  const argv = ['-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${a.knownHosts}`, '-i', rig.userKey, '-p', String(a.port), destination, 'cat'];
  const master = launch(rig.scope, 'ssh', ['-F', mux.config, ...argv], { env: rig.env, stdio: ['pipe', 'pipe', 'pipe'] });
  return { master, up: await within(15_000, () => fs.existsSync(mux.control)) };
}

/** P-D1: with the master up, the production tunnel logs in to B by itself. */
async function productionBesideMaster(check, group) {
  const b = await sshdFor(group.rig, 'p-d1');
  try {
    await tunnelLivesAndDies(check, group.rig, 'P-D1', group.mux.config, b);
  } finally {
    await endChild(b.sshd);
  }
}

/** The master group: one master on A, then P-D1 with an sshd B of its own. A master that does not come up is a rig fault (P-D1 would then measure nothing beside it). */
async function masterGroup(check, rig) {
  const a = await sshdFor(rig, 'a');
  const mux = sharingConfig(rig, 'mux');
  let master;
  try {
    const started = await startMaster(rig, a, mux);
    master = started.master;
    if (!started.up) {
      throw new Error(`rig: the master connection to A did not come up: ${master.stderr.trim()}\n${sshdTail(a)}`);
    }
    await productionBesideMaster(check, { rig, a, mux });
  } finally {
    if (master !== undefined) {
      await endChild(master);
    }
    await endChild(a.sshd);
  }
}

/** The keys: a host key and the user's key, which is the one authorized key. */
async function makeKeys(rig) {
  const keygen = (file) => tool('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file]);
  const failed = (await keygen(rig.hostKey)) ?? (await keygen(rig.userKey));
  if (failed !== undefined) {
    throw new Error(`rig: the throwaway keys were not generated: ${failed}`);
  }
  fs.writeFileSync(rig.authorizedKeys, fs.readFileSync(`${rig.userKey}.pub`, 'utf8'));
}

/** The loopback listener every forward ends at; it answers one known line and closes. */
function startListener(rig) {
  const listener = net.createServer((socket) => socket.end(LINE));
  rig.scope.after(() => new Promise((resolve) => listener.close(resolve)));
  return new Promise((resolve, reject) => {
    listener.once('error', reject);
    listener.listen(0, '127.0.0.1', () => resolve(listener.address().port));
  });
}

async function liveNoSharing(check, out) {
  if (process.platform === 'win32') {
    console.log('skip  live no-connection-sharing legs — POSIX only (a unix-socket forward and sshd)');
    return;
  }
  if (!fs.existsSync(SSHD)) {
    if (process.env.CI === 'true') {
      check('the live no-connection-sharing legs ran', false, `${SSHD} is missing — a skipped live check on the runner proves nothing`);
    } else {
      console.log('skip  live no-connection-sharing legs — sshd not installed');
    }
    return;
  }
  // Its own scope, registered in the module scope at once (a signal in this section closes it too), closed in the `finally` below. The folder
  // holds unix sockets, so it is made under the short socket root.
  const section = harnessScope.sectionScope();
  const dir = ownedDir(section, 'nsh', { parent: shortSocketRoot() });
  const { SSH_AUTH_SOCK: _own, ...env } = process.env; // no agent of the person's
  try {
    const keyed = {
      dir, scope: section, out, env, hostKey: path.join(dir, 'host_key'), userKey: path.join(dir, 'user_key'), authorizedKeys: path.join(dir, 'authorized_keys'),
    };
    await makeKeys(keyed);
    const rig = { ...keyed, listenerPort: await startListener(keyed) }; // a new object: the first one is not changed once it is handed on

    await productionTunnel(check, rig);
    await masterGroup(check, rig);
  } finally {
    await section.close(); // the folder goes last: the children hold files in it, and the section ended them first
  }
}

module.exports = { liveNoSharing, tool, within, settledAfter };
