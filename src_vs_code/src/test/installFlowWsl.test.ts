import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadEachWithVscode } from './vscodeStub';
import { CredsAction, CredsProduct } from '../credsInstall';
import { REMOVE_FROM_WSL_CHOICE } from '../wslCliInstall';

// E2.6 of PLAN_creds_cli_reachable_from_every_caller_E2.md, through the real `installFlow.applyInstallChoice` (PR #465
// review): *Remove from WSL…* shares its first word with *Remove creds*, which deletes the Windows binary. The menu's
// choice is matched by its text, so the order of the two branches is the whole guarantee.

type Apply = (host: unknown, product: unknown, rid: string, action: CredsAction, picked: string) => Promise<void>;

function world(): { apply: Apply; cli: CredsProduct; calls: string[] } {
  const calls: string[] = [];
  const stub = {
    window: {
      showInformationMessage: (text: string) => {
        calls.push(`info ${text}`);
        return Promise.resolve(undefined);
      },
    },
  };
  const mocks = {
    './binaryInstaller': {
      removeInstall: () => {
        calls.push('removeInstall');
        return Promise.resolve();
      },
      binaryPath: () => ({ fsPath: 'C:\\storage\\bin\\creds.exe' }),
      performInstall: () => Promise.reject(new Error('not expected')),
    },
    './wslCliSetup': {
      offerWslCleanup: () => {
        calls.push('offerWslCleanup');
        return Promise.resolve();
      },
      setUpCliInWsl: () => Promise.reject(new Error('not expected')),
      offerCliInWsl: () => Promise.reject(new Error('not expected')),
    },
  };
  // One graph: installFlow compares the product by identity, so CREDS_CLI must come from the same load.
  const [flow, install] = loadEachWithVscode(['../installFlow', '../credsInstall'], stub, mocks) as [{ applyInstallChoice: Apply }, { CREDS_CLI: CredsProduct }];
  return { apply: flow.applyInstallChoice, cli: install.CREDS_CLI, calls };
}

const INSTALLED: CredsAction = { kind: 'installed', version: '0.7.0' };
const HOST = { storage: { fsPath: 'C:\\storage' }, state: {} };

test('Remove from WSL… cleans WSL only — it never reaches removeInstall, the Windows binary stays', async () => {
  const { apply, cli, calls } = world();

  await apply(HOST, cli, 'win-x64', INSTALLED, REMOVE_FROM_WSL_CHOICE);

  assert.deepEqual(calls, ['offerWslCleanup']);
});

test('Remove creds removes the Windows binary, then asks about WSL', async () => {
  const { apply, cli, calls } = world();

  await apply(HOST, cli, 'win-x64', INSTALLED, `Remove ${cli.label}`);

  assert.deepEqual(calls, ['removeInstall', `info ${cli.label} removed.`, 'offerWslCleanup']);
});
