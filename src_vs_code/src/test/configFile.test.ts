import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  configFileNameFor,
  writeVerdict,
} from '../configFile';

/**
 * Putting a config on disk, and the git question that comes with it.
 *
 * <p>The whole point of the vault is that this content is not in the repository. Writing it back
 * into one undoes that in a single step, and nobody notices until the push — so the check is not
 * whether the file exists but what git thinks of the path.</p>
 */

test('a tracked path is refused, and the message says what to do about it', () => {
  const verdict = writeVerdict('appsettings.Development.json', true, false);

  assert.equal(verdict.kind, 'refuse');
  assert.match(verdict.kind === 'refuse' ? verdict.message : '', /\.gitignore/);
});

test('a tracked path is refused even when git also ignores it', () => {
  // Both can be true: a file added before the ignore rule stays tracked, and git goes on
  // tracking it. "Ignored" would be the reassuring answer and the wrong one.
  const verdict = writeVerdict('appsettings.Development.json', true, true);

  assert.equal(verdict.kind, 'refuse');
});

test('a path that is neither tracked nor ignored asks first', () => {
  // Not a refusal: a folder outside any repository answers exactly this way, and writing there
  // is what most people are doing. The risk is real but it is the caller's to take.
  const verdict = writeVerdict('appsettings.Development.json', false, false);

  assert.equal(verdict.kind, 'confirm');
  assert.match(verdict.kind === 'confirm' ? verdict.message : '', /git add/);
});

test('a name cannot climb out of the folder it was given', () => {
  // An entity name is free text arriving by sync, import and accepted share — untrusted at
  // exactly the moment it becomes part of a path.
  assert.equal(configFileNameFor('../../etc/passwd', 'json', 'x'), '.._.._etc_passwd');
  // Flattened to `a_b_c`, which then has no extension, so one is appended exactly as it is for
  // any other dotless name. The traversal is gone either way, which is what this asserts.
  assert.equal(configFileNameFor('a/b\\c', 'json', 'x'), 'a_b_c.json');
  assert.equal(configFileNameFor(undefined, 'json', 'C:\\temp\\evil.json'), 'C__temp_evil.json');
});
