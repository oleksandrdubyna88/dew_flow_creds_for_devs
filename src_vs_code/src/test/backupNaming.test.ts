import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  backupFileName,
  planBackupFileNames,
} from '../backupNaming';

test('sanitizes mixed case, plus-addressing, and stray characters', () => {
  assert.equal(backupFileName('User.Two+dev@G-Mail.com'), 'vault_user_two_dev_at_g_mail_com.enc');
});

test('same email under two providers gets distinct filenames (no overwrite)', () => {
  const plan = planBackupFileNames([
    { accountId: 'ms-1', email: 'user@example.com', provider: 'microsoft' },
    { accountId: 'gg-1', email: 'user@example.com', provider: 'google' },
  ]);
  assert.equal(plan.get('ms-1'), 'vault_user_at_example_com_microsoft.enc');
  assert.equal(plan.get('gg-1'), 'vault_user_at_example_com_google.enc');
  assert.notEqual(plan.get('ms-1'), plan.get('gg-1'));
});

test('same email AND provider still yields unique names via the account id', () => {
  const plan = planBackupFileNames([
    { accountId: 'id-aaaa1111', email: 'user@example.com', provider: 'microsoft' },
    { accountId: 'id-bbbb2222', email: 'user@example.com', provider: 'microsoft' },
  ]);
  const names = [...plan.values()];
  assert.equal(new Set(names).size, 2);
});
