import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SESSION_BAD_MODE_SENTENCE,
  SESSION_BAD_NAME_SENTENCE,
  SESSION_MODE_NEEDS_SESSION_SENTENCE,
  SESSION_MODES,
  SESSION_START_ATTACH_ONLY_SENTENCE,
  SESSION_START_BAD_FOLDER_SENTENCE,
  SESSION_START_BAD_PROGRAM_SENTENCE,
  SESSION_START_BAD_RESUME_SENTENCE,
  SESSION_START_BAD_SHAPE_SENTENCE,
  SESSION_START_NEEDS_SESSION_SENTENCE,
  parseSessionRequest,
  sessionRemoteCommand,
} from '../sshSessionCommand';

// PLAN_open_terminal_attaches_a_session.md §6.1. The name and the mode come from an agent's call and the remote command is
// fixed text plus the checked name (D3): this table is what keeps anything else out of the command a host runs.

const NAME_SENTENCE = 'session must be 1 to 64 characters: letters, digits, "_" and "-", and it must not start with "-".';
const MODE_SENTENCE = 'sessionMode must be "create-or-attach" or "attach-only".';
const NEEDS_SENTENCE = 'sessionMode needs session.';

test('the three refusal sentences are the ones of the plan, word for word', () => {
  assert.equal(SESSION_BAD_NAME_SENTENCE, NAME_SENTENCE);
  assert.equal(SESSION_BAD_MODE_SENTENCE, MODE_SENTENCE);
  assert.equal(SESSION_MODE_NEEDS_SESSION_SENTENCE, NEEDS_SENTENCE);
  assert.deepEqual([...SESSION_MODES], ['create-or-attach', 'attach-only']);
});

test('a call with neither field asks for no session', () => {
  assert.deepEqual(parseSessionRequest(undefined, undefined), { ok: true, request: undefined });
});

test('a good name gives create-or-attach by default and the remote command of that mode', () => {
  const parsed = parseSessionRequest('work', undefined);

  assert.deepEqual(parsed, { ok: true, request: { session: 'work', mode: 'create-or-attach' } });
  assert.equal(sessionRemoteCommand({ session: 'work', mode: 'create-or-attach' }), 'tmux new-session -A -s work');
});

test('attach-only gives tmux attach-session with a = so that tmux matches the whole name, and the = stands in single quotes for zsh', () => {
  const parsed = parseSessionRequest('work', 'attach-only');

  assert.deepEqual(parsed, { ok: true, request: { session: 'work', mode: 'attach-only' } });
  assert.equal(sessionRemoteCommand({ session: 'work', mode: 'attach-only' }), "tmux attach-session -t '=work'");
  assert.equal(parseSessionRequest('work', 'create-or-attach').ok, true, 'the default mode may be named');
});

test('names that the alphabet allows are accepted, at both ends of the length', () => {
  for (const name of ['a', 'A', '0', '_', 'work', 'my_session-1', '1-2', '_-', 'Z'.repeat(64), `a${'-'.repeat(63)}`]) {
    assert.deepEqual(parseSessionRequest(name, undefined), { ok: true, request: { session: name, mode: 'create-or-attach' } }, name);
  }
});

test('every name outside the alphabet or the length is refused with the sentence of the plan', () => {
  const refused: readonly (readonly [string, string])[] = [
    ['a space', 'my work'],
    ['a leading space', ' work'],
    ['a trailing space', 'work '],
    ['a double quote', 'a"b'],
    ['a single quote', "a'b"],
    ['a semicolon', 'a;b'],
    ['a dollar', 'a$b'],
    ['a command substitution', '$(id)'],
    ['a backtick', 'a`b'],
    ['a dot', 'a.b'],
    ['a colon', 'a:b'],
    ['an equals sign', '=work'],
    ['a slash', 'a/b'],
    ['a backslash', 'a\\b'],
    ['a pipe', 'a|b'],
    ['an ampersand', 'a&b'],
    ['a leading dash', '-work'],
    ['only a dash', '-'],
    ['a leading dash that ssh or tmux would read as an option', '-t'],
    ['65 characters', 'a'.repeat(65)],
    ['an empty text', ''],
    ['a line break', 'a\nb'],
    ['a trailing line break', 'work\n'],
    ['a carriage return', 'a\rb'],
    ['a tab', 'a\tb'],
    ['a NUL', 'a\0b'],
    ['a letter with an accent', 'café'],
    ['a letter of another script', 'работа'],
    ['a full-width letter', 'ａ'],
  ];
  for (const [what, name] of refused) {
    assert.deepEqual(parseSessionRequest(name, undefined), { ok: false, error: NAME_SENTENCE }, what);
  }
});

test('a session that is not text is refused with the same sentence', () => {
  const notText: readonly unknown[] = [null, 0, 12, true, false, {}, [], ['work'], { toString: () => 'work' }, Symbol('work')];
  for (const value of notText) {
    assert.deepEqual(parseSessionRequest(value, undefined), { ok: false, error: NAME_SENTENCE }, String(typeof value));
  }
});

test('an unknown mode is refused, with or without a session', () => {
  for (const mode of ['attach', 'Attach-Only', 'attach-only ', 'create', '', 'create-or-attach\n', 5, null, true, {}, ['attach-only']]) {
    assert.deepEqual(parseSessionRequest('work', mode), { ok: false, error: MODE_SENTENCE }, JSON.stringify(mode));
  }
  assert.deepEqual(parseSessionRequest(undefined, 'bogus'), { ok: false, error: MODE_SENTENCE });
});

test('a mode without a session is refused', () => {
  assert.deepEqual(parseSessionRequest(undefined, 'attach-only'), { ok: false, error: NEEDS_SENTENCE });
  assert.deepEqual(parseSessionRequest(undefined, 'create-or-attach'), { ok: false, error: NEEDS_SENTENCE });
});

test('when the name and the mode are both wrong, the name is said first', () => {
  assert.deepEqual(parseSessionRequest('a b', 'bogus'), { ok: false, error: NAME_SENTENCE });
});

test('the remote command for any accepted name holds nothing but fixed text and that name', () => {
  for (const name of ['a', 'work', '_x-1', 'Z'.repeat(64)]) {
    assert.equal(sessionRemoteCommand({ session: name, mode: 'create-or-attach' }), `tmux new-session -A -s ${name}`);
    assert.equal(sessionRemoteCommand({ session: name, mode: 'attach-only' }), `tmux attach-session -t '=${name}'`);
    assert.match(sessionRemoteCommand({ session: name, mode: 'attach-only' }), /^[A-Za-z0-9_ ='-]+$/);
  }
});

test('F3 a word that starts with = is quoted: zsh would expand =work to the path of a program', () => {
  const command = sessionRemoteCommand({ session: 'work', mode: 'attach-only' });

  assert.ok(command.endsWith("-t '=work'"), command);
  assert.ok(!/(^|\s)=/.test(command), 'no word of the command starts with an unquoted =');
});

test('F6 a request that was built by hand never becomes a remote command: the name and the mode are checked again', () => {
  const bad = ['', 'a b', "a'b", '-a', 'a;b', 'a\n', 'a'.repeat(65), 'x$(id)', '\u00e9'];
  for (const session of bad) {
    assert.throws(() => sessionRemoteCommand({ session, mode: 'create-or-attach' }), /checked session name/, JSON.stringify(session));
    assert.throws(() => sessionRemoteCommand({ session, mode: 'attach-only' }), /checked session name/, JSON.stringify(session));
  }
  assert.throws(() => sessionRemoteCommand({ session: 'work', mode: 'detach' as unknown as 'attach-only' }), /checked session name/);
  assert.throws(() => sessionRemoteCommand({ session: 7 as unknown as string, mode: 'attach-only' }), /checked session name/);
  assert.equal(sessionRemoteCommand({ session: 'a'.repeat(64), mode: 'create-or-attach' }), `tmux new-session -A -s ${'a'.repeat(64)}`, 'a good name still passes');
});

// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) -----------------------------------------------------

const START_NEEDS = 'start needs session.';
const START_ATTACH_ONLY = 'start cannot be used with sessionMode "attach-only": a reconnect never starts anything.';
const START_SHAPE = 'start must be an object with the fields program, resume, folder, name, sessionId and resumeIfSaved only.';
const START_PROGRAM = 'start.program must be "claude".';
const START_RESUME = 'start.resume must be a session id: 8-4-4-4-12 hexadecimal digits.';
const START_FOLDER = 'start.folder must be an absolute path on the host: it starts with "/", has 1 to 1024 characters, and uses only letters, digits, spaces and these characters: / . _ - + @';
const ID = '123e4567-e89b-12d3-a456-426614174000';

test('the six refusal sentences of start are the ones of the plan, word for word', () => {
  assert.equal(SESSION_START_NEEDS_SESSION_SENTENCE, START_NEEDS);
  assert.equal(SESSION_START_ATTACH_ONLY_SENTENCE, START_ATTACH_ONLY);
  assert.equal(SESSION_START_BAD_SHAPE_SENTENCE, START_SHAPE);
  assert.equal(SESSION_START_BAD_PROGRAM_SENTENCE, START_PROGRAM);
  assert.equal(SESSION_START_BAD_RESUME_SENTENCE, START_RESUME);
  assert.equal(SESSION_START_BAD_FOLDER_SENTENCE, START_FOLDER);
});

test('start with only the program is accepted with a session, and the request carries it', () => {
  assert.deepEqual(parseSessionRequest('work', undefined, { program: 'claude' }), {
    ok: true,
    request: { session: 'work', mode: 'create-or-attach', start: { program: 'claude' } },
  });
  assert.deepEqual(parseSessionRequest('work', 'create-or-attach', { program: 'claude', resume: ID, folder: '/srv/my app' }), {
    ok: true,
    request: { session: 'work', mode: 'create-or-attach', start: { program: 'claude', resume: ID, folder: '/srv/my app' } },
  });
  assert.deepEqual(parseSessionRequest('work', undefined, undefined), { ok: true, request: { session: 'work', mode: 'create-or-attach' } }, 'no start, no key');
});

test('start.program is an allow-list of one: every other value is refused and the sentence names the legal one', () => {
  for (const program of ['Claude', 'claude ', 'claude\n', 'codex', 'bash', 'sh', '', 'claude --dangerously-skip-permissions', 'claude;id', null, 1, true, ['claude'], { program: 'claude' }]) {
    assert.deepEqual(parseSessionRequest('work', undefined, { program }), { ok: false, error: START_PROGRAM }, JSON.stringify(program));
  }
  assert.deepEqual(parseSessionRequest('work', undefined, {}), { ok: false, error: START_PROGRAM }, 'a start with no program names nothing to start');
});

test('start.resume is one canonical id: upper case is made lower case, everything else is refused', () => {
  assert.deepEqual(parseSessionRequest('work', undefined, { program: 'claude', resume: ID.toUpperCase() }), {
    ok: true,
    request: { session: 'work', mode: 'create-or-attach', start: { program: 'claude', resume: ID } },
  });
  const bad = [
    '', ID.slice(1), `${ID}0`, `${ID}\n`, ` ${ID}`, ID.replace(/-/g, ''), ID.replace('e', 'g'), `-${ID.slice(1)}`, `${ID} --x`, `${ID};id`, '$(id)',
    '123e4567-e89b-12d3-a456-42661417400\u0660', 'ｅ23e4567-e89b-12d3-a456-426614174000', null, 7, true, {}, [ID],
  ];
  for (const resume of bad) {
    assert.deepEqual(parseSessionRequest('work', undefined, { program: 'claude', resume }), { ok: false, error: START_RESUME }, JSON.stringify(resume));
  }
});

test('start.folder: an absolute path of the small alphabet is accepted, at both ends of the length', () => {
  for (const folder of ['/', '/home/me', '/srv/my app', '/opt/a-b_c.d+e@f', '/a/../b', `/${'a'.repeat(1023)}`, '/ x']) {
    assert.deepEqual(parseSessionRequest('work', undefined, { program: 'claude', folder }), {
      ok: true,
      request: { session: 'work', mode: 'create-or-attach', start: { program: 'claude', folder } },
    }, folder.slice(0, 40));
  }
});

test('start.folder: the payloads of the review are refused with the sentence of the plan', () => {
  const refused: readonly (readonly [string, unknown])[] = [
    ['an option', '-x'],
    ['a tmux format', 'a#{pane_id}'],
    ['a tmux format after a slash', '/tmp/a#{pane_id}'],
    ['a hash', '/tmp/a#b'],
    ['a single quote', "/tmp/a'b"],
    ['a command substitution', '/tmp/$(id)'],
    ['a dollar', '/tmp/$HOME'],
    ['a backtick', '/tmp/`id`'],
    ['a double quote', '/tmp/a"b'],
    ['a backslash', '/tmp/a\\b'],
    ['a semicolon', '/tmp/a;id'],
    ['an ampersand', '/tmp/a&b'],
    ['a pipe', '/tmp/a|b'],
    ['a redirect', '/tmp/a>b'],
    ['a glob', '/tmp/*'],
    ['a newline', '/tmp/a\nb'],
    ['a trailing newline', '/tmp/a\n'],
    ['a carriage return', '/tmp/a\rb'],
    ['a tab', '/tmp/a\tb'],
    ['a NUL', '/tmp/a\0b'],
    ['a control character', '/tmp/a\u001bb'],
    ['a relative path', 'tmp/a'],
    ['a dot path', './a'],
    ['a home path', '~/a'],
    ['a leading dash after nothing', '-'],
    ['an empty text', ''],
    ['a Windows path', 'C:\\Users\\me'],
    ['a letter with an accent', '/tmp/caf\u00e9'],
    ['a letter of another script', '/tmp/работа'],
    ['1025 characters', `/${'a'.repeat(1024)}`],
    ['not text', 7],
    ['null', null],
    ['an object', {}],
    ['a list', ['/tmp']],
  ];
  for (const [what, folder] of refused) {
    assert.deepEqual(parseSessionRequest('work', undefined, { program: 'claude', folder }), { ok: false, error: START_FOLDER }, what);
  }
});

test('start is an object with the known fields and no other', () => {
  const notObjects: readonly unknown[] = [null, 'claude', 7, true, [], [{ program: 'claude' }]];
  for (const start of notObjects) {
    assert.deepEqual(parseSessionRequest('work', undefined, start), { ok: false, error: START_SHAPE }, JSON.stringify(start));
  }
  for (const extra of ['args', 'env', 'command', 'cwd', 'Program', '__proto__', 'constructor', '']) {
    const start = JSON.parse(`{"program":"claude",${JSON.stringify(extra)}:"x"}`) as unknown;
    assert.deepEqual(parseSessionRequest('work', undefined, start), { ok: false, error: START_SHAPE }, extra);
  }
});

test('start needs a session, and is refused with attach-only: a reconnect never starts anything', () => {
  assert.deepEqual(parseSessionRequest(undefined, undefined, { program: 'claude' }), { ok: false, error: START_NEEDS });
  assert.deepEqual(parseSessionRequest('work', 'attach-only', { program: 'claude' }), { ok: false, error: START_ATTACH_ONLY });
  assert.deepEqual(parseSessionRequest('work', 'attach-only', {}), { ok: false, error: START_ATTACH_ONLY }, 'the mode is judged before the shape');
  assert.deepEqual(parseSessionRequest(undefined, 'attach-only', { program: 'claude' }), { ok: false, error: NEEDS_SENTENCE }, 'a mode alone is still said first');
});

test('the older refusals are still said first: the name, then the mode, then start', () => {
  assert.deepEqual(parseSessionRequest('a b', 'bogus', { program: 'x' }), { ok: false, error: NAME_SENTENCE });
  assert.deepEqual(parseSessionRequest('work', 'bogus', { program: 'x' }), { ok: false, error: MODE_SENTENCE });
  assert.deepEqual(parseSessionRequest('work', undefined, { program: 'x', resume: 'x', folder: 'x' }), { ok: false, error: START_PROGRAM }, 'then the program, the id, the folder');
  assert.deepEqual(parseSessionRequest('work', undefined, { program: 'claude', resume: 'x', folder: 'x' }), { ok: false, error: START_RESUME });
});

/** `-- /bin/sh -c '…'`: what runs `line` through the account's login shell (PLAN_session_start_login_shell.md D1). No quote of its own in `line`. */
const throughLogin = (line: string): string => `-- /bin/sh -c 's=${'$'}{SHELL:-sh}; case $s in *csh) s=sh;; esac; exec $s -l -c '\\''${line}'\\'''`;

test('the remote command with start runs claude through the login shell, so that ~/.profile sets PATH', () => {
  const base = { session: 'work', mode: 'create-or-attach' } as const;
  const command = (start: Record<string, unknown>): string => sessionRemoteCommand({ ...base, start: { program: 'claude', ...start } });

  assert.equal(command({}), `tmux new-session -A -s work ${throughLogin('exec claude')}`);
  assert.equal(command({ resume: ID }), `tmux new-session -A -s work ${throughLogin(`exec claude --resume ${ID}`)}`);
  assert.equal(command({ folder: '/srv/my app' }), `tmux new-session -A -s work -c '/srv/my app' ${throughLogin('exec claude')}`);
  assert.equal(command({ sessionId: ID, name: 'work-1', folder: '/srv/x' }), `tmux new-session -A -s work -c '/srv/x' ${throughLogin(`exec claude --session-id ${ID} --name work-1`)}`);
  assert.equal(command({ resume: ID, name: 'n' }), `tmux new-session -A -s work ${throughLogin(`exec claude --resume ${ID} --name n`)}`);
  assert.equal(command({ name: 'n' }), `tmux new-session -A -s work ${throughLogin('exec claude --name n')}`);
  assert.equal(
    command({ sessionId: ID, resumeIfSaved: true, name: 'n' }),
    `tmux new-session -A -s work ${throughLogin(`claude --resume ${ID} --name n || exec claude --session-id ${ID} --name n`)}`,
  );
  assert.equal(sessionRemoteCommand(base), 'tmux new-session -A -s work', 'a call without start is the command it always was');
});

test('the whole command, written out once, byte for byte', () => {
  const command = sessionRemoteCommand({ session: 'work', mode: 'create-or-attach', start: { program: 'claude', sessionId: ID, name: 'work', folder: '/srv/app' } });

  assert.equal(command, "tmux new-session -A -s work -c '/srv/app' -- /bin/sh -c 's=${SHELL:-sh}; case $s in *csh) s=sh;; esac; exec $s -l -c '\\''exec claude --session-id 123e4567-e89b-12d3-a456-426614174000 --name work'\\'''");
});

// ---- name, sessionId, resumeIfSaved (PLAN_session_start_login_shell.md D3) ----------------------------------------------------------------

const START_NAME = 'start.name must be 1 to 64 characters: letters, digits, "_" and "-", and it must not start with "-".';
const START_SESSION_ID = 'start.sessionId must be a session id: 8-4-4-4-12 hexadecimal digits.';
const START_IF_SAVED = 'start.resumeIfSaved must be true or false.';
const START_IF_SAVED_NEEDS = 'start.resumeIfSaved needs start.sessionId.';
const START_BOTH = 'start takes resume or sessionId, not both.';

const refusalOf = (start: Record<string, unknown>): string => {
  const parsed = parseSessionRequest('work', undefined, { program: 'claude', ...start });
  return parsed.ok ? '' : parsed.error;
};
const startFrom = (start: Record<string, unknown>): unknown => {
  const parsed = parseSessionRequest('work', undefined, { program: 'claude', ...start });
  return parsed.ok ? parsed.request?.start : parsed.error;
};

test('start.name has the alphabet and the length of a session name', () => {
  for (const name of ['a', 'work-1', '_x', 'Z'.repeat(64)]) {
    assert.deepEqual(startFrom({ name }), { program: 'claude', name }, name);
  }
  for (const name of ['', '-x', 'a b', "a'b", 'a;b', '$(id)', 'a\n', 'a'.repeat(65), 'caf\u00e9', null, 7, ['a']]) {
    assert.equal(refusalOf({ name }), START_NAME, JSON.stringify(name));
  }
});

test('start.sessionId is one canonical id, sent in lower case; with resume it is refused', () => {
  assert.deepEqual(startFrom({ sessionId: ID.toUpperCase() }), { program: 'claude', sessionId: ID });
  for (const sessionId of ['', 'x', `${ID}\n`, `${ID};id`, ID.replace(/-/g, ''), null, 7]) {
    assert.equal(refusalOf({ sessionId }), START_SESSION_ID, JSON.stringify(sessionId));
  }
  assert.equal(refusalOf({ resume: ID, sessionId: ID }), START_BOTH);
  assert.deepEqual(startFrom({ resume: ID, name: 'n' }), { program: 'claude', resume: ID, name: 'n' }, 'name may stand beside resume');
});

test('start.resumeIfSaved is a boolean that needs sessionId; false is the same as not sent', () => {
  assert.deepEqual(startFrom({ sessionId: ID, resumeIfSaved: true }), { program: 'claude', sessionId: ID, resumeIfSaved: true });
  assert.deepEqual(startFrom({ sessionId: ID, resumeIfSaved: false }), { program: 'claude', sessionId: ID });
  for (const resumeIfSaved of ['true', 1, null, {}]) {
    assert.equal(refusalOf({ sessionId: ID, resumeIfSaved }), START_IF_SAVED, JSON.stringify(resumeIfSaved));
  }
  assert.equal(refusalOf({ resumeIfSaved: true }), START_IF_SAVED_NEEDS);
  assert.equal(refusalOf({ resume: ID, resumeIfSaved: true }), START_IF_SAVED_NEEDS);
});

test('the new fields are judged after the folder, in the order name, sessionId, resumeIfSaved, both ids', () => {
  assert.equal(refusalOf({ folder: 'x', name: '-' }), START_FOLDER);
  assert.equal(refusalOf({ name: '-', sessionId: 'x' }), START_NAME);
  assert.equal(refusalOf({ sessionId: 'x', resumeIfSaved: 'x' }), START_SESSION_ID);
  assert.equal(refusalOf({ resume: ID, sessionId: ID, resumeIfSaved: 'x' }), START_IF_SAVED);
});

test('a Windows client is given no double quote by the remote command of start', () => {
  const command = sessionRemoteCommand({ session: 'work', mode: 'create-or-attach', start: { program: 'claude', resume: ID, folder: '/srv/my app' } });
  assert.ok(!command.includes('"'), command);
});

test('a start that was built by hand never becomes a remote command: the program, the id, the folder and the mode are checked again', () => {
  const base = { session: 'work', mode: 'create-or-attach' } as const;
  const bad: readonly unknown[] = [
    { program: 'bash' },
    { program: 'claude', resume: 'x' },
    { program: 'claude', resume: ID.toUpperCase() },
    { program: 'claude', folder: "/tmp/a'b" },
    { program: 'claude', folder: '/tmp/$(id)' },
    { program: 'claude', folder: 'a#{pane_id}' },
    { program: 'claude', folder: '-x' },
    { program: 'claude', folder: '/tmp/a\nb' },
    { program: 'claude', args: ['--x'] },
    { program: 'claude', name: "a'b" },
    { program: 'claude', name: '-x' },
    { program: 'claude', sessionId: 'x' },
    { program: 'claude', sessionId: ID.toUpperCase() },
    { program: 'claude', resume: ID, sessionId: ID },
    { program: 'claude', resumeIfSaved: true },
    { program: 'claude', sessionId: ID, resumeIfSaved: false },
    null,
    'claude',
  ];
  for (const start of bad) {
    assert.throws(() => sessionRemoteCommand({ ...base, start: start as never }), /checked/, JSON.stringify(start));
  }
  assert.throws(() => sessionRemoteCommand({ session: 'work', mode: 'attach-only', start: { program: 'claude' } }), /checked/, 'attach-only never starts anything');
});
