import assert from 'node:assert/strict';
import { test } from 'node:test';
import { OrgEvent } from '../eventQuery';
import { EventPageState, renderOrgEvents } from '../orgEventsPage';

/**
 * The Event log page: what it shows for each state, and what it escapes.
 *
 * <p>The states are different sentences on purpose — "this server keeps no log" and "nothing has
 * happened yet" are opposite facts, and one shown for the other tells somebody their company's
 * history is empty when it is merely unreachable.</p>
 */

const AT = Date.UTC(2026, 2, 1, 12, 0, 0);

function row(over: Partial<OrgEvent> = {}): OrgEvent {
  return {
    at: AT,
    kind: 'share.sent',
    actor: 'alice@corp.com',
    subject: 'bob@corp.com',
    shareId: '11111111-1111-1111-1111-111111111111',
    entityName: 'prod database',
    entityKind: 'db',
    ...over,
  };
}

function state(over: Partial<EventPageState> = {}): EventPageState {
  return {
    rows: [row()],
    group: 'all',
    loading: false,
    hasMore: false,
    noLogHere: false,
    account: 'anna@corp.com',
    dropped: 0,
    // A frozen clock: a page whose rendering depends on where it is read is a page whose test
    // passes in one office.
    format: (at: number) => new Date(at).toISOString(),
    ...over,
  };
}

test('every value a server sent is escaped, in every cell it reaches', () => {
  const nasty = '<script>alert(1)</script>';
  const html = renderOrgEvents(state({
    rows: [row({ entityName: nasty, actor: nasty, subject: nasty, detail: nasty, kind: nasty })],
    account: nasty,
  }));

  assert.equal(html.includes('<script>alert(1)</script>'), false, 'not once, in any cell');
  assert.match(html, /&lt;script&gt;/);
});

test('the page carries a CSP with a nonce, and the only script carries the same one', () => {
  const html = renderOrgEvents(state());

  const csp = /script-src 'nonce-([A-Za-z0-9_-]+)'/.exec(html);
  assert.ok(csp, 'the page declares a script nonce');
  // Case-insensitive on purpose: this counts the page's script tags, and a check that only saw the
  // lowercase spelling would be a check the page could grow past by emitting one. (CodeQL's
  // js/bad-tag-filter, raised on the first spelling of this line and fixed rather than dismissed —
  // the alert is right about the pattern even where the input is our own.)
  const scripts = [...html.matchAll(/<script([^>]*)>/gi)].map((m) => m[1]);
  assert.equal(scripts.length, 1);
  assert.match(scripts[0], new RegExp(`nonce="${csp[1]}"`), 'the script is the one the CSP allows');
});
