import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { sshLinkOf } from '../remoteLaunch';
import { EntityMetadata } from '../types';
import { L, folderWorld, named, session } from './folderWorld';
import { memoryTrust } from './vpnWorld';
import { cleanupScope } from '../../scripts/lib/leftovers.cjs';

/**
 * E1.S1 of `PLAN_terminal_command_over_ssh.md`: EVERY road that runs a Terminal entry refuses a linked one with the one
 * sentence, before any question, dependency, secret read or spawn. The shape of `commandNameRoads.test.ts`.
 */

const scope = cleanupScope();
after(() => scope.close());




/** E2.S1: the arrow and Copy Command have a road; `s1` is not in these worlds, so a linked entry says `sshLinkOf`'s missing-entry sentence. */
const MISSING = (e: EntityMetadata): string => {
  const link = sshLinkOf(e, () => undefined);
  assert.equal(link.kind, 'refused');
  return (link as { reason: string }).reason;
};

// ---- the folder run -------------------------------------------------------------------------------------------



test('a_folder_run_types_the_other_rows_and_reports_the_linked_one', async () => {
  const w = folderWorld([session('a'), { ...session('b'), sshEntityId: 's1' }]);
  await w.click();
  assert.deepEqual(named(w, 'a').map((t) => t.sent), [[L('a')]]);
  assert.deepEqual(named(w, 'b'), []);
  assert.ok(w.infos.concat(w.warnings).join('\n').includes(MISSING({ ...session('b'), sshEntityId: 's1' }).replace(/\.$/u, '')), w.infos.concat(w.warnings).join('\n'));
});



void memoryTrust;
