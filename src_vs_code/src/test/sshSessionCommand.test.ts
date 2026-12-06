import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  SESSION_BAD_MODE_SENTENCE,
  SESSION_BAD_NAME_SENTENCE,
  SESSION_MODE_NEEDS_SESSION_SENTENCE,
  SESSION_MODES,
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
