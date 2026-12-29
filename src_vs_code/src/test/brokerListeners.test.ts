import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { after, test } from 'node:test';
import { socketPathFor, startExtraListener } from '../brokerListeners';
import { cleanupScope, ownedDir, shortSocketRoot } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/* --- the live half: POSIX only, because a named pipe needs no unlink and no chmod --- */

const posixOnly = process.platform === 'win32' ? { skip: 'unix sockets only' } : {};

test('the socket is owner-only, which the loopback port never was', posixOnly, async () => {
  const dir = ownedDir(scope, 'sock', { parent: shortSocketRoot() });
  const address = socketPathFor(dir, process.pid, process.platform) as string;
  const listener = await startExtraListener(() => {}, address, process.platform);

  try {
    const mode = fs.statSync(address).mode & 0o777;
    assert.equal(mode, 0o600, `mode was 0${mode.toString(8)}`);
  } finally {
    await listener.close();
  }
});
