import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { parseHostKey } from '../hostKeyPin';
import type { PinClient, PinClientAsk, PinClientCall } from '../pinClient';
import type { EntityMetadata } from '../types';
import type { PinOfCall } from '../writtenKey';
import { loadWithVscode } from './vscodeStub';

/**
 * The pin of one call on the three roads of the person (G1, `personPin.ts`), alone: its three answers, the two forms of sentence A
 * word for word, sentence B, and that it never throws. `materializeKnownHosts` is the REAL one, in a real folder that this file
 * owns, except in P7. The guards that call it are `writtenKey.test.ts`; the roads are `personRoadsPin.test.ts`.
 */

type PersonPin = typeof import('../personPin');

const scope = cleanupScope();
after(() => scope.close());


const KEY_FORM =
  'The saved host key of "box" cannot be used, so nothing was sent to that host. Get the host\'s key fingerprint from the person who runs the server. Then use Connect SSH on this entry, and go on only if it shows that fingerprint: Trust and connect saves the key.';
const PASSWORD_FORM =
  'The saved host key of "box" cannot be used, so nothing was sent to that host. Do not use Connect SSH to save it again: this entry signs in with a password, and when Connect SSH cannot read the host\'s key first, it sends the password without checking the host. There is no safe repair for such an entry yet; the bridge and the install stay refused for it.';

function entity(over: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id: 'e1', name: 'box', isSshEnabled: true, host: 'box.example', user: 'dev', ...over };
}

/** `personPin.ts` over the real `hostKeyTrust.ts`, or over the stand-ins the test names. */
const pinModule = (mocks: Record<string, unknown> = {}): PersonPin => loadWithVscode<PersonPin>('../personPin', {}, mocks);

const ENV: NodeJS.ProcessEnv = { PATH: '/usr/bin', HOME: '/home/someone' };
const KNOWS: PinClient = { kind: 'knows', token: 'OpenSSH_10.2' };

/** An asker that records each question and answers what the test says. */
function asker(answer: PinClient = KNOWS): { ask: PinClientAsk; asked: PinClientCall[] } {
  const asked: PinClientCall[] = [];
  return { ask: (call) => (asked.push(call), Promise.resolve(answer)), asked };
}

/** One call of the writer, with a client that knows the option unless the test names another asker. */
const write = (mod: PersonPin, dir: string, snapshot: EntityMetadata, auth: 'key' | 'askpass', ask: PinClientAsk = asker().ask): Promise<PinOfCall> =>
  mod.writePersonPin({ storageDir: dir, entity: snapshot, ask }, auth, ENV);




test('P4: a saved host key that does not parse is refused with sentence A, the key form for a key login, word for word; nothing is written', async () => {
  const dir = ownedDir(scope, 'p4');
  const mod = pinModule();

  for (const hostKey of ['not a host key', 'ssh-ed25519', 'ssh-ed25519 short', 'ssh-dss AAAAC3NzaC1lZDI1NTE5AAAAIKNOWNKEY']) {
    assert.equal(parseHostKey(hostKey), undefined, `the fixture ${hostKey} is a pin that the real parser reads`);
    assert.deepEqual(await write(mod, dir, entity({ hostKey }), 'key'), { ok: false, message: KEY_FORM });
  }
  assert.equal(fs.existsSync(path.join(dir, 'keys')), false, 'P4: a refused pin wrote into the key folder');
});

test('P5: the same pin on a password login is refused with the password form, word for word, which never sends the person to Connect SSH to save it', async () => {
  const dir = ownedDir(scope, 'p5');

  const answer = await write(pinModule(), dir, entity({ hostKey: 'not a host key' }), 'askpass');

  assert.deepEqual(answer, { ok: false, message: PASSWORD_FORM });
  assert.equal(PASSWORD_FORM.includes('Trust and connect'), false);
  assert.equal(PASSWORD_FORM.includes('go on only if'), false);
  assert.equal(fs.existsSync(path.join(dir, 'keys')), false, 'P5: a refused pin wrote into the key folder');
});

/* --- E2.S2: the two refusals that stand before the write (the plan's §3.10, §3.11), and the checked value --- */

