import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { after, test } from 'node:test';
import { commandTrustText, isCommandTrusted, trustTextOf } from '../commandTrust';
import { RemotePlan, planLaunch, shownTrustLine, sshLinkOf, trustLineFor } from '../remoteLaunch';
import type { EntityMetadata } from '../types';
import { arrowWorld } from './arrowWorld';
import { L, folderWorld, needing, session, step } from './folderWorld';
import { memoryTrust, ownerChain, seedTrusted, startVpn, world, hostOs } from './vpnWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/**
 * What an approval covers on EVERY road that types or runs a line (security review 2026-12-06, finding 2, widened by the owner's
 * decision of the same day): the line AND the system the entry records ("Runs on"), because that system picks the shell that reads
 * the line. A synced change of the system alone asks again on the arrow, the folder run, a dependency step, a VPN launcher, the
 * agent's run over the bridge and the line over SSH. An entry with no system keeps the text it always had, so its old approval holds.
 */

const scope = cleanupScope();
after(() => scope.close());

/** The picker page's first row: its `data-approved` says whether the exact line, with its system, is approved here (D10). */
const rowOf = (w: { panels: { html: string }[] }): string => w.panels[0].html.slice(w.panels[0].html.indexOf('data-row="0"'), w.panels[0].html.indexOf('</li>', w.panels[0].html.indexOf('data-row="0"')));

const OTHER_OS = hostOs === 'linux' ? 'macos' : 'linux';

test('T9 the key of an approval is the line alone for an entry with no system, and the line plus the system for one that has it', () => {
  assert.equal(trustTextOf({ line: 'ls' }), 'ls');
  assert.equal(commandTrustText('ls', undefined), 'ls');
  assert.notEqual(trustTextOf({ line: 'ls', terminalOs: 'linux' }), 'ls');
  assert.notEqual(trustTextOf({ line: 'ls', terminalOs: 'linux' }), trustTextOf({ line: 'ls', terminalOs: 'macos' }));
  assert.equal(trustTextOf({ line: 'ssh -- h x', terminalOs: 'linux', remote: {} }), 'ssh -- h x', 'a row over SSH carries its trust line, which has the system already');
});

test('T9 ssh the trust line of a linked entry names the system the entry records, and an entry with none keeps the old text', () => {
  const ssh = { id: 's1', name: 'box', host: 'prod.example', user: 'deploy', isSshEnabled: true } as EntityMetadata;
  const base = trustLineFor(ssh, undefined, 'echo hi');
  assert.equal(base, "ssh -- deploy@prod.example 'echo hi'");
  assert.equal(trustLineFor(ssh, undefined, 'echo hi', undefined), base);
  assert.notEqual(trustLineFor(ssh, undefined, 'echo hi', 'linux'), base);
  assert.notEqual(trustLineFor(ssh, undefined, 'echo hi', 'linux'), trustLineFor(ssh, undefined, 'echo hi', 'macos'));
  const lookup = (id: string) => (id === 's1' ? ({ id, name: 'box', type: 'entity', details: ssh, parentId: null } as never) : undefined);
  const entry = { id: 't1', name: 'tail', command: 'echo hi', sshEntityId: 's1' } as EntityMetadata;
  const plan = (os: string | undefined) => planLaunch({ ...entry, ...(os === undefined ? {} : { terminalOs: os }) }, sshLinkOf(entry, lookup), { stayOpen: false }) as RemotePlan;
  assert.equal((shownTrustLine(plan(undefined), lookup) as { line: string }).line, base);
  assert.notEqual((shownTrustLine(plan('linux'), lookup) as { line: string }).line, base);
  assert.equal((shownTrustLine(plan('linux'), lookup) as { line: string }).line, trustLineFor(ssh, undefined, 'echo hi', 'linux'));
});

test('T9 folder run the line approved under another system is new again, and approving it records the system', async () => {
  const entry = session('a', { terminalOs: hostOs });
  const approvedBefore = folderWorld([entry], { trusted: [['a', commandTrustText(L('a'), hostOs)]] });
  await approvedBefore.click();
  assert.match(rowOf(approvedBefore), /data-approved="1"/, 'the same system: the approval holds');

  const changed = folderWorld([entry], { trusted: [['a', commandTrustText(L('a'), OTHER_OS)]] });
  await changed.click();
  assert.match(rowOf(changed), /data-approved="0"[\s\S]*not approved/, 'approved under another system: asked again');
  assert.equal(isCommandTrusted(changed.trust, 'a', commandTrustText(L('a'), hostOs)), true, 'approving records the system the entry records');
  assert.equal(isCommandTrusted(changed.trust, 'a', L('a')), false, 'and not the bare line');
});

test('T9 folder run an entry with no system keeps its old approval', async () => {
  const w = folderWorld([session('a')], { trusted: [['a', L('a')]] });
  await w.click();
  assert.match(rowOf(w), /data-approved="1"/);
});

test('T9 chain a dependency step approved under another system asks again, and under the same one does not', async () => {
  const dep = step('dep'); // records hostOs
  const asked = async (trusted: string): Promise<boolean> => {
    const w = folderWorld([needing('a', 'dep')], { outside: [dep], trusted: [['a', L('a')], ['dep', trusted]] });
    await w.click();
    return w.warnings.some((text) => /^Before /.test(text));
  };
  assert.equal(await asked(commandTrustText('do-dep', hostOs)), false, 'the approval of the step with its system holds');
  assert.equal(await asked('do-dep'), true, 'the bare line is not the approval of a step that records a system');
  assert.equal(await asked(commandTrustText('do-dep', OTHER_OS)), true, 'another system is another approval');
});

test('T9 launcher a VPN launcher approved under another system asks again', async () => {
  const run = async (approvedUnder: string | undefined): Promise<boolean> => {
    const w = world({});
    const trust = memoryTrust();
    const { start, vpn } = ownerChain();
    const nodes = { start: { ...start, dependsOn: [], command: 'openvpn --config {config}' }, vpn: { ...vpn, dependsOn: [], runDependencies: false } };
    const line = 'openvpn --config {config}';
    if (approvedUnder !== undefined) {
      seedTrusted(trust, [['start', commandTrustText(line, approvedUnder)]]);
    }
    const { dir } = await startVpn(scope, w, nodes, { trust });
    try {
      return w.warnings.some((text) => /Run this command/.test(text));
    } finally {
      fs.rmSync(dir, { recursive: true, force: true });
    }
  };
  assert.equal(await run(hostOs), false, 'approved under the system it records: not asked');
  assert.equal(await run(OTHER_OS), true, 'approved under another system: asked');
  assert.equal(await run(undefined), true, 'never approved: asked');
});

test('T9 arrow the arrow keys its approval by the system too', async () => {
  const entry: EntityMetadata = { id: 'e1', name: 'x', isSshEnabled: false, isTerminal: true, command: 'echo hi', terminalOs: hostOs };
  const aw = arrowWorld({}, [['e1', commandTrustText('echo hi', OTHER_OS)]]);
  await aw.run(entry);
  assert.ok(aw.warnings.some((text) => /Run this command/.test(text)), 'approved under another system: asked');
  assert.equal(isCommandTrusted(aw.trust, 'e1', commandTrustText('echo hi', hostOs)), true);
});
