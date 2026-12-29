import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test, TestContext } from 'node:test';
import { cleanupScope, ownedFile } from '../../scripts/lib/leftovers.cjs';
import { Parts, World, click, ran, settled, unreadable, world, writtenKey } from './personRoadsWorld';
import { sourceWordsOf } from './pinnedArgv';

/**
 * G1, E2.S2: the two refusals that stand before the words of a pinned call, on the three roads of the person (the plan's §3.10 and
 * §3.11; its test 19, the road half, and its test 22). A path of the pin file that `ssh` would not read as the one file, and an `ssh`
 * program whose version cannot be read, start nothing: no `ssh` run, no pin file, the sentence for the person, the key file of the call
 * deleted. An entry with no saved host key is asked nothing.
 *
 * <p>The question about the client is the world's stand-in of `./pinClient` (`clientAsks`), a kind of its own: `runs` counts
 * connections only, so the counts of E1's road tests stay as they are. `materializeKnownHosts` is the real one.</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const KEY_FILE = '/nonexistent/creds-test/call.key';
const PROBE_OK = 'creds=-\narch=x86_64\nos=Linux\nget=/usr/bin/curl\n';
const INSTALLED = 'creds-install: installed /home/dev/.local/bin/creds\n';
const yes = (_message: string, rest: readonly unknown[]): string | undefined => rest.find((one): one is string => typeof one === 'string');

/**
 * A FILE of this test. A storage folder "inside" it can never be made, by any user and on any platform: so a product that does not
 * refuse (the one before E2.S2, in the RED run) fails at its write and leaves nothing behind, in no folder.
 */
const NOT_A_FOLDER = ownedFile(scope, 'blocked', 'not-a-folder');
fs.writeFileSync(NOT_A_FOLDER, '');
const under = (name: string): string => path.join(NOT_A_FOLDER, name);



/** Open a bridge and let its socket check run to its end: the check waits 1.5 s on a timer between its two runs. */
async function bridged(t: TestContext, parts: Parts): Promise<World> {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world(parts);
  await click(w, 'openRemoteBridge');
  await settled();
  t.mock.timers.tick(1500);
  await settled();
  return w;
}

for (const [label, hostKey] of [['no saved host key', undefined], ['an empty saved host key', ''], ['a saved host key of white space', ' \n\t ']] as const) {
  test(`A3: an entry with ${label} is asked nothing, also in a folder that the rule refuses and with a client that cannot be read: its five runs start as before`, async (t) => {
    const answers = ['', '600', PROBE_OK, INSTALLED];
    const w = await bridged(t, {
      storageDir: under('100%'), hostKey, client: unreadable(1), answer: yes, run: (index) => ran(answers[index]),
      clicks: [writtenKey(KEY_FILE), writtenKey(KEY_FILE)], checks: [writtenKey(KEY_FILE)],
    });
    await click(w, 'installRemoteCli');

    const argvs = [...w.bridgeArgvs, ...w.runs.map((one) => one.argv)];
    assert.equal(argvs.length, 5, `the five runs did not all start: ${argvs.length}`);
    assert.deepEqual(w.clientAsks, []);
    assert.deepEqual(w.errors, []);
    for (const argv of argvs) {
      assert.ok(argv.includes('StrictHostKeyChecking=accept-new'), argv.join(' '));
      assert.deepEqual(sourceWordsOf(argv), [], 'an unpinned run carries a word of a pinned call');
    }
  });
}
