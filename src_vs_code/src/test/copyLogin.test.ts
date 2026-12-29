import assert from 'node:assert/strict';
import { test } from 'node:test';
import { EntityMetadata } from '../types';
import { loadWithVscode } from './vscodeStub';

const credential = (id: string, extra: Partial<EntityMetadata> = {}): EntityMetadata => ({ id, name: id, isSshEnabled: false, kind: 'credential', ...extra });






// ---------- the click ----------

interface World {
  vscode: Record<string, unknown>;
  clip: string[];
  infos: string[];
  warnings: string[];
}

function world(): World {
  const w: World = { vscode: {}, clip: [], infos: [], warnings: [] };
  w.vscode = {
    env: { clipboard: { writeText: (text: string) => { w.clip.push(text); return Promise.resolve(); } } },
    window: {
      showInformationMessage: (text: string) => { w.infos.push(text); return Promise.resolve(undefined); },
      showWarningMessage: (text: string) => { w.warnings.push(text); return Promise.resolve(undefined); },
    },
  };
  return w;
}

type CopyLogin = typeof import('../copyLogin');

/** `admit` answers what the test says; `openedText` UNSEALS a `SEALED:` value, so a path that skipped it would copy the wrapper. */
function load(w: World, admission: unknown = { kind: 'in', released: [], conflicts: [] }): CopyLogin {
  return loadWithVscode<CopyLogin>('../copyLogin', w.vscode, {
    './pinAdmission': {
      admit: () => Promise.resolve(admission),
      openedText: (value: string | undefined) => Promise.resolve(value?.replace(/^SEALED:/, '')),
    },
  });
}

/** The storage a click reads: the keychain's fields, and the STORED node (what a sync may have changed since the row was drawn). */
const keychain = (fields: string | undefined, storedNode?: EntityMetadata): never =>
  ({ getFieldsRaw: () => Promise.resolve(fields), getNode: () => (storedNode === undefined ? undefined : { details: storedNode }) }) as never;

test('a declined PIN copies nothing and says nothing more; a wrong PIN shows the gate\'s own reason', async () => {
  const declined = world();
  assert.equal(await load(declined, { kind: 'declined' }).copyEntryLogin(keychain(JSON.stringify({ login: 'me' })), 'acc', credential('s', { pinProtected: true })), false);
  assert.deepEqual([declined.clip, declined.infos, declined.warnings], [[], [], []]);

  const refused = world();
  const gate = { kind: 'refused', reason: 'That PIN does not open "s".' };
  assert.equal(await load(refused, gate).copyEntryLogin(keychain(JSON.stringify({ login: 'me' })), 'acc', credential('s', { pinProtected: true })), false);
  assert.deepEqual(refused.clip, []);
  assert.deepEqual(refused.warnings, ['That PIN does not open "s".']);
});


