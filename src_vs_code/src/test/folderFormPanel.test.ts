import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { runFragment } from './miniDom';
import { HOST_CHK, chooseAsk, mcpPage } from './mcpFormFixture';
import { mcpSwitchScript } from '../mcpSwitchScript';
import type { McpAccess } from '../mcpAccess';

/**
 * The folder form's host half — the wiring that makes it a T28 page like every other (#53).
 *
 * <p>It rendered with no scale, hooked nothing, and understood two message types. The entity form
 * beside it has done all three since T28, which is the whole complaint: two forms, one of them
 * following the text-size setting and one of them not, with nothing in the code saying which.</p>
 *
 * <p>Asserted through the panel rather than the page, because every part of this lives on the host
 * side: reading the setting at render time, pushing the value to the webview, and turning a press
 * back into a write. A page test can only see the markup, and the markup is the half that already
 * worked.</p>
 */

type Panel = typeof import('../folderFormPanel');






/**
 * The round trip (#95, S3.1): what the page posts, read back the way the panel reads it.
 *
 * <p>The page script's own tests assert what it POSTS; these assert what that becomes after
 * `readValues` — which is the shape written to the vault, and the only place the §2 regression is
 * visible. A folder handed an all-off ladder because somebody chose a cadence is a folder whose
 * children have stopped inheriting rights from above, and nothing on screen would say so.</p>
 */
function saved(mcp: McpAccess | undefined, pick: string): unknown {
  const document = mcpPage(mcp);
  const lifted = runFragment(`${HOST_CHK}\n${mcpSwitchScript(mcp)}`, document, ['collectMcp']);
  chooseAsk(document, pick);
  // The wire is JSON, and JSON is where an `undefined` would vanish — so the round trip goes
  // through it rather than handing the object over in-process.
  const { readValues } = loadWithVscode<Panel>('../folderFormPanel', { window: {} });
  return readValues(JSON.parse(JSON.stringify({ name: 'Databases', mcp: lifted.collectMcp() }))).mcp;
}

test('a folder with a ladder keeps it when its cadence is taken back', () => {
  const stored = saved({ view: true, use: true, ask: 'never' }, 'inherit');

  assert.equal((stored as { view?: unknown } | undefined)?.view, true, 'the ladder went with the cadence');
  assert.equal((stored as { ask?: unknown } | undefined)?.ask, undefined, 'and the cadence stayed');
});
