import assert from 'node:assert/strict';
import test from 'node:test';
import { dbQueryAction } from '../agentUseActions';
import { rotateAction } from '../rotateAction';
import type { UseActionContext } from '../useActions';

type Deps = Parameters<typeof dbQueryAction>[0];
const DEPS = { onPath: () => true, dbClient: {}, storage: { getNode: () => undefined } } as unknown as Deps;

/** What the door asks before the person is asked: the action's own check, which no type of database gets around. */
function refusalOf(query: string): string {
  const action = dbQueryAction(DEPS);
  const checked = action.validate({ query }, {} as UseActionContext);
  return checked.ok ? 'allowed' : checked.message;
}

test('a query with a sign that the person would not see is refused, and the agent is told which one and where', () => {
  const unseen: [string, string][] = [
    ['select 1 --\rdrop table t', 'U+000D'],
    ['select 1 /* \u202e */', 'U+202E'],
    ['select 1 /* \u2066 */', 'U+2066'],
    ['select \u200b1', 'U+200B'],
    ['select \u200d1', 'U+200D'],
    ['select 1\u2028', 'U+2028'],
    ['select 1\u0085', 'U+0085'],
    ['select 1\u000b', 'U+000B'],
    ['select 1\u0000', 'U+0000'],
    ['select 1\u3164', 'U+3164'],
    ['select 1\u2800', 'U+2800'],
    ['select \ufe0f1', 'U+FE0F'],
    ['select \u00a9\u200d\u00ae', 'U+200D'],
    ['select \u{1f600}\u{1f600}\u202e', 'U+202E'],
    ['select \u{1f600}\u200d', 'U+200D'],
    ['select 1\r\u{1f600}\n', 'U+000D'],
    ['select 1\u{e0041}', 'U+E0041'],
    ['select \ud83d', 'U+D83D'],
    ['delete from t where\u00a0active', 'U+00A0'],
    ['select 1 --\u2009 from t', 'U+2009'],
    ['select 1\u3000', 'U+3000'],
    ['select 1 -\ufffc- 2', 'U+FFFC'],
    ['select 1\ue000', 'U+E000'],
    ['select 1\u{13441}', 'U+13441'],
    ['delete from t #\u20e3 where id = 1', 'U+20E3'],
    ['delete from t #\ufe0f\u20e3 where id = 1', 'U+FE0F'],
  ];
  for (const [query, code] of unseen) {
    const at = [...query].indexOf(String.fromCodePoint(Number.parseInt(code.slice(2), 16)));
    assert.match(refusalOf(query), new RegExp(`the sign ${code.replace('+', '\\+')} as character ${at + 1},`), code);
  }
});

test('a gap that moves the rest out of sight is refused, whatever the blanks are', () => {
  for (const gap of ['\n'.repeat(7), '\r\n'.repeat(7), ' \t\n'.repeat(7), ' '.repeat(101), '\t'.repeat(13)]) {
    assert.match(refusalOf(`select 1;${gap}drop table t`), /out of the sight/, JSON.stringify(gap.slice(0, 4)));
  }
  assert.match(refusalOf(`${'\n'.repeat(6)}drop table t`), /blank lines in a row, from line 1 on/);
  assert.match(refusalOf(`select 1\nfrom t${' '.repeat(101)}x`), /a gap wider than 100 blanks in line 2,/);
});

test('the statement that changes a stored password is checked in the same way', () => {
  const query = dbQueryAction(DEPS);
  const action = rotateAction(query, 'query', {} as Parameters<typeof rotateAction>[2]);
  const check = (statement: string): unknown => action.validate({ statement }, {} as UseActionContext);
  assert.deepEqual(check("alter user a password '{{creds:new}}'"), { ok: true });
  assert.match(JSON.stringify(check("alter user a password '{{creds:new}}' --\rdrop table t")), /the sign U\+000D as character 41,/);
});

test('an ordinary query passes: several lines, tabs, other alphabets and emoji', () => {
  for (const query of [
    'select a,\r\n\tb\r\n\r\nfrom t -- done',
    `select 1;${'\n'.repeat(6)}select 2`,
    `select${' '.repeat(100)}1`,
    `select 1${' '.repeat(100)}\r\nfrom t`,
    `select\n${'\t'.repeat(12)}1`,
    "insert into t values ('Привіт, 世界, café, नमस्ते')",
    "insert into t values ('❤️ 👍🏽 👩‍💻 👨‍👩‍👧 🏳️‍🌈 🇺🇦 1️⃣ ©')",
  ]) {
    assert.equal(refusalOf(query), 'allowed', query);
  }
});
