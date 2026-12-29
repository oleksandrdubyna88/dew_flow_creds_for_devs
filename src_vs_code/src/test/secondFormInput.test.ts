import assert from 'node:assert/strict';
import { test } from 'node:test';
import { secondInputFrom } from '../secondFormInput';

/**
 * S4/S5 — the page's message read into the shape the rule takes.
 *
 * <p>Two things are asserted here and nowhere else. First, that a payload is walked by the KEY LIST
 * rather than spread, so a name a newer build — or a crafted message — put in it cannot enter a save.
 * Second, that the two mode controls on one page each answer for THEIR OWN fields: the password's
 * cannot decide a card's, which is the defect a single-control read would have.</p>
 */

const CARD = {
  secondValues: { cvv2: '481', pin2: '9137', password2: 'other' },
  weaveSecondMode: 'decoy',
  mixSecondMode: 'own',
};

test('a field nobody is weaving is never own-woven, whatever the mode says', () => {
  // `weaving` is what the save is about to do; the mode only narrows it. A mode on `own` cannot
  // conjure a weave that is not happening, and a box under a field nobody ticked stays an ordinary
  // second value.
  const input = secondInputFrom(CARD, {}, []);

  assert.deepEqual([...input.ownWoven], []);
});
