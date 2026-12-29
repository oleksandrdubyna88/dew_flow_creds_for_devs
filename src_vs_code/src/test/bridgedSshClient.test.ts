import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { sentences } from '../bridgedSshSentences';
import { ClientVerdict, clientVerdict } from '../bridgedSshClient';

const below = (token: string): ClientVerdict => ({ ok: false, sentence: sentences.clientBelowFloor(token, '8.9', '9.5') });







test('CV2, CV3 and CV4 under the constant: 8.9 is ok and 8.8 is R13 on linux; 9.5p2 is ok and 8.1 is R13 on win32; the portable 9.9 is R13 on win32', () => {
  assert.deepEqual(clientVerdict(0, '', 'OpenSSH_8.9p1 Ubuntu-3ubuntu0.1\n', 'linux'), { ok: true, version: '8.9' });
  assert.deepEqual(clientVerdict(0, '', 'OpenSSH_8.8p1\n', 'linux'), below('OpenSSH_8.8'));
  assert.deepEqual(clientVerdict(0, '', 'OpenSSH_for_Windows_9.5p2, LibreSSL 3.8.2\n', 'win32'), { ok: true, version: '9.5' });
  assert.deepEqual(clientVerdict(0, '', 'OpenSSH_for_Windows_8.1p1, LibreSSL 3.0.2\n', 'win32'), below('OpenSSH_for_Windows_8.1'));
  assert.deepEqual(clientVerdict(0, '', 'OpenSSH_9.9p1\n', 'win32'), below('OpenSSH_9.9'));
});
