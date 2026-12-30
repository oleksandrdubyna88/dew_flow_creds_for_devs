import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';

import type { DbAddress } from '../bridgedDbRoad';
import type { bridgedSshConfigWriter as ConfigWriter } from '../bridgedSshCall';
import type { openTunnelOverSsh as OpenTunnelOverSsh } from '../sshTunnel';
import type { EntityMetadata } from '../types';
import type { UseActionContext } from '../useActions';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { recordingLog } from './liveColourStorage';
import { ACCOUNT, memoryStorage, seedEntry } from './pinWorld';
import { loadEachWithVscode } from './vscodeStub';

/**
 * The tunnel of a bridged database query (issue #519) over the real road of a bridged `ssh`, whose program is a small script: an address can bring no
 * option and no other destination, and the key and the files of the call do not outlive their `ssh`.
 */

const scope = cleanupScope();
after(() => scope.close());

const POSIX = { skip: process.platform === 'win32' ? 'the stand-in ssh is a script with a first line that names its program' : false };

/** Logs its arguments and whether its key file was there, then gives back what it reads; for the port 1 it ends as a server that forbids it does. */
const SSH = `#!${process.execPath}
const fs = require('node:fs'), argv = process.argv.slice(2);
fs.appendFileSync(__dirname + '/log', JSON.stringify({ pid: process.pid, argv, key: fs.existsSync(argv[argv.indexOf('-i') + 1]) }) + '\\n');
if (argv.includes('db:1')) { process.stderr.write('channel 0: open failed: administratively prohibited: open failed\\r\\n'); process.exitCode = 255; }
else process.stdin.pipe(process.stdout);
`;

interface Started {
  readonly pid: number;
  readonly argv: string[];
  readonly key: boolean;
}

interface Rig {
  readonly storageDir: string;
  readonly open: (to: DbAddress, ctx?: Partial<UseActionContext>) => ReturnType<ReturnType<typeof OpenTunnelOverSsh>>;
  readonly runs: () => Started[];
}

const ENTITY = { id: 'e1', name: 'prod', kind: 'ssh', host: 'prod.example.test', user: 'deploy', isSshEnabled: true } as EntityMetadata;
const BRIDGE = { bridgeId: 'b1', accountId: 'a1', serverEntityId: 'e1', serverName: 'prod', target: '', remoteOs: undefined };

/** `use` runs with the stand-in first on `PATH`: a bridged `ssh` is found there. */
async function withRig(use: (rig: Rig) => Promise<void>): Promise<void> {
  const bin = ownedDir(scope, 'tunnel-bin');
  fs.writeFileSync(path.join(bin, 'ssh'), SSH, { mode: 0o755 });
  const storageDir = ownedDir(scope, 'tunnel-storage');
  const note = (): void => undefined;
  const storage = memoryStorage({ window: {} });
  await seedEntry(storage, ENTITY, { 'private key': 'PRIVATE KEY BODY' });
  const [{ openTunnelOverSsh }, { bridgedSshConfigWriter }] = loadEachWithVscode(['../sshTunnel', '../bridgedSshCall'], { window: {} }) as [
    { openTunnelOverSsh: typeof OpenTunnelOverSsh },
    { bridgedSshConfigWriter: typeof ConfigWriter },
  ];
  const tunnel = openTunnelOverSsh({
    storage, storageDir, note,
    log: recordingLog().log, onMutated: () => undefined,
    signal: new AbortController().signal,
    acquireExecSlot: () => () => undefined,
    agentSocket: () => undefined,
    bridgedSshConfig: bridgedSshConfigWriter({ storage, storageDir, home: storageDir, note }),
    bridgedClient: () => Promise.resolve({ ok: true, version: '10.2' }),
  });
  const log = path.join(bin, 'log');
  const before = process.env.PATH;
  process.env.PATH = `${bin}${path.delimiter}${before}`;
  try {
    await use({
      storageDir,
      open: (to, ctx) => tunnel({ accountId: ACCOUNT, entityId: 'e1', entityName: 'prod', signal: new AbortController().signal, bridge: BRIDGE, ...ctx }, { ssh: ENTITY, jump: () => ({ ok: true, value: undefined }), to }),
      runs: () => (fs.existsSync(log) ? fs.readFileSync(log, 'utf8').trim().split('\n').map((line) => JSON.parse(line) as Started) : []),
    });
  } finally {
    process.env.PATH = before;
  }
}

/** Every file of the storage folder but the one that remembers host keys between calls. */
const filesLeft = (dir: string): string[] =>
  (fs.readdirSync(dir, { recursive: true }) as string[]).filter((name) => fs.statSync(path.join(dir, name)).isFile() && path.basename(name) !== 'known_hosts');

function assertNothingLeft({ storageDir, runs }: Rig): void {
  assert.equal(runs().at(-1)?.key, true, 'the key was there for ssh');
  assert.deepEqual(filesLeft(storageDir), []);
  assert.throws(() => process.kill(Number(runs().at(-1)?.pid), 0), { code: 'ESRCH' });
}

test('#519: an address that is not a plain name or IP address, and a call off a bridge, start no ssh and write no key', POSIX, async () => {
  await withRig(async (rig) => {
    const bad = ['-oProxyCommand=x', 'a b', 'db:5432 -R 1:h:1', '', '$(id)', 'db\n', 'fe80::1%eth0', '::1]:22', 'ü.test'];
    const addresses = [...bad.map((host) => ({ host, port: 5432 })), ...[0, -1, 65_536, 1.5, Number.NaN].map((port) => ({ host: 'db', port }))];
    for (const to of addresses) {
      assert.equal((await rig.open(to)).ok, false, JSON.stringify(to));
    }
    assert.equal((await rig.open({ host: 'db', port: 5432 }, { bridge: undefined })).ok, false);
    assert.deepEqual([rig.runs(), filesLeft(rig.storageDir)], [[], []]);
  });
});

test('#519: the tunnel is a contained ssh with the address and no command, and its key and files are gone with it, however it ends', POSIX, async () => {
  await withRig(async (rig) => {
    const closed = await rig.open({ host: '::1', port: 5432 });
    assert.ok(closed.ok);
    closed.tunnel.stream.write('hello');
    assert.equal(String(await new Promise((resolve) => closed.tunnel.stream.once('data', resolve))), 'hello');
    const { argv } = rig.runs()[0];
    assert.deepEqual(argv.slice(-4), ['-W', '[::1]:5432', '--', 'deploy@prod.example.test']);
    assert.ok(['ForwardAgent=no', 'ClearAllForwardings=yes', 'ControlPath=none', 'c.conf'].every((word) => argv.includes(word)), argv.join(' '));
    await closed.tunnel.close();
    assertNothingLeft(rig);

    const request = new AbortController();
    const aborted = await rig.open({ host: 'db', port: 5432 }, { signal: request.signal });
    assert.ok(aborted.ok);
    aborted.tunnel.stream.write('hello');
    await new Promise((resolve) => aborted.tunnel.stream.once('data', resolve));
    request.abort();
    await aborted.tunnel.ended;
    assertNothingLeft(rig);

    const refused = await rig.open({ host: 'db', port: 1 });
    assert.ok(refused.ok);
    assert.equal((await refused.tunnel.ended).exitCode, 255, 'nobody reads or closes it, and it still ends');
    assertNothingLeft(rig);
  });
});
