import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildMaskTable } from '../secretMasker';
import { describeScan, scanForSecrets } from '../secretScan';

/**
 * The scan is the honest half of "AI context masking": VS Code has no clipboard-change event
 * and Windows captures the clipboard at copy time, so nothing can watch continuously. What
 * can be done exactly is answer on demand — and never name the value while doing it.
 */

const PASSWORD = 'Tr0ub4dor&3-horse-battery';
const TOKEN = 'ghp_0123456789abcdefghijABCDEFGHIJ';
const table = buildMaskTable([
  { value: PASSWORD, label: 'DB_PASSWORD' },
  { value: TOKEN, label: 'GH_TOKEN' },
]);

test('a secret is found and located by line, by its label', () => {
  const text = ['# config', `password = ${PASSWORD}`, 'debug = true'].join('\n');
  const report = scanForSecrets(text, table);

  assert.equal(report.total, 1);
  assert.deepEqual(report.hits, [{ label: 'DB_PASSWORD', line: 2, count: 1 }]);
});

test('the message never contains the secret itself', () => {
  // The report exists to say "do not paste this". Printing the value to make that point
  // would leak it into a notification and the editor's message history.
  const report = scanForSecrets(`pw=${PASSWORD}`, table);
  const message = describeScan(report, 'this file');

  assert.equal(message.includes(PASSWORD), false);
  assert.equal(message.includes('DB_PASSWORD'), true);
  assert.equal(message.includes('Do not paste'), true);
});
