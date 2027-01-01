import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { formatHostKey, HostKey } from '../hostKeyPin';
import { EntityMetadata } from '../types';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * The conversation about a host key, and the file that enforces the answer (audit B10).
 *
 * <p>`hostKeyPin.ts` decides; this module is the three things that cannot be pure — spawning
 * `ssh-keyscan`, opening a modal, and writing `known_hosts`. What is pinned here is which
 * verdict speaks and which stays silent, because both mistakes are bad in opposite ways: a
 * dialog on every connection is one people learn to dismiss, and silence on a CHANGED key is
 * the thing `accept-new` used to do.</p>
 */

type Trust = typeof import('../hostKeyTrust');

const KEY: HostKey = { algorithm: 'ssh-ed25519', base64: 'AAAAC3NzaC1lZDI1NTE5AAAAIKNOWNKEY' };
const OTHER: HostKey = { algorithm: 'ssh-ed25519', base64: 'AAAAC3NzaC1lZDI1NTE5AAAAIOTHERKEY' };

interface Asked {
  warnings: string[];
  errors: string[];
  answer?: string;
}

function trust(asked: Asked): Trust {
  return loadWithVscode<Trust>('../hostKeyTrust', {
    window: {
      showWarningMessage: (message: string): Promise<string | undefined> => {
        asked.warnings.push(message);
        return Promise.resolve(asked.answer);
      },
      showErrorMessage: (message: string): Promise<string | undefined> => {
        asked.errors.push(message);
        return Promise.resolve(asked.answer);
      },
    },
    workspace: { getConfiguration: () => ({ get: <T>(_k: string, d: T): T => d }) },
  });
}

function entity(over: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id: 'e1', name: 'prod', isSshEnabled: true, host: 'prod.example.com', ...over };
}

const asked = (): Asked => ({ warnings: [], errors: [] });

test('first contact shows the fingerprint and only proceeds if the person trusts it', async () => {
  // The question accept-new never asked.
  const a = asked();
  a.answer = 'Trust and connect';

  const outcome = await trust(a).confirmHostKey(entity(), KEY);

  assert.equal(outcome.proceed, true);
  assert.equal(outcome.pin, formatHostKey(KEY), 'and the key is handed back to be stored');
  assert.equal(a.warnings.length, 1);
  assert.match(a.warnings[0], /First connection/);
  assert.match(a.warnings[0], /SHA256:/, 'the fingerprint is what makes the question answerable');
});

test('declining first contact refuses the connection and pins nothing', async () => {
  const a = asked();
  a.answer = undefined; // dismissed

  assert.deepEqual(await trust(a).confirmHostKey(entity(), KEY), { proceed: false });
});

test('a CHANGED key is an error, refused by default, and worded as both things it can be', async () => {
  // "The host key changed" is what interception looks like and what a rebuilt server looks
  // like. One button for both would train people to press it.
  const a = asked();
  a.answer = undefined;

  const outcome = await trust(a).confirmHostKey(entity({ hostKey: formatHostKey(KEY) }), OTHER);

  assert.deepEqual(outcome, { proceed: false });
  assert.equal(a.errors.length, 1, 'an ERROR dialog, not a warning');
  assert.match(a.errors[0], /HAS CHANGED/);
  assert.match(a.errors[0], /machine-in-the-middle/);
  assert.match(a.errors[0], /rebuilt or migrated/, 'and the innocent explanation, so it is a real question');
});

test('the way past a mismatch is a DIFFERENT click from trusting a new host', async () => {
  const a = asked();
  a.answer = 'I rebuilt it — replace the pin';

  const outcome = await trust(a).confirmHostKey(entity({ hostKey: formatHostKey(KEY) }), OTHER);

  assert.equal(outcome.proceed, true);
  assert.equal(outcome.pin, formatHostKey(OTHER), 'the new key replaces the old pin');
  // The first-contact button must not also dismiss a mismatch.
  const b = asked();
  b.answer = 'Trust and connect';
  assert.equal((await trust(b).confirmHostKey(entity({ hostKey: formatHostKey(KEY) }), OTHER)).proceed, false);
});

test('a suffix reaches the REAL known_hosts name: known_hosts-<id>-<suffix>, beside today’s (E1.S3 isolate)', () => {
  const dir = ownedDir(scope, 'kh3');
  const mod = trust(asked());
  const pinned = entity({ hostKey: formatHostKey(KEY) });
  const uuid = 'f47ac10b-58cc-4372-a567-0e02b2c3d479';

  const plain = mod.materializeKnownHosts(dir, pinned);
  const written = fs.statSync(plain ?? '', { bigint: true }).mtimeNs;
  mod.materializeKnownHosts(dir, pinned);
  assert.equal(fs.statSync(plain ?? '', { bigint: true }).mtimeNs, written, 'a running ssh may be reading it: the same key is not written again (#241)');
  const isolated = mod.materializeKnownHosts(dir, pinned, uuid);

  assert.ok(plain !== undefined && isolated !== undefined);
  assert.equal(path.basename(isolated), `known_hosts-e1-${uuid}`);
  assert.equal(path.basename(plain), 'known_hosts-e1', 'without the suffix the name is today’s');
  assert.equal(path.dirname(isolated), path.dirname(plain), 'both in keys/<pid>/');
  assert.equal(path.basename(path.dirname(isolated)), String(process.pid));
  assert.notEqual(plain, isolated);
  assert.match(fs.readFileSync(isolated, 'utf8'), /prod\.example\.com/);
});
