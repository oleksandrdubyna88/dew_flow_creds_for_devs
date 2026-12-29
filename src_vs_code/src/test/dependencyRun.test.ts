import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityMetadata } from '../types';
import { StepRefusal, describeRunPlan, planDependencyRun, stepVerdict } from '../dependencyRun';
import { osMismatch } from '../hostShell';

/**
 * Issue #103 — which dependencies run before an entry is used, and in what order. The owner's
 * example is the first test; every other one is a graph shape an annotation could ignore and a
 * chain cannot.
 */

/** The refusal the host passes for a plain local window: the entry's OS against this machine. */
const here: StepRefusal = (name, os) => osMismatch(name, os, process.platform);


function terminal(id: string, command: string, extra: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id, name: id, isSshEnabled: false, isTerminal: true, command, ...extra };
}

function graph(...nodes: EntityMetadata[]): (id: string) => EntityMetadata | undefined {
  const byId = new Map(nodes.map((n) => [n.id, n]));
  return (id) => byId.get(id);
}

const vpn = (extra: Partial<EntityMetadata> = {}): EntityMetadata => ({
  id: 'vpn',
  name: 'ops relay stage',
  isSshEnabled: false,
  isVpn: true,
  vpnType: 'openvpn',
  ...extra,
});

test('the owner\'s chain: install, then start, before the VPN — each once, dependencies first', () => {
  const install = terminal('install', 'winget install OpenVPN');
  const start = terminal('start', 'start-openvpn-service', { dependsOn: ['install'], runDependencies: true });
  const root = vpn({ dependsOn: ['start'], runDependencies: true });

  const plan = planDependencyRun([root], graph(install, start, root), here);

  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.steps.map((s) => s.id), ['install', 'start']);
});

test('nothing runs unless the ROOT asks', () => {
  const plan = planDependencyRun([vpn({ dependsOn: ['a'] })], graph(terminal('a', 'x')), here);
  assert.deepEqual(plan, { ok: true, steps: [], missing: [] });
});

test('a dependency\'s own dependencies are followed only when it asks too', () => {
  const inner = terminal('inner', 'inner');
  const middle = terminal('middle', 'middle', { dependsOn: ['inner'] }); // runDependencies off
  const plan = planDependencyRun([vpn({ dependsOn: ['middle'], runDependencies: true })], graph(inner, middle), here);

  assert.equal(plan.ok, true);
  if (!plan.ok) return;
  assert.deepEqual(plan.steps.map((s) => s.id), ['middle']);
});

test('the pre-run sentence lists every step in order with its line', () => {
  const text = describeRunPlan('ops relay stage', [
    { id: 'i', name: 'install openvpn', line: 'winget install OpenVPN' },
    { id: 's', name: 'start openvpn', line: 'openvpn' },
  ], [], 'pwsh.exe');
  assert.match(text, /Before "ops relay stage", these run in pwsh\.exe, in order/);
  assert.match(text, /1\. install openvpn: winget install OpenVPN\n2\. start openvpn: openvpn/);
  assert.match(text, /can arrive by sync or an accepted share/, 'the same warning the single-line modal gives');
  assert.doesNotMatch(text, /no longer exist/);
});

test('a step outcome: 0 goes on, a non-zero code ASKS (an installer finding its tool), a closed terminal stops', () => {
  assert.deepEqual(stepVerdict('install', 0), { kind: 'next' });
  const nonZero = stepVerdict('install', 2316632107);
  assert.equal(nonZero.kind, 'ask');
  assert.match(nonZero.kind === 'ask' ? nonZero.question : '', /exited with code 2316632107.*already there/);
  assert.equal(stepVerdict('install', undefined).kind, 'ask');
  assert.deepEqual(stepVerdict('install', 'closed'), {
    kind: 'stop',
    reason: 'The terminal was closed while "install" was running — nothing after it ran.',
  });
});


test('the_chain_modal_writes_the_owner_each_step_and_each_line_through_the_escaper', () => {
  const steps = [{ id: 'a', name: 'a\n2. (new) evil', line: 'x\r\ny\u202e' }];
  const text = describeRunPlan('Stage\n9. fake', steps, ['gone'], 'bash');
  assert.deepEqual(text.split('\n').filter((line) => /^\d+\. /.test(line)), ['1. a\\u000a2. (new) evil: x\\u000d\\u000ay\\u202e']);
  assert.ok(text.startsWith('Before "Stage\\u000a9. fake", these run in bash'), text);
  assert.ok(text.includes('edit "Stage\\u000a9. fake" and remove the missing row'), text);
  assert.equal(steps[0].line, 'x\r\ny\u202e', 'what is typed stays the approved string');
});
