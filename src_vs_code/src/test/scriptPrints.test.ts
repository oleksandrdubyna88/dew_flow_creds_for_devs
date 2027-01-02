import assert from 'node:assert/strict';
import { test } from 'node:test';
import { detectSecretPrints } from '../scriptRender';

test('a print is found on every line of a script, and a use of the value is not a print (#611)', () => {
  const bash = (script: string): string[] => detectSecretPrints(script, ['TOKEN'], 'bash');
  assert.deepEqual(bash('echo ${TOKEN}'), ['TOKEN']);
  assert.deepEqual(bash('#!/bin/bash\nset -e\n  echo "the token is ${TOKEN}"\n'), ['TOKEN']);
  assert.deepEqual(detectSecretPrints('$x = 1\nWrite-Host $env:TOKEN', ['TOKEN'], 'powershell'), ['TOKEN']);
  assert.deepEqual(bash('echo start\ncurl -H "Auth: ${TOKEN}" https://example.com'), []);
  assert.deepEqual(bash('echo\ncurl -H "Auth: ${TOKEN}" https://example.com'), [], 'an empty echo prints nothing of the next line');
  assert.deepEqual(bash('printf "busy\r${TOKEN}"'), ['TOKEN'], 'a carriage return inside the text does not end it');
  assert.deepEqual(detectSecretPrints('Write-Host\u00a0$env:TOKEN', ['TOKEN'], 'powershell'), ['TOKEN'], 'PowerShell takes a no-break space for a space');
});
