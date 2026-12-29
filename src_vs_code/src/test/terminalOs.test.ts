import assert from 'node:assert/strict';
import { test } from 'node:test';
import { capturedRun, hostShell } from '../hostShell';
import { isEntityMetadata } from '../typeGuards';

test('the guard accepts any OS string and refuses a non-string — the counter-example is vpnType', () => {
  const base = { id: 'e', name: 'x', isSshEnabled: false };
  assert.equal(isEntityMetadata({ ...base, terminalOs: 'solaris' }), true);
  assert.equal(isEntityMetadata({ ...base, terminalOs: 7 }), false);
  assert.equal(isEntityMetadata({ ...base, vpnLauncherEntityId: 'v2', runDependencies: true }), true);
  assert.equal(isEntityMetadata({ ...base, runDependencies: 'yes' }), false);
});

test('the captured run: no OS keeps Node\'s shell:true, an OS gets the native shell', () => {
  assert.deepEqual(capturedRun(undefined, 'ls -la', hostShell('linux', () => true)), { program: 'ls -la', args: [], shell: true });
  assert.deepEqual(capturedRun('windows', 'Get-ChildItem', hostShell('win32', () => false)), {
    program: 'powershell.exe',
    args: ['-NoProfile', '-NonInteractive', '-Command', 'Get-ChildItem'],
    shell: false,
  });
  assert.deepEqual(capturedRun('linux', 'ls', hostShell('linux', (p) => p === '/bin/bash')), {
    program: '/bin/bash',
    args: ['-c', 'ls'],
    shell: false,
  });
});

