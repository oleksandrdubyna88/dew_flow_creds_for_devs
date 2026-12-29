import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { test } from 'node:test';
import { DEP_COLOR_KEYS } from '../depColors';
import { loadWithVscode } from './vscodeStub';
import { EntityMetadata } from '../types';

/**
 * The terminal of a session call (PLAN_open_terminal_attaches_a_session.md §6.2, D4, S3): ssh is the terminal's own process, so
 * the terminal is created with `shellPath` and `shellArgs` and NOTHING is typed into it. Whose terminal it is: the account, the
 * entry and the session, and only those three.
 */

type Manager = typeof import('../terminalManager');

interface FakeTerminal {
  name: string;
  shellPath?: string;
  shellArgs?: string[];
  env?: Record<string, string>;
  isTransient?: boolean;
  cwd?: string;
  color?: { id: string };
  exitStatus?: { code: number | undefined };
  shown: number;
  sent: string[];
}

interface CreateOptions {
  name: string;
  shellPath?: string;
  shellArgs?: string[];
  env?: Record<string, string>;
  isTransient?: boolean;
  cwd?: string;
  color?: { id: string };
}

interface World {
  mod: Manager;
  terminals: FakeTerminal[];
  created: FakeTerminal[];
  warnings: string[];
  /** How many times the pinned shell of a typed line was asked for. */
  pinnedAsked: number;
}

function world(): World {
  const terminals: FakeTerminal[] = [];
  const created: FakeTerminal[] = [];
  const warnings: string[] = [];
  const counts = { pinnedAsked: 0 };
  const mod = loadWithVscode<Manager>(
    '../terminalManager',
    {
      window: {
        terminals,
        createTerminal: (o: CreateOptions): FakeTerminal => {
          const t: FakeTerminal = { name: o.name, shown: 0, sent: [] };
          for (const key of ['shellPath', 'shellArgs', 'env', 'isTransient', 'cwd', 'color'] as const) {
            if (key in o) {
              Object.assign(t, { [key]: o[key] });
            }
          }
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
    },
    {
      // A session terminal is NOT a typed line, so the pinned shell of a typed line is never asked for by it.
      './pinnedTerminal': {
        composedShellPath: (): string => {
          counts.pinnedAsked += 1;
          return 'pinned-native-shell';
        },
      },
    },
  );
  return { mod, terminals, created, warnings, get pinnedAsked(): number { return counts.pinnedAsked; } };
}

const entity = (over: Partial<EntityMetadata> = {}): EntityMetadata => ({
  id: 'e1',
  name: 'prod',
  isSshEnabled: true,
  host: 'prod.example.com',
  user: 'deploy',
  ...over,
});

const WORK = { session: 'work', mode: 'create-or-attach' } as const;
const place = (over: Partial<{ title: string; accountId: string; color: (typeof DEP_COLOR_KEYS)[number] }> = {}): { title: string; accountId: string; color?: (typeof DEP_COLOR_KEYS)[number] } => ({
  title: 'Creds SSH: ops / prod [work]',
  accountId: 'a1',
  ...over,
});
const parts = (over: Record<string, unknown> = {}): Parameters<Manager['openSshSessionTerminal']>[1] => ({ request: WORK, platform: 'linux', options: {}, ...over });

// ---- the review of 2026-12-06 -----------------------------------------------------------------------------------------------

test('F2 the session terminal is transient: VS Code does not save its launch config and environment, and does not run ssh again at the next start', () => {
  const withSecret = world();
  withSecret.mod.openSshSessionTerminal(entity(), parts({ env: { CREDS_SSH_PASSWORD: 'p', SSH_ASKPASS: '/s/askpass.sh' } }), place());
  assert.equal(withSecret.created[0].isTransient, true, 'a terminal that carries the password in its environment');

  const without = world();
  without.mod.openSshSessionTerminal(entity(), parts(), place());
  assert.equal(without.created[0].isTransient, true, 'and one that carries none: a restored session would run without consent');
});

test('F4 the session terminal starts in a folder the workspace does not control: home, and / for a WSL terminal of a Windows host', () => {
  const w = world();
  // The terminal's platform is this machine's: with the default 'linux' a Windows runner is a WSL terminal of a Windows host, whose folder is /.
  // The program is an absolute path of that platform and the file lookup is a stub, so that no ssh client of the host is looked for.
  const program = process.platform === 'win32' ? 'C:\\ssh-for-the-test\\ssh.exe' : '/ssh-for-the-test/ssh';
  w.mod.openSshSessionTerminal(entity(), parts({ platform: process.platform, options: { program, exists: () => false } }), place());
  assert.equal(w.created.length, 1, 'the terminal opened: no ssh client of the host was needed');
  assert.equal(w.created[0].shellPath, program);
  assert.equal(w.created[0].cwd, os.homedir());

  assert.equal(w.mod.sessionTerminalCwd('linux', 'win32', 'C:\\Users\\me'), '/', 'the terminal is in WSL and the host is Windows: a Windows home is no folder there');
  assert.equal(w.mod.sessionTerminalCwd('win32', 'win32', 'C:\\Users\\me'), 'C:\\Users\\me');
  assert.equal(w.mod.sessionTerminalCwd('linux', 'linux', '/home/me'), '/home/me', 'a window whose host is WSL itself has its own home');
  assert.equal(w.mod.sessionTerminalCwd('darwin', 'darwin', '/Users/me'), '/Users/me');
});

test('F5 a terminal opened for another target is not reused: the entry was edited, so ssh would not go where the call says', () => {
  const w = world();
  const first = w.mod.openSshSessionTerminal(entity(), parts(), place());

  const moved = w.mod.openSshSessionTerminal(entity({ host: 'other.example.com' }), parts(), place());
  assert.equal(moved?.reused, false);
  assert.notEqual(moved?.terminal, first?.terminal);
  assert.equal(w.created.length, 2);
});

test('F5 the port and the login are part of the target', () => {
  const w = world();
  w.mod.openSshSessionTerminal(entity({ host: 'other.example.com' }), parts(), place());

  assert.equal(w.mod.openSshSessionTerminal(entity({ host: 'other.example.com', port: 2222 }), parts(), place())?.reused, false, 'the port');
  assert.equal(w.mod.openSshSessionTerminal(entity({ host: 'other.example.com', user: 'root' }), parts(), place())?.reused, false, 'the login');
});

test('F5 a plain Connect does not reuse a tab opened for another target either', () => {
  const w = world();
  const first = w.mod.openSshTerminal(entity(), {}, 'linux', '', { title: 'Creds SSH: ops / prod', accountId: 'a1' });
  const again = w.mod.openSshTerminal(entity({ host: 'other.example.com' }), {}, 'linux', '', { title: 'Creds SSH: ops / prod', accountId: 'a1' });

  assert.notEqual(again, first);
  assert.equal(w.created.length, 2);
});

// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) ------------------------------------------------------


