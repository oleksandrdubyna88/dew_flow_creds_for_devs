// The runner's lifecycle (`scripts/run-tests.mjs`): the record it exports once, the audit by the EXACT exported record
// string after the suite returned, the process-tree completion policy, and the refusals. The runner's seams are
// `spawn`, `sweep`, `roots`, `record`, `confirm`, `timeoutMs`, `stdio` and `write`.
//
// Every scenario reads a PRIVATE root (made with `ownedDir`) through the `roots` seam, never the real temp root, and never
// runs the real start-of-run sweep: a runner test that swept the real root would be a test that deletes by itself.
//
// The tests that start a REAL `node --test` run on Linux and on the `windows-latest` job of `ci-extension.yml` (the
// extension job is ubuntu-only otherwise): the kill path is the one place a Windows-only defect can hide.
import assert from 'node:assert/strict';
import { test } from 'node:test';
import { formatOwner, readOwner } from '../../scripts/lib/leftovers.cjs';
import {
  ENDED, RECORD, exists, lines, me, nothingSwept, ownerWith, plant, privateRoot, runner, suite,
} from './runnerWorld';

test('a folder claimed by another record of the same user is not counted and not touched, though its owner segment is ours', async (t) => {
  const { runWithAudit } = await runner();
  const root = privateRoot(t);
  const other = formatOwner(ownerWith(process.ppid));
  assert.notEqual(other, RECORD, 'the premise: a different record of the same owner');
  const log = lines();
  let sibling = '';
  const code = await runWithAudit([], { spawn: suite(0, () => { sibling = plant(root, 'sibling', other); }), roots: [root], confirm: ENDED, sweep: nothingSwept, write: log.write });

  assert.equal(code, 0, 'nothing of this run was left');
  assert.ok(exists(sibling) && exists(`${sibling}.owner`), 'a concurrent run\'s folder survives the audit');
  const claim = readOwner(sibling, 'folder');
  assert.ok(claim !== null && !('unreadable' in claim), 'the other record is a readable claim');
  assert.equal(claim.owner, me, 'the owner segment IS ours: an audit that compared it alone would have removed this folder');
  assert.deepEqual(log.seen, []);
});

test('an owner-form folder with no claim is listed and never touched, and does not change a passing verdict', async (t) => {
  const { runWithAudit } = await runner();
  const root = privateRoot(t);
  const log = lines();
  let unmarked = '';
  const code = await runWithAudit([], { spawn: suite(0, () => { unmarked = plant(root, 'nobody'); }), roots: [root], confirm: ENDED, sweep: nothingSwept, write: log.write });

  assert.equal(code, 0);
  assert.ok(exists(unmarked));
  assert.ok(log.seen.some((line) => line.includes('unmarked:') && line.includes(unmarked)));
});


