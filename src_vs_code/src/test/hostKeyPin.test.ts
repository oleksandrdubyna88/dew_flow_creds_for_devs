import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { execFileSync } from 'node:child_process';
import * as fs from 'node:fs';
import { test } from 'node:test';
import { ownedFile } from '../../scripts/lib/leftovers.cjs';
import {
  formatHostKey,
  hostKeyFingerprint,
  pinVerdict,
} from '../hostKeyPin';

const ED = 'AAAAC3NzaC1lZDI1NTE5AAAAIExampleExampleExampleExampleExampleEx';

test('the fingerprint is the SHA256: string ssh-keygen prints for the same key', (t) => {
  // Generated here and compared against the real tool, so this is not our own arithmetic
  // agreeing with itself. Skipped where ssh-keygen is absent rather than failing.
  const { publicKey } = crypto.generateKeyPairSync('ed25519');
  const der = publicKey.export({ type: 'spki', format: 'der' });
  const raw = der.subarray(der.length - 32);
  const blob = Buffer.concat([
    Buffer.from([0, 0, 0, 11]),
    Buffer.from('ssh-ed25519'),
    Buffer.from([0, 0, 0, 32]),
    raw,
  ]);
  const key = { algorithm: 'ssh-ed25519', base64: blob.toString('base64') };

  const file = ownedFile(t, 'hostkey', 'host.pub');
  fs.writeFileSync(file, `${formatHostKey(key)} probe\n`);
  let printed: string;
  try {
    printed = execFileSync('ssh-keygen', ['-lf', file], { encoding: 'utf8' });
  } catch {
    return; // no ssh-keygen on this machine
  }

  const expected = /(SHA256:[A-Za-z0-9+/]+)/.exec(printed)?.[1];
  assert.equal(hostKeyFingerprint(key), expected);
});

test('the three verdicts are distinguished, and a dead host is none of them', () => {
  const key = { algorithm: 'ssh-ed25519', base64: ED };
  const other = { algorithm: 'ssh-ed25519', base64: ED.replace('Ex', 'Zz') };

  assert.equal(pinVerdict(undefined, key), 'first-contact');
  assert.equal(pinVerdict(formatHostKey(key), key), 'match');
  assert.equal(pinVerdict(formatHostKey(key), other), 'mismatch');
  // A host that is down is not a host that changed its key. Reporting one as the other is how
  // people learn to click through the alarm that matters.
  assert.equal(pinVerdict(formatHostKey(key), undefined), 'unreachable');
  assert.equal(pinVerdict(undefined, undefined), 'unreachable');
});
