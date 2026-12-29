import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DEFAULT_PASSPHRASE } from '../secretGenerator';
import { generateSharePin } from '../sharePin';

test('a generated share PIN is six words, joined the way the passphrase default joins them', () => {
  const pin = generateSharePin();
  const words = pin.value.split(DEFAULT_PASSPHRASE.separator);
  assert.equal(words.length, DEFAULT_PASSPHRASE.words, pin.value);
  assert.ok(
    words.every((w) => /^[a-z]{4}$/.test(w)),
    `every word must survive a chat and being read aloud: ${pin.value}`,
  );
});

test('two draws differ — the value is actually drawn, not a constant', () => {
  const drawn = new Set(Array.from({ length: 20 }, () => generateSharePin().value));
  assert.ok(drawn.size > 1, 'twenty draws produced one value');
});
