import assert from 'node:assert/strict';
import { test } from 'node:test';
import Module from 'node:module';
import { SHUFFLE_CODES } from '../shuffle';
import { unweaveSecret } from '../wovenSecret';

/**
 * S5 — the payment side of the gate, driven through the real save path.
 *
 * <p>The refusal runs BEFORE the checksum gate, which is the plan's order and not an accident: a
 * refused pair must mean nothing was woven, rather than a card woven under a method whose partner was
 * then rejected. These assert the sentence and the record, not the plumbing between them.</p>
 */

/**
 * The gate imports `dialogs`, which imports `vscode`, so it is loaded behind the same stub
 * `paymentSaveGate.test.ts` uses. Nothing here raises a dialog: every test below reads a sentence or
 * a record, and the confirm path has its own tests next door.
 */
function gate(): typeof import('../paymentSaveGate') {
  const loader = Module as unknown as { _load(request: string, ...rest: unknown[]): unknown };
  const original = loader._load;
  loader._load = function patched(request: string, ...rest: unknown[]): unknown {
    return request === 'vscode'
      ? {
        window: { showWarningMessage: (): Promise<undefined> => Promise.resolve(undefined) },
        workspace: { getConfiguration: () => ({ get: (_k: string, fallback: unknown) => fallback }) },
      }
      : original.call(this, request, ...rest);
  };
  try {
    return require('../paymentSaveGate') as typeof import('../paymentSaveGate');
  } finally {
    loader._load = original;
  }
}

const { paymentRecordFor, paymentWeavingNow } = gate();

function page(over: Record<string, unknown> = {}): Record<string, unknown> {
  return {
    paymentForm: 'card',
    cardNumber: '4111111111111111',
    cardCvv: '481',
    cardPin: '9137',
    mixFields: ['cvv'],
    mixMethod: SHUFFLE_CODES[0],
    mixSecondMode: 'own',
    secondValues: { cvv2: '737' },
    ...over,
  };
}

test('a good pair weaves the person’s OWN half in, and both halves come back', () => {
  const record = paymentRecordFor(page(), 'card');

  assert.deepEqual(record.shuffledFields, ['cvv']);
  assert.deepEqual(record.ownSecond, ['cvv'], 'and the record says the half was theirs');
  const reading = unweaveSecret(record.cvv ?? '', SHUFFLE_CODES[0]);
  assert.deepEqual([reading?.first, reading?.second].sort(), ['481', '737']);
});

/**
 * ONE answer to "which fields is this save weaving", asked by both halves.
 *
 * <p>From the code round. The gate had its own filter written to agree with the weaver's; a field the
 * weaver consumed and the record kept would leave a reader the half to subtract, and a field the
 * record dropped and the weaver never touched would lose a value somebody typed. Two filters written
 * to agree are two filters that can stop agreeing, so there is one function and both call it.</p>
 */
test('the list names exactly what the weaver will consume, and nothing else', () => {
  // Every condition `weaveOne` applies, asked once: marked, a weave point, not woven already, a
  // method this build knows, and a value long enough to weave. A field the weaver consumed and the
  // record kept would leave a reader the half to subtract; a field the record dropped and the weaver
  // never touched would lose a value somebody typed.
  assert.deepEqual([...paymentWeavingNow(page(), 'card')], ['cvv'], 'a marked field with a value');
  assert.deepEqual(
    [...paymentWeavingNow(page({ mixFields: ['holder'] }), 'card')],
    [],
    'a holder is not a weave point',
  );
  assert.deepEqual(
    [...paymentWeavingNow(page({ cardCvv: '' }), 'card')],
    [],
    'an emptied field has nothing to weave, so it consumes no second value either',
  );
  assert.deepEqual(
    [...paymentWeavingNow(page({ mixMethod: 'not-a-method' }), 'card')],
    [],
    'and a method this build does not know weaves nothing — the typed half stays in the record',
  );
});
