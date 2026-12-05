import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { evictAndLock } from '../corpBindingWiring';
import { createFormPanelRegistry } from '../formPanels';
import { closeFormsOnLock, makeLockNow } from '../lockNow';
import { ACCOUNT, keysHolding } from './vaultKeysWorld';

/**
 * Every lock closes the open forms, whichever road reached it (#258).
 *
 * <p>An open form holds a plaintext secret in its webview. The idle timer and *Lock Vaults* go through `lockNow`;
 * a corporate deactivation calls `VaultKeys.lock()` directly (`evictAndLock`) and used to leave the forms on
 * screen with the vaults locked. The close hangs on the lock event, which every road fires, over a REAL
 * `VaultKeys` — the same event the SSH windows and the row repaint hang on.</p>
 */

/** A real `VaultKeys`, a registry holding `open` forms, and the subscription `extension.ts` makes. */
async function rig(open: number) {
  const { keys } = await keysHolding(undefined);
  const forms = createFormPanelRegistry();
  const disposed: number[] = [];
  for (let index = 0; index < open; index += 1) {
    forms.register({ dispose: () => void disposed.push(index) });
  }
  const subscription = closeFormsOnLock(keys, forms);
  return { keys, forms, disposed, subscription };
}

test('a corporate deactivation closes the open forms: evictAndLock → VaultKeys.lock() → the lock event', async () => {
  const { keys, forms } = await rig(2);
  assert.equal(forms.count(), 2, 'the rig opened two forms');

  evictAndLock(keys)(ACCOUNT);

  assert.equal(forms.count(), 0, 'the vaults are locked and a form with a typed-in secret is still on screen');
});

test('a lock that no road around it announces — a bare VaultKeys.lock() — closes the open forms too', async () => {
  const { keys, forms } = await rig(1);

  keys.lock();

  assert.equal(forms.count(), 0, 'a lock road that forgot a step left a form open');
});

test('a lock with no form open closes nothing and does not fail', async () => {
  const { keys, forms } = await rig(0);

  assert.doesNotThrow(() => keys.lock());

  assert.equal(forms.count(), 0);
});

test('disposing the subscription stops it: a lock after it leaves a form alone', async () => {
  const { keys, forms, subscription } = await rig(1);

  subscription.dispose();
  keys.lock();

  assert.equal(forms.count(), 1, 'the subscription was still closing forms after dispose');
});

test('Lock Vaults still says how many forms the lock closed, though the lock event closes them', async () => {
  // The trap of moving the close onto the event: `lockNow` counted AFTER `lock()`, and the notice would say nothing
  // about the typed input it just discarded. The count is taken before the lock.
  const { keys, forms } = await rig(2);
  const said: string[] = [];
  const lockNow = makeLockNow({ vaultKeys: keys, openForms: () => forms.count(), say: (message) => void said.push(message) });

  lockNow('Vaults locked.');

  assert.equal(forms.count(), 0, 'the forms were closed');
  assert.deepEqual(said, ['Vaults locked. 2 open forms were closed — anything typed into it was not saved.']);
});

/** The code lines of a source file: comments and blank lines are not wiring. */
function codeLines(file: string): string[] {
  return fs
    .readFileSync(path.join(__dirname, '..', '..', 'src', file), 'utf8')
    .split('\n')
    .filter((line) => !/^\s*(\/\/|\*|\/\*)/.test(line));
}

test('the window subscribes the forms to the lock event, rather than the tests doing it', () => {
  // Every test above wires the subscription by hand. Delete the call from `extension.ts` and all of them stay green
  // while no real window closes a form on a deactivation — so this reads the wiring.
  const wired = codeLines('extension.ts').filter((line) => /closeFormsOnLock\(vaultKeys, formPanels\)/.test(line));

  assert.equal(wired.length, 1, 'extension.ts does not hang the open forms on VaultKeys.onDidLock');
});

test('the wiring scan can see a call: the same scan finds the lock event hooks the window already makes', () => {
  // The companion of the scan above: a regex that matches nothing would pass forever.
  const known = codeLines('extension.ts').filter((line) => /vaultKeys\.onDidLock\(\(\) => bridgeSessions\.lockAll\(\)\)/.test(line));

  assert.equal(known.length, 1, 'the scan no longer finds a known lock hook; its pattern or the file layout moved');
});
