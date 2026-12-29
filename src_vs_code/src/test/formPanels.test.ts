import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ClosableFormPanel, createFormPanelRegistry } from '../formPanels';

/**
 * The registry of open form webviews, and why locking has to reach them.
 *
 * <p>Forms keep their contents now — `retainContextWhenHidden` on both panels, pinned in
 * `webviewHtml.test.ts`. That fixes losing your typing, and it changes something else at the same
 * time: a password typed into a hidden form used to be destroyed with the page, and now it lives
 * in the webview's memory until the tab is closed. Nobody chose that lifetime; it was a side
 * effect of the defect.</p>
 *
 * <p>So locking the vaults closes the open forms. That is the only reading under which the lock
 * still means what `lockState.ts` says it means — "refuse the stored secret until a person says
 * otherwise" — rather than "refuse it, except in the editor tab behind this one".</p>
 *
 * <p>Each test builds its OWN registry, which is the point of the factory: the shared instance is
 * one line at the bottom of the module, and none of the rules below depend on it.</p>
 */

interface FakePanel extends ClosableFormPanel {
  disposed: number;
}

/** A panel that unregisters itself on dispose — the wiring both real panels use. */
function selfUnregisteringPanel(registry: { register(p: ClosableFormPanel): () => void }): FakePanel {
  const panel: FakePanel = { disposed: 0, dispose: () => {} };
  const unregister = registry.register(panel);
  panel.dispose = (): void => {
    panel.disposed += 1;
    unregister();
  };
  return panel;
}

test('the sweep closes every panel even when one of them fails to close', () => {
  // A lock must not be abortable by one misbehaving webview. `dispose()` is a VS Code call at
  // the far end of this interface, and the panels behind the failing one are the whole point:
  // each is a form that may be holding a typed-in password on screen.
  //
  // This is the assertion that actually separates the implementations. The obvious worry —
  // that unregistering mid-sweep would make a live-set iteration skip elements — is not real:
  // a JS Set iterator handles deletion of the element it is on, so both shapes pass that. A
  // throwing dispose is where they differ, and it is also the case that matters.
  const registry = createFormPanelRegistry();
  const first = selfUnregisteringPanel(registry);
  const rogue: FakePanel = { disposed: 0, dispose: () => {} };
  registry.register(rogue);
  rogue.dispose = (): void => {
    rogue.disposed += 1;
    throw new Error('the webview was already gone');
  };
  const last = selfUnregisteringPanel(registry);

  assert.equal(registry.closeAll(), 3, 'all three were open, so all three are reported');

  assert.equal(first.disposed, 1);
  assert.equal(rogue.disposed, 1, 'the failing panel was still asked');
  assert.equal(last.disposed, 1, 'and the one behind it was closed anyway');
  assert.equal(registry.count(), 0, 'a failed close must not leave the registry holding it');
});
