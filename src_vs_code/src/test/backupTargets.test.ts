import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  normalizeTarget,
} from '../backupTargets';
import { BackupTargetInput } from '../orgBackupClient';

/**
 * The destinations as the tab edits them, pure: the server's own refusals mirrored so a typo costs
 * no probe, and the list a save sends built from what the server returned plus the one edited row.
 *
 * <p>The property that matters most is negative and easy to lose: nothing here carries a credential
 * further than the one request it was typed for. `toInputs` builds key-less requests from key-less
 * summaries, and that is what lets a save send the list WHOLE.</p>
 */

const s3 = (over: Partial<BackupTargetInput> = {}): BackupTargetInput => ({
  kind: 's3',
  endpoint: 'https://s3.example.com',
  region: 'eu-central-1',
  bucket: 'vaults',
  prefix: 'nightly',
  ...over,
});

const azure = (over: Partial<BackupTargetInput> = {}): BackupTargetInput => ({
  kind: 'azure-blob',
  endpoint: 'https://acct.blob.core.windows.net',
  region: '',
  bucket: 'vaults',
  prefix: 'nightly',
  ...over,
});

test('a region typed under S3 is not sent once the kind is Azure, and empty credentials are OMITTED', () => {
  // Plan gate (local): the hidden region input survives a switch of kind, and the server has no
  // region for Azure. And "left empty" must arrive as ABSENT — the server reads an absent credential
  // as "keep the sealed ones", and an empty string is half a credential.
  const sent = normalizeTarget({
    ...azure({ region: 'eu-central-1' }),
    accountName: '  ',
    accountKey: '',
    accessKeyId: undefined,
  });

  assert.equal(sent.region, '');
  assert.deepEqual(Object.keys(sent).sort(), ['bucket', 'endpoint', 'kind', 'prefix', 'region']);
  assert.equal(normalizeTarget(s3({ region: ' eu-west-1 ', accessKeyId: ' AKID ', secretAccessKey: 'shh' })).region, 'eu-west-1');
  assert.equal(normalizeTarget(s3({ accessKeyId: ' AKID ', secretAccessKey: 'shh' })).accessKeyId, 'AKID', 'trimmed');
});
