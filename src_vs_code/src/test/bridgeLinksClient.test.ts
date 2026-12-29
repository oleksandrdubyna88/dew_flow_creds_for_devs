import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { statusForErrorCode } from '../brokerProtocol';
import { materializedKeysDir } from '../materializedKeys';
import { code, message } from './bridgeDoorHarness';
import { allowListedNames, body, both, notified } from './bridgeLinksRun';
import { ClientAnswer, LinksWorld } from './bridgeLinksWorld';
import { loadBridgeModules } from './bridgeModules';
import { viaBridge, viaMain } from './bridgeWallWorld';

/**
 * The client check of a bridged call (the E1.6 spec §S6.14 Y3, L15-L18 and G3), through the REAL `sshExecAction` behind the real broker and a
 * real bridge listener, as `bridgeLinks.test.ts` runs it: `ssh -V` under the bridged environment before any file of the call is written.
 */

const { BRIDGE_USE_REFUSED } = loadBridgeModules().scope;

// The real check asks the platform it runs on: off Windows a version alone counts; on win32 only the build Windows ships (`OpenSSH_for_Windows_`) does,
// so the good and the below-floor answers are the ones that platform gives (the same pair as CV1-CV3 in bridgedSshClient.test.ts).
const WINDOWS = process.platform === 'win32';
const OLD_VERSION: ClientAnswer = { exit: 0, stderr: WINDOWS ? 'OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2\n' : 'OpenSSH_8.6p1 Ubuntu-4ubuntu0.7, OpenSSL 3.0.2 15 Mar 2022\n' };
const OLD_TOKEN = WINDOWS ? 'OpenSSH_for_Windows_8.1' : 'OpenSSH_8.6';
const R13_LINE = `The ssh on this computer answered ${OLD_TOKEN}. A Remote Bridge needs OpenSSH 8.9 or newer, and on Windows the OpenSSH that Windows ships, 9.5 or newer.`;
const versionRuns = (lw: LinksWorld): LinksWorld['runs'] => lw.runs.filter((run) => run.argv.length === 1 && run.argv[0] === '-V');

test('L15: a client below the floor (OpenSSH_8.6p1, or OpenSSH_for_Windows_8.1p1 on Windows) is refused generically; runs holds the -V spawn alone, in an empty folder that is gone, and the journal has R13; the main port is not asked', async () => {
  await both({ client: [OLD_VERSION], jump: 'valid' }, {}, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);

    assert.deepEqual([reply.status, code(reply), message(reply)], [statusForErrorCode('no_credential'), 'no_credential', BRIDGE_USE_REFUSED('prod')]);
    assert.ok(lw.notes.includes(notified(R13_LINE)), `the journal has R13: ${JSON.stringify(lw.notes)}`);
    assert.ok(!reply.body.includes('OpenSSH'), `the agent is told nothing of the client: ${reply.body}`);
    assert.equal(lw.runs.length, 1, 'the -V spawn alone');
    const [spawn] = lw.runs;
    assert.deepEqual(spawn.argv, ['-V']);
    assert.deepEqual(Object.keys(spawn.env).sort(), allowListedNames().sort(), 'the bridged environment');
    assert.equal(spawn.timeoutMs, 10_000);
    assert.deepEqual(spawn.cwdFiles, [], 'an empty folder');
    assert.equal(path.dirname(spawn.cwd as string), materializedKeysDir(lw.storageDir));
    assert.equal(lw.slotsHeld, 0, 'the slot is back');
    assert.deepEqual(fs.readdirSync(materializedKeysDir(lw.storageDir)), [], 'the folder of the check is gone, and no file of the call was written');
    assert.equal(lw.materialised.length, 1, 'only the destination\'s own key: the hop\'s key file of the call was never written');
    assert.equal(lw.configWrites, 1, 'the writer ran pass 1 and was stopped by the check');
  });
  await both({ client: [OLD_VERSION] }, {}, async ({ lw, ww }) => {
    assert.equal((await body(viaMain(ww), ww)).status, 200, 'control: the main port runs');
    assert.deepEqual(versionRuns(lw), [], 'and does not ask for a version');
  });
});

