import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  KeyringProbe,
  keyringDoubts,
  keyringMayBeUnprotected,
} from '../keyringWarning';

/**
 * The listing says secrets live in the OS keychain. On a Linux box with no reachable
 * Secret Service that is false — VS Code falls back to a store that is obfuscated
 * rather than encrypted, and says nothing about it. This is the check that at least
 * tells the person.
 *
 * <p>The default probe below is a WORKING desktop: a bus, a desktop environment, and a
 * client installed. Every test names the ONE thing it takes away, so a test cannot pass
 * because the fixture was already broken in some other way.</p>
 */

const probe = (over: Partial<KeyringProbe> = {}): KeyringProbe => ({
  platform: 'linux',
  dbusAddress: 'unix:path=/run/user/1000/bus',
  desktop: 'ubuntu:GNOME',
  desktopSession: 'ubuntu',
  secretServiceClientInstalled: true,
  ...over,
});

// --- the three signals, one at a time ---------------------------------------------------

test('no D-Bus session — the case the first version of this check was written for', () => {
  assert.deepEqual(keyringDoubts(probe({ dbusAddress: undefined })), ['no-session-bus']);
  assert.deepEqual(keyringDoubts(probe({ dbusAddress: '' })), ['no-session-bus']);
});

// --- the machine that was silently wrong ------------------------------------------------

test('THE REGRESSION: a WSL distribution with systemd was told nothing, and it was the worst case', () => {
  // Measured 2026-09-17 on the reporting machine. `systemd=true` gives it a session bus, so
  // the D-Bus-only check answered "fine" — while there was no org.freedesktop.secrets on
  // that bus (not even activatable), no libsecret anywhere, no kwalletd, and an empty
  // XDG_CURRENT_DESKTOP. Chromium picks BASIC_TEXT there with certainty.
  const wsl = probe({
    dbusAddress: 'unix:path=/run/user/1000/bus',
    desktop: undefined,
    desktopSession: undefined,
    secretServiceClientInstalled: false,
  });

  assert.equal(keyringMayBeUnprotected(wsl), true, 'a false negative in a security warning');
  assert.deepEqual(
    keyringDoubts(wsl),
    ['no-secret-service-client', 'no-desktop-environment'],
    'both hold, and either alone would send the reader somewhere that does not fix it',
  );
});
