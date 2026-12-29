// Section 8 of `ssh-agent-itest.cjs` (Amendment 2 B.3, Amendment 3 C.1), in a file of its own so that script stays under the
// 800-line limit.
//
// A bridged call must be ONE fresh connection that forwards nothing, whatever the laptop's `~/.ssh/config` says. The product
// sends `BRIDGED_SSH_OPTIONS` (`sshExecCommand.ts`: `ForwardAgent=no`, `ControlPath=none`, `ControlMaster=no`,
// `ClearAllForwardings=yes`, `ForwardX11=no`, `Tunnel=no`), and a unit test can only show that the options are IN the argv
// (`testing.md`: a sent option is not a measured protection). So this asks a real `ssh` and a real `sshd -d`:
//   legs 1-2: a config file that says `Host * / ForwardAgent yes`, a live `SSH_AUTH_SOCK` and the remote command
//     `printenv SSH_AUTH_SOCK`: the output is non-empty WITHOUT the options (the control: this rig can forward at all) and,
//     WITH them, printenv answers 1 (its own exit code for an unset variable) and prints nothing.
//
// POSIX only, like sections 5 and 7; with `CI=true` a missing sshd FAILS. `sshd -d` serves one connection, so each leg
// that connects has its own run. The real `ssh-agent` is the one forwarded; teardown is the clients, sshd by its pid, the
// agent, the folder.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { execFile } = require('node:child_process');
const { SSHD, launch, startSshd, endChild, checkedPinOf } = require('./itestSshd.cjs');
const { ownedDir, shortSocketRoot } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');

function keygen(file) {
  return new Promise((resolve) => {
    // The PATH lookup below is on purpose: this is a CI rig that needs the OpenSSH client and server installed, as `ssh-agent-itest.cjs` does for the same tool: the PATH's `ssh-keygen` IS the thing under test, and pinning a path would test another one.
    execFile('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file], { timeout: 15_000 }, (error, _out, stderr) => { // NOSONAR: a CI rig, the PATH's ssh-keygen is the tool under test (see above)
      resolve(error ? String(stderr).trim() || String(error) : undefined);
    });
  });
}

async function socketAppears(file, deadline) {
  if (fs.existsSync(file)) {
    return true;
  }
  if (Date.now() >= deadline) {
    return false;
  }
  await new Promise((resolve) => setTimeout(resolve, 50));
  return socketAppears(file, deadline);
}

/** The last lines of a started sshd's stderr, for a failure message. */
const sshdTail = (started) => started.sshd.stderr.trim().split(/\r?\n/).slice(-12).join('\n');

/** The entry the production argv is built for: the loopback address, this user and the sshd's port. */
const entityOn = (port) => ({ id: 'e-fwd', name: 'fwd', host: '127.0.0.1', user: os.userInfo().username, port, isSshEnabled: true });

/** Resolves when `promise` has, or `ms` after this call — whichever is first; the timer does not outlive the race. */
function settledAfter(promise, ms) {
  let timer;
  const bound = new Promise((resolve) => {
    timer = setTimeout(resolve, ms);
  });
  return Promise.race([promise, bound]).finally(() => clearTimeout(timer));
}

/** A real ssh with `argv` under `config` (no `-F` is added when `config` is undefined: the argv names its own), the agent in its environment; what it answered, and the sshd it spoke to. */
async function runClient(rig, config, argv, started, options = {}) {
  const client = launch(rig.scope, 'ssh', config === undefined ? argv : ['-F', config, ...argv], { env: { ...process.env, SSH_AUTH_SOCK: rig.agentSocket }, ...options });
  let timer;
  try {
    const timeout = new Promise((resolve) => {
      timer = setTimeout(resolve, 20_000, 'timeout');
    });
    const code = await Promise.race([client.done, timeout]);
    await settledAfter(client.closed, 2000); // output that arrived between `exit` and `close`; bounded, a grandchild holding the pipe must not hang the leg
    return { code, stdout: client.stdout.trim(), detail: `${client.stderr.trim()}\n--- sshd -d, last lines ---\n${sshdTail(started)}` };
  } finally {
    clearTimeout(timer);
    await endChild(client);
  }
}

/** A throwaway sshd in a folder of its own (`startSshd` writes its config and known_hosts there). */
function sshdIn(rig, name) {
  const dir = path.join(rig.dir, name);
  fs.mkdirSync(dir);
  return startSshd(rig.scope, dir, rig.hostKey, rig.authorizedKeys);
}

/**
 * The PRODUCTION call of a bridged `ssh:exec` for `entityOn(port)` (E1.6): `writeBridgedCall` and `bridgedSpawn` from `out/`, the host key of that sshd pinned in the
 * entry, and a real ssh with that argv, environment and cwd. The live agent's socket is put back into the environment on purpose, so that "forwards nothing"
 * is shown with an agent that COULD be forwarded. The old hand-built bridged argv (`knownHostsFile`, no `-F`) is refused by the argv builder since B6.
 */
async function productionLeg(rig, started, command) {
  const call = require(path.join(rig.out, 'bridgedSshCall.js'));
  const base = { storageDir: rig.storageDir, home: rig.home, platform: process.platform, note: () => undefined };
  const hostKey = fs.readFileSync(started.knownHosts, 'utf8').trim().split(/\s+/).slice(1, 3).join(' ');
  const destination = { ...entityOn(started.port), hostKey };
  const files = call.writeBridgedCall(base, { destination, auth: 'key', keyPath: rig.userKey, hops: [] });
  if (!files.ok) {
    return { failure: files.reason };
  }
  try {
    const spawn = call.bridgedSpawn({ destination, keyPath: rig.userKey, auth: 'key', askpassEnv: {}, remoteCommand: command, files, sourceEnv: process.env, platform: process.platform });
    if (spawn === undefined) {
      return { failure: 'bridgedSpawn refused the argv of the rig\'s own entry (R8): no spawn' };
    }
    return await runClient(rig, undefined, spawn.argv, started, { cwd: spawn.cwd, env: { ...spawn.env, SSH_AUTH_SOCK: rig.agentSocket } });
  } finally {
    files.remove();
  }
}

/** One leg: a real ssh runs `printenv SSH_AUTH_SOCK` on its own sshd, hand-built under the rig's config (the control) or as the production call; what the remote printed. */
async function oneLeg(rig, bridged) {
  const { buildSshExecArgv } = require(path.join(rig.out, 'sshExecCommand.js'));
  const started = await sshdIn(rig, bridged ? 'leg-bridged' : 'leg-control');
  try {
    if (started.failure !== undefined) {
      return { failure: started.failure };
    }
    if (bridged) {
      return await productionLeg(rig, started, 'printenv SSH_AUTH_SOCK');
    }
    const argv = buildSshExecArgv(entityOn(started.port), rig.userKey, 'printenv SSH_AUTH_SOCK', 'key', { knownHostsFile: await checkedPinOf(rig.out, started.knownHosts) });
    return await runClient(rig, rig.config, argv, started);
  } finally {
    await endChild(started.sshd);
  }
}

/** Legs 1 and 2: the agent is forwarded without the options, and not with them. */
function agentLegs(check, control, bridged) {
  check('control: a config file that says ForwardAgent yes DOES forward without the options', control.failure === undefined && control.code === 0 && control.stdout !== '', JSON.stringify(control));
  check('with the bridged options the same config forwards nothing: printenv answers 1 and prints nothing', bridged.failure === undefined && bridged.code === 1 && bridged.stdout === '', JSON.stringify(bridged));
}

async function liveNoAgentForward(check, out) {
  if (process.platform === 'win32') {
    console.log('skip  live ForwardAgent=no — POSIX only; M8 covers Windows');
    return;
  }
  if (!fs.existsSync(SSHD)) {
    if (process.env.CI === 'true') {
      check('a live ForwardAgent=no check ran', false, `${SSHD} is missing — a skipped live check on the runner proves nothing`);
    } else {
      console.log('skip  live ForwardAgent=no — sshd not installed');
    }
    return;
  }
  // Its own scope, registered in the module scope at once (a signal in this section closes it too), closed in the `finally` below. The folder
  // holds unix sockets, so it is made under the short socket root.
  const section = harnessScope.sectionScope();
  const dir = ownedDir(section, 'fwd', { parent: shortSocketRoot() });
  let agent;
  try {
    const rig = {
      dir, scope: section, out, hostKey: path.join(dir, 'host_key'), userKey: path.join(dir, 'user_key'), authorizedKeys: path.join(dir, 'authorized_keys'),
      storageDir: path.join(dir, 'storage'), home: path.join(dir, 'home'),
      config: path.join(dir, 'ssh_config'), agentSocket: path.join(dir, 'a.sock'),
    };
    const failed = (await keygen(rig.hostKey)) ?? (await keygen(rig.userKey));
    if (failed !== undefined) {
      throw new Error(`rig: the throwaway host and user keys were not generated: ${failed}`);
    }
    fs.writeFileSync(rig.authorizedKeys, fs.readFileSync(`${rig.userKey}.pub`, 'utf8'));
    fs.writeFileSync(rig.config, 'Host *\n  ForwardAgent yes\n');
    agent = launch(section, 'ssh-agent', ['-D', '-a', rig.agentSocket]);
    check('a real ssh-agent is listening, to be forwarded', await socketAppears(rig.agentSocket, Date.now() + 5_000), agent.stderr.trim());

    agentLegs(check, await oneLeg(rig, false), await oneLeg(rig, true));
  } finally {
    if (agent !== undefined) {
      await endChild(agent);
    }
    await section.close(); // the folder goes last: the children hold files in it, and the section ended them first
  }
}

module.exports = { liveNoAgentForward };
