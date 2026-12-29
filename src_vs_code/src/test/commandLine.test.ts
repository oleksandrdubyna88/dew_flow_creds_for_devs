import assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildCommandLine, normalizeArgs } from '../commandLine';

test('a disabled argument is kept but left out of the line', () => {
  // The point of keeping it: `--debug` is the flag you want back next week, and
  // deleting it means retyping it from memory — which is the problem being solved.
  const line = buildCommandLine('kubectl get pods', [
    { value: '-n prod' },
    { value: '--v=8', disabled: true },
  ]);

  assert.equal(line, 'kubectl get pods -n prod');
});

test('normalizing drops blank rows but keeps notes and order', () => {
  const rows = normalizeArgs([
    { value: '--sso-session OD-org', note: 'the profile in ~/.aws/config' },
    { value: '' },
    { value: '--no-browser', note: 'headless box: print the URL instead of opening one' },
  ]);

  assert.deepEqual(rows, [
    { value: '--sso-session OD-org', note: 'the profile in ~/.aws/config' },
    { value: '--no-browser', note: 'headless box: print the URL instead of opening one' },
  ]);
});

test('a disabled row survives normalization, because it is deliberate', () => {
  assert.deepEqual(normalizeArgs([{ value: '--v=8', disabled: true }]), [
    { value: '--v=8', disabled: true },
  ]);
});
