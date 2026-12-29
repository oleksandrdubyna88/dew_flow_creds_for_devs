import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * The corporate-roles half is wired, and a scan says so.
 *
 * <p>This repository has shipped a corporate feature whose resolver was never assigned, with a
 * green suite (`orgRecoveryWiring.test.ts` tells the story). The unit tests here supply their own
 * hosts — a `refreshOrgPolicy` that nobody calls passes every one of them — so, exactly as that
 * file does, this checks that production code MAKES the calls, without caring what they do.</p>
 */

const ROOT = path.join(__dirname, '..', '..');
const SRC = path.join(ROOT, 'src');

function productionSources(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'test' ? [] : productionSources(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

/** Every production file that mentions `needle`, excluding the one that defines it. */
function callersOf(needle: string, definedIn: string): string[] {
  return productionSources(SRC)
    .filter((file) => path.basename(file) !== definedIn)
    .filter((file) => fs.readFileSync(file, 'utf8').includes(needle));
}



test('the policy refresh has a production caller — otherwise the tree never learns a role', () => {
  // A file that IMPORTS the module and calls it. `host.refreshOrgPolicy(...)` in the commands
  // module is a call through a host field and passed the naive check while the readiness loop
  // still called nothing — watched on 2026-09-06, which is why the import is required.
  const wired = callersOf('refreshOrgPolicy(', 'orgPolicyRefresh.ts').filter((file) =>
    /from '\.\.?\/(?:.*\/)?orgPolicyRefresh'/.test(fs.readFileSync(file, 'utf8')),
  );
  assert.notDeepEqual(
    wired,
    [],
    'refreshOrgPolicy has no production caller — orgPolicy stays empty and every account is a member',
  );
});
