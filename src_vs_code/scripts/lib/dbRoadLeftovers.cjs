'use strict';
// The legs of the road rig about what is left behind (`bridged-db-road-itest.cjs`): a slow query in a window of its own process (`dbRoadHost.cjs`) is cancelled, runs out of time, loses its window,
// or loses its process to SIGKILL. While it runs its `ssh` and its container are found (the control); afterwards they are not. Every slow query goes through a relay with a port of its own, so its `ssh` is known by its
// `-W` word, and its container by the label with the window's process number.
const fs = require('node:fs');
const path = require('node:path');
const crypto = require('node:crypto');
const readline = require('node:readline');
const { spawn } = require('node:child_process');
const { need } = require('./dbRoadKit.cjs');
const { holdsWord } = require('./dbRoadLeaks.cjs');
const { finished, until, wait } = require('./dbRoadTool.cjs');

/** A window in a process of its own; the scope ends it. `next(key)` answers the next JSON line that has `key`. */
function startHost(kit, task) {
  const child = spawn(process.execPath, [path.join(__dirname, 'dbRoadHost.cjs')], { windowsHide: true, stdio: ['pipe', 'pipe', 'pipe'] }); // NOSONAR: this Node, with the rig's own script
  const lines = [];
  let said = '';
  readline.createInterface({ input: child.stdout }).on('line', (line) => lines.push(JSON.parse(line)));
  child.stderr.on('data', (chunk) => {
    said += chunk;
  });
  child.stdin.on('error', () => undefined);
  const ended = new Promise((resolve) => {
    child.once('exit', resolve);
  });
  const kill = () => {
    child.kill('SIGKILL');
    return ended;
  };
  kit.rig.scope.after(kill);
  child.stdin.write(`${JSON.stringify(task)}\n`);
  return {
    pid: child.pid, ended, kill,
    order: (word) => child.stdin.write(`${word}\n`),
    async next(key, ms = 60_000) {
      const line = await until(() => lines.find((one) => key in one || 'failed' in one), ms, 50);
      need(line !== undefined && key in line, `the window answered no "${key}": ${JSON.stringify(line ?? said.slice(-400))}`);
      return line;
    },
  };
}

/** The product's containers of one window, by the label it gives them. */
async function containersOf(kit, pid) {
  const list = await kit.rig.tool.must(['ps', '-a', '-q', '--filter', `label=creds-db-window=${pid}`]);
  return list.split('\n').filter((line) => line !== '');
}
const sshTo = async (kit, port) => (await kit.processes()).filter((line) => line.includes(`-W 127.0.0.1:${port}`));

/** The files of a call in a storage folder: env files, keys, per-call configurations. What the product keeps (certificates, first contacts, empty folders) is not among them. */
function filesOfCalls(storageDir) {
  const all = fs.existsSync(storageDir) ? fs.readdirSync(storageDir, { recursive: true, withFileTypes: true }) : [];
  return all.filter((one) => one.isFile()).map((one) => path.relative(storageDir, path.join(one.parentPath, one.name))).filter((file) => !/^(?:db-certs|bridges)[\\/]/.test(file));
}

const folderOf = (kit, name) => {
  const dir = path.join(kit.rig.dir, `window ${name}`);
  fs.mkdirSync(dir, { recursive: true, mode: 0o700 });
  return dir;
};

/** A slow query in a window of its own, running: the server has it, and its `ssh` and its container are there. */
async function running(kit, name, storageDir = folderOf(kit, name)) {
  const word = `slow_${crypto.randomBytes(4).toString('hex')}`;
  const relay = await kit.relay('my', 3306);
  const host = startHost(kit, {
    do: 'ask', at: { ...kit.at, storageDir },
    call: { name: `slow ${name}`, dbType: 'mysql', stored: kit.stored('mysql', { host: '127.0.0.1', port: relay.there }), query: `select sleep(100) as ${word}` },
  });
  const ran = await until(async () => (await kit.rig.tool.exec(kit.rig.containers.my, ['grep', '-c', word, '/tmp/general.log'])).code === 0, 40_000);
  need(ran === true, `not measured: the slow query never ran: ${JSON.stringify(await host.next('result', 1).catch((error) => error.message))}`);
  const found = { ssh: (await sshTo(kit, relay.there)).length, containers: await containersOf(kit, host.pid) };
  need(found.ssh > 0 && found.containers.length === 1, `no control: while the query runs ${found.ssh} ssh and ${found.containers.length} container(s) were found`);
  return { host, storageDir, port: relay.there, container: found.containers[0] };
}

/** Fails unless the `ssh`, the container and, with `files`, every file of the call are gone within `ms`. */
async function nothingLeft(kit, { host, storageDir, port }, { ms = 10_000, files = true, containers = true } = {}) {
  let left;
  const gone = await until(async () => {
    left = { ssh: (await sshTo(kit, port)).length, containers: containers ? (await containersOf(kit, host.pid)).length : 0, files: files ? filesOfCalls(storageDir) : [] };
    return left.ssh === 0 && left.containers === 0 && left.files.length === 0;
  }, ms);
  need(gone === true, `after ${ms} ms there is still ${JSON.stringify(left)}`);
}

/** 7. The request ends, or the window closes, while the query runs. */
async function ordered(kit, order) {
  const slow = await running(kit, order);
  const at = Date.now();
  slow.host.order(order);
  const { result } = await slow.host.next('result', 20_000);
  const ms = Date.now() - at;
  need(result.status !== 200 || result.body.exitCode !== 0, 'the query ended by itself');
  need(ms <= 12_000 && result.slotsBack, `the call ended after ${ms} ms; every slot given back: ${result.slotsBack}`);
  kit.calls.push(result);
  await nothingLeft(kit, slow);
  return `the call ended after ${ms} ms; no ssh, no container and no file of the call is left`;
}

const ISOLATION = [
  'echo "uid $(id -u) gid $(id -g)"', String.raw`echo "caps $(sed -n 's/^CapEff:[[:space:]]*//p' /proc/self/status)"`, 'echo "nets $(ls /sys/class/net | tr "\\n" " ")"',
  String.raw`echo "names $(env | sed -n 's/^\([A-Za-z_][A-Za-z0-9_]*\)=.*/\1/p' | tr "\n" " ")"`, 'echo "marker $([ -e "$1" ] && echo there || echo absent)"',
  String.raw`echo "mounts $(awk '{print $2}' /proc/self/mounts | grep -E '^/(home|root|mnt|media|srv|run/user|workspace|github)' | tr "\n" " ")"`,
].join('; ');
/** What a process of any image has of its own. */
const OWN_NAMES = new Set(['PATH', 'HOME', 'HOSTNAME', 'PWD', 'OLDPWD', 'SHLVL', '_', 'TERM', 'LANG']);
const fieldOf = (text, name) => new RegExp(`^${name} (.*)$`, 'm').exec(text)?.[1].trim() ?? '';
const namesIn = (text) => fieldOf(text, 'names').split(' ').filter((name) => name !== '' && !OWN_NAMES.has(name));

/** The container of a running query, from inside and from its own description. The control is the same script on this computer. */
async function isolated(kit, container) {
  const here = await finished('/bin/sh', ['-c', ISOLATION, 'sh', kit.rig.dir]);
  need(fieldOf(here.out, 'marker') === 'there' && namesIn(here.out).length > 0 && fieldOf(here.out, 'nets').split(' ').length > 1, `no control: this computer shows no name, network or folder of its own: ${here.out}`);
  const inside = await kit.rig.tool.exec(container, ['/bin/sh', '-c', ISOLATION, 'sh', kit.rig.dir]);
  const shared = namesIn(inside.out).filter((name) => namesIn(here.out).includes(name));
  const facts = { user: fieldOf(inside.out, 'uid'), capabilities: fieldOf(inside.out, 'caps'), networks: fieldOf(inside.out, 'nets'), folder: fieldOf(inside.out, 'marker'), mounts: fieldOf(inside.out, 'mounts'), names: shared };
  need(facts.user === '65534 gid 65534' && /^0+$/.test(facts.capabilities) && facts.networks === 'lo' && facts.folder === 'absent' && facts.mounts === '' && shared.length === 0, `the container is not closed: ${JSON.stringify(facts)}`);
  const description = await kit.rig.tool.must(['inspect', container]);
  need(!holdsWord(description, kit.secret('road')), "the container's description holds the password");
  return 'nobody, no capability, no network but its own loopback, no folder and no variable of this computer; its description does not hold the password';
}

/** 7. The time runs out. The same query is the live neighbour of the killed window, and its container is looked into. */
async function timedOut(kit, slow) {
  const { result } = await slow.host.next('result', 60_000);
  need(result.body.timedOut === true || result.status !== 200, 'the query ended by itself');
  need(result.ms <= 50_000 && result.slotsBack, `the call ended after ${result.ms} ms; every slot given back: ${result.slotsBack}`);
  kit.calls.push(result);
  await nothingLeft(kit, slow);
  return `the call ended after ${result.ms} ms; no ssh, no container and no file of the call is left`;
}

/** 7. The process of the window is killed while its query runs. Its `ssh` ends by itself; a new window's sweep takes the rest, and nothing of the live neighbour. */
async function killed(kit, neighbour) {
  const storageDir = folderOf(kit, 'killed');
  const holds = [startHost(kit, { do: 'hold', storageDir, word: kit.rig.word }), startHost(kit, { do: 'hold', storageDir, word: kit.rig.word })];
  const [dead, alive] = await Promise.all(holds.map((host) => host.next('file')));
  const slow = await running(kit, 'killed', storageDir);
  await Promise.all([slow.host.kill(), holds[0].kill()]);
  need(fs.existsSync(dead.file) && (await containersOf(kit, slow.host.pid)).length === 1, 'no control: the killed windows left nothing to sweep');
  const at = Date.now();
  await nothingLeft(kit, slow, { ms: 20_000, files: false, containers: false });
  const sshMs = Date.now() - at;
  const swept = await startHost(kit, { do: 'sweep', storageDir, runtime: { tool: kit.at.tool, image: kit.at.image } }).next('files');
  await nothingLeft(kit, slow, { ms: 2_000, files: false });
  need(!fs.existsSync(dead.file), 'the env file of the killed window is still there after the sweep');
  need(fs.existsSync(alive.file), "the sweep took a live window's env file");
  need((await containersOf(kit, neighbour.host.pid)).length === 1, "the sweep took a live window's container (or it was gone already: not measured)");
  return `its ssh ended after ${sshMs} ms; the sweep took ${swept.files} env file(s) and ${swept.containers} container(s); a live window kept its env file and its container`;
}

/** Both of 7's longer legs and the look into the container, side by side over one slow query that runs out of time. */
async function leftovers(kit, leg) {
  let slow;
  const started = running(kit, 'timeout').then((one) => {
    slow = one;
  });
  const withSlow = (run) => async () => {
    await started;
    return run(slow);
  };
  await Promise.all([
    leg('leftovers-cancel', () => ordered(kit, 'cancel')), leg('leftovers-window-closed', () => ordered(kit, 'close')),
    leg('leftovers-timeout', withSlow((one) => timedOut(kit, one))), leg('leftovers-killed', withSlow((one) => killed(kit, one))), leg('isolation', withSlow((one) => isolated(kit, one.container))),
  ]);
}
const LEFTOVER_LEGS = ['leftovers-cancel', 'leftovers-window-closed', 'leftovers-timeout', 'leftovers-killed', 'isolation'];

/** The start of a client, by its arguments. */
const CLIENT_START = { pattern: /--env-file/, words: "a client's start" };

/**
 * 8. The arguments of every process, read over and over while the legs run. `stop` answers what they held, and what else was kept: the journal and the answers. `road` is the process that
 * must be among them, or nothing was measured.
 */
function watchArguments(kit, road = CLIENT_START) {
  const seen = new Set();
  const controlWord = `control-${crypto.randomBytes(8).toString('hex')}`;
  // It lives until its input ends, with this process at the latest: a slow list of processes must still find it.
  const control = spawn(process.execPath, ['-e', "process.stdin.on('end', () => process.exit()).resume()", controlWord], { stdio: ['pipe', 'ignore', 'ignore'], windowsHide: true }); // NOSONAR: this Node
  control.unref();
  control.stdin.unref();
  let looks = 0;
  let going = true;
  let problem;
  const loop = (async () => {
    while (going) {
      (await kit.processes()).forEach((line) => seen.add(line));
      looks += 1;
      await wait(100);
    }
  })().catch((error) => {
    problem = error.message;
  });
  return async () => {
    going = false;
    await loop;
    control.kill();
    need(problem === undefined, problem);
    const lines = [...seen];
    need(lines.some((line) => line.includes(controlWord)), 'no control: a word in the arguments of a process was not seen');
    const ofRoad = lines.filter((line) => road.pattern.test(line)).length;
    need(ofRoad > 0, `not measured: ${road.words} was not seen among the arguments`);
    const secret = kit.secret('road');
    const inArguments = lines.filter((line) => holdsWord(line, secret));
    need(inArguments.length === 0, `the password is in the arguments of ${inArguments.length} process(es): ${[...new Set(inArguments.map((line) => line.split(' ')[0]))].join(', ')}`);
    const kept = [...kit.window.journal, ...kit.calls.map((call) => JSON.stringify([call.notes, call.body, call.threw]))];
    const inJournal = kept.filter((line) => holdsWord(line, secret));
    need(kept.length > 0 && inJournal.length === 0, `the password is in ${inJournal.length} line(s) of the journal and the answers`);
    return `in none of ${lines.length} argument lists (${looks} looks, ${ofRoad} of them ${road.words}) and in none of ${kept.length} journal lines and answers`;
  };
}

module.exports = { leftovers, LEFTOVER_LEGS, watchArguments };
