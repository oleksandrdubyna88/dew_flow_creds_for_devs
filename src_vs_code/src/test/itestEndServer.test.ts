import assert from 'node:assert/strict';
import { ChildProcessWithoutNullStreams, spawn } from 'node:child_process';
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

/** The client's script: it takes 1 s to end after a SIGTERM, as a master connection may, and says when its handler is in place. */
const SLOW = "process.on('SIGTERM', () => setTimeout(() => process.exit(0), 1000)); setInterval(() => undefined, 1000); console.log('ready');";

/** Waits (at most 5 s) for the child's first output; an exit or an error first is a failure, not a hang. */
function ready(child: ChildProcessWithoutNullStreams): Promise<void> {
  return new Promise<void>((resolve, reject) => {
    const timer = setTimeout(() => reject(new Error('the client did not say ready within 5 s')), 5_000);
    const done = (error?: Error): void => {
      clearTimeout(timer);
      if (error === undefined) {
        resolve();
      } else {
        reject(error);
      }
    };
    child.stdout.once('data', () => done());
    child.once('exit', (code) => done(new Error(`the client ended before it was ready (exit ${String(code)})`)));
    child.once('error', (error) => done(error));
  });
}

test('ES1 endServer answers only after a client that is slow to end is gone (item 5, the leg 0 race)', { skip: process.platform !== 'linux' }, async (t) => {
  const serving = createRequire(__filename)(SERVING) as Serving;
  // Bounded: the child is killed after 30 s whatever happens.
  const child = spawn(process.execPath, ['-e', SLOW], { timeout: 30_000, killSignal: 'SIGKILL' });
  const ended = new Promise<void>((resolve) => child.once('close', () => resolve()));
  t.after(async () => {
    // ChildProcess.kill sends nothing once Node has seen the exit, so a reused pid is never signalled.
    child.kill('SIGKILL');
    await ended;
  });
  await ready(child);
  const one: One = { pid: child.pid ?? -1, start: serving.startOf(child.pid ?? -1) };
  assert.equal(serving.alive(one), true, 'the client did not start');
  // A listener that already ended: nothing below it is listed, so only the client is left to wait for.
  const server = { sshd: { exited: true, done: Promise.resolve(), child: { kill: () => true } }, identity: { pid: -1, start: undefined } };
  await serving.endServer(server, [one], { list: [], error: undefined });
  assert.equal(serving.alive(one), false, 'endServer answered while the client still ran');
});
