// Section 10 of `ssh-agent-itest.cjs` (G1, `research/PLAN_person_roads_pin_host_key_E1.md`, E1.S4), in a file of its own so that script stays
// under the 800-line limit.
//
// A pinned entry's roads must start `ssh` only against the saved host key, and every call must own its files. This section runs row M6
// (`itestRowM6.cjs`) through the common rig of the real-road rows (`itestRowRig.cjs`): each of its legs runs in a LEG PROCESS of its own (the real
// resolve hands `ssh` the process's environment), with the REGISTERED commands *Install creds on host* and *Open Remote Bridge…* of the compiled
// test world `out/test/personRoadsWorld.js`, the real runner, the real bridge spawner, the real pin writer and the real deletes, and the real `ssh`
// (through a shim first on PATH that records each start) against `sshd -D -e` counterparts. This file holds the section's entry and the parts of
// the world the rig reads (`productOf`, `rigOf`, `installShim`, `openLeg`, …).
//
// Every server is started by the serving launcher of `itestServing.cjs`, with the run's sshd and config lines (`CREDS_ITEST_SSHD`,
// `CREDS_ITEST_SSHD_CONFIG` of `lib/sshdRun.cjs`; with neither, the system's sshd, as CI runs it). Linux only: the end of a server reads
// `/proc`. Where `CI=true` a missing sshd FAILS. The section's folder goes last.
const fs = require('fs');
const os = require('os');
const path = require('path');
const { SSHD } = require('./itestSshd.cjs');
const { tool, settledAfter } = require('./itestNoSharing.cjs');
const { ownedDir, shortSocketRoot } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');

const me = os.userInfo().username;

/** The compiled modules this section reads, loaded ONCE before any world: `world()` evicts every module of `out/` from the require cache. */
function productOf(out) {
  const load = (file) => require(path.join(out, file));
  // `personPin.js` imports no `vscode` itself, but its chain does (`hostKeyTrust.js`): both are loaded under the stub, and FIRST, because that load evicts the modules of `out/`.
  const [personPin, trust, ofCall, bridged] = load(path.join('test', 'vscodeStub.js')).loadEachWithVscode(['../personPin', '../hostKeyTrust', '../pinOfCall', '../bridgedSshClient'], {});
  const { unusablePinSentence, pinWriteFailedSentence } = personPin;
  return {
    knownHostsPath: trust.knownHostsPath, // E3.S7 (D5): the complete pathname of a pin file, as the product makes it
    decidePinOfCall: ofCall.decidePinOfCall, // E3.S9 (D12): M13's decision for a UNC folder
    versionTokenOf: bridged.versionTokenOf, // E3.S9 (D12): how the product reads the version of `ssh -V` (M11.p)
    unusablePinSentence, // sentence A (E3.S4's record of §3.5)
    pinWriteFailedSentence, // sentence B
    ...load('sshBridge.js'), // sweepCommand, modeCheckCommand, interpretSocketProbe, isOwnerOnlyMode
    ...load('remoteCliInstall.js'), // probeCommand, interpretProbe, blockerFor, confirmationFor
    ...load('hostKeyPin.js'), // parseHostKey, formatHostKey, knownHostsLine, refusedHostKeySentence (sentence C), unnamedHostKeySentence (sentence D)
    ...load('pinClient.js'), // pinClientOf: how the product reads `ssh -V` (E2.S1)
    ...load('materializedKeys.js'), // materializedKeysDir
    runner: load('sshExecRunner.js'),
    spawner: load('bridgeSpawner.js'),
    world: load(path.join('test', 'personRoadsWorld.js')),
    argv: load(path.join('test', 'pinnedArgv.js')),
  };
}

/**
 * Removes the forwarded socket of a bridge by its EXACT path: `sshd` makes it where the product names it (`/tmp/creds-<user>-<id>.sock`,
 * outside the owned folder) and never unlinks it. Only a socket, and only one this user owns. Never throws.
 */
function removeSocket(socketPath) {
  try {
    const stat = fs.lstatSync(socketPath);
    if (stat.isSocket() && stat.uid === process.getuid()) {
      fs.rmSync(socketPath);
    }
  } catch {
    // not there: nothing to remove
  }
}

const isSocket = (socketPath) => {
  try {
    return fs.lstatSync(socketPath).isSocket();
  } catch {
    return false;
  }
};

/** The remote socket path of a recorded bridge argv: the `-R` value up to its first `:`. */
const remoteOf = (argv) => (argv.includes('-R') ? argv[argv.indexOf('-R') + 1].split(':')[0] : undefined);

/** `text` in single quotes for `sh`: a `'` inside ends the quote, is escaped, and opens it again. */
const shQuote = (text) => `'${text.replaceAll("'", String.raw`'\''`)}'`;

/** The real path of an executable file, or `undefined`. */
function realExecutable(file) {
  try {
    fs.accessSync(file, fs.constants.X_OK);
    return fs.realpathSync(file);
  } catch {
    return undefined;
  }
}

/**
 * The real `ssh`: the first on this process's PATH whose REAL path is outside `shimDir` (`testing.md`: a shim resolves the program it wraps
 * once, at install, with its own folder out of the lookup, by real path, and never at run time).
 */
function realSsh(shimDir) {
  const own = fs.realpathSync(shimDir);
  const dirs = (process.env.PATH ?? '').split(path.delimiter).filter((dir) => dir !== '');
  return dirs
    .map((dir) => realExecutable(path.join(dir, 'ssh')))
    .find((real) => real !== undefined && path.dirname(real) !== own && !real.startsWith(`${own}${path.sep}`));
}

/**
 * Writes `<shim>/ssh`: it records each start as `<records>/<pid>.argv` (its pid, its start time, how many words, then each word, every one ended
 * by a NUL byte: the probe's command holds newlines), then becomes the real client by `exec` (so the recorded pid IS the client's), with the
 * rig's config before the product's argv. `set -C`: a record that exists already is never overwritten, and that start fails with 97. Answers the real path, or `undefined`.
 * E3.S6 (D2): a client that the product started with NO stderr (`stdio: 'ignore'` opens /dev/null: the bridge's) gets its stderr kept in `<records>/<pid>.stderr`; a stderr that
 * the product reads (a pipe) is never taken. `real` is the client to wrap (the first outside the shim folder when not given): a test installs the shim over a stand-in client.
 */
function installShim(rig, real = realSsh(rig.shimDir)) {
  if (real !== undefined) {
    const record = `${shQuote(rig.records)}/"$$".argv`;
    const lines = [
      '#!/bin/sh',
      '# The ssh of section 10 of ssh-agent-itest.cjs: it records this start, then becomes the real client. Written once, at install.',
      'set -C',
      `{ printf '%s\\0' "$$" "$(cut -d' ' -f22 /proc/$$/stat)" "$#"; printf '%s\\0' "$@"; } > ${record} || exit 97`,
      `if [ "$(readlink /proc/$$/fd/2)" = /dev/null ]; then exec 2>${shQuote(rig.records)}/"$$".stderr; fi`,
      `exec ${shQuote(real)} -F ${shQuote(rig.clientConfig)} "$@"`,
      '',
    ];
    fs.writeFileSync(path.join(rig.shimDir, 'ssh'), lines.join('\n'), { mode: 0o700 });
  }
  return real;
}

/** Every start the shim recorded: `{ file, pid, start, argv, whole }`; `whole` is false when the count of words does not match. */
function recordedStarts(rig) {
  return fs.readdirSync(rig.records).filter((name) => name.endsWith('.argv')).sort().map((file) => {
    const [pid, start, size, ...argv] = fs.readFileSync(path.join(rig.records, file), 'utf8').split('\0').slice(0, -1);
    return { file, pid: Number(pid), start, argv, whole: argv.length === Number(size) };
  });
}

/** The credential the world's resolver hands each click and the check: a key the run named by its path, so no key file is deleted. */
const credentialOf = (rig) => ({ ok: true, keyPath: rig.userKey, env: rig.env, auth: 'key' });

/** The real `runSshExec`, recording each run's argv, its outcome and its start and end times (`performance.now()`). It changes nothing of what the product gets. */
function recordingRunner(runner, outcomes) {
  return {
    runSshExec: (argv, options) => {
      const startedAt = performance.now();
      return runner.runSshExec(argv, options).then(
        (outcome) => {
          outcomes.push({ argv, startedAt, endedAt: performance.now(), outcome });
          return outcome;
        },
        (error) => {
          outcomes.push({ argv, startedAt, endedAt: performance.now(), error: String(error) });
          throw error;
        },
      );
    },
  };
}

/** The world of one leg: the real agent commands, the real runner and spawner, the real pin writer and deletes, the entry pinned to K1 at `port`. */
function openLeg(rig, port, parts = {}) {
  const { product } = rig;
  // `mocks` are more stand-ins by request string (E3.S4's observer of `./sshExecRunner`); `runnerOf` wraps the recording runner (E3.S4's gate). With neither, as before.
  const { mocks = {}, runnerOf = (runner) => runner, ...rest } = parts;
  const outcomes = [];
  const reported = [];
  const w = product.world.world({
    host: '127.0.0.1',
    user: me,
    port,
    hostKey: rig.pin,
    storageDir: rig.storage,
    realForget: true,
    // The real asker of the client (E2): the product asks the real client `ssh -V` through the shim. Without it the world's stand-in answers `knows` and no question starts.
    realClient: true,
    clicks: [credentialOf(rig), credentialOf(rig)],
    checks: [credentialOf(rig)],
    spawn: product.spawner.bridgeSpawner({ report: (error) => reported.push(String(error)) }),
    mocks: { '../sshExecRunner': runnerOf(recordingRunner(product.runner, outcomes)), ...mocks },
    // The road that ships: the switch of the new bridge flow (the plan's §4.5, `bridgeFlowSwitch.ts`) is off in every released build, so the
    // release gate's rows measure the released road. A leg that measures the new flow says `bridgeFlow: true`.
    bridgeFlow: false,
    ...rest,
  });
  return { w, outcomes, reported, before: new Set(recordedStarts(rig).map((one) => one.file)) };
}

/**
 * Resolves `{ ended, error }`: `ended` is true when `promise` FULFILLS within `ms`; a rejection is kept as `error` (its text), not an end,
 * and a click that is still running after `ms` has neither. The checks that read it put `error` into their detail.
 */
const finishes = (promise, ms) =>
  settledAfter(promise.then(() => ({ ended: true }), (error) => ({ ended: false, error: String(error?.stack ?? error) })), ms).then((result) => ({ ended: result?.ended === true, error: result?.error }));

/** The recorded outcome of the run whose last word is `command`, or `undefined`. */
const runOf = (leg, command) => leg.outcomes.find((one) => one.argv.at(-1) === command);

/** The pin file a start names, when it names ONE file as both known-hosts files and says `yes`; else `undefined`. */
function pinOf(product, argv) {
  const strict = product.argv.valuesOf(argv, 'StrictHostKeyChecking');
  const user = product.argv.valuesOf(argv, 'UserKnownHostsFile');
  const global = product.argv.valuesOf(argv, 'GlobalKnownHostsFile');
  const one = strict.length === 1 && strict[0] === 'yes' && user.length === 1 && global.length === 1 && user[0] === global[0];
  return one ? user[0].replace(/^"(.*)"$/, '$1') : undefined;
}

/** The keys: the two host keys K1 and K2, made by the PATH's `ssh-keygen`. A rig that cannot make them throws. */
async function makeKeys(rig) {
  const keygen = (file) => tool('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', file]);
  const failed = (await keygen(rig.k1)) ?? (await keygen(rig.k2));
  if (failed !== undefined) {
    throw new Error(`rig: the throwaway host keys K1 and K2 were not generated: ${failed}`);
  }
}

/** The rig in the section's owned folder. Its environment: ours without the person's agent, the shim first on PATH, the temp vars on the folder. */
function rigOf(section, dir, out, product = productOf(out)) {
  const { SSH_AUTH_SOCK: _own, ...ours } = process.env;
  const shimDir = path.join(dir, 'shim');
  const env = harnessScope.tempEnv(dir, { ...ours, PATH: `${shimDir}${path.delimiter}${process.env.PATH ?? ''}` });
  const rig = {
    dir, scope: section, out, env, shimDir, product,
    records: path.join(dir, 'records'), storage: path.join(dir, 'storage'), clientConfig: path.join(dir, 'client_config'),
    k1: path.join(dir, 'k1_key'), k2: path.join(dir, 'k2_key'), userKey: path.join(dir, 'user_key'), authorizedKeys: path.join(dir, 'authorized_keys'),
  };
  [shimDir, rig.records, rig.storage].forEach((folder) => fs.mkdirSync(folder));
  return rig;
}

/** The rows of E3.S4: M6, each leg in a leg process of its own (loaded here, not at the top: these files load this one). */
async function pinnedLegs(check, rig) {
  await makeKeys(rig);
  const pinned = { ...rig, pin: rig.product.formatHostKey(rig.product.parseHostKey(fs.readFileSync(`${rig.k1}.pub`, 'utf8')) ?? { algorithm: '', base64: '' }) };
  const top = await require('./itestRowRig.cjs').rowsTop(pinned);
  await require('./itestRowM6.cjs').rowM6(check, top);
}

async function livePinnedRoads(check, out) {
  if (process.platform !== 'linux') {
    console.log('skip  live pinned-roads legs — Linux only (the end of a server reads /proc)');
    return;
  }
  if (!fs.existsSync(SSHD)) {
    if (process.env.CI === 'true') {
      check('the live pinned-roads legs ran', false, `${SSHD} is missing — a skipped live check on the runner proves nothing`);
    } else {
      console.log('skip  live pinned-roads legs — sshd not installed');
    }
    return;
  }
  // Its own scope, registered in the module scope at once, closed in the `finally`; the folder is made under the short socket root, as G2's.
  const section = harnessScope.sectionScope();
  const dir = ownedDir(section, 'pin', { parent: shortSocketRoot() });
  try {
    await pinnedLegs(check, rigOf(section, dir, out));
  } finally {
    await section.close(); // the folder goes last: the children hold files in it, and the section ended them first
  }
}

module.exports = {
  livePinnedRoads, productOf, installShim, recordedStarts, openLeg, finishes, rigOf,
  // widened for the rig of the real-road rows (E3.S4)
  pinOf, remoteOf, removeSocket, isSocket, runOf,
};
