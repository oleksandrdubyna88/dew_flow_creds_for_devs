import { test } from 'node:test';
import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { powershellInstall } from '../installCommand';

/**
 * The copied Windows install command, run by a real PowerShell that is given it LINE BY LINE, as a terminal may give it a paste.
 *
 * Every command that reaches the network, the disk or the user's PATH is replaced by a function of the same name. `Copy-Item`, the
 * first step that installs anything, says so and ends the process, so the line that writes PATH is never reached, whatever the
 * script does.
 */
const powershell = ['powershell.exe', 'pwsh'].find(
  (program) => spawnSync(program, ['-NoProfile', '-Command', 'exit 0'], { stdio: 'ignore', timeout: 60_000 }).status === 0,
);

function pasted(publishedSum: string): string {
  const world = [
    // First, or 5.1 loads it on demand later and its own Get-FileHash, a function there, replaces the one below.
    'Import-Module Microsoft.PowerShell.Utility',
    "$env:TEMP = 'temp'; $env:LOCALAPPDATA = 'local'",
    "function Invoke-RestMethod { [pscustomobject]@{ assets = @([pscustomobject]@{ name = 'creds-9.9.9-win-x64.zip'; browser_download_url = 'u' }) } }",
    'function Invoke-WebRequest { }',
    'function New-Item { }',
    `function Get-Content { '${publishedSum}  creds.zip' }`,
    "function Get-FileHash { [pscustomobject]@{ Hash = 'AAAA' } }",
    'function Expand-Archive { }',
    "function Get-ChildItem { [pscustomobject]@{ FullName = 'creds.exe' } }",
    "function Copy-Item { Write-Output 'INSTALLED'; exit 0 }",
  ];
  const input = `${[...world, powershellInstall('creds', 'win-x64')].join('\n')}\n\n`;
  const run = spawnSync(powershell as string, ['-NoProfile', '-NonInteractive', '-Command', '-'], { input, encoding: 'utf8', timeout: 60_000 });
  return `${run.stdout}${run.stderr}`;
}

test('a download whose checksum does not match is not installed, however the command was pasted', { skip: powershell === undefined && 'no PowerShell on this machine' }, () => {
  assert.match(pasted('aaaa'), /INSTALLED/, 'the control: a matching download does get that far');

  const refused = pasted('bbbb');
  assert.match(refused, /checksum mismatch/);
  assert.doesNotMatch(refused, /INSTALLED/);
});
