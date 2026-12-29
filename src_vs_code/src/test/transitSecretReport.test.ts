import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { describeTransitSecret, escapeControl, logSafe } from '../transitSecretReport';


const EN_DASH = '\u2013';

test('the secret itself never appears in the line', () => {
  const secrets = [
    'zqxjvkbnm-wpfghtyu-secretword',
    ` zqxjvkbnm-wpfghtyu `,
    `zqxjvkbnm${EN_DASH}wpfghtyu`,
    `密码zqxjvkbnm`,
    'zqxjvkbnm\u{1f511}',
  ];

  for (const secret of secrets) {
    const line = describeTransitSecret(secret);
    assert.ok(!line.includes('zqxjvkbnm'), `leaked in: ${line}`);
    assert.ok(!line.includes('wpfghtyu'), `leaked in: ${line}`);
    assert.ok(!line.includes('secretword'), `leaked in: ${line}`);
    assert.ok(!line.includes('密码'), `leaked in: ${line}`);
  }
});

test('a value that is MOSTLY substitutions gets no positions — one ASCII character is not bulk', () => {
  // The security finding against the first draft: `A` and seven en dashes passes the strength floor,
  // has one printable ASCII character, and would have had seven of its eight positions spelled out.
  const line = describeTransitSecret(`A${EN_DASH.repeat(7)}`);

  assert.doesNotMatch(line, /@\d/);
  assert.match(line, /outside-ascii x7/);
});

/** Each range's ends are escaped, and the character either side of it is not (`\\u0020`, `\\u007e`, `\\u00a0`, `\\u061b`, `\\u061d`, `\\u200d`, `\\u2010`, `\\u2027`, `\\u202f`, `\\u2065`, `\\u206a`). */
const ESCAPED = [0x00, 0x1f, 0x7f, 0x80, 0x85, 0x9f, 0x061c, 0x200e, 0x200f, 0x2028, 0x2029, 0x202a, 0x202e, 0x2066, 0x2069];

for (const codePoint of ESCAPED) {
  test(`escapeControl_writes_u${codePoint.toString(16).padStart(4, '0')}_as_a_visible_escape`, () => {
    const escape = `\\u${codePoint.toString(16).padStart(4, '0')}`;
    assert.equal(escapeControl(`a${String.fromCodePoint(codePoint)}b`), `a${escape}b`);
    assert.equal(logSafe(`a${String.fromCodePoint(codePoint)}b`), `a${escape}b`);
  });
}
