import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { AgentValues } from '../agentFieldValidation';
import { CreatePlan, chooseTarget, creatableFolders, planCreate, summarizeCreate } from '../mcpCreate';
import type { TreeNode } from '../types';

/**
 * Level 4: where an agent may put something, and what it may say about it.
 *
 * <p>The whole risk of this level is the destination. Given a free choice an agent would make
 * one, and the one it made would be wherever seemed convenient — so it has no free choice: a
 * folder is open only if somebody turned its switch on, and the set of open folders is the whole
 * of what an agent may choose between. These tests are mostly about that set being right.</p>
 *
 * <p>The second thing worth pinning is the mark. An entry created this way carries
 * `mcpCreatedByAgent`, and the narrow delete permission — "what they created themselves" — keys
 * on it. If creation forgot to set it, that permission would cover nothing at all and the
 * failure would be silent in the safe direction, which is the kind that survives for months.</p>
 */

function folder(id: string, name: string, extra: Partial<TreeNode> = {}): TreeNode {
  return { id, name, type: 'folder', parentId: null, ...extra };
}

function vaultOf(nodes: readonly TreeNode[]): Parameters<typeof creatableFolders> {
  return [
    [{ accountId: 'a1' }],
    () => nodes,
    (_a: string, id: string) => nodes.find((n) => n.id === id),
  ];
}

const REQUEST = { name: 'app-03', kind: 'ssh', secret: 'k' };

test('a folder opened to creation is offered, and nothing else is', () => {
  const nodes = [
    folder('f1', 'Servers', { mcp: { create: true } }),
    folder('f2', 'Databases'),
    { id: 'e1', name: 'prod', type: 'entity' as const, parentId: 'f1' },
  ];

  const targets = creatableFolders(...vaultOf(nodes));

  assert.equal(targets.length, 1);
  assert.equal(targets[0].folderName, 'Servers');
});

test('a sub-folder closed on purpose is not offered, however open its parent is', () => {
  // The other half of the same rule, and what makes the reversal safe: an explicit empty object
  // is an ANSWER, and answers stop the climb.
  const nodes = [
    folder('f1', 'Servers', { mcp: { create: true } }),
    { ...folder('f2', 'EU', { mcp: {} }), parentId: 'f1' },
    { ...folder('f3', 'Frankfurt'), parentId: 'f2' },
  ];

  assert.deepEqual(
    creatableFolders(...vaultOf(nodes)).map((t) => t.folderName),
    ['Servers'],
  );
});

/** The accepted plan's values, or a failure naming the refusal — so no assertion reads a union. */
function valuesOf(plan: CreatePlan): AgentValues {
  return plan.ok ? plan.values : assert.fail(plan.message);
}


/**
 * The person is approving a command an agent wrote that they may later run with one click, so the
 * prompt shows the line as it will run — every enabled argument — and a script in FULL. A preview
 * of the first lines was the plan gate's finding 3: a harmless head can hide a destructive tail.
 */
test('the prompt for a terminal entry shows the whole line the person would run, and its note', () => {
  const target = { accountId: 'a1', folderId: 'f1', folderName: 'Commands' };
  const request = {
    name: 'quota',
    kind: 'terminal',
    fields: {
      command: 'pwsh',
      args: [{ value: '-File' }, { value: 'check-quota.ps1' }, { value: '-Verbose', enabled: false }],
      commandNote: 'How much of the plan is left.',
      terminalOs: 'windows',
    },
  };

  const summary = summarizeCreate(request, target, 'terminal', valuesOf(planCreate(request, 'terminal')));

  assert.match(summary, /^quota \(terminal\) in "Commands"/);
  assert.ok(summary.includes('pwsh -File check-quota.ps1'), `the composed line is missing:\n${summary}`);
  assert.equal(summary.includes('-Verbose'), false, 'a disabled arg is not in the line that runs');
  assert.ok(summary.includes('runs on Windows'), 'the OS it is written for');
  assert.ok(summary.includes('How much of the plan is left.'), 'the note');
});


test('the prompt for a script shows the COMPLETE body, never a preview', () => {
  const target = { accountId: 'a1', folderId: 'f1', folderName: 'Ops' };
  const body = `${Array.from({ length: 40 }, (_, i) => `echo line ${i}`).join('\n')}\nrm -rf "$TARGET"\n`;
  const request = { name: 'cleanup', kind: 'script', fields: { script: body, scriptLanguage: 'bash' } };

  const summary = summarizeCreate(request, target, 'script', valuesOf(planCreate(request, 'script')));

  assert.match(summary, /^cleanup \(script\) in "Ops"/);
  assert.ok(summary.includes(body), `every line, the destructive last one included:\n${summary}`);
});

/**
 * Two folders with one name, found in a security pass on 2026-08-27.
 *
 * <p>Entity and folder names carry no uniqueness rule anywhere in this product — `secretRef.ts`
 * says so in its own header and REFUSES an ambiguous reference for exactly this reason, naming
 * both candidates. This picked the first match instead, silently. Two accounts each with a
 * "Servers" folder open to creation, or one account with a folder of that name at two depths,
 * and an agent's `folder: "Servers"` lands in whichever the scan reached first — which works
 * until the day it chooses the other one, and the credential for a production host is filed
 * under someone's scratch account.</p>
 */

test('two open folders sharing a name are refused, not guessed between', () => {
  const nodes = [
    folder('f1', 'Servers', { mcp: { create: true } }),
    folder('f2', 'Servers', { mcp: { create: true } }),
  ];

  const chosen = chooseTarget(creatableFolders(...vaultOf(nodes)), { ...REQUEST, folder: 'Servers' });

  assert.equal(chosen.ok, false);
  assert.ok(!chosen.ok && chosen.message.includes('More than one'), chosen.ok ? '' : chosen.message);
  assert.ok(!chosen.ok && chosen.message.includes('Servers'));
});
