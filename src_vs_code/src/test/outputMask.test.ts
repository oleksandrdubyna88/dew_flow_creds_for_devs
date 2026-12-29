import assert from 'node:assert/strict';
import { test } from 'node:test';
import { MASK, SecretMasker } from '../outputMask';

function feed(masker: SecretMasker, chunks: string[]): string {
  return chunks.map((chunk) => masker.push(chunk)).join('') + masker.flush();
}

test('a secret split across many chunks, one character at a time', () => {
  const masker = new SecretMasker(['abcdefghij']);
  assert.equal(feed(masker, [...'xx abcdefghij yy']), `xx ${MASK} yy`);
});

test('several occurrences and several secrets are all replaced', () => {
  const masker = new SecretMasker(['alpha1-value', 'beta22-value']);
  assert.equal(
    feed(masker, ['alpha1-value beta22-value alpha1-value']),
    `${MASK} ${MASK} ${MASK}`,
  );
});

// ---- the local banner (E3.S1, K9): the words moved from `extension.ts`, not changed ----------------------------------

