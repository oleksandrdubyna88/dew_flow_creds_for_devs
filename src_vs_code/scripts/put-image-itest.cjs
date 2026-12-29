// Integration test of `creds_put_image` (#515): the window's REAL broker, the REAL action and its ssh road, a REAL `ssh` and a throwaway
// REAL `sshd -d` whose HOME is a folder of the rig. Only the vault and the dialog are stood in.
//
//   npm run compile && node scripts/put-image-itest.cjs        (`npm run itest:put-image`)
//
// What a unit test cannot show: that the script does on a real host what it says.
//
//   I1  an image of exactly 3 MiB, given as the request's base64, arrives byte for byte; the file is 0600 and the folder 0700
//   I2  a second image deletes OUR image that is a day old, and nothing else: not a newer one, not a file of another name that is as old
//   I3  the journal and the dialog hold no byte of the image
//   I4  a symlink in place of the folder is refused, and nothing is written where it points
//   I5  an entry of another address starts no ssh
//
// The person's ~/.ssh is not read or written: a wrapper named `ssh`, first on this process's PATH, adds `-F <the rig's config>`. POSIX only.
const fs = require('node:fs');
const path = require('node:path');
const Module = require('node:module');
const { randomBytes } = require('node:crypto');
const { execFileSync } = require('node:child_process');
const { SSHD, startSshd, endChild } = require('./itestSshd.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const { ownedDir, shortSocketRoot, writeStub } = require('./lib/leftovers.cjs');
const { ME, keygen } = require('./itestBridgedRig.cjs');

const OUT = path.join(__dirname, '..', 'out');
const DAY_MS = 24 * 60 * 60_000;
const PNG_HEAD = Buffer.from('\x89PNG\r\n\x1a\n', 'latin1');

let fails = 0;
function check(what, ok, extra) {
  const why = ok || extra === undefined ? '' : `  (${extra})`;
  console.log(`${ok ? '  ok' : 'FAIL'}  ${what}${why}`);
  if (!ok) {
    fails += 1;
  }
}

/** The window: a dialog that is always answered Allow, and what it and the journal said. */
const seen = { dialogs: [], journal: [] };
global.__CREDS_PUT_IMAGE__ = seen;
const STUB = `const seen = global.__CREDS_PUT_IMAGE__;
  module.exports = {
    window: {
      showWarningMessage: (message) => { seen.dialogs.push(message); return Promise.resolve('Allow'); },
      showInformationMessage: () => Promise.resolve(undefined),
      createOutputChannel: () => ({ appendLine: (line) => seen.journal.push(line), dispose() {} }),
    },
    workspace: { getConfiguration: () => ({ get: (_key, fallback) => fallback }) },
  };`;

/** The folders, the keys, and the `ssh` that reads the rig's config and no other. */
async function makeRig(scope) {
  const dir = ownedDir(scope, 'putimage', { parent: shortSocketRoot() });
  const rig = { scope, dir, home: path.join(dir, 'home'), storageDir: path.join(dir, 'store'), key: path.join(dir, 'user_key'), hostKey: path.join(dir, 'host_key'), logins: 0 };
  const bin = path.join(dir, 'bin');
  for (const folder of [rig.home, rig.storageDir, bin]) {
    fs.mkdirSync(folder, { mode: 0o700 });
  }
  for (const file of [rig.key, rig.hostKey]) {
    const failed = await keygen(file);
    check(`the throwaway key ${path.basename(file)} was made`, failed === undefined, failed);
  }
  fs.writeFileSync(path.join(dir, 'authorized'), fs.readFileSync(`${rig.key}.pub`, 'utf8'));
  const config = path.join(dir, 'ssh_config');
  fs.writeFileSync(config, `Host *\n  IdentityAgent none\n  GlobalKnownHostsFile /dev/null\n  UserKnownHostsFile ${path.join(dir, 'known_hosts')}\n`);
  const real = execFileSync('sh', ['-c', 'command -v ssh'], { encoding: 'utf8' }).trim();
  fs.writeFileSync(path.join(bin, 'ssh'), `#!/bin/sh\nexec ${real} -F ${config} "$@"\n`, { mode: 0o700 });
  process.env.PATH = `${bin}${path.delimiter}${process.env.PATH}`;
  return rig;
}

/** The broker over the real action, and the entry it serves: `entity` is replaced for each login, because `sshd -d` serves one connection. */
async function startWindow(rig) {
  const { CredsAgentServer } = require(path.join(OUT, 'credsAgentServer.js'));
  const { UseActionRegistry } = require(path.join(OUT, 'useActions.js'));
  const { sshPutImageAction } = require(path.join(OUT, 'sshPutImageAction.js'));
  const { parseToken } = require(path.join(OUT, 'grantToken.js'));
  const target = { accountId: 'a1', entityId: 'e1', entityName: 'the itest host', kind: 'ssh' };
  const vault = {
    entity: undefined,
    getNode: (_account, id) => (id === 'e1' ? { id, details: vault.entity } : undefined),
    getPrivateKey: () => Promise.resolve(fs.readFileSync(rig.key, 'utf8')),
    getPassword: () => Promise.resolve(undefined),
  };
  const actions = new UseActionRegistry();
  const server = new CredsAgentServer(actions, () => undefined, {
    storageDir: rig.storageDir,
    resolveMcpUse: () => ({ kind: 'usable', target, preConsented: false, rungs: 'use', remembers: false }),
  });
  actions.register(sshPutImageAction({
    storage: vault, storageDir: rig.storageDir, signal: server.signal, acquireExecSlot: server.acquireExecSlot, note: server.note,
    agentSocket: () => undefined, onMutated: () => undefined, log: { warn: () => undefined, info: () => undefined, error: () => undefined },
  }));
  rig.scope.after(() => server.dispose());
  const { port } = parseToken(await server.share('a1', 'e1', target.entityName, 'ssh'));
  return { vault, port };
}

/** One call, against an `sshd` of its own. `named` is what the caller says about the place; absent, the truth. */
async function put(rig, window, bytes, named = {}) {
  rig.logins += 1;
  const sshdDir = path.join(rig.dir, `sshd-${rig.logins}`);
  fs.mkdirSync(sshdDir);
  const started = await startSshd(rig.scope, sshdDir, rig.hostKey, path.join(rig.dir, 'authorized'), [`SetEnv HOME=${rig.home} PATH=/usr/local/bin:/usr/bin:/bin`]);
  if (started.failure !== undefined) {
    check(`the sshd of login ${rig.logins} started`, false, started.failure);
    return { status: 0, body: {}, reached: false };
  }
  window.vault.entity = { id: 'e1', name: 'the itest host', kind: 'ssh', host: '127.0.0.1', port: started.port, user: ME, isSshEnabled: true };
  const body = { entry: 'e1', session: 'work', destination: `${ME}@127.0.0.1`, port: started.port, format: 'png', data: bytes.toString('base64'), ...named };
  const response = await fetch(`http://127.0.0.1:${window.port}/v1/mcp/use/putImage`, { method: 'POST', headers: { 'Content-Type': 'application/json' }, body: JSON.stringify(body) });
  const answer = { status: response.status, body: await response.json(), reached: started.sshd.stderr.includes('Connection from') };
  await endChild(started.sshd);
  return answer;
}

const modeOf = (file) => (fs.statSync(file).mode & 0o777).toString(8);
const imageOf = (size) => Buffer.concat([PNG_HEAD, randomBytes(size - PNG_HEAD.length)]);

async function legs(rig, window) {
  const folder = path.join(rig.home, '.coai-images');
  const large = imageOf(3 * 1024 * 1024);
  const began = Date.now();
  const first = await put(rig, window, large);
  console.log(`record (I1) 3 MiB took ${Date.now() - began} ms`);
  const file = String(first.body.path);
  check('I1: an image of 3 MiB is stored in the folder under a random name', first.status === 200 && path.dirname(file) === fs.realpathSync(folder) && /^[0-9a-f]{32}\.png$/u.test(path.basename(file)), JSON.stringify(first.body));
  check('I1: it is the same bytes', fs.existsSync(file) && fs.readFileSync(file).equals(large));
  check('I1: the file is 0600 and the folder 0700', fs.existsSync(file) && modeOf(file) === '600' && modeOf(folder) === '700');

  const old = path.join(folder, `${'a'.repeat(32)}.png`);
  const foreign = path.join(folder, 'holiday.png');
  for (const each of [old, foreign]) {
    fs.writeFileSync(each, 'x');
    fs.utimesSync(each, new Date(Date.now() - 2 * DAY_MS), new Date(Date.now() - 2 * DAY_MS));
  }
  const second = await put(rig, window, imageOf(2000));
  const left = fs.readdirSync(folder).sort();
  const expected = [path.basename(file), path.basename(String(second.body.path)), 'holiday.png'].sort();
  check('I2: only our image that is a day old is deleted', second.status === 200 && JSON.stringify(left) === JSON.stringify(expected), JSON.stringify(left));

  const said = [...seen.dialogs, ...seen.journal].join('\n');
  check('I3: the dialog and the journal hold no part of the image', seen.dialogs.length === 2 && !said.includes(large.toString('base64', 0, 30)) && said.includes('3072 KB'), said.slice(0, 300));

  const elsewhere = path.join(rig.dir, 'elsewhere');
  fs.mkdirSync(elsewhere);
  fs.rmSync(folder, { recursive: true });
  fs.symlinkSync(elsewhere, folder);
  const linked = await put(rig, window, imageOf(2000));
  check('I4: a symlink in place of the folder is refused', linked.status === 500 && linked.reached && /not a private folder/u.test(linked.body.error?.message), JSON.stringify(linked));
  check('I4: nothing was written where it points', fs.readdirSync(elsewhere).length === 0);

  const wrong = await put(rig, window, imageOf(2000), { destination: 'somebody@127.0.0.1' });
  check('I5: another address is refused and no ssh reached the host', wrong.status === 400 && !wrong.reached, JSON.stringify(wrong));
}

harnessScope.run(async (scope) => {
  if (process.platform === 'win32' || !fs.existsSync(SSHD)) {
    console.log('SKIP — the image harness needs sshd (install openssh-server) and POSIX');
    return process.env.CI === 'true' ? 1 : 0;
  }
  const stub = writeStub(scope, 'put-image-stub', STUB);
  const original = Module._resolveFilename;
  Module._resolveFilename = (request, ...rest) => (request === 'vscode' ? stub : original.call(Module, request, ...rest));
  const rig = await makeRig(scope);
  await legs(rig, await startWindow(rig));
  console.log(fails === 0 ? '\nall checks passed' : `\n${fails} check(s) failed`);
  return fails === 0 ? 0 : 1;
});
