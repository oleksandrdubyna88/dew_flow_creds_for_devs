import assert from 'node:assert/strict';
import { test } from 'node:test';
import { recordConsent } from '../brokerConsentMemory';

/**
 * What happens to a person's answer after they give it — and what must not happen to their call.
 *
 * <p>Every test here is about the same asymmetry: remembering is a convenience worth one dialog,
 * and the call is the work somebody asked for. Nothing that goes wrong with the first may cost
 * them the second.</p>
 */

const RUNGS = 'true,true,false,false,,false,false,';

function record(over: Partial<Parameters<typeof recordConsent>[0]> = {}): {
  args: Parameters<typeof recordConsent>[0];
  notes: { outcome: string; detail: string; via: string }[];
} {
  const notes: { outcome: string; detail: string; via: string }[] = [];
  return {
    notes,
    args: {
      remember: () => Promise.resolve(),
      accountId: 'a1',
      entityId: 'e1',
      entityName: 'prod',
      via: 'mcp',
      asked: true,
      rungs: RUNGS,
      note: (entry) => notes.push({ outcome: entry.outcome, detail: entry.detail, via: entry.via }),
      ...over,
    },
  };
}

test('a token or alias answer never silences the MCP door', async () => {
  // The two dialogs say different things, so allowing one must not stand in for the other.
  for (const via of ['token', 'alias', 'config'] as const) {
    const written: string[] = [];
    const { args } = record({ via, remember: (_a, id) => Promise.resolve(void written.push(id)) });

    await recordConsent(args);

    assert.deepEqual(written, [], `an answer at the ${via} door was remembered for mcp`);
  }
});


