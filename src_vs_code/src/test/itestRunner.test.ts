// `npm run itest:all` (E2.2.S1): the harness runner records its run, sweeps both roots at the start, ends the WHOLE tree of a harness that
// hangs, stops when a signal comes, and reads a Windows harness's output at its end. These scenarios drive `runHarnesses` of
// `scripts/run-itests.mjs` with fixture harnesses (small scripts the test writes into an owned folder), private roots, and the runner's
// seams. No real harness runs, and no test sweeps the real temp root.
//
// There is NO harness-wide end audit (D4): a harness's children may still be ending when it exits. S1.7 is written as a pin so an audit
// added later goes red.
import assert from 'node:assert/strict';
import { EventEmitter } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { pathToFileURL } from 'node:url';
import { test } from 'node:test';
import type { Scope } from '../../scripts/lib/leftovers.cjs';
import { formatOwner, ownedDir, thisOwner } from '../../scripts/lib/leftovers.cjs';
import { RECORD, SRC_VS_CODE, ownerWith, privateRoot } from './runnerWorld';

interface Harness {
  name: string;
  script: string;
  needs: string;
  windows: boolean;
  probe?: { host: string; port: number };
}
interface RunResult {
  code: number;
  out: string;
  err: string;
  timedOut: boolean;
  overflow: boolean;
  spawnFailed: boolean;
  spawnError?: string;
  cancelled?: boolean;
}
interface RunCall {
  command: string;
  args: string[];
  options: { timeoutMs?: number; maxOutputBytes?: number; containTree?: boolean; env?: NodeJS.ProcessEnv };
}
interface ItestSeams {
  spawn?: (command: string, args: string[], options: object) => unknown;
  run?: (command: string, args: string[], options: RunCall['options']) => Promise<RunResult>;
  write?: (text: string) => void;
  platform?: string;
  timeoutMs?: number;
  harnesses?: Harness[];
  compile?: boolean;
  compileArgs?: string[];
  closeBoundMs?: number;
  reachable?: (probe: { host: string; port: number }) => Promise<boolean>;
  sweep?: (options: { repo: string; tmp: string }) => object;
  sweepOptions?: Record<string, unknown>;
  roots?: string[];
  record?: string;
  signals?: EventEmitter;
  loadHelpers?: () => Promise<unknown>;
  confirm?: (tree?: unknown) => Promise<{ ended: boolean; alive: number; reason?: string }>;
  survivors?: (query: object) => { pids: number[]; unverified: string[] };
}
interface Itests {
  runHarnesses(args: string[], seams?: ItestSeams): Promise<number>;
}
const ITESTS = path.join(SRC_VS_CODE, 'scripts', 'run-itests.mjs');
const itests = async (): Promise<Itests> => (await import(pathToFileURL(ITESTS).href)) as Itests;

const sweepsHere = process.platform === 'win32' ? { skip: 'Windows lists `unverified:` and removes nothing (F16): the Windows scenario' } : {};

/** A fixture harness: the script the test wrote, listed the way the runner lists a real one. */
function harness(dir: string, name: string, body: string): Harness {
  const script = path.join(dir, `${name}.cjs`);
  fs.writeFileSync(script, body);
  return { name, script, needs: 'nothing', windows: false };
}

/** The seams every scenario shares: no compile, a private root, a sweep that finds nothing, and the run's record. */
function base(t: Scope, text: string[]): ItestSeams {
  return {
    compile: false,
    roots: [privateRoot(t)],
    sweep: () => ({ removed: [], preserved: [], listed: [], errors: [] }),
    record: RECORD,
    write: (chunk) => text.push(chunk),
  };
}

/** A foreign record that names a live process: this process's parent. */
const foreignRecord = (): string => formatOwner(ownerWith(process.ppid, thisOwner().start ?? 1));
const elevenMinutesOn = (): number => Date.now() + 11 * 60_000;
const DEAD_PID = 4242;
const probe = (pid: number): { state: string } => ({ state: pid === DEAD_PID ? 'dead' : 'live' });
const deadRecord = (): string => formatOwner(ownerWith(DEAD_PID, thisOwner().start ?? 1));

/** A folder `testsToDelete-<owner>-<token>-<what>-abc123` claimed by `record`, made by hand. */
function planted(root: string, token: string, what: string, record: string): string {
  const dir = path.join(root, `testsToDelete-${thisOwner().owner}-${token}-${what}-abc123`);
  fs.mkdirSync(dir);
  fs.writeFileSync(`${dir}.owner`, `${record}\n`);
  return dir;
}

const anyOf = (folder: string): boolean => fs.existsSync(folder) || fs.existsSync(`${folder}.owner`);
const bothOf = (folder: string): boolean => fs.existsSync(folder) && fs.existsSync(`${folder}.owner`);




test('[S1.4] the REAL sweep, in a private root: a dead, old creds folder is collected; a live one and a conventions one stay', sweepsHere, async (t) => {
  const { runHarnesses } = await itests();
  const dir = ownedDir(t, 'itest');
  const root = fs.realpathSync(privateRoot(t));
  const dead = planted(root, 'creds', 'dead', deadRecord());
  const live = planted(root, 'creds', 'live', foreignRecord());
  const other = planted(root, 'conventions', 'dead', deadRecord());
  for (const folder of [dead, live, other]) assert.ok(fs.existsSync(folder), 'premise: each folder is there before the run');
  const text: string[] = [];
  const { sweep: _fake, ...seams } = base(t, text);

  const code = await runHarnesses([], { ...seams, roots: [root], harnesses: [harness(dir, 'quiet', 'process.exit(0);')], sweepOptions: { probe, now: elevenMinutesOn() } });

  assert.equal(code, 0);
  assert.equal(anyOf(dead), false, 'the dead folder and its claim are collected');
  assert.ok(bothOf(live), 'a live run\'s folder stays');
  assert.ok(bothOf(other), 'another token\'s folder is not this repository\'s business');
});









