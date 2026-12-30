import * as vscode from 'vscode';
import { InstallTarget, Machine, REMOVE_FROM_PATH_TITLE, installScript, machinePicks, powershellRemoveFromPath } from '../installCommand';

/** The `vscode` half of *Copy install command for another machine…*: the two picks, the clipboard and the sentence after it. */

export interface MachineChoice {
  readonly label: string;
  readonly description: string;
  readonly machine: Machine;
}

/**
 * The install command for a machine this extension is NOT running on.
 *
 * <p>The two Install buttons install here. This is for a colleague's laptop, a jump box, a fresh container — anywhere a person
 * has a terminal and no VS Code. The script resolves the newest release itself and verifies the checksum, so what gets pasted
 * stays correct after this extension has moved on: see `installCommand.ts`.</p>
 */
export async function copyInstallScript(machines: readonly MachineChoice[]): Promise<void> {
  const target = await vscode.window.showQuickPick(
    [
      { label: 'creds', description: 'the terminal CLI' },
      { label: 'creds-mcp', description: 'the MCP server' },
      { label: REMOVE_FROM_PATH_TITLE, description: 'Windows PowerShell line. Deletes no file.' },
    ],
    { placeHolder: 'Which binary should the command install?' },
  );
  if (target === undefined) {
    return;
  }
  await (target.label === REMOVE_FROM_PATH_TITLE ? copyRemoveFromPath() : copyInstallFor(target.label as InstallTarget, machines));
}

async function copyRemoveFromPath(): Promise<void> {
  await vscode.env.clipboard.writeText(powershellRemoveFromPath());
  void vscode.window.showInformationMessage(
    'Copied a PowerShell command that removes the creds folder from your user PATH. It deletes no file.',
  );
}

async function copyInstallFor(target: InstallTarget, machines: readonly MachineChoice[]): Promise<void> {
  const machine = await vscode.window.showQuickPick(machinePicks(target, machines), {
    placeHolder: 'Which machine will run it?',
  });
  if (machine === undefined) {
    return;
  }
  await vscode.env.clipboard.writeText(installScript(target, machine.machine));
  void vscode.window.showInformationMessage(
    `Copied a ${machine.machine.os === 'linux' ? 'bash' : 'PowerShell'} command for ` +
      `${target} on ${machine.label}. It finds the newest release itself and checks the ` +
      'download before installing.',
  );
}
