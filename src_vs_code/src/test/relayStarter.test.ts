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

test('a start hands the relay each distribution its own translated path', async () => {
  const seen = fakeRelay();
  const starter = relayStarter(seen.relay, () => 'C:\\creds.exe', (distro) => Promise.resolve(`/mnt/c/${distro}/creds.exe`));

  assert.deepEqual(await starter.start('creds', ['Ubuntu']), { ok: true });
  assert.deepEqual(seen.calls, ['start creds Ubuntu [["Ubuntu","/mnt/c/Ubuntu/creds.exe"]]']);
});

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

test('following the agent says a refusal through warn, and says nothing for a start that was overtaken', async () => {
  const refusing = {
    start: (): { ok: false; reason: string } => ({ ok: false, reason: 'no distributions' }),
    stop: (): void => undefined,
  };
  const warned: string[] = [];
  const said = new Promise<void>((resolve) => {
    relayStarter(refusing, () => '', () => Promise.resolve('')).follow('creds', [], (reason) => {
      warned.push(reason);
      resolve();
    });
  });
  await said;
  assert.deepEqual(warned, ['no distributions']);

  const held = heldTranslation();
  const overtaken = relayStarter(refusing, () => 'C:\\creds.exe', held.translate);
  const quiet: string[] = [];
  overtaken.follow('creds', ['Ubuntu'], (reason) => quiet.push(reason));
  overtaken.stop();
  held.release();
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(quiet, []);
});

test('a refusal because the relay was disposed is not warned about: the window is closing', async () => {
  const closed = {
    start: (): { ok: false; reason: string; disposed: true } => ({ ok: false, reason: 'disposed', disposed: true }),
    stop: (): void => undefined,
  };
  const warned: string[] = [];
  relayStarter(closed, () => '', () => Promise.resolve('')).follow('creds', [], (reason) => warned.push(reason));
  await new Promise((resolve) => setImmediate(resolve));
  assert.deepEqual(warned, []);
});

test('of two starts, only the later one starts the relay', async () => {
  const seen = fakeRelay();
  const held = heldTranslation();
  const starter = relayStarter(seen.relay, () => 'C:\\creds.exe', held.translate);

  const first = starter.start('creds', ['Ubuntu']);
  const second = starter.start('creds', ['Debian']);
  held.release();

  assert.equal(await first, 'superseded');
  assert.deepEqual(await second, { ok: true });
  assert.deepEqual(seen.calls, ['start creds Debian [["Debian","/mnt/c/Debian/creds.exe"]]']);
});
