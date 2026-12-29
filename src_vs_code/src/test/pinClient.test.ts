import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { PinClient, pinClientOf } from '../pinClient';

const older = (token: string): PinClient => ({ kind: 'older', token });

test('V2: a version below 8.5 is OLDER, a success of its own and never "unreadable": 8.4, 7.9, 6.6 and 8.1 of Windows', () => {
  assert.deepEqual(pinClientOf(0, 'OpenSSH_8.4p1 Debian-5+deb11u3, OpenSSL 1.1.1w\n'), older('OpenSSH_8.4'));
  assert.deepEqual(pinClientOf(0, 'OpenSSH_7.9p1\n'), older('OpenSSH_7.9'));
  assert.deepEqual(pinClientOf(0, 'OpenSSH_6.6.1p1\n'), older('OpenSSH_6.6'));
  assert.deepEqual(pinClientOf(0, 'OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2\r\n'), older('OpenSSH_for_Windows_8.1'));
});




/* ---- the real runner -------------------------------------------------------------------------------------------------- */



