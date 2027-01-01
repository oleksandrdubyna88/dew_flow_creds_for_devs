import assert from 'node:assert/strict';
import { spawn } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { TestContext, test } from 'node:test';
import type { ClaudeSession } from '../claudeTmux';
import { claudeTmuxLine } from '../claudeTmuxLine';
import { ADD_BIN, Remote, dirOf, shellPath, skipUnless, sshdEnv, sshdRun } from './remoteShellHarness';

/**
 * #593: what the composed line does on a server, run by real shells the way sshd runs it, with a fake `tmux` that only runs the command of
 * a new session and a fake `claude` that only the login profile puts on PATH. A conversation is a file as Claude Code writes one.
 */

const TMUX = '#!/bin/sh\nwhile [ "$1" != -- ]; do shift; done; shift; exec "$@"\n';
const CLAUDE = '#!/bin/sh\necho "CLAUDE [$*] in $(pwd -P)"\nexit "${FAKE_EXIT:-0}"\n';
/** A shell that stays open is one that reads its input: it says where it is. */
const SHELL_ASKS = 'echo SHELL in $(pwd -P)\n';

interface Written {
  readonly folder: string;
  readonly seconds: number;
  readonly config: string;
  /** What the person wrote in it. */
  readonly says: string;
}

interface Server {
  readonly home: string;
  /** The conversation `id` of `folder`, with its titles in the order they were written. */
  conversation(id: string, titles: readonly string[], o?: Partial<Written>): void;
  /** The line of `session` in `shell`, the person's `keys` after it, a line each. */
  run(session: Partial<ClaudeSession>, keys?: string, env?: Record<string, string>): Remote;
}

const encoded = (folder: string): string => folder.replace(/[^A-Za-z0-9]/g, '-');

/** Every home has a space in its path. */
function server(t: TestContext, shell: string, profile = ''): Server {
  const bins = dirOf(t, 'bins');
  fs.writeFileSync(path.join(bins, 'tmux'), TMUX, { mode: 0o755 });
  const home = path.join(fs.realpathSync(dirOf(t, 'homes')), 'my home');
  fs.mkdirSync(path.join(home, 'bin'), { recursive: true });
  for (const file of ['.profile', '.zprofile']) {
    fs.writeFileSync(path.join(home, file), `${ADD_BIN}${profile}`);
  }
  fs.writeFileSync(path.join(home, 'bin', 'claude'), CLAUDE, { mode: 0o755 });
  const base = sshdEnv(home, shell);
  return {
    home,
    conversation: (id, titles, o) => {
      const { folder, seconds, config, says }: Written = { folder: home, seconds: 0, config: path.join(home, '.claude'), says: '', ...o };
      const dir = path.join(config, 'projects', encoded(folder));
      fs.mkdirSync(dir, { recursive: true });
      const records = [{ type: 'user', cwd: folder, message: says }, ...titles.map((customTitle) => ({ type: 'custom-title', customTitle, sessionId: id })), { type: 'assistant', cwd: folder }];
      const file = path.join(dir, `${id}.jsonl`);
      fs.writeFileSync(file, records.map((record) => `${JSON.stringify(record)}\n`).join(''));
      fs.utimesSync(file, 1_700_000_000 + seconds, 1_700_000_000 + seconds);
    },
    run: (session, keys = '', env = {}) => sshdRun(shell, claudeTmuxLine({ name: 'api-work', ...session }), { ...base, ...env, PATH: `${bins}${path.delimiter}${base.PATH}` }, keys),
  };
}

const NEW = 'CLAUDE [--name api-work Hello]';
const RESUMES = (id: string): string => `CLAUDE [--name api-work --resume ${id}]`;
const ASKS = 'creds: no conversation api-work in this folder. n = new, r = list of Claude Code, s = shell';
const OPEN = 'creds: api-work is open in another Claude Code here. Close it there, then press Enter. s = shell';

const NOT_POSIX = process.platform === 'win32' ? 'the remote side is emulated with POSIX shells: not run on Windows' : false;

/** zsh and fish only where they are installed (CI installs none of them). */
function eachShell(title: string, body: (shell: string, t: TestContext) => void | Promise<void>): void {
  for (const name of ['bash', 'dash', 'zsh', 'fish']) {
    test(`${title} (${name})`, { skip: NOT_POSIX || skipUnless(name) }, (t) => body(shellPath(name) ?? '', t));
  }
}

/** What the tab shows after its first line, a line each, without what a login profile of the machine may print. */
function shown({ stdout }: Remote): string[] {
  const [first, ...lines] = stdout.split('\n').filter((line) => /^(CLAUDE|creds:|SHELL)/.test(line));
  return first === 'creds: looking for the conversation api-work in this folder' ? lines : ['the tab did not say that it looks', first, ...lines];
}

eachShell('the newest conversation whose last name is the entry\'s goes on, in its folder only', (shell, t) => {
  const s = server(t, shell);
  const folders = ['my app', 'my_app'].map((name) => path.join(s.home, name));
  folders.forEach((folder) => fs.mkdirSync(folder));
  const [folder, other] = folders;
  s.conversation('aa-old', ['api-work'], { folder, seconds: 1 });
  s.conversation('bb-newest', ['first', 'api-work'], { folder, seconds: 2 });
  s.conversation('cc-renamed', ['api-work', 'other'], { folder, seconds: 3 });
  s.conversation('dd-quotes-it', ['other'], { folder, seconds: 4, says: '{"type":"custom-title","customTitle":"api-work"}' });
  assert.equal(encoded(folder), encoded(other), 'both folders have one directory');
  s.conversation('ee-other-folder', ['api-work'], { folder: other, seconds: 5 });
  s.conversation('ff;echo CLAUDE was told', ['api-work'], { folder, seconds: 6 });
  s.conversation('-gg', ['api-work'], { folder, seconds: 7 });

  assert.deepEqual(shown(s.run({ folder: `${folder}/` })), [`${RESUMES('bb-newest')} in ${folder}`]);
});

eachShell('with no such conversation the tab asks, and only n starts a new one', (shell, t) => {
  const s = server(t, shell);

  assert.deepEqual(shown(s.run({}, 'x\nn\n')), [ASKS, ASKS, `${NEW} in ${s.home}`]);
  assert.deepEqual(shown(s.run({}, `s\n${SHELL_ASKS}`)), [ASKS, `SHELL in ${s.home}`]);
  assert.deepEqual(shown(s.run({}, 'r\n')), [ASKS, `${RESUMES('api-work')} in ${s.home}`]);
});

eachShell('a Claude Code that fails and a folder that is not there leave a shell, and nothing else is started', (shell, t) => {
  const s = server(t, shell);
  const left = ['creds: Claude Code ended with an error. No other conversation was started.', `SHELL in ${s.home}`];
  assert.deepEqual(shown(s.run({}, `n\n${SHELL_ASKS}`, { FAKE_EXIT: '1' })), [ASKS, `${NEW} in ${s.home}`, ...left]);
  s.conversation('aa', ['api-work']);
  assert.deepEqual(shown(s.run({}, SHELL_ASKS, { FAKE_EXIT: '1' })), [`${RESUMES('aa')} in ${s.home}`, ...left]);
  assert.deepEqual(s.run({ folder: '/not/there' }, SHELL_ASKS).stdout.split('\n').filter((line) => /^(CLAUDE|creds:|SHELL)/.test(line)), [`SHELL in ${s.home}`]);
});

eachShell('a conversation that a running Claude Code has open is not opened twice; the record of a dead one does not count', async (shell, t) => {
  const s = server(t, shell);
  s.conversation('aa', ['api-work']);
  const sessions = path.join(s.home, '.claude', 'sessions');
  fs.mkdirSync(sessions);
  const running = spawn('/bin/sh', ['-c', 'sleep 60; :', 'claude'], { stdio: 'ignore' });
  t.after(() => running.kill());
  await new Promise((resolve) => running.once('spawn', resolve));
  const record = path.join(sessions, `${running.pid}.json`);
  fs.writeFileSync(record, '{"sessionId":"aa"}');

  assert.deepEqual(shown(s.run({}, `n\nr\n\ns\n${SHELL_ASKS}`)), [OPEN, OPEN, OPEN, OPEN, `SHELL in ${s.home}`]);

  fs.renameSync(record, path.join(sessions, '999999999.json'));
  assert.deepEqual(shown(s.run({})), [`${RESUMES('aa')} in ${s.home}`]);
});

eachShell('the config folder that only the login profile knows is the one that is read', (shell, t) => {
  const config = path.join(dirOf(t, 'config'), 'my claude');
  const s = server(t, shell, `CLAUDE_CONFIG_DIR="${config}"; export CLAUDE_CONFIG_DIR\n`);
  s.conversation('in-default', ['api-work'], { seconds: 9 });
  s.conversation('in-config', ['api-work'], { config });

  assert.deepEqual(shown(s.run({})), [`${RESUMES('in-config')} in ${s.home}`]);
});

test('the line has no quote, line break or tab inside, and a name or a folder that was not checked composes nothing', () => {
  const line = claudeTmuxLine({ name: 'api-work', folder: '/srv/my app' });
  assert.match(line, /^tmux new-session -A -s api-work -- \/bin\/sh -c '[^'"\n\r\t]+'$/);
  for (const hostile of [{ name: 'a b' }, { name: '-d' }, { name: "x'; id; '" }, { name: 'x', folder: '~/app' }, { name: 'x', folder: '/a$(id)' }, { name: 'x', folder: "/a'b" }]) {
    assert.throws(() => claudeTmuxLine(hostile), /not checked/, JSON.stringify(hostile));
  }
});
