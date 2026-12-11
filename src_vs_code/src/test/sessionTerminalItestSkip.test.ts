import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * `itest:all` reads a harness's skip from a line that starts `SKIP — ` (an em dash): `verdictOf` in `scripts/run-itests.mjs` matches
 * `/^SKIP — (.*)$/m`. A harness that prints `SKIP  ` with two spaces exits 0 and so is counted as a pass, which is the green that
 * nobody read. This runs the session terminal harness where it cannot start (no program on the PATH, no CI flag) and reads what it said.
 */

const HARNESS = path.join(__dirname, '..', '..', 'scripts', 'session-terminal-itest.cjs');

/** The pattern `verdictOf` of the runner applies to a harness's output. */
const RUNNER_SKIP = /^SKIP — (.*)$/m;

test('the session terminal harness that cannot start says SKIP in the form the itest runner reads', () => {
  const env: NodeJS.ProcessEnv = { ...process.env, PATH: '' };
  delete env.CI;

  const run = spawnSync(process.execPath, [HARNESS], { env, encoding: 'utf8', timeout: 60_000 });

  assert.equal(run.status, 0, `a harness that skips exits 0: ${run.stderr}`);
  const skips = run.stdout.split('\n').filter((line) => line.startsWith('SKIP'));
  assert.ok(skips.length > 0, `the fixture: with nothing on the PATH the harness skips, and it said: ${run.stdout}`);
  assert.deepEqual(skips.filter((line) => !line.startsWith('SKIP — ')), [], 'a skip line the runner does not recognise, so itest:all shows it as a pass');
  assert.match(run.stdout, RUNNER_SKIP, 'the runner finds no skip in this output');
});
