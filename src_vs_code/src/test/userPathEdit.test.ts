import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { randomUUID } from 'node:crypto';
import { powershellInstall, powershellRemoveFromPath } from '../installCommand';
import { storedPathScript } from '../systemPath';
import { PathEdit, userPathEdit } from '../userPathEdit';

/**
 * The PATH editor, run by a real Windows PowerShell on a real registry (on Windows, or from WSL through interop).
 *
 * The text is the one a person pastes, with TWO changes: it opens a scratch key of HKCU made and removed here instead of
 * `Environment`, and the line that announces the change to running programs is taken out. A text that still names the real
 * variables after that is never run.
 */
const powershell = 'powershell.exe';
const windows = spawnSync(powershell, ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore', timeout: 60_000 }).status === 0;
const skip = !windows && 'no Windows PowerShell on this machine';

const scratch = `Software\\creds-test-path-${randomUUID()}`;

function onScratch(text: string): string {
  const moved = text.replaceAll("CreateSubKey('Environment')", `CreateSubKey('${scratch}')`).replace(/^.*SetEnvironmentVariable\(.*$/gm, '');
  assert.doesNotMatch(moved, /EnvironmentVariable\(|'Environment'|:\\Environment/i, 'refused: this text would reach the real user PATH');
  return moved;
}

/** `$put kind value` sets the scratch PATH (no kind: no value at all); `$show name` prints `name|kind|value`. */
const tools = [
  `$put = { param($kind, $value) $k = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('${scratch}'); $k.DeleteValue('Path', $false); if ($kind) { $k.SetValue('Path', $value, $kind) }; $k.Close() }`,
  `$show = { param($name) $k = [Microsoft.Win32.Registry]::CurrentUser.OpenSubKey('${scratch}'); $kind = if ($k.GetValueNames() -contains 'Path') { [string]$k.GetValueKind('Path') } else { 'none' }; Write-Output ($name + '|' + $kind + '|' + [string]$k.GetValue('Path', '', 'DoNotExpandEnvironmentNames')); $k.Close() }`,
];

/** Runs the lines as a paste may be run, one statement after another, removes the scratch key, and answers the `name|…` lines. */
function run(lines: readonly string[]): string[] {
  const cleanup = `[Microsoft.Win32.Registry]::CurrentUser.DeleteSubKeyTree('${scratch}', $false)`;
  const input = `${[...tools, ...lines, cleanup].join('\n')}\n\n`;
  const done = spawnSync(powershell, ['-NoProfile', '-NonInteractive', '-Command', '-'], { input, encoding: 'utf8', timeout: 120_000 });
  return done.stdout.split(/\r?\n/).filter((line) => line.includes('|'));
}

const F = 'C:\\t\\Programs\\creds';

/** name, stored kind, stored value, the edit, then what it must answer and leave. */
const CASES: readonly [string, string, string, PathEdit, string, string, string][] = [
  ['add keeps %VAR% and is not fooled by creds-old', 'ExpandString', `%USERPROFILE%\\bin;${F}-old`, 'add', 'added', 'ExpandString', `%USERPROFILE%\\bin;${F}-old;${F}`],
  ['remove leaves creds-old', 'ExpandString', `${F}-old`, 'remove', 'absent', 'ExpandString', `${F}-old`],
  ['REG_SZ stays REG_SZ, its literal %…% untouched', 'String', 'C:\\a;C:\\%TEAM%', 'add', 'added', 'String', `C:\\a;C:\\%TEAM%;${F}`],
  ['a trailing semicolon stays one', 'ExpandString', 'C:\\a;', 'add', 'added', 'ExpandString', `C:\\a;${F};`],
  ['and comes back after remove', 'ExpandString', `C:\\a;${F};`, 'remove', 'removed', 'ExpandString', 'C:\\a;'],
  ['another case, a trailing \\ and quotes are the same folder', 'String', `"c:\\T\\programs\\CREDS\\"`, 'add', 'present', 'String', `"c:\\T\\programs\\CREDS\\"`],
  ['remove drops every entry naming the folder', 'String', `c:\\T\\PROGRAMS\\creds\\;C:\\a;${F}`, 'remove', 'removed', 'String', 'C:\\a'],
  ['%VAR% that Windows expands names the folder', 'ExpandString', '%CREDS_T%\\Programs\\creds', 'add', 'present', 'ExpandString', '%CREDS_T%\\Programs\\creds'],
  ['%VAR% in REG_SZ is only text', 'String', '%CREDS_T%\\Programs\\creds', 'add', 'added', 'String', `%CREDS_T%\\Programs\\creds;${F}`],
  ['an empty value', 'ExpandString', '', 'add', 'added', 'ExpandString', F],
  ['a missing value is made REG_EXPAND_SZ', '', '', 'add', 'added', 'ExpandString', F],
  ['a value that is not text is refused', 'DWord', '7', 'add', 'refused', 'DWord', '7'],
  ['check says an entry is there', 'ExpandString', `C:\\a;${F}\\`, 'check', 'present', 'ExpandString', `C:\\a;${F}\\`],
  ['check writes nothing when it is not', 'String', `${F}-old`, 'check', 'absent', 'String', `${F}-old`],
];

test('the PATH editor changes one folder and nothing else of the stored value', { skip }, () => {
  const edits = (['add', 'remove', 'check'] as const).map((edit) => `$${edit} = {\n${onScratch(userPathEdit(edit, `'${F}'`))}\n}`);
  const cases = CASES.flatMap(([, kind, value, edit], index) => [
    `& $put '${kind}' '${value}'`,
    `try { Write-Output ('${index}|' + (& $${edit})) } catch { Write-Output '${index}|refused' }`,
    `& $show '${index}'`,
  ]);
  const said = run(["$env:CREDS_T = 'C:\\t'", ...edits, ...cases]);
  const expected = CASES.flatMap(([, , , , answer, kind, value], index) => [`${index}|${answer}`, `${index}|${kind}|${value}`]);
  const named = (lines: string[]): string[] => lines.map((line) => `${CASES[Number(line.split('|')[0])]?.[0]}: ${line}`);
  assert.deepEqual(named(said), named(expected));
});

/** The read of the stored PATHs, with the machine's key moved to a second scratch key: nothing real is read or written. */
test('the stored PATH is read as a new program gets it: the machine’s first, %VAR% expanded, any letters kept', { skip }, () => {
  const moved = storedPathScript()
    .replace("([Microsoft.Win32.Registry]::LocalMachine) 'SYSTEM\\CurrentControlSet\\Control\\Session Manager\\Environment'", `([Microsoft.Win32.Registry]::CurrentUser) '${scratch}\\machine'`)
    .replace("'Environment'", `'${scratch}'`);
  assert.doesNotMatch(moved, /LocalMachine|'Environment'|Session Manager/, 'refused: this text would read the real PATH');
  const said = run([
    "$env:CREDS_T = 'C:\\t'",
    `$m = [Microsoft.Win32.Registry]::CurrentUser.CreateSubKey('${scratch}\\machine'); $m.SetValue('Path', 'C:\\m', 'ExpandString'); $m.Close()`,
    "& $put 'ExpandString' ('%CREDS_T%\\' + [string][char]0x0416)",
    `Write-Output ('read|' + (${moved}))`,
  ]);
  assert.equal(Buffer.from(said[0].split('|')[1], 'base64').toString('utf8'), 'C:\\m;C:\\t\\\u0416');
});

/** Everything the two copied lines would do to the network or the disk, replaced; nothing is downloaded, written or deleted. */
const world = [
  'Import-Module Microsoft.PowerShell.Utility',
  "$env:TEMP = 'temp'; $env:LOCALAPPDATA = 'C:\\t'",
  "function Invoke-RestMethod { [pscustomobject]@{ assets = @([pscustomobject]@{ name = 'creds-9.9.9-win-x64.zip'; browser_download_url = 'u' }) } }",
  'function Invoke-WebRequest { }',
  'function New-Item { }',
  "function Get-Content { 'aaaa  creds.zip' }",
  "function Get-FileHash { [pscustomobject]@{ Hash = 'AAAA' } }",
  'function Expand-Archive { }',
  "function Get-ChildItem { [pscustomobject]@{ FullName = 'creds.exe' } }",
  'function Copy-Item { }',
  'function Remove-Item { }',
];

test('install then remove restores a user PATH that did not hold the folder', { skip }, () => {
  const before = `%USERPROFILE%\\bin;${F}-old`;
  const said = run([
    ...world,
    `& $put 'ExpandString' '${before}'`,
    onScratch(powershellInstall('creds', 'win-x64')),
    "& $show 'installed'",
    onScratch(powershellRemoveFromPath()),
    "& $show 'removed'",
  ]);
  assert.deepEqual(said, [`installed|ExpandString|${before};${F}`, `removed|ExpandString|${before}`]);
});
