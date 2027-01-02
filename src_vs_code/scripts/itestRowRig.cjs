'use strict';
// THE common rig of the real-road rows of E3 (G1, E3.S4; its setup built ONCE). Every row-story drives the three roads through this file: the install, the
// bridge and the bridge's socket check, the registered commands of the product, with the real runner, the real bridge spawner, the real pin
// writer, the real asker of the client and the real `resolveExecAuth`. ONLY the `vscode` module is a stand-in there (the lead's answer A1):
// the observers and the gate below call the real runner and pass its answer on, and the vault is data that the world's host answers.
//
// A leg runs in a child Node process of its own (the leg process, §1.2): the real resolve hands `ssh` the PROCESS's environment, so a process
// whose environment is the leg's (the shim first on PATH, `HOME` its own folder) makes every `ssh` of the roads go through the shim and the
// handed client config (F9, F22). Section 10 starts the legs one after another (`runLeg`), reads each leg's lines (`ok`, `FAIL`, `info`,
// `evidence`) and counts every check a leg prints as its own. The rules that count live in `lib/rowRecord.cjs`; the leg-side parts are below.
// The rows that run today: M6 (`itestRowM6.cjs`).
//
// `runLeg`, `rowsTop` and `legRig` run in section 10's process; everything else runs in the leg process. A row file calls only what this
// file exports, and never starts a counterpart, a world or a server itself. It names no stand-in of the resolve or of the asker.
const crypto = require('node:crypto');
const { execFile } = require('node:child_process');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { launch, setChildTemp, endChild } = require('./itestSshd.cjs');
const { startServingSshd, endServer, alive, startOf, descendantsOfListener } = require('./itestServing.cjs');
const { within, tool, settledAfter } = require('./itestNoSharing.cjs');
const sec = require('./itestPinnedRoads.cjs');
const standIn = require('./itestProbeInstall.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const rec = require('./lib/rowRecord.cjs');

const me = os.userInfo().username;
/** The limit of one leg process (s 1.2): then SIGTERM to its pid, SIGKILL 10 s later, each only while its start time is the recorded one. */
const LEG_LIMIT_MS = 300_000;
const oneLine = (text) => String(text).replaceAll(/\r?\n/g, ' | ');

// ---------------------------------------------------------------- section 10's process: the legs ---------------------------------------

/**
 * Once per section: the stored key of the rows, the person's key file of the rows, and the run's password. Answers `top`, a new object; throws when a key could not be made.
 * The rows' person's key is a pair of its own, never the section's (`base.userKey`): legs 1 and 2 of the section use that one, and a defect that deletes "the person's file"
 * there must not take the rows' (review of E3.S4: HC5). Each leg then copies it into its own folder.
 */
async function rowsTop(base) {
  const storedKey = path.join(base.dir, 'stored_key');
  const userKey = path.join(base.dir, 'rows_user_key');
  const failed = (await tool('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', storedKey])) ?? (await tool('ssh-keygen', ['-q', '-t', 'ed25519', '-N', '', '-f', userKey]));
  if (failed !== undefined) {
    throw new Error(`rig: the rows' stored key and person's key were not generated: ${failed}`);
  }
  return { ...base, storedKey, userKey, password: `not-a-password-${crypto.randomUUID()}` };
}

/** The rig of one leg, in `<top.dir>/<name>/`: its own shim, records, storage, home, handed client config and `authorized_keys`. */
function legRig(top, name, row, label, real) {
  const dir = path.join(top.dir, name);
  fs.mkdirSync(dir);
  const rig = { ...sec.rigOf(top.scope, dir, top.out, top.product), k1: top.k1, k2: top.k2, storedKey: top.storedKey, pin: top.pin, password: top.password, name, row, label, home: path.join(dir, 'home') };
  fs.mkdirSync(rig.home);
  // The person's key file of the leg is a copy of the section's own (`rigOf` named its place in the leg's folder): a defect that deletes "the person's file" in one leg cannot take it from the next (review of E3.S4).
  fs.copyFileSync(top.userKey, rig.userKey);
  fs.chmodSync(rig.userKey, 0o600);
  fs.copyFileSync(`${top.userKey}.pub`, `${rig.userKey}.pub`);
  fs.writeFileSync(rig.clientConfig, rec.handedClientConfig(dir));
  fs.writeFileSync(rig.authorizedKeys, `${[rig.userKey, rig.storedKey].map((key) => fs.readFileSync(`${key}.pub`, 'utf8').trim()).join('\n')}\n`);
  rig.real = sec.installShim(rig, real); // E3.S9 (D1): `real` names the client that the leg wraps; with none, the first outside the shim's folder as before
  if (rig.real === undefined) {
    throw new Error('the shim of the leg found no real ssh outside its own folder');
  }
  return rig;
}

/** What the leg process needs of its parent, in `given.json` (mode 0600: it holds the run's password, which is never printed). */
function writeGiven(rig) {
  const { dir, out, row, name, label, k1, k2, userKey, storedKey, pin, password, real } = rig;
  fs.writeFileSync(path.join(dir, 'given.json'), JSON.stringify({ record: 1, dir, out, row, name, label, k1, k2, userKey, storedKey, pin, password, real }), { mode: 0o600 });
}

/** The lines of a leg process's output, read as they come: a check goes to section 10's `check`, anything else is printed as it is. */
function relayOf(check, stream) {
  let rest = '';
  let checks = 0;
  const line = (text) => {
    const read = rec.legLine(text);
    if (read.kind === 'check') {
      checks += 1;
      check(read.name, read.ok, read.detail);
    } else {
      console.log(read.text);
    }
  };
  stream.on('data', (chunk) => {
    const lines = `${rest}${chunk}`.split('\n');
    rest = lines.pop();
    lines.forEach(line);
  });
  return { flush: () => { if (rest !== '') { line(rest); } rest = ''; }, checks: () => checks };
}

/** Ends a leg process that passed its limit, by its pid and only while its start time is the recorded one: SIGTERM, then SIGKILL 10 s later. */
async function endLeg(identity) {
  const signal = (name) => {
    try {
      if (alive(identity)) {
        process.kill(identity.pid, name);
      }
    } catch {
      // it ended between the look and the signal
    }
  };
  signal('SIGTERM');
  if (!(await within(10_000, () => !alive(identity)))) {
    signal('SIGKILL');
    await within(5_000, () => !alive(identity));
  }
}

/** The sockets that a leg's evidence names are removed by their exact paths (a SIGKILL of the leg process cannot strand one). */
function removeSocketsOf(rig) {
  try {
    const evidence = JSON.parse(fs.readFileSync(path.join(rig.dir, 'evidence.json'), 'utf8'));
    (evidence.sockets ?? []).forEach((one) => sec.removeSocket(one.path));
  } catch {
    // no evidence: the leg process never got that far
  }
}

/** One leg, in its own process (s 1.2). `label` heads each check of the leg. */
async function runLeg(check, top, row, name, label = `${row} ${name}`, { real } = {}) {
  const rig = legRig(top, name, row, label, real);
  writeGiven(rig);
  const result = launch(top.scope, process.execPath, [__filename, '--leg', rig.dir], { env: { ...rig.env, HOME: rig.home } });
  const identity = { pid: result.child.pid, start: startOf(result.child.pid) };
  const relay = relayOf(check, result.child.stdout);
  const code = await settledAfter(result.done, LEG_LIMIT_MS);
  if (code === undefined) {
    await endLeg(identity);
  }
  await settledAfter(result.closed, 2_000);
  relay.flush();
  check(`${label}: the leg process ended with 0 within ${LEG_LIMIT_MS / 1000} s, and printed at least one check`, code === 0 && relay.checks() > 0, JSON.stringify({ code: code ?? 'limit', checks: relay.checks(), stderr: result.stderr.trim().split('\n').slice(-6).join(' | ') }));
  removeSocketsOf(rig);
}

// ---------------------------------------------------------------- the leg process ------------------------------------------------------

/**
 * A counterpart's command line of its own: what the leg asked of the serving launcher, with the lines that turn password logins on last (F5).
 * `undefined` when it did not start (said as an info line): the leg then prints no check, and its parent's check of the leg FAILS.
 */
async function counterpart(leg, name, hostKey, { port, extra = [], passwords = false } = {}) {
  const lines = passwords ? [...extra, ...rec.PASSWORD_LINES] : extra;
  const server = await startServingSshd(leg, name, hostKey, port, lines, { logLevel: leg.logLevel }); // E3.S9 (D3): a leg that sets `logLevel` has every counterpart log at it
  (leg.servers ??= []).push(server); // E3.S9: a row that wraps a leg reads the counterpart's log after it (M11.v)
  if (server.failure !== undefined) {
    console.log(`info  ${leg.label}: ${name} did not start: ${oneLine(server.failure)}`);
    await endChild(server.sshd);
    return undefined;
  }
  Object.assign(server, { name, key: hostKey === leg.k1 ? 'K1' : 'K2', extra: lines, taken: { list: [], error: undefined } });
  // At once, before anything can fail: what it forked is listed first (the scope runs its callbacks in reverse order of registration), then the end.
  leg.scope.after(async () => endServer(server, sec.recordedStarts(leg), await listed(server)));
  return server;
}

/** What a counterpart forked: the list kept when its listener was stopped alone, joined with a fresh one. */
async function listed(server) {
  const fresh = await descendantsOfListener(server);
  return { list: [...server.taken.list, ...fresh.list], error: server.taken.error ?? fresh.error };
}

/** A counterpart and everything it forked, ended. */
async function endCounterpart(leg, server) {
  await endServer(server, sec.recordedStarts(leg), await listed(server));
}

/** The credential's vault (s 1.3): the only thing that chooses the entry's credential; everything after it is the product's. */
function vaultOf(leg, credential) {
  const vaults = {
    stored: () => ({ privateKey: fs.readFileSync(leg.storedKey, 'utf8') }),
    named: () => ({ keyPath: leg.userKey }),
    password: () => ({ password: leg.password }),
  };
  if (vaults[credential] === undefined) {
    throw new Error(`unknown credential ${JSON.stringify(credential)}; legal: ${Object.keys(vaults).join(', ')}`);
  }
  return vaults[credential]();
}

/** The observer of `./sshExecRunner` (the request that `pinClient` writes): the real runner, its answer unchanged; each `-V` run is timed (C20). */
function observed(runner, questions) {
  return async (argv, options) => {
    if (!rec.isQuestion(argv)) {
      return runner.runSshExec(argv, options);
    }
    const startedAt = performance.now();
    const done = (exitCode) => questions.push({ startedAt, ms: performance.now() - startedAt, exitCode });
    return runner.runSshExec(argv, options).then((outcome) => (done(outcome.exitCode), outcome), (error) => (done(null), Promise.reject(error)));
  };
}

/**
 * The module that the world gets for `./sshExecRunner` (the request that `pinClient` and `hostKeyTrust` write): the REAL module, every export of it, with
 * `runSshExec` observed. `hostKeyTrust` is in the same graph and reads `runBounded` from it, so Connect's scan of M9 (E3.S5, D1) is the real scan.
 */
const observedModule = (runner, questions) => ({ ...runner, runSshExec: observed(runner, questions) });

/**
 * The gate (s 1.8): at the FIRST run of each call (a run that names a pin file not seen before) it takes a sample of the folder, which is the call's
 * arrival; with `hold` it then keeps that run from the real runner until the leg releases that pin file. It changes no argv, no environment and no
 * outcome, and a held run cannot time out: the runner's limit starts inside the real runner. E3.S7 (D1): `notify` (the leg's `onPin`, once per distinct pin file) is called
 * synchronously at that first run, BEFORE the real runner is called.
 */
function makeGate(product, sampler, hold, notify = () => undefined) {
  const waiting = new Map();
  const seen = new Set();
  const arrivals = [];
  const wrap = (runner) => ({
    ...runner,
    runSshExec: async (argv, options) => {
      const pin = sec.pinOf(product, argv);
      if (pin !== undefined && !seen.has(pin)) {
        seen.add(pin);
        arrivals.push({ pin, at: sampler.take('call').t });
        notify(pin);
        if (hold) {
          await new Promise((resolve) => waiting.set(pin, resolve));
        }
      }
      return runner.runSshExec(argv, options);
    },
  });
  const release = (pin) => {
    const resolve = waiting.get(pin);
    waiting.delete(pin);
    resolve?.();
    return resolve !== undefined;
  };
  return { wrap, arrivals, held: () => [...waiting.keys()], waitHeld: (count, ms) => within(ms, () => waiting.size >= count), release, releaseAll: () => [...waiting.keys()].forEach(release) };
}

/** The leg's `onPin` (E3.S7, D1), called ONCE per distinct pin file whichever of the gate and the spawner sees it first; with none, nothing is called. */
function pinNotifier(onPin) {
  const done = new Set();
  return (pin) => {
    if (onPin !== undefined && !done.has(pin)) {
      done.add(pin);
      onPin(pin);
    }
  };
}

/** What `<storage>/keys/<pid>/` holds: each name with its SHA-256 and text (in memory only: a stored key is there while a call lives). A file that went away meanwhile is not listed. */
function readFolder(dir) {
  const files = {};
  for (const name of fs.existsSync(dir) ? fs.readdirSync(dir) : []) {
    try {
      const text = fs.readFileSync(path.join(dir, name), 'utf8');
      files[name] = { sha256: crypto.createHash('sha256').update(text).digest('hex'), text };
    } catch {
      // deleted between the listing and the read
    }
  }
  return files;
}

/** The sampler (s 1.8): the folder of the leg process's calls every 50 ms, and at each named point. */
function makeSampler(leg) {
  const dir = leg.product.materializedKeysDir(leg.storage);
  const samples = [];
  const take = (point) => {
    const sample = { t: performance.now(), point, files: readFolder(dir) };
    samples.push(sample);
    return sample;
  };
  const timer = setInterval(() => take(undefined), 50);
  leg.scope.after(() => clearInterval(timer));
  return { dir, take, samples: () => samples };
}

/** Wraps the product's bridge spawner: records each bridge's argv, spawn and end times and exit code; the child itself is the product's, so `kill` works. */
function recordingSpawner(leg, spawner, bridges, sampler, notify = () => undefined) {
  return (command, argv, env) => {
    const named = sec.pinOf(leg.product, argv);
    if (named !== undefined) {
      notify(named); // E3.S7 (D1): the leg's `onPin`, before the bridge's client starts
    }
    const entry = { argv: [...argv], remote: sec.remoteOf(argv), spawnedAt: sampler.take('spawn').t, exitedAt: null, exitCode: null };
    bridges.push(entry);
    if (entry.remote !== undefined) {
      leg.scope.after(() => sec.removeSocket(entry.remote)); // at the spawn, before anything can fail
    }
    const child = spawner(command, argv, env);
    void child.exited.then((code) => Object.assign(entry, { exitedAt: performance.now(), exitCode: code }));
    return child;
  };
}

/**
 * The note of a password leg: its ssh gets the same refusal as the bridge's, so nothing is written. It answers once the bridge's own ssh has ended by
 * itself, or the product would kill that ssh before the server refused it. The world's own stand-in writes every note.
 */
const refusedNote = (bridges) => ({
  writeBridgeNote: async () => {
    await within(15_000, () => typeof bridges.at(-1)?.exitedAt === 'number');
    return { ok: false, reason: 'Permission denied' };
  },
});

/**
 * A NEW world of the three roads for the leg (so the asker is cold): the real resolve over the vault, the real asker, the observer of the `-V`
 * runs, the recording spawner, the gate when asked. Answers `roads`: `w` (the world), `outcomes`, `bridges`, `questions`, `gate`, `sampler`, `marks`.
 */
function openRoads(leg, port, { credential, answer, gate = false, onPin }) {
  const { product } = leg;
  const questions = [];
  const bridges = [];
  const reported = [];
  const sampler = makeSampler(leg);
  const notify = pinNotifier(onPin);
  const gateOf = makeGate(product, sampler, gate, notify);
  const spawner = recordingSpawner(leg, product.spawner.bridgeSpawner({ report: (error) => reported.push(String(error)) }), bridges, sampler, notify);
  const opened = sec.openLeg(leg, port, {
    realResolve: true,
    vault: vaultOf(leg, credential),
    realClient: true,
    mocks: { './sshExecRunner': observedModule(product.runner, questions), ...(credential === 'password' ? { '../bridgeNoteWriter': refusedNote(bridges) } : {}) },
    runnerOf: gateOf.wrap,
    // The stand-ins of the resolve are never given a credential on a row's roads: a fall-back to them answers "no credential" and fails loudly (review of E3.S4).
    clicks: [],
    checks: [],
    spawn: spawner,
    ...(answer === undefined ? {} : { answer }),
  });
  leg.scope.after(() => gateOf.releaseAll());
  leg.scope.after(() => opened.w.bridges.dispose());
  leg.roads = { w: opened.w, outcomes: opened.outcomes, bridges, questions, reported, gate: gateOf, sampler, marks: [], credential, state: 'cold', port };
  return leg.roads;
}

/**
 * The `answer` of the install's question: the button that `confirmationFor` names for the probe's answer, for that message only; any other
 * question is dismissed. `held` makes it answer only when the leg calls `answer.release()`.
 */
function installAnswer(leg, { held = false } = {}) {
  const { product } = leg;
  let release = () => {};
  const gate = held ? new Promise((resolve) => { release = resolve; }) : Promise.resolve();
  const answer = async (message) => {
    const probe = sec.runOf(leg.roads, product.probeCommand());
    const ask = product.confirmationFor(product.interpretProbe(probe?.outcome?.stdout ?? ''), product.world.ROW.node.name);
    if (message !== ask.message) {
      return undefined;
    }
    await gate;
    return ask.action;
  };
  answer.release = () => release();
  return answer;
}

/** One registered command, as a click, bounded: `{ ended, error }` (what `finishes` answers). */
const press = (leg, roads, command, ms) => sec.finishes(leg.product.world.click(roads.w, command), ms);

/** One registered command, started and not waited for: `{ settled, endedAt, error }` fill in as it ends; `settled` is a function. */
function pressNow(leg, roads, command) {
  const click = { startedAt: performance.now(), endedAt: null, error: undefined, settled: () => click.endedAt !== null };
  void leg.product.world.click(roads.w, command).then(() => undefined, (error) => { click.error = String(error?.stack ?? error); }).then(() => { click.endedAt = performance.now(); });
  return click;
}

/** The leg's mark: what the leg's counts start after (s 1.7); a leg that sets none counts from its start. */
const markOf = (roads) => roads.marks.at(-1) ?? { t: 0, starts: new Set(), questions: 0, outcomes: 0, bridges: 0, said: 0, asked: 0, logs: {} };

/** The kind of a start or a run: `kindOf`, and `mode` for the mode check of any bridge of the leg. */
function kindOfRun(product, argv, remotes) {
  const kind = rec.kindOf(argv, { probe: product.probeCommand(), install: product.installCommand(), sweep: product.sweepCommand(me) });
  return kind === 'other' && remotes.some((remote) => product.modeCheckCommand({ path: remote }) === argv.at(-1)) ? 'mode' : kind;
}

/** The four counts after the mark (s 1.6), per road and per counterpart, with the runs and the bridges' exits. */
function countsOf(leg, roads, servers) {
  const { product } = leg;
  const from = markOf(roads);
  const remotes = roads.bridges.map((one) => one.remote).filter((remote) => remote !== undefined);
  const list = sec.recordedStarts(leg).filter((start) => !from.starts.has(start.file)).map((start) => {
    const kind = kindOfRun(product, start.argv, remotes);
    return { pid: start.pid, start: start.start, kind, road: rec.roadOf(kind) ?? null, whole: start.whole, connection: rec.isConnectionStart(start.argv) };
  });
  const roadCounts = (road) => ({ starts: list.filter((one) => one.road === road).length, connectionStarts: list.filter((one) => one.road === road && one.connection).length });
  return {
    starts: { total: list.length, questions: list.filter((one) => one.kind === 'question').length, connectionStarts: list.filter((one) => one.connection).length, byRoad: { install: roadCounts('install'), bridge: roadCounts('bridge'), check: roadCounts('check') }, list },
    question: roads.questions.slice(from.questions),
    runs: roads.outcomes.slice(from.outcomes).map((one) => {
      const kind = kindOfRun(product, one.argv, remotes);
      return { road: rec.roadOf(kind) ?? null, kind, exitCode: one.outcome?.exitCode ?? null, timedOut: one.outcome?.timedOut ?? null, stderr: one.outcome?.stderr ?? one.error ?? null };
    }),
    bridges: roads.bridges.slice(from.bridges).map((one) => ({ remote: one.remote ?? null, spawnedAt: one.spawnedAt, exitedAt: one.exitedAt, exitCode: one.exitCode })),
    counterparts: servers.map((server) => ({ name: server.name, key: server.key, port: server.port, extra: server.extra, ...rec.logCounts(server.sshd.stderr.slice(from.logs[server.name] ?? 0), me) })),
  };
}

/** The calls of the leg (s 1.8): one per DISTINCT pin file of the runs' and the bridges' argvs, with its road, key file, `from` and `to` (`to` is `null` while it lives). */
function callsOf(leg, roads, product) {
  const keys = product.materializedKeysDir(leg.storage);
  const remotes = roads.bridges.map((one) => one.remote).filter((remote) => remote !== undefined);
  const arrived = new Map(roads.gate.arrivals.map((one) => [one.pin, one.at]));
  const items = [
    ...roads.outcomes.map((one) => ({ argv: one.argv, from: one.startedAt, to: one.endedAt, road: rec.roadOf(kindOfRun(product, one.argv, remotes)) })),
    ...roads.bridges.map((one) => ({ argv: one.argv, from: one.spawnedAt, to: one.exitedAt, road: 'bridge' })),
  ].map((one) => ({ ...one, pin: sec.pinOf(product, one.argv) })).filter((one) => one.pin !== undefined);
  const calls = new Map();
  for (const one of items) {
    const key = one.argv.includes('-i') ? one.argv[one.argv.indexOf('-i') + 1] : undefined;
    const kept = calls.get(one.pin) ?? { pin: one.pin, keyFile: undefined, road: one.road, from: arrived.get(one.pin) ?? one.from, to: one.to, runs: 0 };
    calls.set(one.pin, { ...kept, keyFile: key?.startsWith(`${keys}${path.sep}`) ? key : kept.keyFile, from: Math.min(kept.from, one.from), to: one.to === null || kept.to === null ? null : Math.max(kept.to, one.to), runs: kept.runs + 1 });
  }
  return [...calls.values()].sort((a, b) => a.from - b.from);
}

const inLife = (call, sample) => sample.t >= call.from && (call.to === null || sample.t <= call.to);
const nameOf = (file) => path.basename(file);
/** The files a call owns: its pin file, and its key file when it wrote one. */
const ownedBy = (call) => [call.pin, call.keyFile].filter((file) => file !== undefined);
/** The names of a call's files that a sample does NOT hold. */
const missingIn = (sample, call) => ownedBy(call).map(nameOf).filter((name) => sample.files[name] === undefined);
/** Whether a sample holds any file of the call. */
const holdsAny = (sample, call) => ownedBy(call).some((file) => sample.files[nameOf(file)] !== undefined);
/** The files of a call that a sample holds with other bytes than `expected` names (the pin file: the saved key's line; the key file: the stored key). */
const otherBytes = (sample, call, expected) => [[call.pin, expected.pinLine], [call.keyFile, expected.keyText]]
  .filter(([file, text]) => file !== undefined && text !== undefined && sample.files[nameOf(file)] !== undefined && !sample.files[nameOf(file)].text.includes(text)).map(([file]) => nameOf(file));

/** At each named point: the calls that had ended have no file, and every other call has its files with their bytes. Answers what is wrong. */
function pointsWrong(samples, calls, expected) {
  return (expected.points ?? []).flatMap(({ point, ended }) => {
    const sample = samples.find((one) => one.point === point);
    if (sample === undefined) {
      return [`${point}: no sample`];
    }
    const done = calls.filter((call) => call.to !== null && call.to < sample.t);
    const live = calls.filter((call) => call.from <= sample.t && !done.includes(call));
    return [
      ...(done.length !== ended ? [`${point}: ${done.length} calls had ended, ${ended} expected`] : []),
      ...done.filter((call) => holdsAny(sample, call)).map((call) => `${point}: the ended call ${nameOf(call.pin)} still has a file`),
      ...live.filter((call) => missingIn(sample, call).length > 0 || otherBytes(sample, call, expected).length > 0).map((call) => `${point}: the live call ${nameOf(call.pin)} lacks a file or its bytes`),
    ];
  });
}

/**
 * The file checks of M6 over the samples (s 7.3): M6.4 each call's own files are there with the SAME bytes while it lives (the pin file holds
 * `expected.pinLine`, a key file `expected.keyText`; no two calls share a file); M6.5 a sample within 5 s after its end holds neither file, and no
 * later sample holds them; M6.6 at each named point the calls that ended have no file and the others have theirs.
 */
function callFilesHold(check, label, leg, roads, calls, expected) {
  const samples = roads.sampler.samples();
  const wrong = calls.flatMap((call) => {
    const living = samples.filter((sample) => inLife(call, sample));
    const hashes = new Set(living.map((sample) => sample.files[nameOf(call.pin)]?.sha256));
    const bad = living.filter((sample) => missingIn(sample, call).length + otherBytes(sample, call, expected).length > 0).length;
    return living.length === 0 || hashes.size !== 1 || bad > 0 ? [{ call: nameOf(call.pin), samples: living.length, differentBytes: hashes.size, samplesWithAFaultyFile: bad }] : [];
  });
  const keyFiles = calls.map((call) => call.keyFile).filter((file) => file !== undefined);
  check(`${label}: each call's own files are there with their bytes while it lives: the pin file holds the saved key's line, a stored key's file its key, and no two calls share a file (M6.4)`, wrong.length === 0 && new Set(keyFiles).size === keyFiles.length, JSON.stringify(wrong));
  const ended = calls.filter((call) => call.to !== null);
  const firstGone = (call) => samples.find((sample) => sample.t > call.to && !holdsAny(sample, call));
  const slow = ended.filter((call) => firstGone(call) === undefined || firstGone(call).t > call.to + 5_000).map((call) => nameOf(call.pin));
  const stayed = ended.filter((call) => firstGone(call) !== undefined && samples.some((sample) => sample.t > firstGone(call).t && holdsAny(sample, call))).map((call) => nameOf(call.pin));
  check(`${label}: at each call's end its own files are gone: a sample within 5 s after the end holds neither file, and no later sample holds them (M6.5)`, ended.length === calls.length && slow.length === 0 && stayed.length === 0, JSON.stringify({ calls: calls.length, ended: ended.length, notGoneWithin5s: slow, comeBack: stayed }));
  const wrongPoints = pointsWrong(samples, calls, expected);
  check(`${label}: at each point where a call ended, its own files are gone and every other call's files are there with their bytes (M6.6)`, wrongPoints.length === 0, JSON.stringify(wrongPoints));
}

/** What `ss -lx` lists as listening now (the product's own liveness test of a bridge socket, `sweepCommand`), or `null` when `ss` could not be run. */
function listeningNow() {
  // The PATH lookup of `ss` is on purpose, as `ps` of the end of a server: the machine's own.
  return new Promise((resolve) => execFile('ss', ['-lx'], { timeout: 5_000 }, (error, stdout) => resolve(error ? null : String(stdout)))); // NOSONAR: a CI rig
}

/**
 * After the last end (5 s): none of these calls' files in the folder, no client of the leg alive, and the folder holds ONLY what may be there: `known_hosts-e1` (the file of an entry
 * this window does not own) and, in a password leg, the window's helper `askpass.sh` (the owner's answer A2); anything else fails (M6.9, review of E3.S4).
 * What the folder holds is listed (M6.10). Every leg that opened a bridge also records, as info only and judging nothing, (a) whether each bridge's
 * socket FILE exists after the last end and (b) whether anything listens on it (`ss -lx`).
 */
async function nothingLeft(check, label, leg, roads, calls) {
  const names = calls.flatMap((call) => [call.pin, call.keyFile]).filter((file) => file !== undefined).map(nameOf);
  const dir = roads.sampler.dir;
  const left = () => Object.keys(readFolder(dir)).filter((name) => names.includes(name));
  await within(5_000, () => left().length === 0);
  roads.sampler.take('after the last end'); // a sample after the last end, so M6.5 has one to read
  const held = readFolder(dir);
  Object.entries(held).forEach(([name, file]) => console.log(`info  ${label}: the folder also holds ${name} (sha256 ${file.sha256}), which no call owns`));
  const allowed = ['known_hosts-e1', ...(roads.credential === 'password' ? ['askpass.sh'] : [])];
  const stray = Object.keys(held).filter((name) => !allowed.includes(name));
  check(`${label}: after the last end: keys/<pid>/ holds nothing but ${allowed.join(' and ')} (the closed list)`, stray.length === 0, JSON.stringify(stray));
  const clients = sec.recordedStarts(leg);
  const living = await within(5_000, () => !clients.some(alive)).then((none) => (none ? [] : clients.filter(alive).map((one) => one.pid)));
  check(`${label}: after the last end: 0 client processes alive, by the recorded pids and start times (${clients.length} recorded)`, clients.length > 0 && living.length === 0, JSON.stringify(living));
  const sockets = roads.bridges.map((one) => one.remote).filter((remote) => remote !== undefined);
  const listening = sockets.length === 0 ? '' : await listeningNow();
  sockets.forEach((remote) => console.log(`info  ${label}: bridge socket ${path.basename(remote)} after the last end: (a) the file ${sec.isSocket(remote) ? 'exists' : 'is gone'}; (b) ${listening === null ? 'ss -lx could not be run' : listening.includes(remote) ? 'something listens on it' : 'nothing listens on it'}`));
}

/** The leg's evidence: ONE `evidence <json>` line and `evidence.json` in the leg's folder. No environment, no password, no key text; a value not read is `null`. */
function evidence(leg, roads, servers, fields = {}) {
  const calls = callsOf(leg, roads, leg.product);
  const last = roads.sampler.samples().at(-1);
  const record = {
    record: 1, row: leg.row, leg: leg.name, state: roads.state, credential: roads.credential, pid: process.pid, ...countsOf(leg, roads, servers), said: roads.w.said,
    calls: calls.map((call) => ({ pin: call.pin, keyFile: call.keyFile ?? null, road: call.road ?? null, from: call.from, to: call.to, samples: roads.sampler.samples().filter((sample) => inLife(call, sample)).length })),
    keysFolder: last === undefined ? null : Object.fromEntries(Object.entries(last.files).map(([name, file]) => [name, file.sha256])),
    sockets: roads.bridges.filter((one) => one.remote !== undefined).map((one) => ({ path: one.remote, left: sec.isSocket(one.remote) })),
    ...(leg.evidenceExtra ?? {}), // E3.S9: the client's version and parser, set by an M11 leg
    ...fields,
  };
  fs.writeFileSync(path.join(leg.dir, 'evidence.json'), `${JSON.stringify(record)}\n`);
  console.log(`evidence ${JSON.stringify(record)}`);
  return record;
}

// ---------------------------------------------------------------- the entry of a leg process -------------------------------------------

/** The files of the rows by their names: loaded when a leg of that row runs (the row files load this one). */
const ROW_FILES = {
  M6: () => require('./itestRowM6.cjs'),
};
/** The rig of the leg, rebuilt in the leg process from `given.json` (the parent made the folder). */
function legFromGiven(given, scope) {
  const { dir } = given;
  return {
    ...given, scope, env: { ...process.env }, shimDir: path.join(dir, 'shim'), product: sec.productOf(given.out), records: path.join(dir, 'records'), storage: path.join(dir, 'storage'),
    clientConfig: path.join(dir, 'client_config'), authorizedKeys: path.join(dir, 'authorized_keys'), home: path.join(dir, 'home'),
  };
}

/**
 * One leg, in this process: its environment is checked first (BR14), then the leg of the row runs with a `ctx`. Answers the exit code: 0 unless the
 * environment is not the leg's or the leg threw (said as an info line); a 1 FAILS the parent's check of the leg.
 */
async function legMain(folder) {
  const given = JSON.parse(fs.readFileSync(path.join(folder, 'given.json'), 'utf8'));
  const section = harnessScope.sectionScope();
  const leg = legFromGiven(given, section);
  setChildTemp(leg.dir);
  const check = (name, ok, detail) => {
    if (name.includes(' — ')) {
      throw new Error(`a check name holds " — ", which splits a FAIL line there: ${name}`); // `legLine` reads the name up to the first one
    }
    console.log(`${ok ? 'ok  ' : 'FAIL'} ${name}${ok || detail === undefined ? '' : ` — ${oneLine(detail)}`}`);
  };
  try {
    const here = process.env.PATH?.startsWith(`${leg.shimDir}${path.delimiter}`) === true && process.env.HOME === leg.home;
    if (!here) {
      console.log(`info  ${leg.label}: the leg process: PATH does not start with the leg's shim folder, or HOME is not the leg's home folder: ${JSON.stringify({ path: process.env.PATH?.split(path.delimiter)[0], home: process.env.HOME })}`);
      return 1;
    }
    await ROW_FILES[given.row]().legs[given.name]({ check, info: (text) => console.log(`info  ${text}`), rig: leg, product: leg.product, real: leg.real, password: leg.password });
    return 0;
  } catch (error) {
    console.log(`info  ${leg.label}: the leg did not run to its end: ${oneLine(String(error?.stack ?? error))}`);
    return 1;
  } finally {
    await section.close();
  }
}

module.exports = {
  runLeg, rowsTop, counterpart, endCounterpart, openRoads, installAnswer, press, pressNow, callsOf, callFilesHold, nothingLeft, evidence,
  // what a row reads of section 10's helpers and of the stand-in of the install, so a row imports this file and no other of E3.S4
  sec, standIn, within, alive,
};

// The entry of a leg process: AFTER the exports, because the row file that the leg loads requires this file, and would get an empty object while this one is still loading.
if (require.main === module) {
  if (process.argv[2] === '--leg' && process.argv[3] !== undefined) {
    harnessScope.run(() => legMain(process.argv[3]));
  } else {
    console.error('usage: node itestRowRig.cjs --leg <the leg folder>');
    process.exitCode = 2;
  }
}
