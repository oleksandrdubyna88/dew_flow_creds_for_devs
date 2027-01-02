import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as vscode from 'vscode';

import { describeError } from '../../describeError';
import { theServerLinkIsPostQuantum } from './serverLinkScenario';

/**
 * The scenarios that run INSIDE a real VS Code, against the extension as it ships (`scripts/run-host.cjs`, #501).
 *
 * <p>What a scenario is FOR: what a value cannot answer, and a person would notice broken at once: the extension activates in a real
 * extension host, registers every command its manifest promises, shows its view, keeps its own data in the editor's storage rather than
 * in the person's home, and marks this window's terminals with the variable creds-mcp reads to find the window. Everything a pure
 * function can answer stays a unit test.</p>
 *
 * <p>Offline and vault-free: the launcher gives the editor a HOME, a user-data folder and an extensions folder of the run's own, and no
 * OS keyring. With no account the extension makes no network call. `start.greet` (the `Hello` of a new saved session, #497) is not here:
 * the command is built only for a vault entry with agent access, an OAuth account and a consent answer, so it stays a unit test
 * (`sshSessionCommand.test.ts`).</p>
 *
 * <p>Why not `node:test`: inside an extension host the runner hands a pass or a fail back to the launcher by a thrown error. The lines
 * below REPORT; there is still one test framework in this repository.</p>
 */

const EXTENSION_ID = 'remsoftdev.creds-for-devs';

/** What the launcher (`run-host.cjs`) handed this host, by name. */
function given(name: 'CREDS_HOST_HOME' | 'CREDS_HOST_USER_DATA' | 'CREDS_HOST_OUT'): string {
  const value = process.env[name] ?? '';
  assert.ok(value !== '', `the launcher did not give this host ${name}: run the scenarios through scripts/run-host.cjs`);
  return value;
}

/** Waits until `ready` answers true, or fails with `what` after `ms`. */
async function until(ready: () => boolean, what: string, ms = 30_000): Promise<void> {
  const end = Date.now() + ms;
  while (!ready()) {
    assert.ok(Date.now() < end, `${what} (waited ${Math.round(ms / 1000)} s)`);
    await new Promise((wake) => { setTimeout(wake, 200); });
  }
}

/** The extension under test, activated: the plain sentence when it is not installed or its activation throws. */
async function activated(): Promise<vscode.Extension<unknown>> {
  const extension = vscode.extensions.getExtension(EXTENSION_ID);
  assert.ok(extension !== undefined, `the extension did not activate: ${EXTENSION_ID} is not installed in this editor`);
  try {
    await extension.activate();
  } catch (reason) {
    assert.fail(`the extension did not activate: its activate() threw ${reason instanceof Error ? reason.stack ?? reason.message : String(reason)}`);
  }
  assert.equal(extension.isActive, true, 'the extension did not activate: activate() returned and isActive is still false');
  return extension;
}

/** The commands the manifest declares. */
function declaredCommands(extension: vscode.Extension<unknown>): readonly string[] {
  const manifest = extension.packageJSON as { contributes?: { commands?: readonly { readonly command: string }[] } };
  return (manifest.contributes?.commands ?? []).map((one) => one.command);
}

/** Every command the manifest declares is registered once the extension is active: a declared command nobody registered throws on first press. */
async function everyCommandIsRegistered(): Promise<void> {
  const extension = await activated();
  const declared = declaredCommands(extension);
  assert.ok(declared.length > 0, 'the manifest declares no command: the scenario read the wrong package.json');
  const registered = new Set(await vscode.commands.getCommands(true));
  const missing = declared.filter((command) => !registered.has(command));
  assert.deepEqual(missing, [], `declared in package.json and not registered after activation: ${missing.join(', ')}`);
}

/** The activity-bar container opens and the view inside it takes focus: both commands exist only when the view is contributed and registered. */
async function theViewOpens(): Promise<void> {
  await activated();
  await vscode.commands.executeCommand('workbench.view.extension.credSshManager');
  await vscode.commands.executeCommand('credSshManagerView.focus');
}

/**
 * The extension keeps its data in the EDITOR'S storage of this run (its diagnostic log is written at activation), and nothing of it lands
 * in the home folder: no `.ssh`, no VS Code folder of a default profile. A person's real vault is never at stake in this suite.
 */
async function itsDataStaysInTheEditor(): Promise<void> {
  await activated();
  const storage = path.join(given('CREDS_HOST_USER_DATA'), 'User', 'globalStorage', EXTENSION_ID);
  await until(() => fs.existsSync(path.join(storage, 'logs')), `the extension wrote no diagnostic log under its storage ${storage}`);
  const home = given('CREDS_HOST_HOME');
  for (const folder of ['.ssh', path.join('.config', 'Code')]) {
    assert.equal(fs.existsSync(path.join(home, folder)), false, `activation wrote into the home folder: ${path.join(home, folder)} exists`);
  }
}

/** A new terminal of this window carries CREDS_WINDOW, the number creds-mcp reads to ask this window first; it is the extension host's pid. */
async function aTerminalIsMarkedForCredsMcp(): Promise<void> {
  await activated();
  const file = path.join(given('CREDS_HOST_OUT'), 'creds-window.txt');
  const terminal = vscode.window.createTerminal({ name: 'creds-window-probe', shellPath: '/bin/sh', shellArgs: ['-c', 'printf %s "$CREDS_WINDOW" > "$1.part" && mv "$1.part" "$1"', 'probe', file] });
  try {
    await until(() => fs.existsSync(file), 'the probe terminal never wrote its file');
    assert.equal(fs.readFileSync(file, 'utf8'), String(process.pid), 'a new terminal of this window does not carry CREDS_WINDOW=<the extension host pid>');
  } finally {
    terminal.dispose();
  }
}

const SCENARIOS: readonly { readonly name: string; readonly run: () => Promise<void> }[] = [
  { name: 'the extension activates and registers every command its manifest declares', run: everyCommandIsRegistered },
  { name: 'its view container opens and its view takes focus', run: theViewOpens },
  { name: 'its data stays in the editor\'s storage, never in the home folder', run: itsDataStaysInTheEditor },
  { name: 'a new terminal carries CREDS_WINDOW, the extension host\'s pid, for creds-mcp', run: aTerminalIsMarkedForCredsMcp },
  { name: 'the connection to a vault server is post-quantum, also through a proxy, and a proxy never answers for the server', run: theServerLinkIsPostQuantum },
];

/** One scenario, its outcome written to the host's log; the failure, if any, as a line. */
async function runOne(scenario: { readonly name: string; readonly run: () => Promise<void> }): Promise<string | undefined> {
  // The name BEFORE the run: a scenario that hangs is the last one named in the log.
  process.stdout.write(`  ...  ${scenario.name}\n`);
  try {
    await scenario.run();
    process.stdout.write(`  ok   ${scenario.name}\n`);
    return undefined;
  } catch (reason) {
    const why = describeError(reason);
    process.stdout.write(`  FAIL ${scenario.name}\n       ${why}\n`);
    return `${scenario.name}: ${why}`;
  }
}

/**
 * The entry test-electron calls. Throws when any scenario failed, or when there is none: an empty run is not a pass. When all passed it
 * writes `scenarios-passed` in CREDS_HOST_OUT, which the launcher requires: an editor that exits 0 before this point is no pass.
 */
export async function run(): Promise<void> {
  assert.ok(SCENARIOS.length > 0, 'no scenario to run');
  const failures: string[] = [];
  for (const scenario of SCENARIOS) {
    const failure = await runOne(scenario);
    if (failure !== undefined) failures.push(failure);
  }
  process.stdout.write(`real-editor scenarios: ${SCENARIOS.length - failures.length} of ${SCENARIOS.length} passed\n`);
  if (failures.length > 0) throw new Error(failures.join('\n'));
  fs.writeFileSync(path.join(given('CREDS_HOST_OUT'), 'scenarios-passed'), `${SCENARIOS.length}\n`);
}
