import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { ProbeResult } from '../wslCliInstall';
import { probe } from '../wslCliSteps';

/**
 * Set Up in WSL… after Add to PATH (#570): the `creds.exe` a login shell finds is a problem only when it is not the
 * program the pointer names. The probe's own shell line runs here, over real files, with a home whose profile sets the PATH
 * and `set -e`: a profile that stops at the first failure must still get an answer.
 */

const scope = cleanupScope();
after(() => scope.close());

const SECRET_OVERRIDE = '/somewhere/override/creds.exe';

/** The row about other routes, for a login shell with that PATH folder and that override. */
async function routesRow(home: string, folder: string, pointed: string, override = ''): Promise<{ ok: boolean; fix: string }> {
  fs.writeFileSync(path.join(home, '.bash_profile'), `export PATH='${folder}':/usr/bin:/bin\nexport CREDS_WINDOWS_BINARY='${override}'\nset -e\n`);
  const run = async (argv: readonly string[]): Promise<ProbeResult> => {
    const [program, ...args] = argv.slice(argv.indexOf('-e') + 1);
    const done = spawnSync(program, args, { env: { HOME: home, PATH: '/usr/bin:/bin' }, encoding: 'utf8' });
    return { kind: 'exited', code: done.status, stdout: done.stdout, stderr: done.stderr };
  };
  return (await probe(run, 'Ubuntu', '/home/u/.local/bin/creds', '/home/u/.config/creds/windows-binary', pointed))[2];
}

test('a creds.exe on PATH is another route only when it is another file', { skip: process.platform === 'win32' }, async () => {
  const home = ownedDir(scope, 'creds-routes-');
  const [ours, other] = ['ours', 'other'].map((name) => {
    fs.mkdirSync(path.join(home, name));
    fs.writeFileSync(path.join(home, name, 'creds.exe'), name, { mode: 0o755 });
    return path.join(home, name, 'creds.exe');
  });

  assert.equal((await routesRow(home, path.dirname(ours), ours)).ok, true, 'the same path');
  assert.equal((await routesRow(home, `${path.dirname(ours)}/`, ours)).ok, true, 'the same file, spelled with two slashes');

  assert.equal((await routesRow(home, home, ours)).ok, true, 'no creds.exe on PATH at all');

  const shadowed = await routesRow(home, path.dirname(other), ours);
  assert.equal(shadowed.ok, false, 'a different file');
  assert.ok(shadowed.fix.includes(other) && shadowed.fix.includes(ours), shadowed.fix);

  const overridden = await routesRow(home, path.dirname(ours), ours, SECRET_OVERRIDE);
  assert.equal(overridden.ok, false, 'the override is read before the pointer');
  assert.ok(!overridden.fix.includes(SECRET_OVERRIDE) && !overridden.fix.includes(ours), overridden.fix);
});
