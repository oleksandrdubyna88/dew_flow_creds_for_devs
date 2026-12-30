import { translateWindowsPath } from './wslProcess';
import { windowsBinariesFor } from './wslRelay';
import { RelayStartRefusal, WslRelayManager } from './wslRelayManager';

/** What a start answered: started, refused, or dropped because a later start or stop came while it translated. */
export type RelayStart = { ok: true } | RelayStartRefusal | 'superseded';

export interface RelayStarter {
  start(command: string, distros: readonly string[]): Promise<RelayStart>;
  /** Start for the agent follower, which waits for nothing: a refusal is said through `warn`, an overtaken start is not. */
  follow(command: string, distros: readonly string[], warn: (reason: string) => void): void;
  stop(): void;
}

/**
 * Restart a running relay when the Windows program it was started with has moved — by this window or another one (#159): a
 * relay keeps the path it was given, and the old file is removed. A program that is gone altogether restarts nothing.
 */
export function followMovedBinary(current: () => string, running: () => boolean, restart: () => void, every = 5_000): { dispose(): void } {
  let last = current();
  const look = (): void => {
    // No relay, no look at the disk.
    const now = running() ? current() : '';
    if (now !== '' && now !== last) {
      last = now;
      restart();
    }
  };
  const timer = setInterval(look, every);
  timer.unref?.();
  return { dispose: () => clearInterval(timer) };
}

/** A refusal a person should hear about: not an overtaken start, and not one refused because the window is closing. */
function worthSaying(started: RelayStart): started is RelayStartRefusal {
  return started !== 'superseded' && !started.ok && started.disposed !== true;
}

/**
 * The one road that starts and stops the WSL agent relay (F5, O4 — E2.7 of
 * `PLAN_creds_cli_reachable_from_every_caller_E2.md`): each distribution's path to `creds.exe` is asked of that
 * distribution before the relay starts.
 *
 * <p>The asking takes a `wsl.exe` per distribution, so a later start or a stop can land meanwhile. Every call takes a
 * new generation; a start whose generation is no longer the latest is dropped, instead of restarting what that later
 * call stopped.</p>
 */
export function relayStarter(
  relay: Pick<WslRelayManager, 'start' | 'stop'>,
  windowsBinary: () => string,
  translate: (distro: string, windowsPath: string) => Promise<string> = (distro, windowsPath) => translateWindowsPath(distro, windowsPath),
): RelayStarter {
  let generation = 0;
  const start = async (command: string, distros: readonly string[]): Promise<RelayStart> => {
    generation += 1;
    const mine = generation;
    const binaries = await windowsBinariesFor(distros, windowsBinary(), translate);
    return mine === generation ? relay.start(command, distros, binaries) : 'superseded';
  };
  return {
    start,
    follow(command, distros, warn) {
      void start(command, distros).then((started) => {
        if (worthSaying(started)) {
          warn(started.reason);
        }
      });
    },
    stop() {
      generation += 1;
      relay.stop();
    },
  };
}
