import * as assert from 'node:assert/strict';
import * as os from 'node:os';
import { test } from 'node:test';
import { DEP_COLOR_KEYS, depColorThemeId } from '../depColors';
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

test('a session terminal has ssh as its own process, and nothing is typed into it', () => {
  const w = world();

  const opened = w.mod.openSshSessionTerminal(entity({ sshKeyPath: '/keys/call one.key' }), parts(), place());

  assert.ok(opened !== undefined);
  assert.equal(opened.reused, false);
  assert.equal(w.created.length, 1);
  const t = w.created[0];
  assert.equal(t.name, 'Creds SSH: ops / prod [work]');
  assert.equal(t.shellPath, 'ssh');
  assert.deepEqual(t.shellArgs, ['-t', '-i', '/keys/call one.key', '--', 'deploy@prod.example.com', 'tmux new-session -A -s work']);
  assert.deepEqual(t.sent, [], 'no line is typed: there is no shell to type it into');
  assert.equal(t.shown, 1);
  assert.equal(opened.terminal, t);
  assert.equal(w.pinnedAsked, 0, 'the shell of a typed line was never asked for');
});

test('attach-only runs tmux attach-session with a name that is matched whole', () => {
  const w = world();

  w.mod.openSshSessionTerminal(entity(), parts({ request: { session: 'work', mode: 'attach-only' } }), place());

  assert.equal(w.created[0].shellArgs?.at(-1), "tmux attach-session -t '=work'");
});

test('the environment of the call goes to the terminal, and without one the terminal has none', () => {
  const withEnv = world();
  withEnv.mod.openSshSessionTerminal(entity(), parts({ env: { SSH_AUTH_SOCK: '/run/user/1000/creds.sock' } }), place());
  assert.deepEqual(withEnv.created[0].env, { SSH_AUTH_SOCK: '/run/user/1000/creds.sock' });

  const none = world();
  none.mod.openSshSessionTerminal(entity(), parts(), place());
  assert.equal('env' in none.created[0], false, 'no env property when the call has no environment');
});

test('the program word of the Windows client is the shell path, as the argv composer names it', () => {
  const w = world();

  w.mod.openSshSessionTerminal(entity(), parts({ options: { program: '/mnt/c/Windows/System32/OpenSSH/ssh.exe' } }), place());

  assert.equal(w.created[0].shellPath, '/mnt/c/Windows/System32/OpenSSH/ssh.exe');
});

test('accept-new is the first option when the call asks for it (a password entry without a pin)', () => {
  const w = world();

  w.mod.openSshSessionTerminal(entity(), parts({ options: { acceptNew: true } }), place());

  assert.deepEqual(w.created[0].shellArgs?.slice(0, 3), ['-o', 'StrictHostKeyChecking=accept-new', '-t']);
});

test('the session terminal wears the folder colour and none without one', () => {
  for (const key of DEP_COLOR_KEYS) {
    const w = world();
    w.mod.openSshSessionTerminal(entity(), parts(), place({ color: key }));
    assert.equal(w.created[0].color?.id, depColorThemeId(key), key);
  }
  const plain = world();
  plain.mod.openSshSessionTerminal(entity(), parts(), place());
  assert.equal('color' in plain.created[0], false);
});

test('a second call for the same account, entry and session shows the live terminal and makes no other', () => {
  const w = world();

  const first = w.mod.openSshSessionTerminal(entity(), parts(), place());
  const again = w.mod.openSshSessionTerminal(entity(), parts(), place());

  assert.equal(w.created.length, 1);
  assert.equal(again?.reused, true);
  assert.equal(again?.terminal, first?.terminal);
  assert.equal(w.created[0].shown, 2);
});

test('a session terminal is found by its identity and not by its tab: a move changes the tab and not the session', () => {
  const w = world();

  const first = w.mod.openSshSessionTerminal(entity(), parts(), place({ title: 'Creds SSH: old / prod [work]' }));
  const again = w.mod.openSshSessionTerminal(entity(), parts(), place({ title: 'Creds SSH: new / prod [work]' }));

  assert.equal(w.created.length, 1);
  assert.equal(again?.terminal, first?.terminal);
});

test('a session terminal whose ssh has ended is never reused', () => {
  const w = world();
  w.mod.openSshSessionTerminal(entity(), parts(), place());
  w.created[0].exitStatus = { code: 255 };

  const again = w.mod.openSshSessionTerminal(entity(), parts(), place());

  assert.equal(w.created.length, 2, 'a dead tab is replaced and not shown');
  assert.equal(again?.reused, false);
  assert.equal(w.created[0].shown, 1, 'the dead tab was not brought forward');
});

test('another session, another entry or another account never gets the first call\'s terminal', () => {
  const w = world();
  w.mod.openSshSessionTerminal(entity(), parts(), place());

  const calls: [string, EntityMetadata, ReturnType<typeof parts>, ReturnType<typeof place>][] = [
    ['another session', entity(), parts({ request: { session: 'other', mode: 'create-or-attach' } }), place()],
    ['another entry', entity({ id: 'e2' }), parts(), place()],
    ['another account', entity(), parts(), place({ accountId: 'a2' })],
  ];
  for (const [what, e, p, pl] of calls) {
    const opened = w.mod.openSshSessionTerminal(e, p, pl);
    assert.equal(opened?.reused, false, what);
  }

  assert.equal(w.created.length, 4, 'every call opened its own');
  assert.equal(w.created[0].shown, 1, 'the first terminal was not shown again');
});

test('the mode is not part of the identity: an attach-only call shows the terminal of a create-or-attach call', () => {
  const w = world();
  w.mod.openSshSessionTerminal(entity(), parts(), place());

  const again = w.mod.openSshSessionTerminal(entity(), parts({ request: { session: 'work', mode: 'attach-only' } }), place());

  assert.equal(again?.reused, true);
  assert.equal(w.created.length, 1);
});

test('a plain Connect and a session call never find each other\'s terminal', () => {
  const w = world();
  const plain = w.mod.openSshTerminal(entity(), {}, 'linux', '', { title: 'Creds SSH: ops / prod', accountId: 'a1' });
  const session = w.mod.openSshSessionTerminal(entity(), parts(), place());
  assert.equal(w.created.length, 2, 'the session call did not take the plain terminal');
  assert.notEqual(session?.terminal, plain);

  const plainAgain = w.mod.openSshTerminal(entity(), {}, 'linux', '', { title: 'Creds SSH: ops / prod', accountId: 'a1' });
  assert.equal(w.created.length, 2, 'the plain Connect still finds its own');
  assert.equal(plainAgain, plain, 'and not the session terminal');
  const sessionAgain = w.mod.openSshSessionTerminal(entity(), parts(), place());
  assert.equal(sessionAgain?.terminal, session?.terminal);
});

test('an entry with no host says so, and a session call opens nothing', () => {
  const w = world();

  const opened = w.mod.openSshSessionTerminal(entity({ host: undefined }), parts(), place());

  assert.equal(opened, undefined);
  assert.equal(w.created.length, 0);
  assert.equal(w.warnings.length, 1);
  assert.match(w.warnings[0], /no host configured/);
});

test('a program that is not a full path opens nothing on Windows, and the sentence says why', () => {
  const w = world();

  const opened = w.mod.openSshSessionTerminal(entity(), parts({ platform: 'win32', options: { program: '.\\ssh.exe' } }), place());

  assert.equal(opened, undefined);
  assert.equal(w.created.length, 0);
  assert.match(w.warnings[0], /not a full path/);
});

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

test('F5 and the tab of the new target is made for the new target', () => {
  const w = world();
  w.mod.openSshSessionTerminal(entity(), parts(), place());

  w.mod.openSshSessionTerminal(entity({ host: 'other.example.com' }), parts(), place());

  assert.deepEqual(w.created[1].shellArgs?.slice(-2), ['deploy@other.example.com', 'tmux new-session -A -s work']);
});

test('F5 and the terminal of the new target is found again', () => {
  const w = world();
  const moved = w.mod.openSshSessionTerminal(entity({ host: 'other.example.com' }), parts(), place());

  const again = w.mod.openSshSessionTerminal(entity({ host: 'other.example.com' }), parts(), place());

  assert.equal(again?.reused, true);
  assert.equal(again?.terminal, moved?.terminal);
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

test('F5 two targets that print as the same text are two targets: an IPv6 host with a port is not the next host with the default port', () => {
  const w = world();
  const withPort = entity({ host: '2001:db8::1', port: 2222 });
  const withoutPort = entity({ host: '2001:db8::1:2222' });
  assert.equal(w.mod.describeSshTarget(withPort), w.mod.describeSshTarget(withoutPort), 'the fixture: both are accepted, and they print as one text');
  assert.notEqual(w.mod.describeSshTarget(withPort), undefined);
  const first = w.mod.openSshSessionTerminal(withPort, parts(), place());

  const edited = w.mod.openSshSessionTerminal(withoutPort, parts(), place());
  const again = w.mod.openSshSessionTerminal(withoutPort, parts(), place());

  assert.ok(first !== undefined && edited !== undefined && again !== undefined);
  assert.equal(edited.reused, false, 'the tab is still connected to the old address and port');
  assert.notEqual(edited.terminal, first.terminal);
  assert.equal(w.created.length, 2);
  assert.equal(again.reused, true, 'and the new target is found again');
});

test('F5 and a plain Connect tells the same two targets apart', () => {
  const w = world();
  const at = { title: 'Creds SSH: ops / prod', accountId: 'a1' };
  const first = w.mod.openSshTerminal(entity({ host: '2001:db8::1', port: 2222 }), {}, 'linux', '', at);

  const again = w.mod.openSshTerminal(entity({ host: '2001:db8::1:2222' }), {}, 'linux', '', at);

  assert.notEqual(again, first);
  assert.equal(w.created.length, 2);
});

// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) ------------------------------------------------------

const START_ID = '123e4567-e89b-12d3-a456-426614174000';

/** The words of a new session: `line` run by the login shell (PLAN_session_start_login_shell.md D1). */
const throughLogin = (line: string): string => `-- /bin/sh -c 's=\${SHELL:-sh}; case $s in *csh) s=sh;; esac; exec $s -l -c '\\''${line}'\\'''`;

test('a start request becomes the last word of the argv: new-session -A, the folder in single quotes, then claude and its id', () => {
  const w = world();

  w.mod.openSshSessionTerminal(entity(), parts({ request: { ...WORK, start: { program: 'claude', resume: START_ID, folder: '/srv/my app' } } }), place());

  assert.equal(w.created[0].shellArgs?.at(-1), `tmux new-session -A -s work -c '/srv/my app' ${throughLogin(`exec claude --resume ${START_ID}`)}`);
  assert.deepEqual(w.created[0].sent, [], 'still nothing typed');
});

test('a start request that was built by hand with attach-only opens no terminal and throws', () => {
  const w = world();

  assert.throws(() => w.mod.openSshSessionTerminal(entity(), parts({ request: { session: 'work', mode: 'attach-only', start: { program: 'claude' } } }), place()), /checked/);
  assert.equal(w.created.length, 0);
});

test('a live tab for the same session is shown whatever start the second call has: nothing new is started', () => {
  const w = world();
  w.mod.openSshSessionTerminal(entity(), parts({ request: { ...WORK, start: { program: 'claude' } } }), place());

  const again = w.mod.openSshSessionTerminal(entity(), parts({ request: { ...WORK, start: { program: 'claude', folder: '/srv/other' } } }), place());

  assert.equal(again?.reused, true);
  assert.equal(w.created.length, 1);
  assert.equal(w.created[0].shellArgs?.at(-1), `tmux new-session -A -s work ${throughLogin('exec claude')}`, 'the tab keeps the command it was opened with');
});
