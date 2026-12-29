import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isProbeSafe } from '../helpText';



test('only a plain tool name is ever probed', () => {
  // On Windows a `.cmd` shim cannot be spawned without a shell, and a shell is a place
  // things get injected. Rather than reason about quoting, nothing with a shell
  // metacharacter is probed at all — and a shared entry is exactly where one would come
  // from, so this is not hypothetical.
  assert.equal(isProbeSafe('aws sso login'), true);
  assert.equal(isProbeSafe('docker-compose up'), true);
  assert.equal(isProbeSafe('./my-tool'), true);

  for (const bad of [
    'aws & calc',
    'aws | tee x',
    'aws; rm -rf /',
    'aws $(whoami)',
    'aws `whoami`',
    'aws > out.txt',
    'aws "quoted thing"',
    'aws %PATH%',
    '',
  ]) {
    assert.equal(isProbeSafe(bad), false, bad);
  }
});

/* --- Shapes taken from real tools on a real machine, because the invented ones all
   passed and these did not. --- */


