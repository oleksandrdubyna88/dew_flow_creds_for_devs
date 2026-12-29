import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityMetadata } from '../types';
import { launcherConfigFileName } from '../vpnLauncher';
import { shareableDetails } from '../shareFormat';

/**
 * Issue #103 — a VPN started by a Terminal entry the person wrote. The pure half: `{config}`,
 * the file name, which rows offer Start, and the rule that the reference never leaves the vault
 * it names an entry in.
 */

const vpn = (extra: Partial<EntityMetadata> = {}): EntityMetadata => ({
  id: 'v1',
  name: 'Ops Relay Stage',
  isSshEnabled: false,
  isVpn: true,
  ...extra,
});

test('the config keeps the uploaded extension when it is a plain one, else the tool default', () => {
  assert.equal(launcherConfigFileName(vpn({ vpnType: 'ikev2', vpnConfigFileName: 'Work.PBK' })), 'ops_relay_stage.pbk');
  assert.equal(launcherConfigFileName(vpn({ vpnType: 'openvpn' })), 'ops_relay_stage.ovpn');
  assert.equal(launcherConfigFileName(vpn({ vpnType: 'l2tp', vpnConfigFileName: 'x.tar.gz;rm -rf' })), 'ops_relay_stage.conf');
});

test('a share carries neither the launcher nor the execute mark — they are the SENDER\'s', () => {
  const shared = shareableDetails(vpn({ vpnType: 'openvpn', vpnLauncherEntityId: 't1', runDependencies: true, dependsOn: ['t1'] }), false);

  assert.equal(shared?.vpnLauncherEntityId, undefined);
  assert.equal(shared?.runDependencies, undefined);
  assert.equal(shared?.dependsOn, undefined);
});
