import assert from 'node:assert/strict';
import { test } from 'node:test';
import type { FieldReading } from '../fieldReading';
import type { SecretRefField } from '../secretRef';
import { EntityMetadata } from '../types';
import { ACCOUNT, clickVscode, memoryStorage, seedEntry, sinks } from './pinWorld';
import { loadWithVscode } from './vscodeStub';

/**
 * What a `creds://` reference reads — D7 of the entry-PIN plan, over the real vault.
 *
 * <p>A reference is resolved by nobody in particular: a terminal, a config, an agent's command line.
 * So it is automatic, and a protected entry's value must come back WITHHELD with the sentence — never
 * as the envelope, and never as "absent". Until 1.12 the note of a protected entry resolved to its
 * envelope, and its one-time code read as "there is no seed".</p>
 */

const SEED = 'otpauth://totp/GitHub:me?secret=JBSWY3DPEHPK3PXP&issuer=GitHub';

async function read(field: SecretRefField, slots: Record<string, string>, pinProtected: boolean): Promise<FieldReading> {
  const s = sinks();
  const stub = clickVscode([], s);
  const storage = memoryStorage(stub);
  const details = { id: 'e1', name: 'prod', kind: 'credential', isSshEnabled: false, pinProtected } as EntityMetadata;
  await seedEntry(storage, details, slots);
  const { entityFieldReading } = loadWithVscode<typeof import('../entityFieldReading')>('../entityFieldReading', stub);
  const reading = await entityFieldReading(storage, ACCOUNT, 'e1', field);
  assert.equal(s.boxes, 0, 'a reference never prompts');
  return reading;
}

test('an unprotected note and code still resolve', async () => {
  assert.deepEqual(await read('notes', { notes: 'the runbook' }, false), { kind: 'value', value: 'the runbook' });
  const code = await read('totp', { 'one-time-code seed': SEED }, false);
  assert.match(code.kind === 'value' ? code.value : '', /^\d{6}$/);
});

test('a creds:// reference to a DAMAGED note or seed is withheld as damaged, never resolved to the wrap', async () => {
  // Typed-secrets plan T3: the note and the seed read through `automaticOpener` + `fieldReadingOf`.
  // Before, a damaged note resolved to its text, and a damaged seed read as "there is no seed".
  const damaged = '{"v":1,"lock":{"wrap":';
  const note = await read('notes', { notes: damaged }, false);
  const code = await read('totp', { 'one-time-code seed': damaged }, false);

  assert.equal(note.kind, 'withheld', `the note resolved to ${JSON.stringify(note).slice(0, 60)}`);
  assert.match(note.kind === 'withheld' ? note.reason : '', /"prod" holds a protected value that cannot be read/);
  assert.equal(code.kind, 'withheld', `the code resolved to ${JSON.stringify(code)}`);
});
