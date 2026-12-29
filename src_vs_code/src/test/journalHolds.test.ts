import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { applyFilter, isRefusal, mcpRowsIn } from '../mcpLogRows';
import type { McpLogFilter } from '../mcpLogRows';
import { parseAuditLine } from '../agentAuditLog';
import { call, share, world } from './brokerWorld';
import type { World } from './brokerWorld';

/**
 * What the journal holds, and what the texts about it say (N2; `research/PLAN_agent_small_truths_n8_n9_n2.md` sections 1.3 and 2.3).
 *
 * <p>These rows hold what the texts say. When a row of J changes, the texts T1 to T8 and T10 to T13 of that plan (the five help articles, the journal
 * page, the two README sentences, the hints and the comments) change in the same commit. J1 to J4 run the real broker and read what it wrote; their behaviour did not
 * change in that plan, so a mutation shows that each can fail. H1 and H2 pin the sentences through the product's own functions.</p>
 */

/** The lines that the journal page would read: the broker's output channel, as one file's text. */
const rowsOf = (w: World): ReturnType<typeof mcpRowsIn> => mcpRowsIn(w.audit.join('\n'), '2026-11-27');


test('J3: a use that is allowed, one that is denied and one that nobody answers each leave one row, with their outcomes', async () => {
  const worlds: ReadonlyArray<readonly [string, Parameters<typeof world>[0], string, boolean]> = [
    ['allowed', { mcpUse: 'usable' }, 'exit 0', false],
    ['denied', { mcpUse: 'usable', answers: ['Deny'] }, 'denied', true],
    ['nobody answers', { mcpUse: 'usable', holdDialogs: true, consentTimeoutMs: 100 }, 'consent_timeout', true],
  ];
  for (const [label, options, outcome, refused] of worlds) {
    const w = world(options);
    try {
      const { port } = await share(w);

      await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });

      const rows = rowsOf(w);
      assert.equal(rows.length, 1, `${label}: ${w.audit.join(' | ')}`);
      assert.equal(rows[0]!.outcome, outcome, label);
      assert.equal(isRefusal(rows[0]!), refused, label);
    } finally {
      w.server.dispose();
    }
  }
});

/*
 * The page shows the lines that it counts (N2, the second part; `research/PLAN_agent_small_truths_n8_n9_n2.md` sections 1.5 and 2.4).
 *
 * <p>Rows J5 to J13 run the real broker and read what it wrote with the page's own reader. Each row asserts the AGENT's answer first, the whole
 * status and the whole body, and the journal after: the words of the journal change, no answer to an agent does. A failure of a row on code that
 * has not been changed therefore names the journal, and the answer passed before it.</p>
 */

/** The four counts of the page: the rows that the filter of each button matches, as `mcpLogPage` counts them. */
const COUNTED: readonly McpLogFilter[] = ['refused', 'rotations', 'agentSecrets', 'noGenerator'];

const countsOf = (w: World): Record<string, number> => {
  const rows = rowsOf(w);
  return Object.fromEntries(COUNTED.map((filter) => [filter, applyFilter(rows, filter).length]));
};

const NO_COUNT = { refused: 0, rotations: 0, agentSecrets: 0, noGenerator: 0 };

/** The request left ONE row on the page, and it is the line that says how the request ended. */
function assertOneRow(w: World, action: string, outcome: string): void {
  const rows = rowsOf(w);
  assert.equal(rows.length, 1, `one row on the page for the request; the journal holds: ${w.audit.join(' | ')}`);
  assert.deepEqual([rows[0]?.action, rows[0]?.outcome], [action, outcome], w.audit.join(' | '));
}

/** JG2: the line of the grant and the line of the question are in the journal, and the page shows neither. */
function assertQuietLines(w: World): void {
  const written = w.audit.map((line) => parseAuditLine(line)?.outcome);
  assert.ok(written.includes('minted'), `the line that says a grant was minted: ${w.audit.join(' | ')}`);
  assert.ok(written.includes('ALLOWED'), `the line that says the person allowed it: ${w.audit.join(' | ')}`);
  assert.deepEqual(rowsOf(w).filter((row) => row.outcome === 'minted' || row.outcome === 'ALLOWED'), [], 'the page does not show them');
}

test('J6: a delete that ran leaves one row on the page, and no count moves', async () => {
  const w = world({ mcpUse: 'usable', trash: true });
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/mcp/delete', { body: { entry: 'e1' } });

    assert.deepEqual([answer.status, answer.body], [200, { deleted: true, entity: 'prod', restorable: true }]);
    assertQuietLines(w);
    assertOneRow(w, 'delete', 'moved to Trash');
    assert.deepEqual(countsOf(w), NO_COUNT);
  } finally {
    w.server.dispose();
  }
});



/* ------------------------------------------------------------------------------------------------------------------------------------
 * A rotation, through the real `rotateAction` behind the real broker, over a statement action that answers what the row says.
 * ---------------------------------------------------------------------------------------------------------------------------------- */






