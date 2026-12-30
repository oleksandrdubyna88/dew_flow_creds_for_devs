import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as net from 'node:net';
import * as path from 'node:path';
import { after, test } from 'node:test';

import type { DbTunnel } from '../bridgedDbRoad';
import { ENV_FILES_DIR } from '../containerDb';
import { CLIENT_SCRIPT, type TunnelRun, runThroughTunnel, sweepContainers } from '../containerTunnel';
import { tunnelOf } from '../dbTunnel';
import { startLive } from '../liveChild';
import type { SshExecOutcome } from '../sshExecRunner';
import type { UseActionContext } from '../useActions';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * A query through a tunnel (issue #519) leaves nothing, however it ends, and its password is on no command line. The container tool is a small
 * program that runs what it is told on this computer, so the client's start script, the listener and the client are real processes; `rm -f` kills
 * what `exec` started, as the removal of a container does.
 */

const scope = cleanupScope();
after(() => scope.close());

/** The script reads `/proc/net/tcp`, which only Linux has (the container always does). */
const LINUX = { skip: process.platform === 'linux' ? false : 'the start script runs in a Linux container only' };
const PASSWORD = 'pw three=x y';
const HOSTILE = `select '$(touch /tmp/x)'; "\`id\`" -- 'é`;

const TOOL = `#!${process.execPath}
const fs = require('node:fs'), net = require('node:net'), path = require('node:path'), cp = require('node:child_process');
const argv = process.argv.slice(2), at = (n) => path.join(__dirname, n);
const say = (more) => fs.appendFileSync(at('log'), JSON.stringify({ pid: process.pid, argv, ...more }) + '\\n');
const lines = () => fs.readFileSync(at('log'), 'utf8').trim().split('\\n').map((l) => JSON.parse(l));
if (argv[0] === 'exec' && argv[1] === '-i') {
  say({});
  const port = Number(argv[4].match(/:(\\d+),/)[1]);
  const server = net.createServer({ allowHalfOpen: true }, (s) => { server.close(); s.on('error', () => process.exit(1)); for (const over of ['end', 'close']) s.on(over, () => setTimeout(() => process.exit(0), 100)); process.stdin.pipe(s); s.pipe(process.stdout); });
  server.listen(port, '127.0.0.1');
} else if (argv[0] === 'exec') {
  const file = argv[2];
  const env = Object.fromEntries(fs.readFileSync(file, 'utf8').trim().split('\\n').map((l) => [l.slice(0, l.indexOf('=')), l.slice(l.indexOf('=') + 1)]));
  const child = cp.spawn(argv[4], argv.slice(5), { env: { ...env, PATH: process.env.PATH, THE_ENV_FILE: file }, stdio: ['ignore', 'pipe', 'pipe'] });
  child.stdout.pipe(process.stdout);
  child.stderr.pipe(process.stderr);
  say({ inside: child.pid });
  child.on('close', (code) => process.exit(code ?? 1));
} else if (argv[0] === 'rm') {
  say({});
  for (const line of lines()) if (line.inside) try { process.kill(line.inside, 'SIGKILL'); } catch {}
} else if (argv[0] === 'ps') {
  process.stdout.write(fs.readFileSync(at('ps'), 'utf8'));
} else say({});
`;

interface ToolLine {
  readonly pid: number;
  readonly argv: string[];
  readonly inside?: number;
}

/** The database: answers every message with `row`. It lives until its input ends or it is killed. */
const DATABASE = `process.stdin.on('data', () => process.stdout.write('row')); process.stdin.on('end', () => process.exit(0));`;
/** Sends one message, and prints what came, whether the env file still stands, and the password and the arguments it was given. */
const ASKS = `const s = require('node:net').connect(Number(process.argv[1]), '127.0.0.1', () => s.write('hello'));
s.once('data', (d) => { console.log(JSON.stringify([String(d), require('node:fs').existsSync(process.env.THE_ENV_FILE), process.env.PGPASSWORD, process.argv[2], Object.keys(process.env).filter((n) => n.startsWith('CREDS_DB'))])); s.end(); });`;
/** Connects, sends, and never ends by itself, whatever happens to its connection. */
const HANGS = `const s = require('node:net').connect(Number(process.argv[1]), '127.0.0.1', () => s.write('hello')); s.on('error', () => 0); setInterval(() => 0, 1000);`;
/** Never connects, so nothing but the end of the call ends its listener. */
const SLEEPS = 'setInterval(() => 0, 1000);';

const freePort = (): Promise<number> =>
  new Promise((resolve) => {
    const probe = net.createServer().listen(0, '127.0.0.1', () => {
      const { port } = probe.address() as net.AddressInfo;
      probe.close(() => resolve(port));
    });
  });

const isGone = (pid: number): boolean => {
  try {
    process.kill(pid, 0);
    return false;
  } catch {
    return true;
  }
};

/** A removed container's processes end a moment after the signal. */
async function allGone(pids: readonly number[]): Promise<void> {
  for (let tries = 0; tries < 100 && !pids.every(isGone); tries += 1) {
    await new Promise((resolve) => setTimeout(resolve, 20));
  }
  assert.deepEqual(pids.filter((pid) => !isGone(pid)), [], 'no process is left');
}

interface Ran {
  readonly outcome: SshExecOutcome;
  readonly log: ToolLine[];
}

function toolIn(dir: string): { tool: string; log: () => ToolLine[] } {
  const tool = path.join(dir, 'tool');
  fs.writeFileSync(tool, TOOL, { mode: 0o755 });
  return { tool, log: () => fs.readFileSync(path.join(dir, 'log'), 'utf8').trim().split('\n').map((line) => JSON.parse(line) as ToolLine) };
}

/** Runs `client` through a tunnel, does `during` once the client has reached the database, and checks that nothing is left. */
async function through(client: string, during: (world: { abort: () => void; tunnel: DbTunnel }) => void, more: Partial<TunnelRun> = {}): Promise<Ran> {
  const storageDir = ownedDir(scope, 'tunnel');
  const { tool, log } = toolIn(storageDir);
  const request = new AbortController();
  const live = startLive(process.execPath, ['-e', DATABASE], { env: process.env, signal: [request.signal] });
  let isReached = false;
  live.stream.once('data', () => {
    isReached = true;
    during({ abort: () => request.abort(), tunnel });
  });
  const tunnel = tunnelOf(live, () => undefined);
  const port = await freePort();
  const ctx: UseActionContext = { accountId: 'a1', entityId: 'e1', entityName: 'db', signal: request.signal };
  const outcome = await runThroughTunnel({ storageDir, signal: new AbortController().signal, note: () => undefined }, ctx, {
    runtime: { tool, image: 'img' }, tunnel, port,
    launch: { exe: process.execPath, args: ['-e', client, String(port), HOSTILE], env: { PGPASSWORD: PASSWORD } } as unknown as TunnelRun['launch'],
    ...more,
  });
  await live.ended;
  assert.equal(isReached, client !== SLEEPS, 'the client reached the database');
  await nothingLeft(storageDir, log());
  return { outcome, log: log() };
}

async function nothingLeft(storageDir: string, log: ToolLine[]): Promise<void> {
  assert.deepEqual(fs.readdirSync(path.join(storageDir, ENV_FILES_DIR)), [], 'no env file is left');
  const name = log[0].argv[log[0].argv.indexOf('--name') + 1];
  assert.deepEqual(log.at(-1)?.argv, ['rm', '-f', name], 'the container is removed, last');
  assert.ok(!log.some((line) => line.argv.join('\n').includes('pw three')), 'the password is in no argument');
  await allGone(log.flatMap((line) => [line.pid, ...(line.inside === undefined ? [] : [line.inside])]));
}

test('#519: the client gets its password in a file that is gone at its first byte, and the script it starts with holds nothing of the query', LINUX, async () => {
  const { outcome, log } = await through(ASKS, () => undefined);
  assert.equal(outcome.exitCode, 0, outcome.stderr);
  assert.deepEqual(JSON.parse(outcome.stdout), ['row', false, PASSWORD, HOSTILE, []]);
  const client = log.find((line) => line.inside !== undefined)?.argv ?? [];
  assert.equal(client[client.indexOf('-c') + 1], CLIENT_SCRIPT);
});

test('#519: nothing is left after a client that never ends is cancelled or runs out of time', LINUX, async () => {
  const cancelled = await through(HANGS, ({ abort }) => abort());
  assert.equal(cancelled.outcome.exitCode, null);
  const late = await through(SLEEPS, () => undefined, { timeoutMs: 1_000 });
  assert.equal(late.outcome.timedOut, true);
});

test('#519: a tunnel that breaks ends the client long before its own timeout, and nothing is left', LINUX, async () => {
  const { outcome } = await through(HANGS, ({ tunnel }) => void tunnel.close());
  assert.equal(outcome.timedOut, false);
  assert.ok(outcome.durationMs < 15_000, `${outcome.durationMs} ms`);
});

test('#519: the sweep removes the containers of dead windows and keeps those of live ones', LINUX, async () => {
  const dir = ownedDir(scope, 'sweep-containers');
  const { tool, log } = toolIn(dir);
  const row = (pid: number): string => JSON.stringify({ ID: 'x', Labels: `creds-db-window=${pid}`, Names: `creds-db-${pid}-0a` });
  fs.writeFileSync(path.join(dir, 'ps'), [row(2 ** 30), row(process.ppid), row(process.pid)].join('\r\n'));
  assert.equal(await sweepContainers({ tool, image: 'img' }, () => undefined), 1);
  assert.deepEqual(log().map((line) => line.argv), [['rm', '-f', `creds-db-${2 ** 30}-0a`]]);
});
