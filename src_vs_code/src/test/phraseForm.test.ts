import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PhraseInput, phraseInputFrom, phraseRecordFor } from '../phraseSaveGate';
import { checksumHolds, wordlistOf, wordsOf, type WordlistId } from '../wordlists';
import { SHUFFLE_CODES } from '../shuffle';
import { readingFor } from '../paymentViewMessages';
import { hasMixedField } from '../mixedFieldGuard';
import { wovenKeys } from '../paymentFields';
import { loadWithVscode } from './vscodeStub';

/**
 * The phrase form — the third option the selector has been offering since the kind shipped, with
 * nothing behind it. Choosing it left the selector alone on screen and saved an empty record.
 *
 * <p>The round-trip tests matter most: a phrase is stored ONLY as its woven form, so if the form and
 * the viewer ever disagreed about the layout or the order, the phrase would be gone — with no error
 * at any step, because there is no original left anywhere to compare against.</p>
 */

const REAL = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
const OWN = ['zulu', 'yankee', 'xray', 'whiskey', 'victor', 'uniform'];

function input(overrides: Partial<PhraseInput> = {}): PhraseInput {
  return {
    words: REAL,
    second: [],
    respelled: false,
    ownWords: false,
    listFirst: 'bip39-en',
    listSecond: 'bip39-en',
    layout: 'vertical',
    code: SHUFFLE_CODES[0],
    ...overrides,
  };
}

const random = (): number => 0.42;

test('a saved phrase is stored woven, and the record says which fields are', () => {
  const record = phraseRecordFor(input({ code: SHUFFLE_CODES[4] }), random);

  assert.equal(record.mixed?.length, REAL.length * 2, 'both columns, as one array of 2N tokens');
  assert.equal(record.layout, 'vertical');
  assert.equal(record.wordlistFirst, 'bip39-en');
  // A phrase is NOT named in `shuffledFields` — `mixed` is not a field that got woven, it IS the
  // woven phrase, and `SHUFFLEABLE_KEYS` excludes it by compiler-checked design. The first version
  // of this form wrote the name anyway; `pickPaymentFields` pruned it, correctly, and the record
  // came back holding a woven phrase that nothing recognised as woven — editable, and destroyed on
  // the next save. `wovenKeys` is where the two ways of marking one thing became one question.
  assert.equal(record.shuffledFields, undefined, 'the presence of `mixed` IS the mark');
  assert.deepEqual(wovenKeys(record), ['mixed']);
  assert.ok(hasMixedField(record), 'so the entry refuses to be opened for editing');
});

test('the record holds the phrase in NO other form — not as a string, not in order', () => {
  const record = phraseRecordFor(input({ code: SHUFFLE_CODES[6] }), random);

  const stored = JSON.stringify(record);
  assert.ok(!stored.includes(REAL.join(' ')), 'not joined');
  assert.ok(!stored.includes(REAL.join(',')), 'and not as a second array beside the woven one');
  // What IS in there is every word — woven with a decoy, which is the whole design. The property
  // that matters is that reading it back needs the method, and the method is stored nowhere:
  assert.ok(!stored.includes(SHUFFLE_CODES[6]), 'the method is kept NOWHERE, this record included');
});

test('a phrase saved through the form round-trips to the original words — both layouts', () => {
  for (const layout of ['vertical', 'horizontal'] as const) {
    const code = SHUFFLE_CODES[9];
    const record = phraseRecordFor(input({ layout, code }), random);

    const reading = readingFor(record, 'phrase', 'mixed', code);

    assert.deepEqual(reading!.real, REAL, `${layout}: the phrase comes back`);
    assert.equal(reading!.decoy.length, REAL.length, `${layout}: and so does the other column`);
  }
});

test('own words are used as they are, and no decoy is drawn at all', () => {
  // Asserted with a random that would THROW: `generateDecoyPhrase` must not be reached when the
  // second column is the person's own, because there is nothing to fake — both halves are real.
  const explode = (): number => {
    throw new Error('a decoy was drawn for a second column that was typed');
  };

  const record = phraseRecordFor(input({ ownWords: true, second: OWN }), explode);

  const reading = readingFor(record, 'phrase', 'mixed', SHUFFLE_CODES[0]);
  assert.deepEqual(reading!.real, REAL);
  assert.deepEqual(reading!.decoy, OWN, 'the second column is the one that was typed');
  assert.equal(record.ownWords, true, 'and the record says so, because it changes what a leak costs');
});

test('the payment save routes a phrase to the phrase builder and leaves the card path alone', () => {
  // `paymentSaveGate` reaches `vscode` through `dialogs`, so it is loaded under the shared stub —
  // the routing is the thing being asserted, not any dialog.
  const { paymentRecordFor } = loadWithVscode<typeof import('../paymentSaveGate')>(
    '../paymentSaveGate',
    { window: {} },
  );
  const woven = paymentRecordFor(
    { paymentForm: 'phrase', phraseWords: REAL.join(' '), phraseMethod: SHUFFLE_CODES[1] },
    'phrase',
  );
  const card = paymentRecordFor({ paymentForm: 'card', cardNumber: '4111111111111111' }, 'card');

  assert.equal(woven.mixed?.length, 12, 'the phrase went through the phrase builder');
  assert.equal(card.number, '4111111111111111', 'and a card is untouched by any of this');
  assert.equal(card.mixed, undefined);
});



/*
 * What a woven record must not give away (#524). The form's boxes go in as the page posts them — the hidden second
 * wordlist still sends its default — and the phrase comes back out through the viewer's own reading.
 */
function savedFromForm(boxes: Record<string, unknown>) {
  const data = { phraseSecondMode: 'decoy', phraseListSecond: 'bip39-en', phraseMethod: SHUFFLE_CODES[0], ...boxes };
  const record = phraseRecordFor(phraseInputFrom(data), random);
  return { record, ...readingFor(record, 'phrase', 'mixed', SHUFFLE_CODES[0])! };
}

/** The list's own entries for these words, so the expectation is the list's spelling and never ours. */
function asListed(phrase: string, list: WordlistId): string[] {
  return wordsOf(phrase).map((word) => wordlistOf(list)[wordlistOf(list).indexOf(word.normalize('NFKD').toLowerCase())]);
}

// Published BIP-39 vectors (public, never anybody's seed), typed the way a keyboard or a word processor gives them.
const TYPED: ReadonlyArray<readonly [name: string, list: WordlistId, typed: string]> = [
  ['English with capitals', 'bip39-en', `Abandon ${'abandon '.repeat(10)}ABOUT`],
  ['Japanese, composed and ideographically spaced', 'bip39-ja', [...Array<string>(11).fill('あいこくしん'), 'あおぞら'].join('\u3000').normalize('NFC')],
  ['French, composed accents and capitals', 'bip39-fr', 'Indexer acompte bolide abrasif Agréable DÉDALE abusif appuyer indexer acompte bolide abolir'.normalize('NFC')],
];

for (const [name, list, typed] of TYPED) {
  test(`${name}: stored as the list spells it, beside a decoy from the SAME list`, () => {
    const { record, real, decoy } = savedFromForm({ phraseWords: typed, phraseListFirst: list });

    assert.deepEqual(real, asListed(typed, list), 'case and Unicode form are the list’s, not the keyboard’s');
    assert.ok(decoy.every((word) => wordlistOf(list).includes(word)), 'another language would name the real half');
    assert.equal(record.wordlistSecond, list);
    assert.ok(checksumHolds(real, list), 'and what comes back is still the phrase a wallet accepts');
  });
}

test('the second column of one’s own is spelled by ITS list, and a word no list has is kept as typed', () => {
  const second = 'Indexer acompte bolide abrasif Agréable DÉDALE'.normalize('NFC');

  const { record, real, decoy } = savedFromForm({
    phraseWords: 'Abandon ABILITY able MyDog-Rex! about above',
    phraseSecondMode: 'own',
    phraseSecond: second,
    phraseListSecond: 'bip39-fr',
  });

  assert.deepEqual(real, ['abandon', 'ability', 'able', 'MyDog-Rex!', 'about', 'above']);
  assert.deepEqual(decoy, asListed(second, 'bip39-fr'));
  assert.deepEqual([record.wordlistFirst, record.wordlistSecond], ['bip39-en', 'bip39-fr']);
});
