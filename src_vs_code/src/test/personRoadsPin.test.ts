import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir, ownedFile } from '../../scripts/lib/leftovers.cjs';
import { formatHostKey } from '../hostKeyPin';
import { click, settled, world, writtenKey } from './personRoadsWorld';
import { loadWithVscode } from './vscodeStub';

/**
 * G1, E1.S2: the saved host key of one call on the three roads of the person. A pin that is there and can be used is written to a
 * file of that call alone and deleted with the call, whether or not a key file was written; a pin that is there and cannot be
 * used, and a pin file that cannot be written, start no `ssh`; an entry with no pin runs as before. That each `ssh` is handed the
 * file is `personRoadsHostKey.test.ts` (E1.S3).
 *
 * <p>`materializeKnownHosts` and `forgetMaterializedKey` are the real ones (`realForget`), in a real storage folder that this file
 * owns, so every pin file here is a real file. The one exception is Q7a to Q7c, which stand in for `./hostKeyTrust` to make the
 * write fail.</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const HOST_KEY = { algorithm: 'ssh-ed25519', base64: 'AAAAC3NzaC1lZDI1NTE5AAAAIKNOWNKEY' };
const PIN = formatHostKey(HOST_KEY);

const WRITE_FAILED = 'Could not write the saved host key of "box" to disk: ';
const DISK_FULL = 'ENOSPC: no space left on device';

/** A real storage folder of one test: owned, and removed when this file's tests end. */
const storage = (what: string): string => ownedDir(scope, what);

/** A real file that stands for a key file of one call, or for a key file of the person: outside the storage folder. */
function keyFile(what: string): string {
  const file = ownedFile(scope, what, 'call.key');
  fs.writeFileSync(file, 'not a key', { mode: 0o600 });
  return file;
}




const ROADS = [
  { command: 'installRemoteCli', opening: 'Cannot reach "box": ' },
  { command: 'openRemoteBridge', opening: 'Cannot bridge to "box": ' },
] as const;

/** `./hostKeyTrust` with a `materializeKnownHosts` that throws on the calls the test names (1-based) and is the real one on the others. */
function failingTrust(failOn: readonly number[]): Record<string, unknown> {
  const real = loadWithVscode<typeof import('../hostKeyTrust')>('../hostKeyTrust', {});
  let calls = 0;
  return {
    ...real,
    materializeKnownHosts: (...args: Parameters<typeof real.materializeKnownHosts>): string | undefined => {
      calls += 1;
      if (failOn.includes(calls)) {
        throw new Error(DISK_FULL);
      }
      return real.materializeKnownHosts(...args);
    },
  };
}

for (const road of ROADS) {
  test(`Q7a: ${road.command}: a pin file that cannot be written starts no ssh, shows sentence B, and the key file of the call is deleted`, async () => {
    const dir = storage('q7a');
    const written = keyFile('written');
    const w = world({ storageDir: dir, hostKey: PIN, realForget: true, clicks: [writtenKey(written)], mocks: { './hostKeyTrust': failingTrust([1]) } });
    await click(w, road.command);
    await settled();

    assert.deepEqual(w.errors, [`${road.opening}${WRITE_FAILED}${DISK_FULL}`], 'Q7a: the failed write of the pin file was not shown');
    assert.equal(w.runs.length, 0, 'Q7a: an ssh run started after the pin file could not be written');
    assert.equal(w.children.length, 0, 'Q7a: a bridge was started after the pin file could not be written');
    assert.equal(fs.existsSync(written), false, 'Q7a: the key file of the call stays after the pin file could not be written');
  });
}

