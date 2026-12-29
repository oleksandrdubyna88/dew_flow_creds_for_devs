import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  pickSecondValues,
} from '../secondValues';

/**
 * A blank box is nothing; a value with spaces in it is that value.
 *
 * <p>From a review round. The record used to trim what it stored, so a second password typed as
 * `" pass "` came back as `"pass"` — while the WOVEN path weaves the value exactly as typed. The same
 * keystrokes would then produce two different secrets depending on a box the person ticked
 * elsewhere, and the one that was altered would simply not work anywhere it was used.</p>
 */
test('a blank box is not a value, and a value is stored exactly as it was typed', () => {
  assert.deepEqual(pickSecondValues({ password2: '   ', cvv2: '  481  ', pin2: 7 }), { cvv2: '  481  ' });
  assert.deepEqual(pickSecondValues({ password2: '\t\n ' }), {}, 'whitespace alone is still nothing');
});
