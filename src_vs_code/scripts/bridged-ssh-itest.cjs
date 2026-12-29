// Integration test of the bridged `ssh:exec` (E1.6, parent §4.9 and §7 *The SSH contract*, legs (a), (b) 4, (d), (e) and the trust legs (f), (h), (i)
// and (n) in `itestBridgedTrust.cjs`; the rig in `itestBridgedRig.cjs`):
//
//   npm run compile && node scripts/bridged-ssh-itest.cjs        (`npm run itest:bridged-ssh`)
//
// What a unit test cannot show: that a REAL `ssh` and a REAL `sshd -d` do what the per-call file says. Every production leg is the product's own
// `writeBridgedCall` and `bridgedSpawn` from `out/`, then a spawn of `ssh` with that argv, environment and cwd, so the harness runs what
// production runs. Every control is written by hand under `-F <rig home>/.ssh/config`, and shows that THIS rig can make the bad thing happen:
// a leg that says "X does not happen" has a control in which X happens. A RECORD leg asserts nothing about the build; it prints what the build
// did, and the line goes into the spec's As-built.
//
// The rig: a hop on 127.0.0.1 and a destination on 127.0.0.2 (two legs, two hosts), a storage folder and a home with a SPACE in their names, keys
// made by `ssh-keygen`. `sshd -d` serves ONE connection, so each login has its own run. POSIX only. With `CI=true` a missing `sshd` fails; off
// CI the legs that need it print a skip, and legs 0 and (b) 4 (which need no `sshd`) still run.
const fs = require('fs');
const path = require('path');
const { execFileSync, spawnSync } = require('node:child_process');
const { SSHD, launch, endChild } = require('./itestSshd.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const { trustLegs } = require('./itestBridgedTrust.cjs');
const R = require('./itestBridgedRig.cjs');

let failures = 0;
function check(name, ok, detail) {
  console.log(`${ok ? 'ok   ' : 'FAIL '} ${name}`);
  if (!ok) {
    failures += 1;
    if (detail !== undefined) {
      console.log(`       ${String(detail).split('\n').join('\n       ')}`);
    }
  }
}

const ASKPASS_ENV = (rig) => ({ SSH_ASKPASS: rig.key('askpass.sh'), SSH_ASKPASS_REQUIRE: 'force', CREDS_SSH_PASSWORD: 'not-the-password', DISPLAY: ':0' });
const askpassLog = (rig) => (fs.existsSync(rig.key('askpass.log')) ? fs.readFileSync(rig.key('askpass.log'), 'utf8').trim().split('\n').filter((l) => l !== '') : []);
const clearAskpassLog = (rig) => fs.rmSync(rig.key('askpass.log'), { force: true });
const writeControl = (rig, text) => fs.writeFileSync(rig.control, text);
const CONTROL_BASE = ['StrictHostKeyChecking no', 'UserKnownHostsFile /dev/null', 'LogLevel ERROR'];
const asHop = (rig, started, name) => [{ entity: R.hopEntry(started), credential: R.storedKeyOf(rig, name) }];

/** `ssh -G` of a nested leg under the call's file: what it would use, with no `sshd`. Values keep their text; a path loses its quotes. */
function dump(files, args) {
  const text = execFileSync('ssh', ['-G', '-F', 'c.conf', ...args], { cwd: files.cwd, encoding: 'utf8' }); // NOSONAR: the PATH's ssh is the tool under test
  return text.trim().split('\n').map((line) => line.replace(/^(\S+) /, '$1\u0000').split('\u0000')).map(([key, value]) => [key, (value ?? '').replace(/^"(.*)"$/, '$1')]);
}

/** (a) leg 0, no `sshd`: the hop leg of the production file reports the lock-down. */
async function leg0(rig) {
  const hop = R.hopEntry({ port: 1 });
  const destination = R.destinationEntry({ port: 22 });
  const files = rig.product.writeBridgedCall(rig.base, { destination, auth: 'key', keyPath: rig.key('dest_key'), hops: asHop(rig, { port: 1 }, 'hop_key') });
  check('(a) 0: the production file of a call with one hop is written', files.ok, JSON.stringify(files));
  if (!files.ok) {
    return;
  }
  try {
    const lines = dump(files, ['-l', hop.user, '-p', '1', '-W', '[127.0.0.2]:22', '127.0.0.1']);
    const values = (key) => lines.filter(([k]) => k === key).map(([, v]) => v);
    for (const [key, value] of [['batchmode', 'yes'], ['passwordauthentication', 'no'], ['kbdinteractiveauthentication', 'no'], ['identityagent', 'none'], ['gssapiauthentication', 'no'],
      ['hostbasedauthentication', 'no'], ['canonicalizehostname', 'false'], ['updatehostkeys', 'false'], ['verifyhostkeydns', 'false']]) {
      check(`(a) 0: the hop leg reports ${key} ${value}`, values(key).join(',') === value, JSON.stringify(values(key)));
    }
  } finally {
    files.remove();
  }
}

/** (a) legs 5-7: what a hop and a destination are ASKED for. */
async function legs567(rig) {
  const passwordsOnly = ['PubkeyAuthentication no', 'PasswordAuthentication yes', 'KbdInteractiveAuthentication no'];
  const sshdA = await R.pair(rig, 'a5', { hop: { first: passwordsOnly } });
  try {
    // `ssh` passes `-F <path>` UNQUOTED into the ProxyCommand it builds from ProxyJump (seen on CI: the nested leg read "…/rig" of "…/rig home/…"),
    // so a control with a hop names its file relative to its `cwd` (the rig's folder), as production does with `c.conf` (D16).
    fs.writeFileSync(path.join(rig.dir, 'a5-control.conf'), `Host *\n  BatchMode no\n  PasswordAuthentication yes\n  KbdInteractiveAuthentication no\n  PubkeyAuthentication no\n  NumberOfPasswordPrompts 1\n${CONTROL_BASE.map((l) => `  ${l}`).join('\n')}\n`);
    clearAskpassLog(rig);
    const argv = ['-v', '-F', 'a5-control.conf', '-J', `${R.ME}@127.0.0.1:${sshdA.hop.port}`, '-p', String(sshdA.destination.port), `${R.ME}@127.0.0.2`, 'true'];
    const done = await R.control(rig, argv, { env: { ...process.env, ...ASKPASS_ENV(rig) } });
    const why = { askpass: askpassLog(rig), code: done.code, stderr: done.stderr.trim().split(/\r?\n/).slice(-25), hop: R.tail(sshdA.hop) };
    check('(a) 5 control: a hop that offers passwords only DOES ask the askpass script, with this rig\'s hand-written argv', askpassLog(rig).some((line) => line.includes('127.0.0.1')), JSON.stringify(why, null, 1));
  } finally {
    await sshdA.close();
  }
  const sshdB = await R.pair(rig, 'a6', { hop: { first: passwordsOnly } });
  try {
    clearAskpassLog(rig);
    // A PASSWORD destination, so that the askpass names ARE in the environment of the outer ssh and so of the hop leg: this is the call that would hand the destination's password to the hop.
    const destination = R.destinationEntry(sshdB.destination, { hostKey: R.pinOf(rig.key('host_dest')) });
    await R.production(rig, { destination, auth: 'askpass', keyPath: undefined, hops: asHop(rig, sshdB.hop, 'hop_key'), askpassEnv: ASKPASS_ENV(rig) });
    check('(a) 6: the production call never asks the askpass script (its log is empty)', askpassLog(rig).length === 0, JSON.stringify(askpassLog(rig)));
    check('(a) 6: and the hop\'s sshd saw the connection, so the empty log is not a rig that could not connect', R.sawConnection(sshdB.hop), R.tail(sshdB.hop));
  } finally {
    await sshdB.close();
  }
  const sshdC = await R.pair(rig, 'a7', { destination: { first: ['PasswordAuthentication yes', 'KbdInteractiveAuthentication no'] } });
  try {
    clearAskpassLog(rig);
    const destination = R.destinationEntry(sshdC.destination, { hostKey: R.pinOf(rig.key('host_dest')) });
    const result = await R.production(rig, { destination, auth: 'askpass', keyPath: undefined, hops: asHop(rig, sshdC.hop, 'hop_key'), askpassEnv: ASKPASS_ENV(rig) });
    const log = askpassLog(rig);
    check('(a) 7: a password destination is asked exactly once, and the prompt names the destination, not the hop', result.refused === undefined && log.length === 1 && log[0].includes('127.0.0.2'), JSON.stringify([log, result.refused]));
    check('(a) 7: the hop took the hop key (its sshd accepted it)', R.accepted(sshdC.hop, R.fingerprint(rig.key('hop_key.pub'))), R.tail(sshdC.hop));
    console.log(`record (P3) (a) 7 stderr, to see whether the sentinel's path is printed: ${JSON.stringify(result.stderr ?? '')}`);
  } finally {
    await sshdC.close();
  }
}

/** The names `/usr/bin/env` printed: the text before the first `=` of each line that holds one. */
/** Code-unit order, as `env` names are compared byte for byte (no locale). */
const byCodeUnit = (a, b) => (a < b ? -1 : Number(a > b));
const namesPrinted = (stdout) => stdout.split('\n').filter((line) => line.includes('=')).map((line) => line.slice(0, line.indexOf('='))).sort(byCodeUnit);

/**
 * (b) 4 (Y2): the environment RECEIVED, read in a child. The harness sets `BRIDGE_TEST_SECRET` and `SSH_AUTH_SOCK`; `/usr/bin/env` is started with the
 * environment and the `cwd` that `bridgedSpawn` answers, through the production spawner itself (`runBounded`, `sshExecRunner.ts`), not `spawnSync`
 * and not this harness's `launch`: the names it prints are exactly the asked ones, and neither marker. The control is the same child under the
 * whole environment, which prints both: this rig can pass a name through the runner when it is asked to. Needs no `sshd`.
 */
async function legB4(rig) {
  const markers = { BRIDGE_TEST_SECRET: 'the-secret-of-the-test-process', SSH_AUTH_SOCK: '/nonexistent/agent.sock' };
  const before = Object.fromEntries(Object.keys(markers).map((name) => [name, process.env[name]]));
  Object.assign(process.env, markers);
  const destination = R.destinationEntry({ port: 22 }, { jumpHostEntityId: undefined });
  const files = rig.product.writeBridgedCall(rig.base, { destination, auth: 'key', keyPath: rig.key('dest_key'), hops: [] });
  try {
    check('(b) 4: the production file of the call is written', files.ok, JSON.stringify(files));
    if (!files.ok) {
      return;
    }
    const spawn = rig.product.bridgedSpawn({ destination, keyPath: rig.key('dest_key'), auth: 'key', askpassEnv: {}, remoteCommand: 'true', files, sourceEnv: process.env, platform: process.platform });
    const limits = { timeoutMs: 10_000 };
    const control = await rig.product.runBounded('/usr/bin/env', [], false, { ...limits, env: { ...process.env } });
    check('(b) 4 control: under the whole environment the child prints both markers (the runner passes a name when it is asked to)', Object.keys(markers).every((name) => namesPrinted(control.stdout).includes(name)), JSON.stringify(namesPrinted(control.stdout)));
    const answer = await rig.product.runBounded('/usr/bin/env', [], false, { ...limits, env: spawn.env, cwd: spawn.cwd });
    const asked = Object.keys(spawn.env).sort(byCodeUnit);
    check('(b) 4: the names the child prints are exactly the asked ones, and neither marker is one of them', answer.exitCode === 0 && JSON.stringify(namesPrinted(answer.stdout)) === JSON.stringify(asked) && Object.keys(markers).every((name) => !namesPrinted(answer.stdout).includes(name)), JSON.stringify({ asked, printed: namesPrinted(answer.stdout), exit: answer.exitCode, stderr: answer.stderr }));
  } finally {
    for (const [name, value] of Object.entries(before)) {
      if (value === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = value;
      }
    }
    if (files.ok) {
      files.remove();
    }
  }
}

/** Whether the file exists by `deadline`; polls every 50 ms. */
async function socketAppears(file, deadline) {
  while (!fs.existsSync(file) && Date.now() < deadline) {
    await new Promise((resolve) => setTimeout(resolve, 50));
  }
  return fs.existsSync(file);
}

/** (d) an agent's keys are not offered: the control logs in with a key that only the agent holds; production, with and without the socket, does not. */
async function legD(rig) {
  const socket = path.join(rig.dir, 'agent.sock');
  const agent = launch(rig.scope, 'ssh-agent', ['-D', '-a', socket]);
  check('(d) a real ssh-agent is listening', await socketAppears(socket, Date.now() + 5000), agent.stderr);
  const env = { ...process.env, SSH_AUTH_SOCK: socket };
  try {
    execFileSync('ssh-add', [rig.key('dest_key')], { env, stdio: 'ignore' }); // NOSONAR: the PATH's ssh-add is the tool under test
    const control = await R.pair(rig, 'd-control', {});
    try {
      writeControl(rig, `Host *\n${CONTROL_BASE.map((l) => `  ${l}`).join('\n')}\n`);
      const done = await R.control(rig, ['-F', rig.control, '-o', 'BatchMode=yes', '-p', String(control.destination.port), `${R.ME}@127.0.0.2`, 'true'], { env });
      check('(d) control: a key held only by the agent logs in', done.code === 0, JSON.stringify(done));
    } finally {
      await control.close();
    }
    for (const [at, [label, extraEnv]] of [['without SSH_AUTH_SOCK', {}], ['with SSH_AUTH_SOCK put back by hand under the production file', { SSH_AUTH_SOCK: socket }]].entries()) {
      const started = await R.pair(rig, `d-${at}`, {});
      try {
        // `-i` names the agent key's PUBLIC file: with IdentitiesOnly, an agent key that matches an identity file is the only one the agent could add, so only `IdentityAgent none` keeps it out.
        const result = await R.production(rig, { destination: R.destinationEntry(started.destination, { jumpHostEntityId: undefined }), keyPath: rig.key('dest_key.pub'), extraEnv });
        check(`(d): production ${label}: Permission denied`, result.refused === undefined && result.code === 255 && /Permission denied/.test(result.stderr) && result.env.SSH_AUTH_SOCK === undefined, JSON.stringify([result.code, result.stderr]));
      } finally {
        await started.close();
      }
    }
  } finally {
    await endChild(agent);
  }
}

/** (e) each leg is offered its own key and no other. */
async function legE(rig) {
  const started = await R.pair(rig, 'e', {});
  try {
    const destination = R.destinationEntry(started.destination, { hostKey: R.pinOf(rig.key('host_dest')) });
    const ok = await R.production(rig, { destination, keyPath: rig.key('dest_key'), hops: asHop(rig, started.hop, 'hop_key') });
    check('(e): production: the call logs in through the hop', ok.refused === undefined && ok.code === 0, JSON.stringify(ok));
    const hopFp = R.fingerprint(rig.key('hop_key.pub'));
    const destFp = R.fingerprint(rig.key('dest_key.pub'));
    check('(e): the hop\'s sshd accepted the hop key and its log names no other key', R.accepted(started.hop, hopFp) && !started.hop.sshd.stderr.includes(destFp), R.tail(started.hop));
  } finally {
    await started.close();
  }
  await legEOffers(rig);
}

/** (e) again: a destination that refuses the first key it is offered is not offered the hop's key next (a hop `IdentityFile` written under `Host *` would be). */
async function legEOffers(rig) {
  const started = await R.pair(rig, 'e2', {});
  try {
    const destination = R.destinationEntry(started.destination, { hostKey: R.pinOf(rig.key('host_dest')) });
    const result = await R.production(rig, { destination, keyPath: rig.key('other_key'), hops: asHop(rig, started.hop, 'hop_key') });
    const log = started.destination.sshd.stderr;
    check('(e): the destination refused the first key (the call is Permission denied)', result.refused === undefined && result.code === 255, JSON.stringify([result.code, result.stderr]));
    check('(e): the destination\'s sshd log names the key it was offered', log.includes(R.fingerprint(rig.key('other_key.pub'))), R.tail(started.destination));
    check('(e): and names the hop key nowhere: a destination is offered its own key and no other', !log.includes(R.fingerprint(rig.key('hop_key.pub'))), R.tail(started.destination));
  } finally {
    await started.close();
  }
}

/**
 * PV1 (the E1.6 spec §S6.14 Y0): the first line of the run is the client's own version line, so each CI image says which OpenSSH it measured.
 * `ssh -V` answers on stderr. A client that does not answer is printed as such and not hidden: the legs below fail by themselves.
 */
function printClientVersion() {
  const answer = spawnSync('ssh', ['-V'], { encoding: 'utf8', timeout: 10_000 }); // NOSONAR: the PATH's ssh is the tool under test
  const line = `${answer.stderr ?? ''}${answer.stdout ?? ''}`.trim().split('\n')[0];
  console.log(answer.error === undefined ? `ssh -V: exit ${answer.status}: ${line}` : `ssh -V: not run (${answer.error.code ?? answer.error.message})`);
}

async function main() {
  if (process.platform === 'win32') {
    console.log('skip  the bridged ssh harness — POSIX only; M8 and M9 cover Windows');
    return 0;
  }
  printClientVersion();
  const section = harnessScope.sectionScope();
  const rig = await R.makeRig(section);
  const haveSshd = fs.existsSync(SSHD);
  await leg0(rig);
  await legB4(rig);
  if (!haveSshd) {
    check('the live legs ran', process.env.CI !== 'true', `${SSHD} is missing — a skipped live leg on the runner proves nothing`);
    console.log('skip  the legs that need sshd — sshd is not installed');
  } else {
    for (const leg of [legs567, legD, legE, trustLegs]) {
      await leg(rig, check);
    }
  }
  console.log(failures === 0 ? '\nall bridged ssh checks passed' : `\n${failures} check(s) failed`);
  return failures === 0 ? 0 : 1;
}

harnessScope.run(main);
