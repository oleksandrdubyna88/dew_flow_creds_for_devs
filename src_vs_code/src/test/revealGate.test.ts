import assert from 'node:assert/strict';
import { test } from 'node:test';
import { needsReveal } from '../revealGate';
import { PhraseBuffer } from '../phraseBuffer';

/**
 * The rung that did not exist in this product before, and the buffer that is honest about its limits.
 *
 * <p>Everywhere else here, unlocked means the value copies. These three fields ask again — and the
 * tests assert both halves of that: that they DO ask, and that nothing else does. A gate that spread
 * quietly to every field would be a different product.</p>
 */

test('the CVV and the PIN ask again, and nothing else does', () => {
  assert.equal(needsReveal('cvv'), true);
  assert.equal(needsReveal('pin'), true);

  for (const ungated of ['number', 'expiry', 'holder', 'iban', 'accountNumber', 'address', 'swift']) {
    assert.equal(needsReveal(ungated), false, `${ungated} must not have grown a gate`);
  }
});

test('a phrase with non-ASCII words survives the round trip', () => {
  // Japanese and Chinese lists are the ordinary case here, not an edge one.
  const words = ['あいこくしん', 'あおぞら', '的', 'ábaco'];
  assert.deepEqual(PhraseBuffer.of(words).words(), words);
});
