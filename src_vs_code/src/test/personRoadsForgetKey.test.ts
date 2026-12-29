import assert from 'node:assert/strict';
import { after, test, TestContext } from 'node:test';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';
import { Parts, World, click, ownKeyFile, ran, settled, world, writtenKey } from './personRoadsWorld';

/**
 * N16, the two bounded roads: the bridge socket check and *Install creds on host* delete the key file that `resolveExecAuth` wrote
 * for them, on every way out, and only a file that was written for them.
 */

const scope = cleanupScope();
after(() => scope.close());

const CHECK = '/storage/keys/1/call-check.key';
const INSTALL = '/storage/keys/1/call-install.key';
const PROBE_OK = 'creds=-\narch=x86_64\nos=Linux\nget=/usr/bin/curl\n';
const INSTALLED = 'creds-install: installed /home/dev/.local/bin/creds\n';

/** Open a bridge and let its socket check run to its end: the check waits 1.5 s on a timer between its two runs. */
async function checked(t: TestContext, parts: Parts): Promise<World> {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world({ clicks: [ownKeyFile('/home/me/.ssh/id_ed25519')], ...parts });
  await click(w, 'openRemoteBridge');
  await settled();
  t.mock.timers.tick(1500);
  await settled();
  return w;
}

const yes = (_message: string, rest: readonly unknown[]): string | undefined => rest.find((one): one is string => typeof one === 'string');

test('C1: the socket check deletes its key file after a normal check, and not before its second run', async (t) => {
  const w = await checked(t, { checks: [writtenKey(CHECK)] });

  assert.equal(w.runs.length, 2, `the check did not run twice (the sweep, the mode check): ${w.runs.length}`);
  assert.deepEqual(w.runs.map((run) => run.forgottenBefore), [0, 0], 'C1: the key file was deleted before a run that reads it');
  assert.deepEqual(w.forgotten, [CHECK], 'C1: the socket check left its key file');
});

async function installed(parts: Parts): Promise<World> {
  const w = world({ clicks: [writtenKey(INSTALL)], ...parts });
  await click(w, 'installRemoteCli');
  return w;
}

test('I1: the install deletes its key file after a success, and the install run still had it', async () => {
  const w = await installed({ answer: yes, run: (index) => ran(index === 0 ? PROBE_OK : INSTALLED) });

  assert.equal(w.runs.length, 2, 'the probe and the install did not both run');
  assert.ok(w.runs[1].argv.includes(INSTALL), 'the install run was not given the key file of the call');
  assert.deepEqual(w.runs.map((run) => run.forgottenBefore), [0, 0], 'I1: the key file was deleted before a run that reads it');
  assert.deepEqual(w.asked.map((one) => one.forgottenBefore), [0], 'I1: the key file was deleted while the question was open');
  assert.match(w.infos.at(-1) ?? '', /is installed on "box"/);
  assert.deepEqual(w.forgotten, [INSTALL], 'I1: the install left its key file');
});
