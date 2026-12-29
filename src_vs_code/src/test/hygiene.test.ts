import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import {
  PasswordEntry,
  breachFinding,
  findEnvSecrets,
  findReusedPasswords,
  findWeakPasswords,
  hibpPrefix,
  renderReport,
} from '../hygiene';

const SECRET = 'Tr0ub4dor&3-correct-horse';

function entry(name: string, value: string): PasswordEntry {
  return { entityName: name, accountEmail: 'me@corp.com', field: 'password', value };
}

// ---- the invariant that matters most ---------------------------------------

test('NO finding ever contains the password that caused it', () => {
  // A health report is a document people paste into a chat window. If the value appeared in
  // it, the report would be the leak.
  const entries = [entry('prod-db', SECRET), entry('staging-db', SECRET), entry('weak', 'abc')];
  const findings = [
    ...findReusedPasswords(entries),
    ...findWeakPasswords(entries),
    breachFinding(entry('pwned', SECRET), 42),
  ];
  const report = renderReport(findings, { entities: 3, files: 0 }, true);

  assert.ok(findings.length >= 3, 'precondition: there are findings to inspect');
  for (const finding of findings) {
    const text = `${finding.title} ${finding.advice} ${finding.where}`;
    assert.equal(text.includes(SECRET), false, `the value leaked into: ${finding.title}`);
    assert.equal(text.includes('abc'), false, `the weak value leaked into: ${finding.title}`);
  }
  assert.equal(report.includes(SECRET), false, 'the value leaked into the rendered report');
});

// ---- key files --------------------------------------------------------------



// ---- .env -------------------------------------------------------------------

test('a .env with plaintext credentials is reported by NAME, never by value', () => {
  const content = [
    '# deployment',
    'DB_PASSWORD=hunter2',
    'export API_TOKEN="abc123"',
    'PUBLIC_URL=https://example.com',
    'EMPTY_SECRET=',
    'SAFE_PASSWORD=creds://me@corp.com/prod-db/password',
  ].join('\n');

  const findings = findEnvSecrets([{ path: '.env', content }]);

  assert.equal(findings.length, 1);
  assert.match(findings[0].title, /DB_PASSWORD/);
  assert.match(findings[0].title, /API_TOKEN/);
  assert.equal(findings[0].title.includes('hunter2'), false);
  assert.equal(findings[0].title.includes('abc123'), false);
});

// ---- the breach check, which is the only thing that can leave the machine ----

test('only five hex characters travel — the k-anonymity split', () => {
  const { prefix, suffix } = hibpPrefix('password');
  const full = crypto.createHash('sha1').update('password').digest('hex').toUpperCase();

  assert.equal(prefix.length, 5);
  assert.match(prefix, /^[0-9A-F]{5}$/);
  assert.equal(prefix + suffix, full, 'the two halves are the whole hash, and only one is sent');
  assert.equal(full.includes(prefix), true);
  assert.equal(prefix.includes('password'), false);
});
