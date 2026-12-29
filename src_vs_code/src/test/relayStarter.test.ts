import assert from 'node:assert/strict';
import { test } from 'node:test';
import { relayStarter } from '../relayStarter';

// E2.7 of PLAN_creds_cli_reachable_from_every_caller_E2.md: the relay starts only after each distribution translated
// the Windows path, so a start that a later start or a stop overtook while it waited must not start anything.

interface Seen {
  readonly calls: string[];
  readonly relay: { start: (command: string, distros: readonly string[], binaries?: ReadonlyMap<string, string>) => { ok: true }; stop: () => void };
}

function fakeRelay(): Seen {
  const calls: string[] = [];
  return {
    calls,
    relay: {
      start: (command, distros, binaries) => {
        calls.push(`start ${command} ${distros.join(',')} ${JSON.stringify([...(binaries ?? new Map())])}`);
        return { ok: true };
      },
      stop: () => {
        calls.push('stop');
      },
    },
  };
}

/** A translation that answers only when told to. */
function heldTranslation(): { translate: (distro: string) => Promise<string>; release: () => void } {
  const waiting: (() => void)[] = [];
  return {
    translate: (distro) => new Promise((resolve) => waiting.push(() => resolve(`/mnt/c/${distro}/creds.exe`))),
    release: () => waiting.splice(0).forEach((answer) => answer()),
  };
}

test('a stop that lands while a start translates wins: the start is dropped, nothing restarts', async () => {
  const seen = fakeRelay();
  const held = heldTranslation();
  const starter = relayStarter(seen.relay, () => 'C:\\creds.exe', held.translate);

  const started = starter.start('creds', ['Ubuntu']);
  starter.stop();
  held.release();

  assert.equal(await started, 'superseded');
  assert.deepEqual(seen.calls, ['stop']);
});
