import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as os from 'node:os';
import * as path from 'node:path';
import { test } from 'node:test';
import {
  parseSessionRequest,
  sessionRemoteCommand,
} from '../sshSessionCommand';

// PLAN_open_terminal_attaches_a_session.md §6.1. The name and the mode come from an agent's call and the remote command is
// fixed text plus the checked name (D3): this table is what keeps anything else out of the command a host runs.

const NAME_SENTENCE = 'session must be 1 to 64 characters: letters, digits, "_" and "-", and it must not start with "-".';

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

// ---- the strict `start` request (PLAN_open_terminal_attaches_a_session.md section 16) -----------------------------------------------------

const START_PROGRAM = 'start.program must be "claude".';
const START_RESUME = 'start.resume must be a session id: 8-4-4-4-12 hexadecimal digits.';
const START_FOLDER = 'start.folder must be an absolute path on the host: it starts with "/", has 1 to 1024 characters, and uses only letters, digits, spaces and these characters: / . _ - + @';
const ID = '123e4567-e89b-12d3-a456-426614174000';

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


// ---- name, sessionId, resumeIfSaved (PLAN_session_start_login_shell.md D3) ----------------------------------------------------------------

const START_NAME = 'start.name must be 1 to 64 characters: letters, digits, "_" and "-", and it must not start with "-".';
const START_SESSION_ID = 'start.sessionId must be a session id: 8-4-4-4-12 hexadecimal digits.';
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

// ---- greet: a fixed first message for a NEW conversation only ---------------------------------------------------------------------------

const START_GREET = 'start.greet must be true or false.';
const START_GREET_NEEDS_ID = 'start.greet needs start.sessionId.';

test('start.greet is a flag only: no caller text can reach the command, and it needs sessionId', () => {
  for (const greet of ['Hello', 'Hello; id', '$(id)', "'; id; '", 'true', 1, null, ['Hello'], { text: 'x' }]) {
    assert.equal(refusalOf({ sessionId: ID, greet }), START_GREET, JSON.stringify(greet));
  }
  assert.equal(refusalOf({ greet: true }), START_GREET_NEEDS_ID, 'no id: nothing new to greet');
  assert.equal(refusalOf({ resume: ID, greet: true }), START_GREET_NEEDS_ID, 'a resumed conversation never gets a message');
  assert.deepEqual(startFrom({ sessionId: ID, greet: false }), { program: 'claude', sessionId: ID }, 'false is left out');
});

test('greet puts the fixed word on the --session-id command only, never on --resume', () => {
  const commandOf = (start: Record<string, unknown>): string => {
    const parsed = parseSessionRequest('work', undefined, { program: 'claude', ...start });
    assert.ok(parsed.ok && parsed.request !== undefined);
    return sessionRemoteCommand(parsed.request);
  };
  const both = commandOf({ sessionId: ID, name: 'n', resumeIfSaved: true, greet: true });
  assert.ok(both.includes(`claude --resume ${ID} --name n || exec claude --session-id ${ID} --name n Hello'`), both);
  assert.equal(both.match(/Hello/g)?.length, 1, 'one greeting, after the --session-id branch');
  assert.ok(commandOf({ sessionId: ID, greet: true }).includes(`exec claude --session-id ${ID} Hello'`));
  assert.equal(commandOf({ sessionId: ID, name: 'n', resumeIfSaved: true }), commandOf({ sessionId: ID, name: 'n', resumeIfSaved: true, greet: false }));
  assert.ok(!commandOf({ sessionId: ID, name: 'n', resumeIfSaved: true }).includes('Hello'), 'without greet the line is what it was');
  const handBuilt = { session: 'work', mode: 'create-or-attach' as const, start: { program: 'claude' as const, sessionId: ID, greet: 'x; id' as unknown as true } };
  assert.throws(() => sessionRemoteCommand(handBuilt), /checked session name, mode and start/);
});

// ---- stayOpen: a known conversation is continued and never replaced (#568) --------------------------------------------------------------

const remoteOf = (start: Record<string, unknown>): string => {
  const parsed = parseSessionRequest('work', undefined, { program: 'claude', ...start });
  assert.ok(parsed.ok && parsed.request !== undefined);
  return sessionRemoteCommand(parsed.request);
};

test('start.stayOpen is a flag only and needs resume, so it can never stand beside --session-id', () => {
  for (const stayOpen of ['true', '; id', 1, null, [true]]) {
    assert.equal(refusalOf({ resume: ID, stayOpen }), 'start.stayOpen must be true or false.', JSON.stringify(stayOpen));
  }
  const needsResume = 'start.stayOpen needs start.resume.';
  assert.equal(refusalOf({ stayOpen: true }), needsResume);
  assert.equal(refusalOf({ sessionId: ID, resumeIfSaved: true, stayOpen: true }), needsResume);
  assert.equal(refusalOf({ resume: ID, sessionId: ID, stayOpen: true }), START_BOTH);
  assert.deepEqual(startFrom({ resume: ID, stayOpen: true }), { program: 'claude', resume: ID, stayOpen: true });
  assert.deepEqual(startFrom({ sessionId: ID, stayOpen: false }), { program: 'claude', sessionId: ID }, 'false is left out, also without resume');
  assert.equal(remoteOf({ resume: ID, stayOpen: false }), remoteOf({ resume: ID }));
  const handBuilt = { session: 'work', mode: 'create-or-attach' as const, start: { program: 'claude' as const, stayOpen: true as const } };
  assert.throws(() => sessionRemoteCommand(handBuilt), /checked session name, mode and start/);
});

const SAID = 'creds: Claude Code did not end normally, see its message above. No new conversation was started.';

/** Runs the whole command the window sends, with stand-ins for tmux (runs the words after `--` in the folder of `-c`), claude and the account's shell. */
function runSession(start: Record<string, unknown>, exitCode: number, loginShell: string): { out: string; folder: string } {
  const home = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'creds-start-')));
  try {
    const folder = path.join(home, 'my project');
    fs.mkdirSync(folder);
    const script = (name: string, body: string): string => {
      const file = path.join(home, name);
      fs.writeFileSync(file, `#!/bin/sh\n${body}\n`, { mode: 0o755 });
      return file;
    };
    script('tmux', 'while [ "$1" != -- ]; do [ "$1" = -c ] && cd "$2"; shift; done; shift; exec "$@"');
    script('claude', `echo "claude $*"; exit ${exitCode}`);
    const shell = script('shell', `[ "$1" = -l ] && exec ${loginShell} -c "$3"; echo "shell[$*] in $(pwd)"`);
    const ran = spawnSync('sh', ['-c', remoteOf({ ...start, folder })], { encoding: 'utf8', env: { PATH: `${home}:${process.env.PATH ?? ''}`, HOME: home, SHELL: shell } });
    assert.equal(ran.stderr, '');
    return { out: ran.stdout, folder };
  } finally {
    fs.rmSync(home, { recursive: true, force: true });
  }
}

test('stayOpen: a failed resume says so and leaves a shell in the same folder; a normal end leaves nothing', { skip: process.platform === 'win32' }, () => {
  const start = { resume: ID, name: 'n', stayOpen: true };
  for (const loginShell of ['sh', 'bash']) {
    const failed = runSession(start, 1, loginShell);
    assert.equal(failed.out, `claude --resume ${ID} --name n\n${SAID}\nshell[] in ${failed.folder}\n`, `${loginShell}: Claude Code runs once and never with --session-id`);
    assert.equal(runSession(start, 0, loginShell).out, `claude --resume ${ID} --name n\n`, loginShell);
  }
});
