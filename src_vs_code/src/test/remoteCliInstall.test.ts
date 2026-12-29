import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  confirmationFor,
  installCommand,
  interpretProbe,
} from '../remoteCliInstall';

/**
 * Installing `creds` on a remote host from the entity's own context menu.
 *
 * <p>What a remote command does is decided by exactly which characters reach the remote shell, so
 * these tests are about strings — and about the two ways this could go wrong quietly: reporting a
 * success that did not happen, and blocking forever on input nobody can supply.</p>
 */

const PROBE = (creds: string, arch = 'x86_64', os = 'Linux', get = '/usr/bin/curl'): string =>
  `creds=${creds}\narch=${arch}\nos=${os}\nget=${get}\n`;

test('the confirmation shows the exact command that will run on someone else’s machine', () => {
  const c = confirmationFor(interpretProbe(PROBE('-')), 'build box');

  assert.match(c.message, /Install .*build box/);
  assert.ok(c.detail.includes(installCommand()), 'the command itself, not a description of it');
  assert.match(c.detail, /checksum/, 'and what protects the download');
});
