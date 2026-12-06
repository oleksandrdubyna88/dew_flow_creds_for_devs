import assert from 'node:assert/strict';
import { test } from 'node:test';
import { findOnWindowsPath, isBareProgram, spawnProgram } from '../programLookup';

/**
 * CWE-426 (security review 2026-12-06): on Windows a program named without a folder is looked for in the CURRENT folder before
 * `PATH`, so a repository's own `git.exe` or `psql.exe` ran in place of the real one — with the entry's password in its environment.
 * `spawnProgram` is the one decision at the one road (`sshExecRunner.runBounded`): a bare name becomes its absolute path in `PATH`,
 * or is refused as missing; it is never handed over bare. Pure, so the Windows rule is tested here on every platform.
 */

const PATH = 'C:\\Tools;.;;relative\\bin;"C:\\Program Files\\Git\\cmd";D:\\Other';

function present(...files: string[]): (candidate: string) => boolean {
  const known = new Set(files.map((file) => file.toLowerCase()));
  return (candidate) => known.has(candidate.toLowerCase());
}

test('T7 only a name with no folder part and no drive is bare', () => {
  for (const name of ['git', 'psql', 'ssh-keyscan', 'git.exe']) {
    assert.equal(isBareProgram(name), true, name);
  }
  for (const name of ['', '.\\git.exe', './git', 'C:\\Git\\git.exe', 'C:git.exe', 'tools/git', '\\\\host\\share\\git.exe', '/usr/bin/git']) {
    assert.equal(isBareProgram(name), false, JSON.stringify(name));
  }
});

test('T7 a bare name is found in the ABSOLUTE folders of PATH, and a relative entry (the current folder) is never searched', () => {
  const exists = present('C:\\Program Files\\Git\\cmd\\git.exe', 'relative\\bin\\git.exe', '.\\git.exe', 'git.exe');
  assert.equal(findOnWindowsPath('git', PATH, exists), 'C:\\Program Files\\Git\\cmd\\git.exe');
  assert.equal(findOnWindowsPath('git', '.;relative\\bin;;', exists), undefined, 'a PATH of relative entries finds nothing');
  assert.equal(findOnWindowsPath('git', undefined, exists), undefined);
  assert.equal(findOnWindowsPath('git.exe', PATH, exists), 'C:\\Program Files\\Git\\cmd\\git.exe', 'a name that already ends in .exe is tried as it is');
  assert.equal(findOnWindowsPath('psql', PATH, present('C:\\Tools\\psql.com')), 'C:\\Tools\\psql.com');
  assert.equal(findOnWindowsPath('psql', PATH, present('C:\\Tools\\psql.cmd', 'C:\\Tools\\psql.bat')), undefined, 'a batch file cannot be started without a shell');
});

test('T7 on Windows a bare program is never handed over bare: its absolute path, or missing', () => {
  const exists = present('D:\\Other\\psql.exe');
  assert.deepEqual(spawnProgram('psql', false, { Path: PATH }, 'win32', exists), { program: 'D:\\Other\\psql.exe' });
  assert.deepEqual(spawnProgram('psql', false, { PATH }, 'win32', exists), { program: 'D:\\Other\\psql.exe' }, 'the name of the variable is matched without case');
  assert.deepEqual(spawnProgram('sqlcmd', false, { Path: PATH }, 'win32', exists), { missing: 'sqlcmd' }, 'not on PATH: NOT the bare name (the current folder would answer)');
  assert.deepEqual(spawnProgram('psql', false, {}, 'win32', exists), { missing: 'psql' });
});

test('T7 everything else keeps its name: a shell, another platform, a name that already names a place', () => {
  const exists = present();
  assert.deepEqual(spawnProgram('psql', true, { Path: PATH }, 'win32', exists), { program: 'psql' }, 'a shell does its own lookup');
  assert.deepEqual(spawnProgram('psql', false, { PATH }, 'linux', exists), { program: 'psql' });
  assert.deepEqual(spawnProgram('C:\\Tools\\psql.exe', false, { Path: PATH }, 'win32', exists), { program: 'C:\\Tools\\psql.exe' });
  assert.deepEqual(spawnProgram('.\\psql.exe', false, { Path: PATH }, 'win32', exists), { program: '.\\psql.exe' }, 'a relative path is the caller\'s own, and not bare');
});
