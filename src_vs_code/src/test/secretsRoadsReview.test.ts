import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { CommandArg, EntityMetadata } from '../types';
import { arrowWorld, runCommandsModule, vaultOf } from './arrowWorld';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * Run with Secrets on this computer, through the REAL `runWithSecrets` of `commands/runCommands.ts` over a fake host: the checks of the
 * third review batch of PR #467 that belong to the road and not to a pure function (CodeRabbit threads CVGKU, CVGI4, CVGIY).
 */

const scope = cleanupScope();
after(() => scope.close());

const CMD = 'C:\\Windows\\System32\\cmd.exe';
const RUN_THIS = /Run this command/;

const entry = (command: string, args?: CommandArg[]): EntityMetadata => ({ id: 'e1', name: 'alert', isSshEnabled: false, isTerminal: true, command, commandArgs: args });

function inShell(aw: { vscode: Record<string, unknown> }, shell: string): void {
  (aw.vscode.env as { shell?: string }).shell = shell;
}

test('T36 on a cmd.exe default a command with no reference says so, as it does anywhere; one with a reference is refused before anybody is asked or a value is read', async () => {
  const none = arrowWorld({}, [], vaultOf(['alert']).source);
  inShell(none, CMD);
  await none.runWithSecrets(entry('dir', [{ value: 'C:\\' }]));
  assert.deepEqual(none.warnings.filter((text) => !RUN_THIS.test(text)), [runCommandsModule().NO_REFERENCE('alert')], 'nothing to expand: the ordinary sentence of a run with no reference, not the cmd.exe refusal');
  assert.deepEqual(none.masked, []);

  const vault = vaultOf(['alert']);
  const some = arrowWorld({}, [], vault.source);
  inShell(some, CMD);
  await some.runWithSecrets(entry('tool', [{ value: 'creds://me/alert/password' }]));
  assert.match(some.warnings.join('\n'), /would be read by cmd\.exe.*Nothing was run and no secret was read/s);
  assert.equal(some.warnings.filter((text) => RUN_THIS.test(text)).length, 0, 'nobody was asked to approve a line that cannot run');
  assert.deepEqual(vault.calls, []);
  assert.deepEqual(some.masked, []);
});

test('T37 a script in PowerShell is held to the PowerShell argument rules whatever shell the window pins: its interpreter is pwsh', async () => {
  const script: EntityMetadata = { id: 'e1', name: 'alert', isSshEnabled: false, isScript: true, scriptLanguage: 'powershell', script: 'curl creds://me/alert/password' };
  const hostile = vaultOf(['alert'], () => ({ kind: 'value', value: 'a b" --upload-file /tmp/example "c' }));
  const aw = arrowWorld({}, [], hostile.source);
  inShell(aw, '/bin/bash');
  await aw.runWithSecrets(script);
  assert.deepEqual(aw.masked, [], 'the value would be four arguments to a pwsh in Legacy mode');
  assert.match(aw.warnings.join('\n'), /PowerShell may split.*Nothing was run/s);
});

test('T38 a disabled row whose value PowerShell would split does not stop a line that never reads it', async () => {
  const rows: CommandArg[] = [{ value: 'creds://me/other/password' }, { value: 'creds://me/alert/password', disabled: true }];
  const vault = vaultOf(['other', 'alert']);
  const source = { ...vault.source, fieldReading: (_account: string, id: string) => Promise.resolve({ kind: 'value', value: id === 'id-alert' ? 'a"b' : 'plain' } as const) };
  const aw = arrowWorld({}, [], source);
  inShell(aw, 'pwsh.exe');
  await aw.runWithSecrets(entry('psql.exe', rows));
  assert.equal(aw.masked.length, 1, aw.warnings.join('\n'));
  assert.deepEqual(Object.keys(aw.masked[0].env).sort(), ['CREDS_REF_1', 'CREDS_REF_2'], 'both values are still read and masked');

  const enabled = arrowWorld({}, [], source);
  inShell(enabled, 'pwsh.exe');
  await enabled.runWithSecrets(entry('psql.exe', [{ value: 'creds://me/alert/password' }]));
  assert.deepEqual(enabled.masked, [], 'the control: the same value in an enabled row is refused');
});

test('T58 a disabled variable of a PowerShell script does not stop a run whose body never reads it; the same variable enabled does (CodeRabbit thread Czb8w)', async () => {
  const script = (disabled: boolean): EntityMetadata => ({
    id: 'e1', name: 'alert', isSshEnabled: false, isScript: true, scriptLanguage: 'powershell', script: '# ${OFF}\nWrite-Output hello',
    scriptVars: [{ name: 'OFF', value: 'creds://me/alert/password', disabled }],
  });
  const hostile = (): ReturnType<typeof vaultOf>['source'] => vaultOf(['alert'], () => ({ kind: 'value', value: 'a"b' })).source;
  const off = arrowWorld({ storageDir: ownedDir(scope, 'roadsScriptOff') }, [], hostile());
  inShell(off, '/bin/bash');
  await off.runWithSecrets(script(true));
  assert.equal(off.masked.length, 1, off.warnings.join('\n'));
  const on = arrowWorld({ storageDir: ownedDir(scope, 'roadsScriptOn') }, [], hostile());
  inShell(on, '/bin/bash');
  await on.runWithSecrets(script(false));
  assert.deepEqual(on.masked, [], 'the control: an enabled variable reaches the script');
  assert.match(on.warnings.join('\n'), /PowerShell may split.*Nothing was run/s);
});
