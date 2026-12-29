import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { chainTerminalTitle } from '../terminalTitles';
import { RunVpn, memoryTrust, ownerChain, quotedPath, rootTitle, startVpn, storageOf, terminalNamed, world } from './vpnWorld';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { recordingLog } from './liveColourStorage';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * Issue #103 end to end under the `vscode` stub: the owner's own chain. A VPN whose launcher is a
 * Terminal entry "start openvpn", which depends on "install openvpn" — execute ticked on both.
 * Starting the VPN must run the installer, WAIT for it, and only then type the launcher's line
 * with `{config}` filled in; a failed install must stop everything after it.
 *
 * <p>The world — the stubbed terminals, shell integration and modals — is `vpnWorld.ts`.</p>
 */

test('the owner\'s chain: the installer runs and is AWAITED, then the launcher is typed with {config} filled in', async () => {
  const w = world({});
  const { started } = await startVpn(scope, w, ownerChain());
  assert.equal(started, true, w.warnings.join('\n'));
  const chain = terminalNamed(w, chainTerminalTitle('ops relay stage'));
  assert.deepEqual(chain.executed, ['install-openvpn'], 'the installer ran; the launcher did NOT run twice');
  const launcher = terminalNamed(w, rootTitle('start openvpn'));
  assert.equal(launcher.sent.length, 1);
  assert.match(launcher.sent[0], /^openvpn --config '.*ops_relay_stage\.ovpn'$/);
  assert.equal(fs.readFileSync(quotedPath(launcher.sent[0]), 'utf8'), 'client\nremote vpn.example 1194\n', 'the config the line names was written');
  // Both lines were confirmed once — the chain in one modal, the launcher's template in its own.
  assert.ok(w.warnings.some((t) => /Before "ops relay stage", these run in .*, in order/.test(t)), w.warnings.join('\n'));
});

test('a failed installer ASKS, and Stop stops — the launcher is never typed, and the caller hears FALSE', async () => {
  const w = world({ 'install-openvpn': 1 }, { notification: 'Stop' });
  const { started } = await startVpn(scope, w, ownerChain());
  assert.equal(started, false);
  assert.equal(w.terminals.find((t) => t.name === rootTitle('start openvpn')), undefined);
  assert.ok(w.infos.some((t) => /"install openvpn" exited with code 1/.test(t)), w.infos.join('\n'));
});

test('the chain modal dismissed: nothing runs and the caller hears FALSE', async () => {
  const w = world({}, { modal: 'dismiss' });
  const { started } = await startVpn(scope, w, ownerChain());
  assert.equal(started, false);
  assert.equal(w.terminals.length, 0, 'no terminal was opened for a chain the person declined');
});

test('a launcher in the Trash is not run — the built-in launcher is used, with a warning', async () => {
  const nodes = ownerChain();
  const w = world({});
  const trash = { id: 'trash', name: 'Trash', type: 'folder', parentId: null, isTrash: true };
  const plain = storageOf(nodes);
  const storage = {
    ...plain,
    getNode: (account: string, id: string) => {
      if (id === 'trash') {
        return trash;
      }
      return id === 'start' ? { id, type: 'entity', parentId: 'trash', details: nodes.start } : plain.getNode(account, id);
    },
  };
  const dir = ownedDir(scope, 'chain');
  const { runVpn } = loadWithVscode<{ runVpn: RunVpn }>('../vpnRun', w.vscode, {
    './vpnExec': { resolveVpnLauncher: () => ({ kind: 'cli', exe: 'openvpn' }) },
  });
  const target = { kind: 'node', accountId: 'a1', node: { id: 'vpn', name: nodes.vpn.name, details: nodes.vpn } };
  await runVpn(target, 'start', storage, dir, { noteUserActivity: () => undefined }, memoryTrust(), recordingLog().log, () => undefined);
  assert.ok(w.warnings.some((t) => /The launcher of "ops relay stage" no longer exists/.test(t)), w.warnings.join('\n'));
  // The trashed launcher's own title would name the Trash folder, so the check looks for the entry half under any folder.
  assert.deepEqual(w.terminals.filter((t) => t.name.endsWith('start openvpn')).map((t) => t.name), [], 'the trashed launcher never ran');
});

test('a launcher without {config} writes no file and types its line as it is', async () => {
  const nodes = ownerChain();
  nodes.start = { ...nodes.start, command: 'rasdial "Work VPN"', runDependencies: undefined };
  nodes.vpn = { ...nodes.vpn, runDependencies: undefined };
  const w = world({});
  const { started, dir } = await startVpn(scope, w, nodes);
  assert.equal(started, true);
  assert.deepEqual(terminalNamed(w, rootTitle('start openvpn')).sent, ['rasdial "Work VPN"']);
  assert.equal(fs.existsSync(path.join(dir, 'keys')), false, 'no config was materialized');
});
