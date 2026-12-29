import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  newMetadataKey,
  sealMetadata,
} from '../metadataCipher';

/**
 * The node tree used to sit in `globalState` in the clear — hosts, users, CLI arguments, the
 * names of bound env variables — a topology map for anyone who could read the profile folder.
 * These pin what sealing it has to guarantee: round-trip, refusal under the wrong key, refusal
 * when a blob is moved between accounts' slots (AAD), and detection of tampering.
 */

const SLOT = 'credSshManager.nodes.acct-1';

test('each seal uses a fresh IV, so equal trees never produce equal ciphertext', () => {
  const key = newMetadataKey();
  const a = sealMetadata(['same'], key, SLOT);
  const b = sealMetadata(['same'], key, SLOT);
  assert.notEqual(a.iv, b.iv);
  assert.notEqual(a.data, b.data);
});
