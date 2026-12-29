import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { FolderFormOptions, renderFolderHtml } from '../folderFormPage';
import { MCP_ASK_CHOICES, MCP_SWITCHES } from '../mcpSwitches';
import { normalizeMcpAccess } from '../mcpAccess';

/**
 * The folder form — the one place a permission is granted to entries nobody is looking at.
 *
 * <p>A folder's setting is INHERITED, including by entries created after it was made, so what
 * this form saves reaches further than what an entity form saves. Two things therefore have to
 * hold exactly, and both are pinned below.</p>
 *
 * <p><b>Absent is not empty.</b> A folder with no setting says "nothing here is reachable unless
 * an entry says so itself"; a folder set to nothing has decided that for its contents and
 * overrides nothing. Opening this form and pressing Save must not silently convert the first
 * into the second — that is a state change nobody asked for, and one that would be invisible
 * afterwards.</p>
 *
 * <p><b>A folder name is untrusted.</b> It arrives by sync and by import from whoever shared the
 * vault. This extension has already shipped one interpolation of a name into a page (fixed in
 * 0.62.1), so the escaping is asserted here rather than assumed.</p>
 */

function options(overrides: Partial<FolderFormOptions> = {}): FolderFormOptions {
  // No cast: a new required option must break this file rather than pass through it. The entity
  // form's fixtures carry an `as EntityFormOptions` and it hid two new required fields until
  // eleven tests threw at runtime.
  return { name: 'Databases', entryCount: 3, inTrash: false, uiScale: 0, ...overrides };
}

/**
 * Which SWITCHES are ticked.
 *
 * <p>Drawn from `MCP_SWITCHES` rather than from a pattern over every `mcp*` id, since the cadence
 * group (#95) also renders inputs whose ids start that way — and one of them is ALWAYS checked,
 * which is the point of a radio group. A pattern would have quietly folded that into every
 * "nothing is ticked" assertion in this file.</p>
 */
function checkedIds(html: string): string[] {
  return MCP_SWITCHES.map((one) => one.id).filter((id) =>
    new RegExp(`<input id="${id}"[\\s\\S]*?>`).exec(html)?.[0].includes(' checked') === true,
  );
}

/** Which cadence is checked — exactly one, whenever the group is on the page at all. */
function checkedAsk(html: string): string[] {
  return MCP_ASK_CHOICES.map((one) => one.id).filter((id) =>
    new RegExp(`<input id="${id}"[\\s\\S]*?>`).exec(html)?.[0].includes(' checked') === true,
  );
}

test('a folder that has decided keeps its decision through a Save that changes nothing', () => {
  // `{}` answers the LADDER — "decided here, and the answer is nothing" — and answers the cadence
  // not at all, which is what per-axis means: one object, two questions, two answers.
  const html = renderFolderHtml(options({ mcp: {} }));
  assert.match(html, /var ladder = mcpLadderTouched\s*\|\|\s*true;/);
  assert.match(html, /var policy = mcpPolicyTouched\s*\|\|\s*false;/);
  assert.deepEqual(checkedIds(html), []);
  assert.match(html, /Applies to each of the 3 entries/);
});

test('a folder name from someone else cannot break out of the page', () => {
  const html = renderFolderHtml(options({ name: `</script><img src=x onerror=alert(1)>"` }));
  assert.ok(!html.includes('<img src=x'));
  assert.ok(!html.includes('</script><img'));
  assert.match(html, /&lt;\/script&gt;/);
  // The value sits in a quoted attribute, so the quote it ends with must not close it.
  assert.ok(!html.includes('onerror=alert(1)>"'));
});

test('a folder that has answered only the CADENCE still shows the ladder it inherits', () => {
  // Per-axis, on the DISPLAY side. A record of just `{ ask: 'never' }` answers the cadence and
  // nothing else, so the switches must show what is in force from above — not an all-off ladder
  // under a sentence claiming this folder decided it. Somebody ticking one switch from that screen
  // would think they were adding to nothing.
  const html = renderFolderHtml(
    options({
      mcp: { ask: 'never' },
      inherited: { access: normalizeMcpAccess({ use: true }), from: 'project' },
    }),
  );

  assert.deepEqual(checkedIds(html), ['mcpView', 'mcpUse'], 'the inherited ladder was shown as all off');
  assert.match(html, /Inherited from &quot;project&quot;/, 'and the sentence claimed this folder had decided');
  assert.deepEqual(checkedAsk(html), ['mcpAskNever'], 'while its own cadence is still its own');
});



