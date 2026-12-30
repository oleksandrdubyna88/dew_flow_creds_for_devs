import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * The manifest is code — it decides what the user can actually reach — but nothing
 * compiles it, so a mistake in it fails silently at runtime rather than loudly at build.
 *
 * Both rules below come from a real one. `Set Backup Location…` was contributed with the
 * group `3_manage@0b`, VS Code expects a NUMBER after the `@`, and the item simply did not
 * appear in the menu. Nothing errored; the feature was just invisible.
 */

interface Manifest {
  contributes: {
    commands: { command: string; title: string; category?: string }[];
    // An entry is EITHER a command or a submenu — VS Code allows both, and the checks below
    // have to know that or they read a submenu as a command that does not exist.
    menus: Record<string, { command?: string; submenu?: string; when?: string; group?: string }[]>;
    submenus?: { id: string; label: string }[];
    configuration: { properties: Record<string, unknown> };
  };
}

const manifest: Manifest = JSON.parse(
  fs.readFileSync(path.join(__dirname, '..', '..', 'package.json'), 'utf8'),
);




/**
 * Settings a repository must never be able to set.
 *
 * A setting with no `scope` is `window`-scoped, and a window-scoped setting is read from
 * `.vscode/settings.json` too — which a repository ships. So whatever a trusted repository can set
 * here, it sets for the person who opened it. `machine` keeps VS Code from reading the value out of
 * workspace and folder settings at all; `restricted` adds the Workspace Trust refusal on top.
 *
 * Each of these is something the setting's reader ACTS on:
 * - the three relay settings decide whether, and which program, runs inside WSL as the user;
 * - the two grant settings are the bounds on how long, and how often, an AI agent's token works;
 * - `autoLockMinutes` is what bounds a long SSH login window (a window lasts at most until the vault locks);
 * - `acceptSelfSignedDatabaseCertificates` decides whether a stored database password may go to a server that no public CA vouches for.
 *
 * Add a new security-relevant setting to this list — one line — and it is covered.
 */
const REPOSITORY_MUST_NOT_SET = [
  'credSshManager.wslAgentRelay',
  'credSshManager.wslRelayCommand',
  'credSshManager.wslRelayDistros',
  'credSshManager.agentGrantIdleMinutes',
  'credSshManager.agentGrantMaxCalls',
  'credSshManager.autoLockMinutes',
  'credSshManager.acceptSelfSignedDatabaseCertificates',
];

/**
 * A listed setting passes in EITHER of two ways. `machine` + `restricted`: the value is never read from workspace and
 * folder settings, and Workspace Trust adds its refusal. `application`: the same two exclusions, and a Remote
 * (SSH / WSL / container) settings value is refused as well. `autoLockMinutes` is the `application` one on purpose —
 * `machine` would silently stop Settings Sync of a setting people already sync (the extension is `extensionKind:
 * ["ui"]`, so `machine` and `application` both ignore workspace and folder values), and `restricted` adds nothing once
 * workspace values are ignored (#197 E3.3 and its review).
 */
type Scoped = { scope?: string; restricted?: boolean } | undefined;

function isMachineRestricted(setting: Scoped): boolean {
  return setting?.scope === 'machine' && setting.restricted === true;
}

function keepsRepositoriesOut(setting: Scoped): boolean {
  return setting?.scope === 'application' || isMachineRestricted(setting);
}

test('settings a repository must not set are machine-scoped and restricted, or application-scoped', () => {
  const properties = manifest.contributes.configuration.properties as Record<
    string,
    { scope?: string; restricted?: boolean } | undefined
  >;

  const offenders = REPOSITORY_MUST_NOT_SET.filter((key) => !keepsRepositoriesOut(properties[key])).map(
    (key) => `${key} (scope: ${String(properties[key]?.scope)}, restricted: ${String(properties[key]?.restricted)})`,
  );

  assert.deepEqual(offenders, []);
});
