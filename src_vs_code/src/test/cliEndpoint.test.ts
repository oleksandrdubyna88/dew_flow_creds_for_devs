import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import {
  CliEndpoint,
  readEndpoints,
  sweepStaleEndpoints,
  writeEndpoint,
} from '../cliEndpoint';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * How a terminal finds a window — and, as much as the point, what the file may never contain.
 */

function store(): string {
  return ownedDir(scope, 'endpoint');
}

const ENDPOINT: CliEndpoint = {
  pid: 4242,
  port: 51234,
  socket: '/tmp/store/broker-4242.sock',
  startedAt: '2026-08-26T10:00:00.000Z',
};

// --- the sweep at activation (PLAN_stale_endpoint_files_slow_every_refusal.md §4.2) -----------------

/** The sweep's own folder: one file per pid, as windows write them. */
function announced(...pids: number[]): string {
  const dir = store();
  for (const pid of pids) {
    writeEndpoint(dir, { ...ENDPOINT, pid });
  }
  return dir;
}

function pidsIn(dir: string): number[] {
  return readEndpoints(dir)
    .map((e) => e.pid)
    .sort((a, b) => a - b);
}

test('a crashed window is swept at the next activation; this window and a live one are kept', () => {
  // The measured case: 33 of 35 files named a pid that was gone, and nothing ever removed one.
  const own = 100;
  const live = 200;
  const crashed = [300, 400];
  const dir = announced(own, live, ...crashed);

  const removed = sweepStaleEndpoints(dir, own, (pid) => pid === live);

  assert.deepEqual(removed.sort((a, b) => a - b), crashed, 'the crashed windows are the ones removed');
  assert.deepEqual(pidsIn(dir), [own, live], 'the sweep never removes its own file or a live window\'s');
});
