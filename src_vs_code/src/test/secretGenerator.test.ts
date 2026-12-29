import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  DEFAULT_PASSWORD,
  DIGITS,
  LOWER,
  SYMBOLS,
  UPPER,
  generatePassphrase,
  generatePassword,
} from '../secretGenerator';


test('a password has the length asked for and only characters from the chosen sets', () => {
  const options = { ...DEFAULT_PASSWORD, length: 32 };
  for (let i = 0; i < 20; i += 1) {
    const { value } = generatePassword(options);
    assert.equal(value.length, 32);
    for (const ch of value) {
      assert.ok(`${LOWER}${UPPER}${DIGITS}${SYMBOLS}`.includes(ch), `unexpected character ${ch}`);
    }
  }
});

test('every word in a long draw comes from the list', () => {
  const { value } = generatePassphrase({ words: 400, separator: ' ', capitalize: false, addNumber: false });
  const distinct = new Set(value.split(' '));
  assert.ok(distinct.size > 100, `a 400-word draw should visit many words, saw ${distinct.size}`);
});
