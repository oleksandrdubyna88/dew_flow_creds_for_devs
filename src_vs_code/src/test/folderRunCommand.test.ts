import assert from 'node:assert/strict';
import { test } from 'node:test';
import { isCommandTrusted } from '../commandTrust';
import { NO_FOLDER_TARGET } from '../folderRun';
import { FOLDER, L, T, choose, clickAndWait, folderWorld, held, modalNumber, named, needing, session, step } from './folderWorld';




test('a_dismissed_modal_runs_nothing_and_trusts_nothing', async () => {
  const fresh = folderWorld([session('a')], { modal: 'dismiss' });
  const known = folderWorld([session('a')], { modal: 'dismiss', trusted: [['a', L('a')]] });

  await fresh.click();
  await known.click();

  assert.equal(fresh.terminals.length, 0);
  assert.equal(isCommandTrusted(fresh.trust, 'a', L('a')), false);
  assert.deepEqual(fresh.infos, []);
  assert.equal(known.terminals.length, 0, 'a trusted line is not typed past a dismissal either');
});

test('an_open_row_whose_terminal_closed_under_run_is_not_run_saying_so', async () => {
  const w = held([session('a'), session('o')], { preopened: [T('o')] });
  const { done, modal } = await clickAndWait(w);

  w.exit(w.live[T('o')]);
  choose(modal, 'first');
  await done;

  assert.deepEqual(named(w, 'o').map((t) => t.sent), [[]], 'Run approved no line for it');
  assert.equal(isCommandTrusted(w.trust, 'o', L('o')), false);
  assert.deepEqual(w.infos, [`Typed 1 of 2 in "${FOLDER}". Not run: o — its terminal closed while the picker was open, and Run approved no line for it. Typed: a.`]);
  assert.doesNotMatch(w.infos[0], /already open/);
});

test('a_declined_chain_types_nothing_and_closes_nothing', async () => {
  const w = held([needing('o', 'dep')], { preopened: [T('o')], outside: [step('dep')], holdDialogs: /^(Run the entries|Before )/ });
  const done = w.click();

  choose(await modalNumber(w, 1), 'last');
  const second = await modalNumber(w, 2);
  assert.match(second.text, new RegExp(`^Before "${FOLDER}", these run in`));
  second.answer(undefined);
  await done;

  assert.deepEqual(named(w, 'o').map((t) => [t.sent, t.disposed]), [[[], 0]]);
});

// ---- Refusals, overlap, failures -----------------------------------------------------------------------------

test('the_handler_refuses_in_code', async () => {
  const any = folderWorld([session('a')], { folder: { folderType: 'any' } });
  const trashed = folderWorld([session('a')], { folder: { parentId: 'trash' }, trash: true });
  const none = folderWorld([session('a')]);
  const entry = folderWorld([session('a')]);

  await any.click();
  await trashed.click();
  await none.click(undefined);
  await entry.click({ kind: 'node', accountId: 'a1', node: { id: 'a', name: 'a', type: 'entity' } });

  for (const w of [any, trashed, none, entry]) {
    assert.equal(w.terminals.length, 0);
    assert.equal(w.warnings.length, 1);
    assert.equal(w.activity(), 1);
  }
  assert.match(any.warnings[0], /is not a Terminal folder/);
  assert.match(trashed.warnings[0], /is in the Trash/);
  assert.equal(none.warnings[0], NO_FOLDER_TARGET);
  assert.match(entry.warnings[0], /"a" is not a folder/);
});
