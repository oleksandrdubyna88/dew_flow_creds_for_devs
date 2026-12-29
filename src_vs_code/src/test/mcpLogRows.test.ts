import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatAuditLine, parseAuditLine } from '../agentAuditLog';
import {
  isRotation,
  McpLogRow,
  mcpRowsIn,
} from '../mcpLogRows';
import { renderMcpLog } from '../mcpLogPage';

/**
 * The MCP journal — a view over the audit file, not a second store.
 *
 * <p>The whole feature rests on one line surviving a round trip: the broker formats it, the disk
 * keeps it for a fortnight, and this reads it back. So the round trip is what is asserted, rather
 * than a formatter test and a parser test written apart from each other and each right about its
 * own half.</p>
 *
 * <p>The second thing worth pinning is which rows count as refusals. A refusal reads `denied`,
 * `consent_timeout`, `not_supported`, `invalid_request` and half a dozen more; a filter that only
 * caught the obvious one would quietly under-report the exact thing somebody opened the view to
 * count.</p>
 */

const AT = new Date('2026-08-27T14:05:09Z');

function line(overrides: Partial<Parameters<typeof formatAuditLine>[0]> = {}): string {
  return formatAuditLine({
    at: AT,
    grant: 'tok…f2',
    entityName: 'orders-db',
    action: 'query',
    outcome: 'exit 0',
    seq: 3,
    via: 'mcp',
    ...overrides,
  });
}

test('an entity name with spaces and brackets still round-trips', () => {
  // Names are whatever a person typed, and the format uses both spaces and parentheses.
  const entry = parseAuditLine(line({ entityName: 'prod (eu-west) db' }));

  assert.equal(entry?.entityName, 'prod (eu-west) db');
});

test('a detail from a synced vault cannot break out of the page', () => {
  // Entity names and command text arrive from whoever shared the vault. This extension has
  // shipped one interpolation of such a value into a page before (fixed in 0.62.1).
  const html = renderMcpLog(
    mcpRowsIn(line({ entityName: '</script><img src=x onerror=alert(1)>' }), '2026-08-27'),
  );

  assert.equal(html.includes('<img src=x'), false);
  assert.match(html, /&lt;\/script&gt;/);
});

/**
 * The caller on the line — and the round trip is still the contract.
 *
 * <p>Who called was the one field the journal could not show: nine Claude Code sessions side by
 * side, ten `creds-mcp.exe` processes, and every line the same. The label rides between the door
 * and the outcome; a line from before it existed must still read, and read as having no caller
 * rather than as an unparseable row.</p>
 */
const CALLER = 'Claude Code 2.1.268 · session coffeebar-d6 (98bf9f23) · in CoffeeBar';

test('a line carrying the caller round-trips, parentheses in the label included', () => {
  // The `(.*?) \(([^)]*)\)` pair earlier in the pattern backtracks past the label's own
  // parentheses — the `prod (eu-west) db` case above proves the mechanism, this pins it for the
  // caller, whose short id is ALWAYS in parentheses.
  const entry = parseAuditLine(line({ caller: CALLER, detail: 'SELECT 1' }));

  assert.ok(entry !== undefined);
  assert.equal(entry.caller, CALLER);
  assert.equal(entry.entityName, 'orders-db');
  assert.equal(entry.grant, 'tok…f2');
  assert.equal(entry.via, 'mcp');
  assert.equal(entry.outcome, 'exit 0');
  assert.equal(entry.detail, 'SELECT 1');
  assert.equal(entry.seq, 3);
});

/**
 * What each count and each row of the page is made of (N2, the second part: `research/PLAN_agent_small_truths_n8_n9_n2.md` section 2.4, D4).
 *
 * <p>The three words that say a secret was replaced are written out here, as the product writes them: a word that a count reads is a contract,
 * and a list read from the code could not turn red when somebody takes one out of it.</p>
 */
const ROTATED_WORDS = ['rotated', 'rotated, not stored', 'rotated, quarantined'];

const outcomeRow = (action: string, outcome: string): McpLogRow => ({ at: AT, grant: 'tok…f2', entityName: 'x', action, outcome, via: 'mcp', day: '2026-08-27' });

test('P1: a rotation is a row with one of the three words that say a secret was replaced, and no other outcome of a rotation is', () => {
  const outcomes = [...ROTATED_WORDS, 'no generator', 'statement failed', '404', '400', 'ignored', 'ABANDONED', 'withheld'];

  const rotations = outcomes.filter((outcome) => isRotation(outcomeRow('rotate', outcome)));

  assert.deepEqual(rotations, ROTATED_WORDS);
});

