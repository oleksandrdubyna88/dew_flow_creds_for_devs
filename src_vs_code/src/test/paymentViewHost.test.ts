import assert from 'node:assert/strict';
import { test } from 'node:test';
import { PaymentViewHost } from '../paymentViewHost';
import { paymentCardFor } from '../paymentViewMessages';
import { PaymentFields } from '../paymentFields';
import { PHRASE_VISIBLE_MS } from '../revealGate';
import { SHUFFLE_CODES, shuffleTokens } from '../shuffle';
import { RowOrderStore } from '../rowFlip';

/**
 * The host half of the payment card: what is asked before a value is answered.
 *
 * <p>The second test here is the one the plan review earned its cost with. The first draft attached
 * the reveal gate to the `reveal` message and not to `reassemble` — so a woven PIN reached through
 * the method picker would have come back with no second question, which is the requirement inverted
 * while every test of the requirement stayed green.</p>
 */

const CODE = SHUFFLE_CODES[2];
const WOVEN_PIN = shuffleTokens([...'4821'], [...'9137'], CODE).join('');

const random = (): number => 0.5;

interface Harness {
  readonly host: PaymentViewHost;
  readonly posted: unknown[];
  readonly copied: string[];
  readonly asked: string[];
  answer: boolean;
}

/**
 * The order store gets its OWN pinned random, never the card's.
 *
 * <p>`paymentCardFor` draws from `random` for the method order — once per method, per card — so a
 * shared sequence would make which row order is drawn depend on how many methods happen to exist.</p>
 */
const orderStore = (draw: number): RowOrderStore => new RowOrderStore(() => draw);
const AS_READ = 0.1;
const SWAPPED = 0.9;

function harness(
  fields: PaymentFields,
  form: 'card' | 'phrase' = 'card',
  orders: RowOrderStore = orderStore(AS_READ),
): Harness {
  const posted: unknown[] = [];
  const copied: string[] = [];
  const asked: string[] = [];
  const state = { answer: true };
  const view = paymentCardFor('entity-1', form, fields, random);
  const host = new PaymentViewHost({
    view: () => view,
    record: () => Promise.resolve(fields),
    post: (message) => posted.push(message),
    confirm: (text) => {
      asked.push(text);
      return Promise.resolve(state.answer);
    },
    orders,
    copy: (text) => {
      copied.push(text);
      return Promise.resolve();
    },
  });
  return {
    host,
    posted,
    copied,
    asked,
    get answer() {
      return state.answer;
    },
    set answer(value: boolean) {
      state.answer = value;
    },
  };
}

test('the card is filled on load with everything that does not have to be asked for', async () => {
  const h = harness({ number: '4111', holder: 'A Person', cvv: '737' });

  await h.host.handle('payment', 'values');

  assert.deepEqual(h.posted, [
    { type: 'paymentValues', entityId: 'entity-1', values: { number: '4111', holder: 'A Person' } },
  ]);
  assert.deepEqual(h.asked, [], 'and nothing was asked, because nothing gated was sent');
});

test('reassembling a woven PIN asks the same question revealing one does', async () => {
  // The review finding. Guarding `reveal` alone leaves the second question on the door beside an
  // open window: the value that comes back through the picker is the same PIN.
  const h = harness({ pin: WOVEN_PIN, shuffledFields: ['pin'] });
  h.answer = false;

  await h.host.handle('reassemble', `pin|${CODE}`);

  assert.equal(h.asked.length, 1, 'it asked');
  assert.match(h.asked[0], /PIN/, 'and it named the field rather than asking an abstract question');
  assert.deepEqual(h.posted, [], 'a declined question posts nothing at all — not even an empty row');
});

test('the grant does not survive the card — the preview tab shows another entry next', async () => {
  const h = harness({ pin: WOVEN_PIN, shuffledFields: ['pin'] });
  await h.host.handle('reassemble', `pin|${CODE}`);

  h.host.reset();
  await h.host.handle('reassemble', `pin|${CODE}`);

  assert.equal(h.asked.length, 2, 'a question answered about one entry is not an answer about the next');
});

test('an assembled phrase asks, comes back as words, and carries its own closing time', async () => {
  const real = ['alpha', 'bravo', 'charlie', 'delta', 'echo', 'foxtrot'];
  const decoy = ['zulu', 'yankee', 'xray', 'whiskey', 'victor', 'uniform'];
  const h = harness(
    { mixed: shuffleTokens(real, decoy, CODE), layout: 'vertical', shuffledFields: ['mixed'] },
    'phrase',
  );

  await h.host.handle('reassemble', `mixed|${CODE}`);

  const message = h.posted[0] as Record<string, unknown>;
  assert.match(h.asked[0], /6 words/, 'the question says how much is about to be on screen');
  assert.equal(message.words, true, 'words, so the page puts each in its own node');
  assert.deepEqual(message.first, real);
  assert.equal(message.visibleMs, PHRASE_VISIBLE_MS, 'and it closes itself');
  assert.equal(h.host.holding, 1, 'the words are held in a buffer while they are on screen');
});

test('a Copy grants nothing — the Show that follows still asks', async () => {
  const h = harness({ pin: WOVEN_PIN, shuffledFields: ['pin'] });

  await h.host.handle('copyReading', `pin|a|${CODE}`);
  assert.deepEqual(h.asked, [], 'the Copy asked nothing');
  await h.host.handle('reassemble', `pin|${CODE}`);

  assert.equal(h.asked.length, 1, 'the Show asked, because the Copy before it did not answer for it');
  assert.match(h.asked[0], /^Show the PIN\?/, 'in the Show words');
});

test('a Copy of row a under a swapped order copies what row a SHOWS', async () => {
  const h = harness({ pin: WOVEN_PIN, shuffledFields: ['pin'] }, 'card', orderStore(SWAPPED));

  await h.host.handle('reassemble', `pin|${CODE}`);
  await h.host.handle('copyReading', `pin|a|${CODE}`);

  const message = h.posted[0] as Record<string, unknown>;
  assert.deepEqual(h.copied, [(message.first as string[]).join('')], 'the clipboard is the row on screen');
  assert.deepEqual(h.copied, ['9137'], 'which under this order is not the arithmetic’s first reading');
});

test('nothing is copied or shown for a card the panel has since replaced', async () => {
  // The gap the code review found on the panel's own copy path, on the four paths that never reach
  // it: a payment message is answered by this class and returns before the panel's guard. The await
  // boundaries BEFORE a value is chosen are covered — the record read, the only one a Copy has before
  // it picks the row (it asks nothing, #153), and the modal a Show waits on, which is the long one.
  // The clipboard write after that is not raced here: the value is already fixed by then.
  const fields: PaymentFields = { pin: WOVEN_PIN, cvv: '737', shuffledFields: ['pin'] };
  const posted: unknown[] = [];
  const copied: string[] = [];
  const shown = paymentCardFor('entity-1', 'card', fields, random);
  const state = { view: shown, reads: 0 };
  const host = new PaymentViewHost({
    view: () => state.view,
    // The panel re-renders for another entry WHILE the first record read is in flight...
    record: () => {
      if (state.reads++ === 0) {
        state.view = paymentCardFor('entity-2', 'card', fields, random);
      }
      return Promise.resolve(fields);
    },
    post: (message) => posted.push(message),
    // ...and again WHILE the question is on screen — which is exactly what the shared preview tab
    // does on the next single click.
    confirm: () => {
      state.view = paymentCardFor('entity-3', 'card', fields, random);
      return Promise.resolve(true);
    },
    orders: orderStore(AS_READ),
    copy: (text) => {
      copied.push(text);
      return Promise.resolve();
    },
  });

  await host.handle('copyReading', `pin|a|${CODE}`);
  await host.handle('reveal', 'cvv');

  assert.deepEqual(copied, [], 'the previous entry\'s PIN did not reach the clipboard');
  assert.deepEqual(posted, [], 'and its CVV was not sent to a card showing something else');
  assert.equal(host.holding, 0);
});

test('a declined reveal posts nothing, and a granted one posts exactly the field asked for', async () => {
  const h = harness({ cvv: '737', pin: '4821' });
  h.answer = false;
  await h.host.handle('reveal', 'cvv');
  assert.deepEqual(h.posted, []);

  h.answer = true;
  await h.host.handle('reveal', 'cvv');

  assert.deepEqual(h.posted, [{ type: 'paymentValues', entityId: 'entity-1', values: { cvv: '737' } }]);
});
