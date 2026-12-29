import assert from 'node:assert/strict';
import { stored as mint } from '../storedSecret';
import { test } from 'node:test';
import { automaticOpener, fieldReadingOf } from '../secretOpener';
import { lockSecret, plainSecret, readSecret } from '../secretEnvelope';

/**
 * The three reads `secretOpener.ts` gained for the typed-secrets plan (§2.3): the one adapter from an
 * opener's answer to an automatic consumer's, and the two owner-less reads the scans use. Each is
 * asked about the five things a slot can hold — absent, plain, woven, sealed, damaged — because a
 * wrong default for any one of them is the defect class the plan exists for (D7).
 */

const ACCOUNT = 'a1';
const OWNER = { id: 'e1', name: 'prod db' };

/** The five stored forms, each checked against the real parser so a fixture cannot be silently misread. */
async function forms(): Promise<Record<'plain' | 'woven' | 'sealed' | 'damaged', string>> {
  const all = {
    plain: 'hunter2',
    woven: plainSecret('hhuunntteerr22', true),
    sealed: await lockSecret('hunter2', ACCOUNT, '2468'),
    damaged: '{"v":1,"lock":{"wrap":',
  };
  assert.equal(readSecret(mint(all.plain)).kind, 'value');
  const woven = readSecret(mint(all.woven));
  assert.equal(woven.kind === 'value' && woven.woven, true);
  assert.equal(readSecret(mint(all.sealed)).kind, 'locked');
  assert.equal(readSecret(mint(all.damaged)).kind, 'corrupt');
  return all;
}

test('fieldReadingOf: an automatic opener\'s five answers become the three a consumer must tell apart', async () => {
  const f = await forms();
  const read = async (stored: string | undefined, owner: { id: string; name: string; pinProtected?: boolean } = OWNER) =>
    fieldReadingOf(await automaticOpener(owner, mint(stored), undefined));

  assert.deepEqual(await read(undefined), { kind: 'absent' }, 'absent is not a refusal');
  assert.deepEqual(await read(''), { kind: 'absent' }, 'an empty string is nothing, as every consumer already read it');
  assert.deepEqual(await read(f.plain), { kind: 'value', value: 'hunter2' });
  assert.deepEqual(await read(f.woven), { kind: 'value', value: 'hhuunntteerr22' }, 'a woven envelope is read as its value, as the opener always has');
  const sealed = await read(f.sealed);
  assert.equal(sealed.kind, 'withheld', 'a sealed value reached an automatic consumer');
  assert.match(sealed.kind === 'withheld' ? sealed.reason : '', /protected with its own PIN/);
  const marked = await read(f.plain, { ...OWNER, pinProtected: true });
  assert.equal(marked.kind, 'withheld', 'a marked entry\'s value in the clear reached an automatic consumer');
  const damaged = await read(f.damaged);
  assert.equal(damaged.kind, 'withheld', 'a damaged wrap reached an automatic consumer as text');
  assert.match(damaged.kind === 'withheld' ? damaged.reason : '', /cannot be read/);
});
