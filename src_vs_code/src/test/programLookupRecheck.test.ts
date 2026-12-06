import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findOnWindowsPath, isAbsoluteWindows, pathOf, shellProgram, system32Tool } from '../programLookup';

/**
 * The re-check of 2026-12-06, findings H5 and L12: a shell or a tool started by a bare name on Windows is found in the CURRENT folder first,
 * and `path.win32.isAbsolute('\\tools')` calls a path with no drive absolute. Pure, so the Windows rules are tested on every platform.
 */

const has =
  (...files: string[]) =>
  (candidate: string): boolean =>
    files.includes(candidate);

test('T15 a Windows path is absolute only with a drive or a share: a rooted \\tools and a drive-relative C:tools are not', () => {
  for (const yes of ['C:\\x', 'c:/x', 'D:\\Program Files\\PowerShell\\7\\pwsh.exe', '\\\\server\\share\\x']) {
    assert.equal(isAbsoluteWindows(yes), true, yes);
  }
  for (const no of ['\\tools', '\\tools\\pwsh.exe', 'C:tools', 'tools', '.\\pwsh.exe', '..\\x', '', '\\\\server']) {
    assert.equal(isAbsoluteWindows(no), false, no);
  }
  assert.equal(findOnWindowsPath('git', '\\tools;C:\\Tools', has('C:\\Tools\\git.exe', '\\tools\\git.exe')), 'C:\\Tools\\git.exe');
});

test('T15 a block with both Path and PATH is read as Path first, then PATH, then any case', () => {
  assert.equal(pathOf({ Path: 'C:\\a', PATH: 'C:\\b' }), 'C:\\a');
  assert.equal(pathOf({ PATH: 'C:\\b' }), 'C:\\b');
  assert.equal(pathOf({ pAtH: 'C:\\c' }), 'C:\\c');
  assert.equal(pathOf({ HOME: 'x' }), undefined);
});

test('T15 a shell named without a folder is started by its absolute path out of PATH, never from the working folder', () => {
  const env = { Path: 'C:\\Tools;C:\\Program Files\\PowerShell\\7', SystemRoot: 'C:\\Windows' };
  assert.deepEqual(shellProgram('pwsh.exe', env, 'win32', has('C:\\Program Files\\PowerShell\\7\\pwsh.exe')), { shell: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' });
  assert.deepEqual(shellProgram('pwsh.exe', env, 'win32', has()), { missing: 'pwsh.exe' }, 'not on PATH: missing, never the bare name');
  assert.deepEqual(
    shellProgram('powershell.exe', { SystemRoot: 'C:\\Windows' }, 'win32', has('C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe')),
    { shell: 'C:\\Windows\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' },
  );
  assert.deepEqual(shellProgram(true, env, 'win32', has('C:\\Windows\\System32\\cmd.exe')), { shell: 'C:\\Windows\\System32\\cmd.exe' }, "Node's own cmd.exe is System32's");
  assert.deepEqual(shellProgram('.\\pwsh.exe', env, 'win32', has('.\\pwsh.exe')), { missing: '.\\pwsh.exe' }, 'a relative path is the working folder');
  assert.deepEqual(shellProgram('C:\\x\\sh.exe', env, 'win32', has()), { shell: 'C:\\x\\sh.exe' });
  assert.deepEqual(shellProgram('/bin/bash', env, 'linux', has()), { shell: '/bin/bash' });
  assert.deepEqual(shellProgram(true, env, 'linux', has()), { shell: true });
});

test('T15 the System32 tools of an argv are absolute, from a root that names a drive', () => {
  assert.equal(system32Tool('taskkill', 'win32', { SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\taskkill.exe');
  assert.equal(system32Tool('taskkill', 'win32', { SystemRoot: '\\tools' }), 'C:\\Windows\\System32\\taskkill.exe', 'a root with no drive is ignored');
  assert.equal(system32Tool('icacls', 'linux', {}), 'icacls');
});
