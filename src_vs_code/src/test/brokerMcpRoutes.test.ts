import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { STUB_RUNGS, call, code, message, share, world } from './brokerWorld';
import { loadWithVscode } from './vscodeStub';
import { MAX_PROMPTS, SILENT_CEILING } from '../aliasThrottle';
import { ConsentStamps } from '../mcpConsentPolicy';
import type { TreeNode } from '../types';

/** Frozen: a test that reads the clock expires, and it expires green. */
const FROZEN_NOW = 1_700_000_000_000;

/**
 * `POST /v1/mcp/use/<action>` — an agent using an entry it can see.
 *
 * <p>The route's whole reason for existing is the gate in front of it, so that is what these
 * assert: an entry whose <b>Usable by agents</b> switch is off is refused, and refused in words
 * that name the switch rather than in words that read as a malfunction.</p>
 *
 * <p>Everything BEHIND the gate is deliberately not re-tested here. It is the same `perform` the
 * token route and the alias route reach — consent, masking, the audit line, the one-use burn —
 * and the tests above already drive all of it through both existing doors. What matters is that
 * this door leads to the same place, which the "it still asks" test below is for.</p>
 */
test('an entry whose Usable switch is on can be used, and the human is still asked', async () => {
  const w = world({ mcpUse: 'usable' });
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });

    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(w.dialogs.length, 1, 'the switch says you may ask; the modal still says yes');
    assert.deepEqual(w.ran.map((r) => r.action), ['exec']);
  } finally {
    w.server.dispose();
  }
});

test('a Deny still refuses, because the switch is a precondition and not a decision', async () => {
  const w = world({ mcpUse: 'usable', answers: ['Deny'] });
  try {
    const { port } = await share(w);

    assert.equal(code(await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'x' } })), 'denied');
    assert.deepEqual(w.ran, [], 'nothing ran');
  } finally {
    w.server.dispose();
  }
});

test('an entry that is NOT open to agents is refused before anybody is asked', async () => {
  // The gate. A modal raised for an entry the switches forbid would train a person to click
  // Allow on questions the product had already answered.
  const w = world({ mcpUse: 'closed' });
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'x' } });

    assert.equal(code(answer), 'denied');
    assert.equal(w.dialogs.length, 0, 'nobody was asked');
    assert.deepEqual(w.ran, []);
  } finally {
    w.server.dispose();
  }
});

test('a Deny leaves the entry where it was', async () => {
  const w = world({ mcpUse: 'usable', trash: true, answers: ['Deny'] });
  try {
    const { port } = await share(w);

    assert.equal(code(await call(port, '/v1/mcp/delete', { body: { entry: 'e1' } })), 'denied');
    assert.deepEqual(w.trashed, []);
  } finally {
    w.server.dispose();
  }
});

test('an entry whose delete switch is off is refused before anybody is asked', async () => {
  const w = world({ mcpUse: 'closed', trash: true });
  try {
    const { port } = await share(w);

    assert.equal(code(await call(port, '/v1/mcp/delete', { body: { entry: 'e1' } })), 'denied');
    assert.equal(w.dialogs.length, 0);
    assert.deepEqual(w.trashed, []);
  } finally {
    w.server.dispose();
  }
});

test('a window with no Trash refuses rather than deleting some other way', async () => {
  // The refusal that must never become "well, delete it properly then".
  const w = world({ mcpUse: 'usable' });
  try {
    const { port } = await share(w);

    assert.equal(code(await call(port, '/v1/mcp/delete', { body: { entry: 'e1' } })), 'not_supported');
    assert.equal(w.dialogs.length, 0);
  } finally {
    w.server.dispose();
  }
});

test('the prompt says what is being made and where', async () => {
  const w = world({ create: 'open' });
  try {
    const { port } = await share(w);

    await call(port, '/v1/mcp/create', { body: { name: 'app-03', kind: 'ssh', secret: 'k' } });

    assert.ok(w.dialogs[0].includes('app-03 (ssh) in "Servers"'), w.dialogs[0]);
    assert.ok(w.dialogs[0].includes('create an entry in'), w.dialogs[0]);
  } finally {
    w.server.dispose();
  }
});

test('a Deny makes nothing', async () => {
  const w = world({ create: 'open', answers: ['Deny'] });
  try {
    const { port } = await share(w);

    assert.equal(code(await call(port, '/v1/mcp/create', { body: { name: 'app-03', kind: 'ssh' } })), 'denied');
    assert.deepEqual(w.created, []);
  } finally {
    w.server.dispose();
  }
});

test('a vault with no open folder refuses before anybody is asked', async () => {
  const w = world({ create: 'closed' });
  try {
    const { port } = await share(w);

    assert.equal(code(await call(port, '/v1/mcp/create', { body: { name: 'app-03', kind: 'ssh' } })), 'denied');
    assert.equal(w.dialogs.length, 0);
    assert.deepEqual(w.created, []);
  } finally {
    w.server.dispose();
  }
});

test('a silent call leaves nobody present, and says in the journal that nobody was asked', async () => {
  // Presence is the one thing a dialog proves. A call that raised none proves the opposite, and
  // agent traffic deliberately does not postpone the idle auto-lock. The audit line is the other
  // half: "which calls ran with nobody being asked" is the first question a reviewer has.
  const w = world({ mcpUse: 'usable', mcpPreConsented: true });
  try {
    const { port } = await share(w);

    await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });

    assert.equal(w.presence, 0, 'a call nobody answered must not count as a person being present');
    const quiet = w.audit.filter((line) => line.includes('allowed without a prompt'));
    assert.equal(quiet.length, 1, `no line said the call was allowed without a prompt: ${w.audit.join(' | ')}`);
    assert.match(quiet[0], /consent/, 'and it names the moment it stands in for');
  } finally {
    w.server.dispose();
  }
});

test('a pre-consented entry is still deleted only after a dialog', async () => {
  // D2, at the consumer: the delete route calls the same `readMcpUse` and never reads the flag.
  const w = world({ mcpUse: 'usable', mcpPreConsented: true, trash: true });
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/mcp/delete', { body: { entry: 'e1' } });

    assert.equal(answer.status, 200, JSON.stringify(answer.body));
    assert.equal(w.dialogs.length, 1, 'deleting went quiet on a policy that governs use');
    assert.deepEqual(w.trashed, ['e1']);
  } finally {
    w.server.dispose();
  }
});

test('a pre-consented entry is still created only after a dialog', async () => {
  const w = world({ mcpUse: 'usable', mcpPreConsented: true, create: 'open' });
  try {
    const { port } = await share(w);

    await call(port, '/v1/mcp/create', { body: { name: 'new-one' } });

    assert.equal(w.dialogs.length, 1, 'creating went quiet on a policy that governs use');
  } finally {
    w.server.dispose();
  }
});

test('a call the person ANSWERED is remembered; a quiet one is not', async () => {
  // The sliding window: refreshing the stamp on a call that raised no modal turns "once every
  // twelve hours" into "once, ever".
  const asked = world({ mcpUse: 'usable', mcpRemembers: true });
  try {
    const { port } = await share(asked);
    await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });
    assert.deepEqual(
      asked.consents.map((c) => c.entityId),
      ['e1'],
      'an answered dialog was not remembered',
    );
    assert.equal(asked.consents[0].rungs, STUB_RUNGS, 'and it names the ladder the person was shown');
  } finally {
    asked.server.dispose();
  }

  const quiet = world({ mcpUse: 'usable', mcpPreConsented: true, mcpRemembers: true });
  try {
    const { port } = await share(quiet);
    await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });
    assert.deepEqual(quiet.consents, [], 'a call nobody answered moved the window forward');
  } finally {
    quiet.server.dispose();
  }
});

/**
 * The silent ceiling (S2.3): the quiet path's own limiter, since the prompt was the old one.
 *
 * <p>The window itself — sixty, sliding, never `busy` — is pinned with an injected clock in
 * `aliasThrottle.test.ts`. What these three prove is the door: that the sixty-first is refused with
 * the right code and lands in the journal, that sixty quiet calls leave the modal budget whole, and
 * that the modal budget is still there for a call that prompts.</p>
 */
test('the sixty-first silent call in a minute is refused as too_many_requests, and the refusal is audited', async () => {
  // The prompt was this route's limiter, and a policy that removes the prompt removes it: without a
  // ceiling of its own, a loop against a never-ask entry is bounded by nothing but concurrency. The
  // refusal must reach the journal because `respondError` logs nothing without a grant — and a rate
  // limit nobody can see having fired is one nobody can diagnose.
  const w = world({ mcpUse: 'usable', mcpPreConsented: true });
  try {
    const { port } = await share(w);
    for (let i = 0; i < SILENT_CEILING; i += 1) {
      const answer = await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });
      assert.equal(answer.status, 200, `call ${i + 1} of ${SILENT_CEILING}: ${JSON.stringify(answer.body)}`);
    }

    const refused = await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });

    assert.equal(refused.status, 429, JSON.stringify(refused.body));
    assert.equal(code(refused), 'too_many_requests');
    assert.match(message(refused), new RegExp(`${SILENT_CEILING} silent calls`), 'the refusal names what was counted, and its ceiling');
    assert.doesNotMatch(message(refused), /prompt at most/, 'and not the modal budget, which it never touched');
    assert.equal(w.dialogs.length, 0, 'nobody was asked at any point');
    assert.equal(w.ran.length, SILENT_CEILING, 'the refused call did not run');
    const audited = w.audit.filter((line) => line.includes('→ too_many_requests'));
    assert.equal(audited.length, 1, `the refusal left no line in the journal; the tail reads: ${w.audit.slice(-2).join(' | ')}`);
    assert.match(audited[0], /via mcp/, 'and the line says which door');
  } finally {
    w.server.dispose();
  }
});

test('an entry that prompts is still refused at the sixth — the modal defence is intact', async () => {
  // The silent ceiling is a SECOND budget, not a replacement: an MCP call that raises a dialog still
  // answers to five a minute, and the sixth is refused before any dialog is raised.
  const w = world({ mcpUse: 'usable', answers: ['Allow', 'Allow', 'Allow', 'Allow', 'Allow'] });
  try {
    const { port } = await share(w);
    for (let i = 0; i < MAX_PROMPTS; i += 1) {
      const answer = await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });
      assert.equal(answer.status, 200, `prompting call ${i + 1}: ${JSON.stringify(answer.body)}`);
    }
    assert.equal(w.dialogs.length, MAX_PROMPTS, 'each of the five asked');

    const sixth = await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });

    assert.equal(code(sixth), 'too_many_requests', JSON.stringify(sixth.body));
    assert.match(message(sixth), /prompt at most 5/, 'refused by the modal budget');
    assert.equal(w.dialogs.length, MAX_PROMPTS, 'the sixth raised no dialog');
    assert.equal(w.ran.length, MAX_PROMPTS, 'and did not run');
  } finally {
    w.server.dispose();
  }
});


test('the same entry under a folder that says ask-every-time still raises a dialog', async () => {
  // The control. Without it the test above could pass because nothing was resolved at all.
  const hooks = loadWithVscode<typeof import('../mcpHooks')>('../mcpHooks', { window: {} });
  const nodes: TreeNode[] = [
    { id: 'f1', name: 'Projects', type: 'folder', parentId: null, mcp: { use: true } },
    { id: 'e1', name: 'prod', type: 'entity', parentId: 'f1', details: { id: 'e1', name: 'prod', kind: 'ssh', isSshEnabled: true } },
  ];
  const source = {
    getAccounts: () => [{ accountId: 'a1' }],
    getNode: (_a: string, id: string): TreeNode | undefined => nodes.find((n) => n.id === id),
  };
  const stamps = new ConsentStamps({ get: () => undefined, update: () => Promise.resolve() });
  const w = world({ mcpResolve: (entryId: string, action: string) => hooks.mcpUseLookup(source, entryId, action, stamps, FROZEN_NOW) });
  try {
    const { port } = await share(w);

    await call(port, '/v1/mcp/use/exec', { body: { entry: 'e1', command: 'uptime' } });

    assert.equal(w.dialogs.length, 1, 'the default must still ask');
  } finally {
    w.server.dispose();
  }
});
