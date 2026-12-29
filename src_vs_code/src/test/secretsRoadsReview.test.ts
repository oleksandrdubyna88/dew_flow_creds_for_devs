import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import type { CommandArg, EntityMetadata } from '../types';
import { arrowWorld, runCommandsModule, vaultOf } from './arrowWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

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
