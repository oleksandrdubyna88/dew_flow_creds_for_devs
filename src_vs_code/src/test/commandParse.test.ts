import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCommandLine } from '../commandLine';
import { parseCommandLine } from '../commandParse';

test('what was pasted is what will run', () => {
  // The round-trip is the real assertion: a parse that changes the command is worse than
  // no parse, because it changes it silently.
  for (const line of [
    'aws sso login --sso-session OD-org',
    'kubectl get pods --namespace=prod -o json',
    'git commit -m "two words" --amend',
    'docker run --rm -it ubuntu:24.04 bash',
  ]) {
    const r = parseCommandLine(line);
    assert.equal(buildCommandLine(r.command, r.args), line, line);
  }
});
