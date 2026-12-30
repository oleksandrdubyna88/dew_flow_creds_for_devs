import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'node:module';
import type { PaymentFields } from '../paymentFields';

/**
 * The switch, asserted where it is WIRED rather than only where it is computed.
 *
 * <p>`paymentFormSwitch.test.ts` proves the rule; this proves the rule RUNS. It is the same gap that
 * bit this feature twice already — `clearForForm` shipped in S1.2 with no caller at all, and
 * `withheldFromShare` existed, was tested, and was never called. A pure function with a green test and
 * no caller is a green test about nothing.</p>
 */

const captured = { warnings: [] as string[], answer: undefined as string | undefined };

function stubbedVscode(): Record<string, unknown> {
  return {
    window: {
      showWarningMessage: (text: string): Promise<string | undefined> => {
        captured.warnings.push(text);
        return Promise.resolve(captured.answer);
      },
      showQuickPick: (): Promise<undefined> => Promise.resolve(undefined),
      showInputBox: (): Promise<undefined> => Promise.resolve(undefined),
      showInformationMessage: (): undefined => undefined,
      showErrorMessage: (): undefined => undefined,
    },
    Uri: { file: (p: string): object => ({ fsPath: p }) },
    workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
    EventEmitter: class {
      event = (): void => undefined;
      fire(): void {}
    },
    ThemeIcon: class {},
    commands: { registerCommand: () => ({ dispose: (): void => undefined }) },
  };
}

function gate(): typeof import('../paymentSaveGate') {
  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const original = loader._load;
  loader._load = function patched(request: string, ...rest: unknown[]): unknown {
    return request === 'vscode' ? stubbedVscode() : original.call(this, request, ...rest);
  };
  try {
    return require('../paymentSaveGate') as typeof import('../paymentSaveGate');
  } finally {
    loader._load = original;
  }
}

const STORED_CARD: PaymentFields = {
  number: '4111111111111111',
  expiry: '12/29',
  cvv: '123',
  pin: '4321',
};

/** A save payload as the webview sends it — bank boxes filled, card boxes emptied by the switch. */
const RETYPED_AS_BANK: Record<string, unknown> = {
  paymentForm: 'bank',
  cardNumber: '',
  cardCvv: '',
  cardPin: '',
  bankBeneficiary: 'A Person',
  bankIban: 'NL91ABNA0417164300',
};

test('retyping a stored card as bank details asks first, naming fields and no values', async () => {
  captured.warnings = [];
  captured.answer = 'Switch and delete';

  const agreed = await gate().confirmFormSwitch('bank', {
    initial: { paymentForm: 'card' },
    initialPayment: STORED_CARD,
  });

  assert.equal(agreed, true);
  assert.equal(captured.warnings.length, 1, 'asked exactly once');
  assert.match(captured.warnings[0], /card number/i, 'the person is told what goes');
  assert.ok(!captured.warnings[0].includes('4111'), 'and never shown the value being deleted');
  assert.ok(!captured.warnings[0].includes('123'), 'the CVV did not reach the dialog either');
});

test('declining the confirmation refuses the save outright', async () => {
  // Not "saves without clearing" — the whole save does not happen, so the entry and its record are
  // exactly as they were. A half-applied switch would be the worst of both.
  captured.warnings = [];
  captured.answer = undefined; // Esc, or the dialog's own Cancel

  const agreed = await gate().confirmFormSwitch('bank', {
    initial: { paymentForm: 'card' },
    initialPayment: STORED_CARD,
  });

  assert.equal(agreed, false);
});

test('the record actually written holds NOT ONE field of the form it left', async () => {
  // The integration the plan asks for: over a payload, through the real composition, with the result
  // being what `applyFormSecrets` would store. This is where `clearForForm` finally has a caller.
  const written = gate().paymentRecordFor(RETYPED_AS_BANK, 'bank');

  for (const key of ['number', 'expiry', 'cvv', 'pin']) {
    assert.equal(
      (written as Record<string, unknown>)[key],
      undefined,
      `${key} survived into a bank record — it would sync, back up and export`,
    );
  }
  assert.equal(written.iban, 'NL91ABNA0417164300', 'and the new form keeps its own fields');
  assert.equal(written.beneficiary, 'A Person');
});

test('a stored record reaches the webview by message, and only by message', async () => {
  const sent: unknown[] = [];
  gate().answerCardValues((message) => sent.push(message), { initialPayment: STORED_CARD });

  assert.equal(sent.length, 1);
  const message = sent[0] as { type: string; fields: Record<string, string> };
  assert.equal(message.type, 'paymentValues');
  // Grouped, because this is what fills the BOX: a card is read in the groups it is printed in.
  // What the record holds is still digits — see cardNumberFormat.ts.
  assert.equal(message.fields.cardNumber, '4111 1111 1111 1111');
  assert.equal(message.fields.bankIban, '', 'every box is answered, so a switch blanks the others');
});

test('a marked field is WOVEN by the real save path, and an unmarked one is not', () => {
  // The wiring test for S3.3: the marks travel in the payload, and `paymentRecordFor` is where they
  // stop being a checkbox and become a stored value nobody can read back without the method.
  const written = gate().paymentRecordFor(
    {
      paymentForm: 'card',
      cardNumber: '4111111111111111',
      cardCvv: '123',
      cardPin: '4321',
      mixFields: ['cvv'],
      mixMethod: 'f1',
    },
    'card',
  );

  assert.notEqual(written.cvv, '123', 'the CVV is not stored as typed');
  assert.equal(written.cvv?.length, 6, 'it is woven with a decoy of its own length');
  assert.equal(written.pin, '4321', 'and the PIN, which was not marked, is stored plainly');
  assert.deepEqual(written.shuffledFields, ['cvv'], 'the record says which field needs a method');
});

test('no method reaches the stored record, whatever the form sent', () => {
  const written = gate().paymentRecordFor(
    { paymentForm: 'card', cardCvv: '123', mixFields: ['cvv'], mixMethod: 'f9' },
    'card',
  );

  assert.ok(!JSON.stringify(written).includes('f9'), 'the method must live only in the person’s memory');
});

test('a per-field method overrides the shared one', () => {
  const shared = gate().paymentRecordFor(
    { paymentForm: 'card', cardCvv: '123', mixFields: ['cvv'], mixMethod: 'f1' },
    'card',
  );
  const own = gate().paymentRecordFor(
    { paymentForm: 'card', cardCvv: '123', mixFields: ['cvv'], mixMethod: 'f1', mixMethods: { cvv: 'f6' } },
    'card',
  );

  assert.notEqual(own.cvv, shared.cvv, 'a different method produces a different stored value');
});

test('a mistyped IBAN about to be WOVEN stops the save until it is confirmed', () => {
  // The gate that was written, tested, documented — and never called, for the third time in this
  // feature. A code review caught it. Without this, a transposed digit in a field marked to be woven
  // is stored immediately with a plausible decoy, and there is no way ever to notice or recover.
  captured.warnings = [];
  captured.answer = undefined; // the person reads it and goes back to check

  return gate()
    .paymentGates({ paymentForm: 'bank', bankIban: 'NL92ABNA0417164300', mixFields: ['iban'] }, {})
    .then((agreed) => {
      assert.equal(agreed, false, 'the save does not happen');
      assert.equal(captured.warnings.length, 1, 'and they were told once');
      assert.match(captured.warnings[0], /no original|cannot be found later|check it now/i);
    });
});

test('agreeing to the warning lets the save through', async () => {
  captured.warnings = [];
  captured.answer = 'Weave and save';

  const agreed = await gate().paymentGates(
    { paymentForm: 'card', cardNumber: '4111111111111112', mixFields: ['number'] },
    {},
  );

  assert.equal(agreed, true, 'nothing here refuses a save — it asks');
});

/*
 * The phrase's checksum (#492). The first eleven-and-one is BIP-39's published vector for all-zero entropy,
 * never anybody's seed; the Monero one is the published example seed of the monero-python test suite.
 */
const BIP39_VECTOR = `${'abandon '.repeat(11)}about`;
const MONERO_VECTOR =
  'wedge going quick racetrack auburn physics lectures light waist axes whipped habitat square '
  + 'awkward together injury niece nugget guarded hive obnoxious waxing faked folding square';

/** Saves a phrase and dismisses the dialog: what was asked, and whether the save went on. */
async function dismissedPhraseSave(boxes: Record<string, unknown>): Promise<{ saved: boolean; asked: string }> {
  captured.warnings = [];
  captured.answer = undefined;
  const saved = await gate().paymentGates({ paymentForm: 'phrase', ...boxes }, {});
  assert.equal(captured.warnings.length, 1, 'one dialog, never two in a row');
  return { saved, asked: captured.warnings[0] };
}

for (const [name, typo, cause] of [
  ['a word the list does not have', 'abandom', true],
  ['another word of the list', 'ability', false],
] as const) {
  test(`a phrase mistyped into ${name} is asked about before it is woven, and dismissing saves nothing`, async () => {
    const { saved, asked } = await dismissedPhraseSave({ phraseWords: BIP39_VECTOR.replace('abandon', typo) });

    assert.equal(saved, false);
    assert.match(asked, /checksum of the phrase does not hold for BIP-39 \(English\)/);
    assert.equal(/not in that list/.test(asked), cause, 'the cause is named only when it is one');
    assert.match(asked, /Weave and save anyway\?$/);
    assert.doesNotMatch(asked, /\b(abandon|abandom|ability|about)\b/, 'no word of the phrase is on screen');
  });
}

for (const [name, boxes] of [
  ['the published vector typed with capitals', { phraseWords: BIP39_VECTOR.toUpperCase() }],
  [
    'a Monero seed typed with capitals',
    { phraseWords: MONERO_VECTOR.replace(/\b\w/g, (letter) => letter.toUpperCase()), phraseListFirst: 'monero-en' },
  ],
  ['a length the list checksums nothing at', { phraseWords: 'zzzz '.repeat(11) }],
  ['a box left over under a generated decoy', { phraseWords: BIP39_VECTOR, phraseSecond: 'abandon '.repeat(12) }],
] as const) {
  test(`no checksum warning for ${name}`, async () => {
    const { asked } = await dismissedPhraseSave(boxes);

    assert.match(asked, /kept NOWHERE/);
    assert.doesNotMatch(asked, /checksum/i);
  });
}

test('the person’s own second column is checked too, and is the one named', async () => {
  const { saved, asked } = await dismissedPhraseSave({
    phraseWords: BIP39_VECTOR,
    phraseSecondMode: 'own',
    phraseSecond: 'abandon '.repeat(12),
  });

  assert.equal(saved, false);
  assert.match(asked, /checksum of the second column does not hold/);
  assert.doesNotMatch(asked, /checksum of the phrase/);
  assert.doesNotMatch(asked, /\babandon\b/);
});

// A save may respell a word (#524). It says so, because a phrase of one's own can be case-sensitive.
const RESPELLED = /saved as the list spells them/;

for (const [name, boxes, told] of [
  ['a capital', { phraseWords: BIP39_VECTOR.replace('about', 'About') }, true],
  ['full-width letters', { phraseWords: BIP39_VECTOR.replace('about', 'ａｂｏｕｔ') }, true],
  [
    'a capital in the second column only',
    { phraseWords: BIP39_VECTOR, phraseSecondMode: 'own', phraseSecond: BIP39_VECTOR.replace('about', 'About') },
    true,
  ],
  ['nothing but the list’s own words', { phraseWords: BIP39_VECTOR }, false],
  [
    'accents typed composed',
    { phraseWords: 'indexer acompte agréable dédale bolide abolir'.normalize('NFC'), phraseListFirst: 'bip39-fr' },
    false,
  ],
] as const) {
  test(`the dialog ${told ? 'says' : 'does not say'} words were respelled, given ${name}`, async () => {
    const { asked } = await dismissedPhraseSave(boxes);

    assert.equal(RESPELLED.test(asked), told);
  });
}

test('a word the list does not have is said to stand out, and to be kept as typed', async () => {
  const { asked } = await dismissedPhraseSave({ phraseWords: BIP39_VECTOR.replace('abandon', 'abandom') });

  assert.match(asked, /saved exactly as typed, so it stands out/);
});
