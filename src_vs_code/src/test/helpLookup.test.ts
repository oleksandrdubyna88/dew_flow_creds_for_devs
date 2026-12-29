import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { readHelpText } from '../helpLookup';

test('a command with shell metacharacters is never run', async () => {
  // On Windows these probes run with `shell: true` (npm and terraform are .cmd shims), so
  // the safety check is the only thing between a command string and a shell. An empty probe
  // list is what refusal looks like from out here.
  for (const dangerous of ['node --help & calc', 'node; rm -rf /', 'node $(whoami)', 'node `id`']) {
    assert.equal(await readHelpText(dangerous), '', `refused: ${dangerous}`);
  }
});
