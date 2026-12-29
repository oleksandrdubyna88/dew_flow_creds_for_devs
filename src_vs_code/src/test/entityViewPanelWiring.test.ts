import assert from 'node:assert/strict';
import fs from 'node:fs';
import path from 'node:path';
import { test } from 'node:test';

/**
 * That the panel actually WIRES the row order — asserted over its source.
 *
 * <h3>Why a source scan, and what it is standing in for</h3>
 *
 * <p>`entityViewPanel.ts` imports `vscode` and builds a real webview panel, and nothing in this
 * repository drives a real webview: `research/module_tests.md` names that gap under *What none of
 * them covers* — "Nothing drives VS Code itself ... a webview that throws on open is caught by unit
 * tests over the pure halves and by nothing else". So the halves are tested where they are pure
 * (`rowFlip.test.ts`, `paymentViewHost.test.ts`, `wovenPasswordForm.test.ts`), and what remains is
 * the question those cannot answer: is the store CONSTRUCTED, handed to BOTH hosts, and CLEARED.</p>
 *
 * <p>This feature has already paid for skipping that question. Ten modules of the weaving work
 * shipped reachable from nothing but their own tests — `revealGate`, `phraseBuffer`,
 * `phraseReassembly`, `phraseLayout`, `decoyPhrase`, `wordlists` among them — every one of them
 * green. The lesson written down at the time is the one this file applies: <b>a test that asserts
 * the CALL, not only the function.</b></p>
 *
 * <p>Every assertion of an ABSENCE or a presence here carries a companion that proves the scan is
 * still reading what it thinks it is. A scan that has quietly stopped matching passes for ever.</p>
 */

const source = fs.readFileSync(
  path.resolve(__dirname, '..', '..', 'src', 'entityViewPanel.ts'),
  'utf8',
);

/**
 * The copy path checks it is still the same entry on BOTH sides of the read (#52).
 *
 * <p>Raised by the automated reviewer, and it is the shape this feature has already been bitten by
 * twice: a guard before an await does nothing about what happens during it. `copyValueFor` goes to
 * the keychain — for a payment field, for a second value, for every ordinary secret — so a render
 * landing in that window would put the PREVIOUS entry's secret on the clipboard and tell the new
 * entry's page it was copied.</p>
 *
 * <p>The whole SEQUENCE is pinned rather than the count, because a scan that matches a fragment
 * survives its own break: the guard could sit before the read and this would still pass. There used
 * to be a second guard before the read, for the Show question a Copy asked; a Copy asks nothing now
 * (#153), so there is no await before the read for a render to land in.</p>
 */
test('the entry is re-checked after the value is read', () => {
  const copyPath = source.slice(source.indexOf("message.type !== 'copy'"));
  const order = [...copyPath.matchAll(/state\.options !== options|await copyValueFor\(|await copySecret\(/g)]
    .map((one) => one[0]);

  assert.deepEqual(
    order.slice(0, 3),
    ['await copyValueFor(', 'state.options !== options', 'await copySecret('],
    'read, guard, then the clipboard — in that order',
  );
});
