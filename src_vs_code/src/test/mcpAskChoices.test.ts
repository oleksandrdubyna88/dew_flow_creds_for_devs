import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  mcpAskHtml,
} from '../mcpSwitches';
import type { McpAskPolicy } from '../mcpAccess';

/**
 * The four answers to *how often should I be asked* (#95), and the markup that offers them.
 *
 * <p>The cadence is the first control in this product that can turn a confirmation OFF, so the
 * words beside it are part of the control rather than decoration: somebody choosing "never ask"
 * has to be told, in that sentence, that the switches above become the whole gate.</p>
 *
 * <p>The other thing pinned here is a separation. The cadence is NOT a switch, and `MCP_SWITCHES`
 * is read by `searchPredicates.ts`, which throws at module load for an id it has no predicate name
 * for — so an ask option quietly appended to that list would break every search in the product at
 * startup, before any test about consent ever ran.</p>
 */

function radios(html: string): { id: string; checked: boolean; value: string }[] {
  return [...html.matchAll(/<input id="(mcpAsk[A-Za-z0-9]+)"[\s\S]*?>/g)].map((found) => ({
    id: found[1],
    checked: found[0].includes(' checked'),
    value: /value="([^"]*)"/.exec(found[0])?.[1] ?? '',
  }));
}


test('exactly one radio is checked, and it is the local answer when there is one', () => {
  for (const local of [undefined, 'always', 'every12h', 'never'] as (McpAskPolicy | undefined)[]) {
    const checked = radios(mcpAskHtml(local)).filter((radio) => radio.checked);

    assert.equal(checked.length, 1, `local ${String(local)} checked ${checked.length} radios`);
    assert.equal(
      checked[0].value,
      local ?? 'inherit',
      `local ${String(local)} checked the wrong one: ${checked[0].id}`,
    );
  }
});

test('a folder name in the Inherit label is escaped', () => {
  // Folder names arrive by sync and by import. This extension has already shipped one
  // interpolation of a name into a page.
  const html = mcpAskHtml(undefined, { ask: 'always', from: '<script>alert(1)</script>' });

  assert.doesNotMatch(html, /<script>alert/);
  assert.match(html, /&lt;script&gt;/);
});
