import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ConsentQuestion } from '../brokerConsent';
import type { Grant } from '../grantRegistry';
import { loadWithVscode } from './vscodeStub';

/**
 * The moment a prompt is spent (E1.3 epoch 3, A.3.5): the consent gate says so, immediately before it shows a dialog.
 *
 * <p>The window of dialogs counts what was SHOWN, not what was admitted or what was answered. A dialog nobody answers is
 * still on a person's screen, and a call refused before it never was. So the gate calls `prompted` once per dialog, before
 * the dialog exists, and not at all when the grant already says allowed or denied, or when a request joins a dialog that is
 * already open.</p>
 */

type Gate = typeof import('../brokerConsent');

interface Seen {
  readonly dialogs: string[];
  readonly prompted: ConsentQuestion[];
  /** What `dialogClosed` was told, in order: the `keep` of each close (Amendment 3, C.3). */
  readonly closed: boolean[];
  /** What `prompted` had been told when the first dialog was shown: it must be called BEFORE the dialog. */
  promptedWhenShown: number[];
}

interface GateOptions {
  /** The consent timeout the gate waits (mocked `CONSENT_TIMEOUT_MS`), in place of five minutes. */
  readonly timeoutMs?: number;
  /** What `deps.log` hears: the journal lines of the gate itself. */
  readonly lines?: object[];
  /** Calls to `onUserPresent`. */
  readonly presence?: { count: number };
  /** `log` and `dialogClosed` throw, as a journal that cannot be written does. */
  readonly throwing?: boolean;
}

/** A collaborator that fails when the test says the journal cannot be written. */
function mayThrow(throwing: boolean | undefined): void {
  if (throwing === true) {
    throw new Error('the journal could not be written');
  }
}

/** One person-present call, counted when the test asked to count them. */
function countPresence(presence: { count: number } | undefined): void {
  if (presence !== undefined) {
    presence.count += 1;
  }
}

function gateOver(grants: object, options: GateOptions = {}): { gate: InstanceType<Gate['ConsentGate']>; seen: Seen; answer(choice: string | undefined): void; fail(error: unknown): void; notices: string[] } {
  const seen: Seen = { dialogs: [], prompted: [], closed: [], promptedWhenShown: [] };
  const notices: string[] = [];
  let fail: (error: unknown) => void = () => undefined;
  let answer: (choice: string | undefined) => void = () => undefined;
  const stub = {
    window: {
      showWarningMessage: (text: string): Promise<string | undefined> => {
        seen.dialogs.push(text);
        seen.promptedWhenShown.push(seen.prompted.length);
        return new Promise((resolve, reject) => {
          answer = resolve;
          fail = reject;
        });
      },
      showInformationMessage: (text: string): Promise<undefined> => {
        notices.push(text);
        return Promise.resolve(undefined);
      },
    },
    workspace: { getConfiguration: () => ({ get: (_key: string, fallback: unknown) => fallback }) },
  };
  const mocks = options.timeoutMs === undefined ? undefined : { './agentConsent': { ...(require('../agentConsent') as object), CONSENT_TIMEOUT_MS: options.timeoutMs } };
  const { ConsentGate } = loadWithVscode<Gate>('../brokerConsent', stub, mocks);
  const gate = new ConsentGate({
    grants: grants as never,
    actions: { actionsFor: () => [{ verb: 'run a command on' }] } as never,
    onUserPresent: () => countPresence(options.presence),
    log: (entry) => {
      mayThrow(options.throwing);
      options.lines?.push(entry);
    },
    prompted: (question) => void seen.prompted.push(question),
    dialogClosed: (_question, keep) => {
      mayThrow(options.throwing);
      seen.closed.push(keep);
    },
  });
  return { gate, seen, answer: (choice) => answer(choice), fail: (error) => fail(error), notices };
}

/** A registry that knows one grant and what it says. */
function registry(status: string): { get(secret: string): { status: string } | undefined; allow(secret: string): void; deny(secret: string): void } {
  const state = { status };
  return { get: () => state, allow: () => void (state.status = 'allowed'), deny: () => void (state.status = 'denied') };
}

/** A whole bridged call grant, the shape `GrantRegistry.mint` makes; the gate reads its status from the registry fake, not from here. */
const grant: Grant = {
  secret: 's',
  accountId: 'a1',
  entityId: 'e1',
  entityName: 'prod',
  kind: 'ssh',
  status: 'pending',
  mintedAt: 0,
  lastUsedAt: 0,
  uses: 0,
  scope: 'call',
  bridge: { context: { bridgeId: 'b1', accountId: 'a1', serverEntityId: 's1', serverName: 'prod server', target: '', remoteOs: undefined }, quiet: false },
};
const question = (via: ConsentQuestion['via']): ConsentQuestion => ({ grant, action: 'exec', verb: 'run a command on', summary: 'id', caller: undefined, via, coverage: 'call' });

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 3, C.3 — the close of a dialog says whether the place is kept: only for an Allow of a call that may ask again
 * ------------------------------------------------------------------------------------------------------------- */


/* ---------------------------------------------------------------------------------------------------------------
 * E1.5 — a late answer is read by one road, and the arbitration between the timer and the answer is explicit
 * ------------------------------------------------------------------------------------------------------------- */

const LATE_NOTICE = 'That request had already ended, so this answer changed nothing.';
const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** One late case of C16: a click after the call timed out (`leaving` false), or after the only waiter left (`leaving` true). */
async function lateClick(leaving: boolean): Promise<void> {
  const lines: object[] = [];
  const presence = { count: 0 };
  const grants = registry('pending');
  const allowed: string[] = [];
  grants.allow = () => void allowed.push('allow');
  const { gate, seen, answer, notices } = gateOver(grants, { timeoutMs: leaving ? 5_000 : 30, lines, presence });
  const waiter = new AbortController();
  const outcome = gate.consent({ ...question('mcp'), followUp: true }, waiter.signal);
  await settle();
  if (leaving) {
    waiter.abort();
  }
  assert.equal(await outcome, leaving ? 'abandoned' : 'timeout');
  assert.deepEqual(seen.closed, [], 'nothing was told to the throttle before the click');
  answer('Allow');
  await settle();
  assert.deepEqual(seen.closed, [false], 'the click frees the place and never keeps it');
  assert.deepEqual(lines.map((line) => (line as { outcome: string; detail: string }).detail), ['"Allow" answered after its call had ended; the answer changed nothing']);
  assert.deepEqual(lines.map((line) => (line as { outcome: string }).outcome), ['ignored']);
  assert.deepEqual(notices, [LATE_NOTICE]);
  assert.equal(presence.count, 0, 'onUserPresent was not called');
  assert.deepEqual(allowed, [], 'grants.allow was not called');
}

test('C16: the two late cases share one road — a click after the call timed out, and a click after every waiter left: one ignored line, one notice, nothing decided, and closed is [] until the click', async () => {
  const keepAlive = setInterval(() => undefined, 1_000);
  try {
    await lateClick(false);
    await lateClick(true);
  } finally {
    clearInterval(keepAlive);
  }
});
