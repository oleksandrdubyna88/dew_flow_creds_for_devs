import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { dependencyPickerScript } from '../depPickerScript';
import { DependencyFolderCandidate } from '../depGraph';

/**
 * The Depends-on picker's browser program.
 *
 * <p>`depGraph.ts` decides what the picker is offered and is tested there. What is only true
 * here is the generated PROGRAM: that it parses at all, and that the four values interpolated
 * into it cannot end the script element they sit inside.</p>
 *
 * <p>That second one is not hypothetical. This fragment is placed inside the entity form's one
 * `<script nonce=…>` element, and it carries FOLDER AND ENTITY NAMES — which arrive from a
 * synced vault, a shared entry or a restored backup, not from the person reading the page.
 * `JSON.stringify` escapes quotes and backslashes and leaves `&lt;` untouched, and an HTML
 * parser ends a script element at `&lt;/script&gt;` wherever that sequence appears, inside a
 * string literal included. `jsonForScript` (in `webviewHtml.ts`) is the repository's answer to
 * exactly this, and `entityFormScript.ts` — the file this fragment is interpolated into —
 * already imports it.</p>
 */

const folder = (name: string, entityName = 'prod'): DependencyFolderCandidate =>
  ({ id: 'f1', name, entities: [{ id: 'e1', name: entityName }] }) as unknown as DependencyFolderCandidate;




test('a FOLDER NAME containing </script> cannot end the script element', () => {
  // The names come from a synced vault — a colleague's shared entry, a restored backup — so
  // "our own user typed it" was never the argument.
  const fragment = dependencyPickerScript({
    rows: [],
    folders: [folder('</script><img src=x onerror=alert(1)>')],
    colors: {},
  });

  assert.ok(!fragment.includes('</script>'), `the fragment closes its own script:\n${fragment.slice(0, 400)}`);
});
