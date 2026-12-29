import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { EntityMetadata } from '../types';

/**
 * Opening an SSH terminal (audit A3).
 *
 * <p>Small, and the two things it decides are both visible to a person every day: whether a
 * second click opens a second terminal to the same host, and what happens when an entity has
 * no host to connect to.</p>
 */

type Manager = typeof import('../terminalManager');

interface FakeTerminal {
  name: string;
  shellPath?: string;
  /** The `color` the terminal was created with; absent when the options carried none. */
  color?: { id: string };
  exitStatus?: { code: number };
  shown: number;
  sent: string[];
}

/** What `composedShellPath` answers here — a local window pins; a WSL one keeps its default. */
const PINNED = 'pinned-native-shell';

interface World {
  mod: Manager;
  terminals: FakeTerminal[];
  created: FakeTerminal[];
  warnings: string[];
}

function world(existing: FakeTerminal[] = [], local = true): World {
  const terminals = [...existing];
  const created: FakeTerminal[] = [];
  const warnings: string[] = [];
  const mod = loadWithVscode<Manager>('../terminalManager', {
    window: {
      terminals,
      createTerminal: ({ name, shellPath: pinned, ...rest }: { name: string; shellPath?: string; color?: { id: string } }): FakeTerminal => {
        const t: FakeTerminal = { name, shellPath: pinned, shown: 0, sent: [], ...('color' in rest ? { color: rest.color } : {}) };
        Object.assign(t, {
          show: (): void => {
            t.shown += 1;
          },
          sendText: (text: string): void => {
            t.sent.push(text);
          },
        });
        created.push(t);
        terminals.push(t);
        return t;
      },
      showWarningMessage: (m: string): Promise<undefined> => {
        warnings.push(m);
        return Promise.resolve(undefined);
      },
    },
    workspace: { getConfiguration: () => ({ get: <T>(_k: string, d: T): T => d }) },
    ThemeColor: class {
      constructor(readonly id: string) {}
    },
  }, { './pinnedTerminal': { composedShellPath: (): string | undefined => (local ? PINNED : undefined) } });
  return { mod, terminals, created, warnings };
}

test('the ssh line is typed into the shell it was composed for, never the default profile (#103)', () => {
  // A local window: the line is composed for this machine, so the terminal gets its native shell —
  // a Windows ssh line in a WSL-bash default profile is the reported defect in another place.
  const local = world();
  local.mod.openSshTerminal(entity(), {}, process.platform);
  assert.equal(local.created[0].shellPath, PINNED);

  // A WSL window composes for Linux and keeps its Linux default profile.
  const wsl = world([], false);
  wsl.mod.openSshTerminal(entity(), {}, 'linux');
  assert.equal(wsl.created[0].shellPath, undefined);
});


const entity = (over: Partial<EntityMetadata> = {}): EntityMetadata => ({
  id: 'e1',
  name: 'prod',
  isSshEnabled: true,
  host: 'prod.example.com',
  user: 'deploy',
  ...over,
});

// The owner, 2026-11-10: the tab names the entry and its folder, not user@host. The title is also the lookup key, and
// two entries may share a name in one folder — so a session is found again only for the entry it was opened for.
