import assert from 'node:assert/strict';
import { test } from 'node:test';
import { generatePhraseAnswer } from '../phraseGenerate';

test('two draws differ — the source is the real one, not a page pretending', () => {
  const one = generatePhraseAnswer(12, 'bip39-en');
  const two = generatePhraseAnswer(12, 'bip39-en');

  assert.notEqual(one.words, two.words);
});

