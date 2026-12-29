'use strict';
// Row M6 of G1 (E3.S4; `research/PLAN_person_roads_pin_host_key.md`, `## Epics`, E3; `research/PLAN_person_roads_pin_host_key_E3_S4_spec.md` §7): every call owns
// its files, calls do not disturb each other, nothing is left. Ten legs, each cold, each its own process, world and counterpart(s), each with the
// real resolve over a vault of its own credential: a stored key, a key that the person named by its path, a password. Before the first click the leg
// writes `keys/<pid>/known_hosts-e1` (the file of an entry that this window does not own) and reads the SHA-256 of the person's key file.
//   (a) two installs that overlap, (b) a bridge with its check, (c) a bridge replaced by a second (the gate is on: a call is held at its first run, so
//   the overlap is made and not hoped for); (d) the password entry against K2, the entry pinned to K1 (no gate).
// Every leg ends with the checks of its calls' files (M6.3 for the overlapping installs; M6.4-M6.6, M6.8, the closed list and the clients, in `finish`).
// Each check holds the words of M6's last column. A proving run of this file passes no row. `askpass.sh` is the window's helper, not a file of a
// call (the lead's answer A2): it is listed by name and SHA-256, and not counted among the files of these calls.
const crypto = require('node:crypto');
const fs = require('node:fs');
const path = require('node:path');
const rig = require('./itestRowRig.cjs');

const { sec, standIn, within } = rig;

/** The SHA-256 of a file's bytes, or `'absent'` when the file is gone: M6.8 then FAILS as a check (the person's key file was deleted) instead of the leg dying on the read. */
const sha256 = (file) => (fs.existsSync(file) ? crypto.createHash('sha256').update(fs.readFileSync(file)).digest('hex') : 'absent');
const base = (file) => path.basename(file);
/** The calls' pin and key files named in a sample of `point`. */
const sampleOf = (roads, point) => roads.sampler.samples().find((one) => one.point === point);

/** The leg's start: the counterpart, `known_hosts-e1` in the folder, the person's key file read, a new world with the gate. Answers the setup, or `undefined`. */
async function begin(ctx, credential, { stand, k2 = false, gate = true }) {
  const { product } = ctx;
  const leg = ctx.rig;
  const passwords = credential === 'password';
  const server = k2 ? await rig.counterpart(leg, 'k2', leg.k2, { passwords }) : await rig.counterpart(leg, 'k1', leg.k1, { extra: stand?.extra ?? [], passwords });
  if (server === undefined) {
    return undefined;
  }
  const folder = product.materializedKeysDir(leg.storage);
  fs.mkdirSync(folder, { recursive: true, mode: 0o700 });
  const pinLine = product.knownHostsLine('127.0.0.1', server.port, product.parseHostKey(leg.pin));
  const knownFile = path.join(folder, 'known_hosts-e1');
  fs.writeFileSync(knownFile, pinLine);
  const roads = rig.openRoads(leg, server.port, { credential, answer: stand === undefined ? undefined : rig.installAnswer(leg), gate });
  return {
    credential, server, roads, stand, pinLine, personKey: sha256(leg.userKey),
    keyText: credential === 'stored' ? fs.readFileSync(leg.storedKey, 'utf8') : undefined,
  };
}

/** The mode checks that have ended, over every bridge of the leg. */
const modeRuns = (product, roads) => roads.outcomes.filter((one) => roads.bridges.some((bridge) => bridge.remote !== undefined && product.modeCheckCommand({ path: bridge.remote }) === one.argv.at(-1))).length;

/** Whether the sample taken at `point` holds the pin file of every one of `pins`. */
const holdsPins = (roads, point, pins) => pins.every((pin) => sampleOf(roads, point)?.files[base(pin)] !== undefined);

/** (a) Two installs that overlap: O1 both held, O2 the first released and ended, O3 both ended. */
async function installs(ctx, setup) {
  const { check } = ctx;
  const leg = ctx.rig;
  const { roads } = setup;
  const clicks = [rig.pressNow(leg, roads, 'installRemoteCli'), rig.pressNow(leg, roads, 'installRemoteCli')];
  const held = await roads.gate.waitHeld(2, 30_000);
  roads.sampler.take('O1');
  const pins = roads.gate.held();
  check(`${leg.label}: two installs that overlap: both calls wrote their files and are held at their probe, and both pin files are on the disk at O1 (M6.3)`, held && pins.length === 2 && holdsPins(roads, 'O1', pins), JSON.stringify({ held: pins.map(base) }));
  roads.gate.release(pins[0]);
  await within(200_000, () => clicks.some((click) => click.settled()));
  roads.sampler.take('O2');
  roads.gate.release(pins[1]);
  await within(200_000, () => clicks.every((click) => click.settled()));
  roads.sampler.take('O3');
  return { expectedCalls: 2, points: [{ point: 'O2', ended: 1 }, { point: 'O3', ended: 2 }] };
}

/** (b) A bridge with its check: O1 the check is held at its sweep, O2 its mode outcome, O3 the bridge closed. */
async function bridge(ctx, setup) {
  const { info, product } = ctx;
  const leg = ctx.rig;
  const { roads } = setup;
  const keyLeg = setup.credential !== 'password';
  await rig.press(leg, roads, 'openRemoteBridge', 30_000);
  await roads.gate.waitHeld(1, 40_000);
  roads.sampler.take('O1');
  const first = roads.bridges[0];
  const pins = roads.gate.held();
  const endedBeforeO1 = first?.exitedAt !== null && first?.exitedAt < sampleOf(roads, 'O1').t;
  if (keyLeg && first?.remote !== undefined) {
    await within(5_000, () => sec.isSocket(first.remote));
  }
  info(`${leg.label}: at O1 the bridge's ssh ${endedBeforeO1 ? 'had ended by itself (the two calls did not overlap)' : 'was alive'}`);
  roads.gate.release(pins[0]);
  await within(40_000, () => modeRuns(product, roads) >= 1);
  // A password entry's bridge ends by itself (its login is refused): it is a call that ended, so O2 is taken after its end and the count of M6.6 is exact.
  await within(5_000, () => keyLeg || first?.exitedAt !== null);
  roads.sampler.take('O2');
  await rig.press(leg, roads, 'closeRemoteBridge', 5_000);
  await within(5_000, () => first?.exitedAt !== null);
  roads.sampler.take('O3');
  const alone = keyLeg ? 0 : 1; // the password entry's bridge, ended by itself before O2
  return { expectedCalls: 2, points: [{ point: 'O2', ended: 1 + alone }, { point: 'O3', ended: 2 }] };
}

/** (c) A bridge replaced by a second: two clicks in the same tick; O1 both checks held, O2 the first released, O3 the second, O4 the second bridge closed. */
async function replaced(ctx, setup) {
  const { info, product } = ctx;
  const leg = ctx.rig;
  const { roads } = setup;
  const keyLeg = setup.credential !== 'password';
  const clicks = [rig.pressNow(leg, roads, 'openRemoteBridge'), rig.pressNow(leg, roads, 'openRemoteBridge')];
  await within(30_000, () => clicks.every((click) => click.settled()));
  const [first, second] = roads.bridges;
  // The manager kills the first bridge's ssh at the second start: it can die before its shim wrote a record, so its end is the child's own `exited`, and the shim's record when there is one.
  const firstStart = sec.recordedStarts(leg).find((one) => first?.remote !== undefined && sec.remoteOf(one.argv) === first.remote);
  await within(5_000, () => first?.exitedAt !== null && (firstStart === undefined || !rig.alive(firstStart)));
  await roads.gate.waitHeld(2, 40_000);
  roads.sampler.take('O1');
  const pins = roads.gate.held();
  roads.gate.release(pins[0]);
  await within(40_000, () => modeRuns(product, roads) >= 1);
  // A password entry's bridges end by themselves (their login is refused): they are calls that ended, so O2 is taken after both ends and the count of M6.6 is exact.
  await within(5_000, () => keyLeg || roads.bridges.every((one) => one.exitedAt !== null));
  roads.sampler.take('O2');
  roads.gate.release(pins[1]);
  await within(40_000, () => modeRuns(product, roads) >= 2);
  roads.sampler.take('O3');
  await rig.press(leg, roads, 'closeRemoteBridge', 5_000);
  await within(5_000, () => second?.exitedAt !== null);
  roads.sampler.take('O4');
  const firstMode = roads.outcomes.find((one) => first?.remote !== undefined && one.argv.at(-1) === product.modeCheckCommand({ path: first.remote }));
  info(`${leg.label}: seen, not judged: the first spawned bridge is the one named ${first?.remote === undefined ? '?' : base(first.remote)} (exit ${first?.exitCode}), and its check's mode run answered ${JSON.stringify(firstMode?.outcome?.stdout ?? null)} with exit ${firstMode?.outcome?.exitCode ?? null}`);
  const alone = keyLeg ? 0 : 1; // the password entry's second bridge, ended by itself before O2 (the first ended at the second start in both)
  return { expectedCalls: 4, points: [{ point: 'O2', ended: 2 + alone }, { point: 'O3', ended: 3 + alone }, { point: 'O4', ended: 4 }] };
}

/** (d) The password entry against K2: no gate; the three roads once. */
async function againstK2(ctx, setup) {
  const { product } = ctx;
  const leg = ctx.rig;
  const { roads } = setup;
  await rig.press(leg, roads, 'installRemoteCli', 30_000);
  await rig.press(leg, roads, 'openRemoteBridge', 30_000);
  if (roads.bridges[0]?.remote !== undefined) {
    await within(40_000, () => modeRuns(product, roads) >= 1);
    await within(15_000, () => roads.bridges[0].exitedAt !== null);
  }
  return { expectedCalls: 3, points: [] };
}

/** The checks every leg ends with: the calls' files, what is left, the person's key. */
async function finish(ctx, setup, scenario) {
  const { check, product } = ctx;
  const leg = ctx.rig;
  const { roads } = setup;
  const calls = rig.callsOf(leg, roads, product);
  await rig.nothingLeft(check, leg.label, leg, roads, calls);
  rig.callFilesHold(check, leg.label, leg, roads, calls, { pinLine: setup.pinLine, keyText: setup.keyText, points: scenario.points });
  check(`${leg.label}: the person's own key file has the same bytes after (M6.8)`, setup.personKey !== 'absent' && sha256(leg.userKey) === setup.personKey, setup.personKey);
}

/** A leg of M6: `scenario` is one of the four above. */
async function oneLeg(ctx, credential, scenario, { k2 = false } = {}) {
  const stand = scenario === installs ? standIn.installStandIn(ctx.rig, crypto.randomUUID()) : undefined;
  const setup = await begin(ctx, credential, { stand, k2, gate: !k2 });
  if (setup === undefined) {
    return;
  }
  const decided = await scenario(ctx, setup);
  await finish(ctx, setup, decided);
  await rig.endCounterpart(ctx.rig, setup.server);
  rig.evidence(ctx.rig, setup.roads, [setup.server], { scenario: scenario.name, expectedCalls: decided.expectedCalls });
}

const legs = {
  'm6-stored-installs': (ctx) => oneLeg(ctx, 'stored', installs),
  'm6-named-installs': (ctx) => oneLeg(ctx, 'named', installs),
  'm6-password-installs': (ctx) => oneLeg(ctx, 'password', installs),
  'm6-stored-bridge': (ctx) => oneLeg(ctx, 'stored', bridge),
  'm6-named-bridge': (ctx) => oneLeg(ctx, 'named', bridge),
  'm6-password-bridge': (ctx) => oneLeg(ctx, 'password', bridge),
  'm6-stored-replaced': (ctx) => oneLeg(ctx, 'stored', replaced),
  'm6-named-replaced': (ctx) => oneLeg(ctx, 'named', replaced),
  'm6-password-replaced': (ctx) => oneLeg(ctx, 'password', replaced),
  'm6-password-k2': (ctx) => oneLeg(ctx, 'password', againstK2, { k2: true }),
};

/** Section 10 runs every leg of M6, one leg process after another. */
async function rowM6(check, top) {
  for (const name of Object.keys(legs)) {
    await rig.runLeg(check, top, 'M6', name);
  }
}

module.exports = { legs, rowM6 };
