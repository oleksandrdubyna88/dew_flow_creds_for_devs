import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import { createRequire } from 'node:module';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * Item 5 of `todo/PLAN_pilot_check_side_findings.md`: `endServer` of `scripts/itestServing.cjs` ends the clients a leg recorded (a master
 * connection), and answers only after they are gone. CI run 46742035117 (2026-12-01) saw the check "leg 0: the master, its session and K1
 * are gone" read a master that was still stopping: the SIGTERM went out, but the wait was for the listener's descendants alone.
 *
 * <p>Linux only: the process identities read `/proc`, as the script does.</p>
 */

const SERVING = path.join(__dirname, '..', '..', 'scripts', 'itestServing.cjs');

interface One {
  readonly pid: number;
  readonly start: string | undefined;
}
interface Serving {
  endServer(server: unknown, clients: readonly One[], taken: { list: One[]; error: string | undefined }): Promise<{ list: One[] }>;
  startOf(pid: number): string | undefined;
  alive(one: One): boolean;
}

/** A client that takes 1 s to end after a SIGTERM, as a master connection may, and says when its handler is in place. */
async function slowClient(): Promise<{ one: One; ended: Promise<void> }> {
  const child = spawn(process.execPath, [
    '-e',
    "process.on('SIGTERM', () => setTimeout(() => process.exit(0), 1000)); setInterval(() => undefined, 1000); console.log('ready');",
  ]);
  const ended = new Promise<void>((resolve) => child.once('exit', () => resolve()));
  await new Promise<void>((resolve) => child.stdout.once('data', () => resolve()));
  const pid = child.pid ?? -1;
  return { one: { pid, start: createRequire(__filename)(SERVING).startOf(pid) }, ended };
}

test('ES1 endServer answers only after a client that is slow to end is gone (item 5, the leg 0 race)', { skip: process.platform !== 'linux' }, async () => {
  const serving = createRequire(__filename)(SERVING) as Serving;
  const { one, ended } = await slowClient();
  assert.equal(serving.alive(one), true, 'the client did not start');
  // A listener that already ended: nothing below it is listed, so only the client is left to wait for.
  const server = { sshd: { exited: true, done: Promise.resolve(), child: { kill: () => true } }, identity: { pid: -1, start: undefined } };
  try {
    await serving.endServer(server, [one], { list: [], error: undefined });
    assert.equal(serving.alive(one), false, 'endServer answered while the client still ran');
  } finally {
    try {
      process.kill(one.pid, 'SIGKILL');
    } catch {
      // it is gone
    }
    await ended;
  }
});
