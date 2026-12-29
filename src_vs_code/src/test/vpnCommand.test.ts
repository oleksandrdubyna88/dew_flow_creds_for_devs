import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  vpnTunnelName,
} from '../vpnCommand';

/**
 * Composing the line that brings a tunnel up. Pure and `vscode`-free, because the
 * interesting part is per-type and per-platform and every branch of it should be
 * assertable without a running editor.
 */

test('a WireGuard tunnel name obeys the kernel interface limit', () => {
  // IFNAMSIZ is 16 including the NUL, so 15 usable — and wg-quick takes the interface
  // name from the file name, which is why this is a naming rule and not cosmetics.
  assert.equal(vpnTunnelName('Work VPN — Frankfurt (prod)').length <= 15, true);
  assert.match(vpnTunnelName('Work VPN — Frankfurt (prod)'), /^[a-zA-Z0-9_=+.-]{1,15}$/);
});
