import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRIDGE_NO_KEY, BRIDGE_WRONG_KEY, admitsBridgeRequest } from '../brokerOrigin';

/**
 * The third door, decided on headers alone (E1.2, scenarios D1, D2, D16 and the break-its K1, K2, K7, K12).
 *
 * <p>`<bp>` is the bridge's port, `<mp>` the main broker's. The same table is run again over real HTTP in
 * `brokerBridgeListeners.test.ts`; this file is the decision, with nothing listening.</p>
 */

const BP = 4123;
const KEY = 'Qm9ndXMta2V5LWZvci10aGUtdGVzdHMtMDEyMzQ1Njc4OTA';
const AT = { port: BP, key: KEY };

type Answer = 'NK' | 'WK' | 'R' | 'ok';



/** What the door said, as one of the table's four words. */
function wordFor(headers: Record<string, unknown>): Answer {
  const refusal = admitsBridgeRequest(headers as never, AT);
  if (refusal === undefined) {
    return 'ok';
  }
  if (refusal.message === BRIDGE_NO_KEY) {
    assert.equal(refusal.kind, 'key');
    return 'NK';
  }
  if (refusal.message === BRIDGE_WRONG_KEY) {
    assert.equal(refusal.kind, 'key');
    return 'WK';
  }
  assert.match(refusal.message, /not a web service/, 'any other refusal is the browser/Host one');
  assert.equal(refusal.kind, undefined, 'and it has no key note');
  return 'R';
}


test('D2: key shapes — empty, another length, the last byte, a repeat: all a wrong key, none throws', () => {
  const host = `127.0.0.1:${BP}`;
  const shapes: Record<string, unknown> = {
    empty: '',
    'another length (shorter)': KEY.slice(0, -1),
    'another length (longer)': `${KEY}x`,
    'one byte different': `${KEY.slice(0, -1)}${KEY.endsWith('A') ? 'B' : 'A'}`,
    'twice, as node joins it': `${KEY}, ${KEY}`,
    'twice, as an array': [KEY, KEY],
    'an array of one': [KEY],
    'not a string at all': 42,
  };
  for (const [name, given] of Object.entries(shapes)) {
    assert.equal(wordFor({ host, 'x-creds-bridge': given }), 'WK', name);
  }
});
