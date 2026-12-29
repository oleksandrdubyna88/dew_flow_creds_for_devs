import assert from 'node:assert/strict';
import { stored } from '../storedSecret';
import { test } from 'node:test';
import {
  MAX_REVISIONS,
  pushRevision,
} from '../revisionHistory';

const rev = (at: number, name = 'prod db') => ({
  at,
  name,
  details: { id: 'e1', name, isSshEnabled: false },
  secrets: { password: stored(`pw-${at}`) },
});

test('only the last three are kept, and it is the OLDEST that goes', () => {
  let list = pushRevision([], rev(1));
  for (const at of [2, 3, 4, 5]) {
    list = pushRevision(list, rev(at));
  }

  assert.equal(list.length, MAX_REVISIONS);
  assert.deepEqual(list.map((r) => r.at), [5, 4, 3]);
});

test('a replaced TOTP seed is kept — an old seed still produces codes somebody may need', () => {
  const pushed = pushRevision([], {
    ...rev(1),
    secrets: { totp: stored('otpauth://totp/code?secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30') },
  });

  assert.equal(pushed[0].secrets.totp, 'otpauth://totp/code?secret=JBSWY3DPEHPK3PXP&algorithm=SHA1&digits=6&period=30');
});
