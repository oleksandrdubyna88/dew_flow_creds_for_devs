import assert from 'node:assert/strict';
import { test } from 'node:test';
import { paymentCardFor, plainSeconds } from '../paymentViewMessages';
import { paymentCardMarkup } from '../paymentViewCard';
import type { SecondValues } from '../secondValues';
import { PaymentViewHost } from '../paymentViewHost';
import { RowOrderStore } from '../rowFlip';

/**
 * S6 — the rows a second value gets in the viewer.
 *
 * <p>Three guarantees, and the middle one is the reason this story exists at all: the gate a second
 * CVV asks is the gate a CVV asks, derived from the field rather than listed again. The other two are
 * this card's standing rules, applied to a new row — no value is written into the markup, and a WOVEN
 * field has no second row because it has no stored second value to show.</p>
 */

const HELD: SecondValues = { cvv2: '737', pin2: '4821', number2: '4242424242424242' };

function card(fields: Record<string, unknown>, seconds: SecondValues = HELD) {
  return paymentCardFor('e1', 'card', fields as never, () => 0.5, seconds);
}

test('no value reaches the markup — not a second value, not a length, not a first digit', () => {
  const html = paymentCardMarkup(card({ number: '4111111111111111', cvv: '481' }));

  for (const value of Object.values(HELD)) {
    assert.ok(!html.includes(value), `${value} is filled in by message, never written into the page`);
  }
});

test('an ungated second value is filled on load, and a gated one is not', () => {
  const view = card({ number: '4111111111111111', cvv: '481', pin: '9137' });

  assert.deepEqual(plainSeconds(HELD, view.seconds), { number2: '4242424242424242' });
});

/** A host over the card above, with the second values held and every answer given by `answer`. */
function secondsHost(answer: boolean) {
  const asked: string[] = [];
  const posted: unknown[] = [];
  const view = card({ number: '4111111111111111', cvv: '481', pin: '9137' });
  const host = new PaymentViewHost({
    view: () => view,
    record: () => Promise.resolve({}),
    seconds: () => Promise.resolve(HELD),
    post: (message) => posted.push(message),
    confirm: (text: string) => {
      asked.push(text);
      return Promise.resolve(answer);
    },
    copy: () => Promise.resolve(),
    orders: new RowOrderStore(() => 0),
  });
  return { host, asked, posted };
}

test('a declined Show of a second CVV shows nothing, and a suffix cannot slip past the question', async () => {
  const { host, asked, posted } = secondsHost(false);

  await host.handle('reveal', 'cvv2');
  await host.handle('reveal', 'cvv2|anything');

  assert.equal(asked.length, 2, 'the KEY is what is gated, never the suffix');
  assert.deepEqual(posted, [], 'and nothing was sent to the page');
});

