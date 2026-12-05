import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { test, type TestContext } from 'node:test';
import { ownedFile } from '../../scripts/lib/leftovers.cjs';
import { runBounded } from '../sshExecRunner';
import { MAX_STREAM_BYTES } from '../brokerProtocol';

/**
 * The three ceilings the broker relies on to run someone else's binary safely: a byte cap
 * so a chatty remote cannot grow the extension host's memory, a wall-clock timeout so a hung
 * child is killed not waited on, and an AbortSignal so nothing outlives the window. Plus the
 * mechanism-failure path: a binary that is not on PATH rejects, never a fake exit code.
 *
 * These spawn real `node` children — the one thing sshExecRunner exists to do and the reason
 * its argv rules live apart in sshExecCommand.ts. Kept short so the suite stays fast.
 */

const node = process.execPath;

/**
 * The runner's own timeout for a child that is MEANT to finish by itself. It is only a backstop against a hang, so it
 * is far past anything a loaded machine does to a `node -e` start-up (#266: 10 s was lost under a full parallel run,
 * the child was killed half-way, and the outcome was `timedOut` instead of what the test was about). A test of the
 * timeout itself passes its own short value.
 */
const BACKSTOP_MS = 120_000;

/** The child's own lifetime in the tests that kill it: a runner that waited for it would take this long. */
const HUNG_CHILD_MS = 60_000;

/** "Killed, not waited on" bound: half the child's lifetime, so it holds on a loaded machine and fails for a runner that waited. */
const KILLED_BY_MS = HUNG_CHILD_MS / 2;

function run(script: string, timeoutMs: number, signal?: AbortSignal) {
  return runBounded(node, ['-e', script], false, { env: process.env, timeoutMs, signal });
}

test('output past the byte cap is truncated and the child is stopped', async () => {
  // Print well past the cap; the runner must keep at most the cap and flag truncation.
  const outcome = await run(`process.stdout.write('x'.repeat(${MAX_STREAM_BYTES * 2}))`, BACKSTOP_MS);

  assert.equal(outcome.stdoutTruncated, true);
  assert.ok(
    Buffer.byteLength(outcome.stdout, 'utf8') <= MAX_STREAM_BYTES,
    `kept ${Buffer.byteLength(outcome.stdout, 'utf8')} bytes, cap is ${MAX_STREAM_BYTES}`,
  );
});

test('a hung child is killed at the timeout, not waited on', async () => {
  const outcome = await run(`setTimeout(() => {}, ${HUNG_CHILD_MS})`, 500);

  assert.equal(outcome.timedOut, true);
  assert.equal(outcome.exitCode, null, 'killed, so no clean exit code');
  // Proves "not waited on" (the child lives HUNG_CHILD_MS), not "fast": a 5 s bound failed once under a loaded run (#266).
  assert.ok(outcome.durationMs < KILLED_BY_MS, `took ${outcome.durationMs}ms, timeout was 500ms`);
});

test('aborting the signal kills the child before it finishes', async () => {
  const controller = new AbortController();
  const p = run(`setTimeout(() => {}, ${HUNG_CHILD_MS})`, BACKSTOP_MS, controller.signal);
  setTimeout(() => controller.abort(), 200);

  const outcome = await p;

  assert.ok(outcome.durationMs < KILLED_BY_MS, `took ${outcome.durationMs}ms — abort did not stop it`);
  assert.equal(outcome.timedOut, false, 'it was the abort that ended it, not the timeout');
});

test('a binary that is not on PATH rejects, rather than resolving with a fake exit code', async () => {
  await assert.rejects(
    runBounded('creds-for-devs-no-such-binary-xyzzy', [], false, {
      env: process.env,
      timeoutMs: 5_000,
    }),
  );
});

test('a normal child returns its real exit code and output, untruncated', async () => {
  const outcome = await run("process.stdout.write('hello'); process.exit(3)", BACKSTOP_MS);

  assert.equal(outcome.exitCode, 3);
  assert.equal(outcome.stdout, 'hello');
  assert.equal(outcome.stdoutTruncated, false);
  assert.equal(outcome.timedOut, false);
  // `exec`'s body is the type's (`ExecResponseBody`) and nothing beyond it: a bridge serves it whole (Amendment 6, RS7).
  assert.deepEqual(Object.keys(outcome).sort(), ['durationMs', 'exitCode', 'stderr', 'stderrTruncated', 'stdout', 'stdoutTruncated', 'timedOut']);
});

/**
 * A caller already gone launches nothing (`PLAN_wsl_bridge_outlives_its_client.md` §5.7, the consultant's
 * check on E4.S1): the runner used to spawn first and subscribe to the abort after, so a request whose
 * client had left still started its child — and killed it a moment later, after it may have done its work.
 * A marker file is what the child would write, so "never launched" is observed rather than inferred.
 */
function marker(t: TestContext): string {
  return ownedFile(t, 'runner', 'ran');
}

// The marker's path travels as an ARGUMENT (`process.argv[1]` under `node -e`), never spliced into the
// script: code built from a path is code built from data (CodeQL js/bad-code-sanitization).
const WRITES = "require('fs').writeFileSync(process.argv[1], 'ran')";

test('an already-aborted signal launches nothing — the child is never spawned', async (t) => {
  const file = marker(t);
  const gone = new AbortController();
  gone.abort();

  await assert.rejects(
    runBounded(node, ['-e', WRITES, file], false, { env: process.env, timeoutMs: 10_000, signal: gone.signal }),
    { name: 'AbortError' },
  );
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.equal(fs.existsSync(file), false, 'a child was launched for a caller already gone');
});

test('a fired start gate launches nothing either', async (t) => {
  const file = marker(t);
  const gone = new AbortController();
  gone.abort();

  await assert.rejects(
    runBounded(node, ['-e', WRITES, file], false, { env: process.env, timeoutMs: 10_000, startGate: gone.signal }),
    { name: 'AbortError' },
  );
  await new Promise((resolve) => setTimeout(resolve, 300));

  assert.equal(fs.existsSync(file), false);
});

test('a start gate that fires AFTER the launch does not kill the child — that is what it is for', async (t) => {
  // A rotation's statement: once it runs it may have changed the far side, so the request ending only
  // stops the start, never the run (`useActions.launchGuards`, finishOnceStarted).
  const file = marker(t);
  const gate = new AbortController();
  const p = runBounded(node, ['-e', `setTimeout(() => { ${WRITES}; process.exit(0) }, 400)`, file], false, {
    env: process.env,
    timeoutMs: BACKSTOP_MS,
    startGate: gate.signal,
  });
  setTimeout(() => gate.abort(), 100);

  const outcome = await p;

  assert.equal(outcome.exitCode, 0, 'the started child was killed by the start gate');
  assert.equal(fs.existsSync(file), true);
});
