import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paymentMarkup } from '../paymentFormMarkup';
import { paymentCardMarkup } from '../paymentViewCard';
import { paymentCardFor } from '../paymentViewMessages';
import { PaymentFields } from '../paymentFields';
import { SHUFFLE_CODES } from '../shuffle';
import { formWeaveScripts } from '../formWeaveScripts';
import { MiniDocument, MiniElement, MiniWindow, runFragment } from './miniDom';


/**
 * The one thing a person MUST remember, named the same way on both surfaces.
 *
 * <p>`shuffle.ts:27` states the intent — *"The methods, in their permanent order. The UI shows them
 * SHUFFLED; the code never moves."* Neither half was true: the form listed the codes in fixed order
 * and labelled them by POSITION, and the card shuffled the list and labelled THAT by position. So
 * the card's "Method 5" was a different algorithm on every open, and never the `f5` the form had
 * called "Method 5" when the value was woven.</p>
 *
 * <p>That is not a cosmetic disagreement. The method is stored NOWHERE — it lives only in the
 * person's memory — so a label that names a different algorithm on the surface where the value has
 * to be read back is the value becoming unreadable.</p>
 */
function methodsOf(markup: string): Map<string, string> {
  const pairs = new Map<string, string>();
  for (const [, code, label] of markup.matchAll(/<option value="(f\d+)">([^<]+)<\/option>/g)) {
    pairs.set(label, code);
  }
  return pairs;
}

test('Method 5 names the same algorithm in the form and in the card, whatever the order', () => {
  const woven: PaymentFields = { number: '4111111111111111', shuffledFields: ['number'] };
  const form = methodsOf(paymentMarkup((id) => `<fieldset id="${id}">`, 'card'));
  const card = methodsOf(paymentCardMarkup(paymentCardFor('e1', 'card', woven, pinned(0.11))));

  assert.equal(form.size, SHUFFLE_CODES.length, 'the form offers every method');
  assert.equal(card.size, SHUFFLE_CODES.length, 'so does the card');
  for (const [label, code] of form) {
    assert.equal(card.get(label), code, `${label} means ${code} in the form and ${card.get(label)} in the card`);
  }
});

/** A draw that is the same every call, so an order is a fact rather than a coin toss. */
function pinned(value: number): () => number {
  return () => value;
}

/**
 * The bank form's weaving controls were unreachable, and the save wove anyway.
 *
 * <p>`#mixControls` — the method picker, the warning, the per-field rows and the example — was
 * emitted inside `cardMarkup`, which `formSections.ts` hides whenever the form is not `card`. The
 * bank weave boxes live in `bankSection`, so ticking *Store the IBAN woven with a decoy* showed
 * nothing at all: no picker, no warning, no picture. The save still wove it, because
 * `entityFormScript.ts` reads `#mixMethod` off the hidden select and the gate accepts it. The IBAN
 * went into the vault under a method the person never saw — and the method is stored nowhere, so
 * that value was unreadable from the moment it was written.</p>
 */
test('the weaving controls are reachable from the bank form, not buried in the card section', () => {
  const bank = paymentMarkup((id) => `<fieldset id="${id}">`, 'bank');

  const cardOpens = bank.indexOf('<fieldset id="cardSection">');
  const bankOpens = bank.indexOf('<fieldset id="bankSection">');
  const method = bank.indexOf('id="mixMethod"');

  assert.ok(cardOpens >= 0 && bankOpens >= 0 && method >= 0, 'all three are on the page');
  // After the bank fieldset CLOSES, not merely after it opens. "After it opens" is satisfied by the
  // picker sitting INSIDE the bank fieldset — which would hide the shared controls from a card form
  // instead, the same defect pointing the other way (found by the automated reviewer).
  const bankCloses = bank.indexOf('</fieldset>', bankOpens);
  assert.ok(bankCloses > bankOpens, 'the bank fieldset closes');
  assert.ok(method > bankCloses, 'the controls sit outside both fieldsets, after the second');
  assert.ok(
    !bank.slice(cardOpens, bankOpens).includes('id="mixMethod"'),
    'and nothing between the card fieldset and the bank one holds the picker',
  );
});

/**
 * The weaving controls, RUN rather than read — the gate's finding, and it is right.
 *
 * <p>Markup can put `#mixMethod` after the bank fieldset and give every checkbox `mixMark` while the
 * controls still never appear at runtime: an unbound listener, a wrapper left at `display:none`, a
 * collector that skips the bank boxes. The index assertions above would all pass. So this executes
 * the fragment against `miniDom`: tick a bank box, call `refreshMix`, and read what the page would
 * actually show.</p>
 */
function mixPage(): {
  document: MiniDocument;
  posted: unknown[];
  window: MiniWindow;
  api: Record<string, (...a: never[]) => unknown>;
} {
  const document = new MiniDocument();
  const cardSection = document.place('cardSection', 'fieldset');
  const bankSection = document.place('bankSection', 'fieldset');
  const mark = (id: string, field: string, into: MiniElement): MiniElement => {
    const box = document.place(id, 'input', into);
    box.className = 'mixMark';
    box.dataset.field = field;
    return box;
  };
  mark('mixCardNumber', 'number', cardSection);
  mark('mixBankIban', 'iban', bankSection);
  const controls = document.place('mixControls');
  controls.style.display = 'none';
  document.place('mixWarning');
  document.place('mixExample', 'div', controls);
  const method = document.place('mixMethod', 'select', controls);
  method.value = 'f3';
  const posted: unknown[] = [];
  const window = new MiniWindow();
  // The REAL assembly, not the card fragment alone: `paintExample` is defined by the painter ahead
  // of it, which is the whole ordering rule `formWeaveScripts` exists to hold.
  const api = runFragment(
    formWeaveScripts(),
    document,
    ['refreshMix', 'markedFields', 'collectMixFields'],
    posted,
    window,
  );
  return { document, posted, window, api };
}

test('ticking the IBAN box on a bank form shows the method, the warning and the picture', () => {
  const page = mixPage();
  page.document.getElementById('cardSection')!.style.display = 'none';
  page.document.getElementById('mixBankIban')!.checked = true;

  page.api.refreshMix();

  assert.notEqual(page.document.getElementById('mixControls')?.style.display, 'none', 'the controls are on screen');
  assert.match(page.document.getElementById('mixWarning')?.textContent ?? '', /stored nowhere/, 'and say what it costs');
  assert.deepEqual(page.api.markedFields(), ['iban'], 'the bank box is a marked field');
  assert.ok(
    page.posted.some((m) => (m as { type?: string; field?: string }).field === 'iban'),
    'and an example is asked for, for the IBAN',
  );
});

