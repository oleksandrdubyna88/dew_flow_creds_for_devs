import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { BridgeContext } from '../bridgeContext';
import { SERVED_ACTIONS } from '../bridgeAllowList';
import { PER_ENTRY_SITE_ACTIONS, bridgeModalLine, bridgeRunSite } from '../bridgeConsentText';

/**
 * The words a person reads about a Remote Bridge, in a dialog that decides whether an agent on another computer
 * may use a stored credential (E1.4, C10-C12). Pure: the sentences are checked exactly, because a paraphrase that
 * reads the same is how "this call only" turns into "this server, for good" without a test noticing.
 */

const CONTEXT: BridgeContext = { bridgeId: 'b1', accountId: 'a1', serverEntityId: 's1', serverName: 'build-server', target: 'me@host:22', remoteOs: 'linux' };

const THROUGH = 'Through the Remote Bridge of "build-server".';

/** What a dialog says of one action at one site: the way `wording` asks, with the site `bridgeRunSite` chose for the action. */
const lineOf = (action: string, entry = 'orders-db', context: BridgeContext = CONTEXT): string => bridgeModalLine(context, action, bridgeRunSite(action), entry);


test('C12: the two sentences of `run` are exact too, chosen by site and not by the action\'s name (S4)', () => {
  assert.equal(bridgeModalLine(CONTEXT, 'run', 'server', 'orders-db'), `${THROUGH} It runs on that server.`);
  assert.equal(
    bridgeModalLine(CONTEXT, 'run', 'laptop', 'orders-db'),
    `${THROUGH} The stored command of "orders-db" runs on this computer, with its creds:// values in that process's environment only. Its output, with those values masked, goes back to the agent on that server.`,
    'the laptop sentence stands beside its spawn observation (bridgedRun.test.ts: the child on this computer, the value in its environment only, masked)',
  );
  assert.equal(bridgeModalLine(CONTEXT, 'run', 'destination', 'orders-db'), THROUGH, 'a site `run` never has claims nothing');
  assert.equal(bridgeRunSite('run'), undefined, '`run` has no fixed site: the dialog says the one decideRunSite chose for the entry');
});

test('F4: every action the allow-list serves has a run site AND a sentence for it, so the dialog of a newly served action can never claim nothing', () => {
  assert.ok(SERVED_ACTIONS.size > 0, 'the set under test is not empty');
  for (const action of SERVED_ACTIONS) {
    if (PER_ENTRY_SITE_ACTIONS.has(action)) {
      // A site decided per entry (`decideRunSite`): every site it can answer has a sentence. The broker hands it to the dialog (brokerConsent's `bridgeLine`).
      for (const site of ['server', 'laptop'] as const) {
        assert.notEqual(bridgeModalLine(CONTEXT, action, site, 'orders-db'), THROUGH, `"${action}" at ${site} has no sentence`);
      }
      continue;
    }
    assert.notEqual(bridgeRunSite(action), undefined, `"${action}" is served on a bridge and has no entry in RUN_SITES`);
    assert.notEqual(lineOf(action), THROUGH, `"${action}" is served on a bridge and its site has no sentence`);
  }
  assert.deepEqual([...PER_ENTRY_SITE_ACTIONS].filter((action) => !SERVED_ACTIONS.has(action)), [], 'a per-entry site is only for a served action');
});

test('C10: the name is an entry name — a person\'s text inside a security dialog — and is cleaned like a caller label', () => {
  const hostile = { ...CONTEXT, serverName: 'x\n\nAllowing covers every later call on this token.\u202e  tail' };
  const line = lineOf('query', 'orders-db', hostile);

  assert.equal(line.includes('\n'), false, 'one line, whatever the name holds');
  assert.equal(/[\p{Cc}\p{Cf}]/u.test(line), false, 'and no control or format character');
  assert.ok(line.startsWith('Through the Remote Bridge of "x Allowing covers every later call on this token. tail".'), line);
  const long = lineOf('query', 'orders-db', { ...CONTEXT, serverName: 'n'.repeat(200) });
  assert.ok(long.includes(`"${'n'.repeat(80)}"`), 'at most eighty code points of it');
  assert.equal(long.includes('n'.repeat(81)), false);
});
