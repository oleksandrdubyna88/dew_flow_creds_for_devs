import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { BINDABLE_FIELDS } from '../envBinding';
import { lockSecret } from '../secretEnvelope';
import { EntityMetadata } from '../types';

/**
 * Putting a bound secret into the terminal environment (audit A3).
 *
 * <p>This is the one module whose job is to move a secret OUT of the vault and into every
 * terminal opened afterwards, persisted across reloads — so what it does and does not write
 * is a security property, and it had no test at all.</p>
 *
 * <p>Three promises are pinned here. Each bound field reads from its own source, so a binding
 * never hands out the wrong secret. A name bound to something that is not stored writes
 * NOTHING, rather than an empty variable that reads as "this is set, and empty". And a name
 * that stops being bound is DELETED, because a variable that outlives its binding is a secret
 * in every future terminal that nothing in the UI still mentions.</p>
 */

type EnvApply = typeof import('../envApply');

/** VS Code's environment collection, as much of it as this module touches. */
function envCollection(): {
  replaced: Record<string, string>;
  deleted: string[];
  description?: string;
  replace(name: string, value: string): void;
  delete(name: string): void;
} {
  const self = {
    replaced: {} as Record<string, string>,
    deleted: [] as string[],
    description: undefined as string | undefined,
    replace(name: string, value: string): void {
      self.replaced[name] = value;
    },
    delete(name: string): void {
      self.deleted.push(name);
    },
  };
  return self;
}

/** Just the getters `bindableFieldValue` calls, each answering something distinguishable. */
function storage(over: Record<string, string | undefined> = {}): unknown {
  const values: Record<string, string | undefined> = {
    password: 'THE-PASSWORD',
    privateKey: 'THE-PRIVATE-KEY',
    dbConnection: 'postgresql://user:THE-DB-PASSWORD@host:5432/db',
    ...over,
  };
  return {
    getPassword: () => Promise.resolve(values.password),
    getPrivateKey: () => Promise.resolve(values.privateKey),
    getDbConnection: () => Promise.resolve(values.dbConnection),
  };
}

function details(over: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id: 'e1', name: 'prod', isSshEnabled: false, publicKey: 'THE-PUBLIC-KEY', ...over };
}

const envApply = (): EnvApply => loadWithVscode<EnvApply>('../envApply', {});

test('every bindable field reads from its OWN source', async () => {
  // A field reading the wrong source would put one secret under another's name — the kind of
  // mistake that looks fine until the variable is used somewhere it should not have reached.
  const mod = envApply();
  const got: Record<string, string | undefined> = {};
  for (const field of BINDABLE_FIELDS) {
    got[field] = await mod.bindableFieldValue(storage() as never, 'acc', details(), field);
  }

  assert.deepEqual(got, {
    password: 'THE-PASSWORD',
    privateKey: 'THE-PRIVATE-KEY',
    publicKey: 'THE-PUBLIC-KEY',
    dbConnection: 'postgresql://user:THE-DB-PASSWORD@host:5432/db',
    dbPassword: 'THE-DB-PASSWORD',
  });
});

test('a name that stops being bound is DELETED, so no secret outlives its binding', async () => {
  // The failure this prevents: rename the variable, and the old name keeps injecting the
  // secret into every future terminal while nothing in the UI mentions it any more.
  const env = envCollection();

  await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({ envBindings: { password: 'NEW_NAME_KEY' } }),
    { password: 'OLD_NAME_KEY' },
  );

  assert.deepEqual(env.deleted, ['OLD_NAME_KEY']);
  assert.deepEqual(env.replaced, { NEW_NAME_KEY: 'THE-PASSWORD' });
});

/**
 * A binding that stops being readable takes its variable WITH it.
 *
 * <p>`staleEnvNames` covers the name that stopped being bound. This is the other half, and it is
 * the one with a secret in it: the name is still bound, and the value behind it has become
 * unreadable — the entry was given a PIN, its password was woven, the secret was cleared. The
 * collection persists across reloads, so leaving the last value there hands every terminal opened
 * afterwards a secret the policy has just refused to hand anybody, and the notice says "withheld"
 * about a variable that is still set. Found by the automated reviewer on the pull request.</p>
 */
test('a binding whose value became unreadable has its variable deleted, not left at the old secret', async () => {
  const locked = await lockSecret('THE-PASSWORD', 'acc', 'correct-horse-battery');
  const withheldEnv = envCollection();

  const refused = await envApply().applyEnvBindings(
    withheldEnv as never,
    storage({ password: locked }) as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
  );

  assert.deepEqual(withheldEnv.replaced, {}, 'nothing is written for a PIN-locked value');
  assert.deepEqual(withheldEnv.deleted, ['PROD_PW'], 'and the variable it used to hold is removed');
  assert.equal(refused.withheld[0]?.name, 'PROD_PW');

  // The same for a value that is simply gone: a cleared password must not leave the old one set.
  const goneEnv = envCollection();

  await envApply().applyEnvBindings(
    goneEnv as never,
    storage({ password: undefined }) as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
  );

  assert.deepEqual(goneEnv.replaced, {});
  assert.deepEqual(goneEnv.deleted, ['PROD_PW']);
});

/**
 * A protected entry is refused on its MARK as well as on its wrap.
 *
 * <p>The wrap is the truth and stays the primary test — a mark can be absent from an entry whose
 * values are locked. But the mark catches a state the wrap cannot: an entry marked protected whose
 * stored value is, at this instant, plaintext. That state is reachable today, because the EDIT path
 * writes a newly typed secret and never re-seals it (the automated reviewer found that separately,
 * and it has its own plan). Without this, editing a PIN-protected entry would hand its new password
 * to every terminal opened afterwards — the exact promise this change exists to keep. Refusing on
 * either signal cannot under-refuse; it can only refuse something the wrap would have allowed.</p>
 */
test('an entry MARKED as PIN-protected is refused even while its stored value is still plaintext', async () => {
  const env = envCollection();

  const result = await envApply().applyEnvBindings(
    env as never,
    storage() as never, // plain values: the state an edit leaves behind before any re-seal
    'acc',
    details({ envBindings: { password: 'PROD_PW' }, pinProtected: true }),
    undefined,
    { password: 'JUST-TYPED' },
  );

  assert.deepEqual(env.replaced, {}, 'neither the stored value nor the one the form just carried');
  assert.deepEqual(env.deleted, ['PROD_PW']);
  assert.match(String(result.withheld[0]?.reason), /PIN/);
});

test('removing every binding deletes every name it used to write', async () => {
  const env = envCollection();

  const { written } = await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({ envBindings: undefined }),
    { password: 'PROD_PW', dbPassword: 'PROD_DB' },
  );

  assert.deepEqual(written, []);
  assert.deepEqual(env.deleted.sort(), ['PROD_DB', 'PROD_PW']);
});

test('a woven password is WITHHELD with the woven reason', async () => {
  const env = envCollection();

  const result = await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' }, passwordWoven: true }),
  );

  assert.deepEqual(result.written, []);
  assert.equal(result.withheld[0]?.name, 'PROD_PW');
  assert.match(result.withheld[0]?.reason ?? '', /woven with a decoy/);
  assert.deepEqual(env.replaced, {});
});

test('a value the save HOLDS is WITHHELD while storage holds a locked one — the PIN outranks the binding wherever the value came from', async () => {
  // The code round's finding (2026-09-12): the held road consulted the woven refusal alone, so a
  // PIN-protected entry's plaintext, carried in memory by the save, went into the collection and
  // every later terminal read it without the PIN. The stored reading carries EVERY refusal; a held
  // value may stand in for it only when it is not one — and the reason is the storage path's own.
  const env = envCollection();
  const locked = await lockSecret('THE-PASSWORD', 'acc', 'correct-horse-battery');

  const result = await envApply().applyEnvBindings(
    env as never,
    storage({ password: locked }) as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
    undefined,
    { password: 'FROM-THE-FORM' },
  );

  assert.deepEqual(result.written, [], 'the held plaintext was written over a sealed slot');
  assert.equal(result.withheld[0]?.name, 'PROD_PW');
  assert.match(result.withheld[0]?.reason ?? '', /protected with its own PIN/);
  assert.deepEqual(env.replaced, {});
});

/**
 * The allow rule (owner's follow-up of 2026-12-06): a binding is window-wide, so a name that is not plainly a secret's is refused
 * by default. A binding stored by an earlier build under such a name is REPORTED, by name and with the reason, and writes nothing:
 * it is never dropped without a word. A normal name still works.
 */
test('a stored binding whose name is not a secret\'s (an unknown option-like name) is withheld and named, never dropped silently; a normal name is written', async () => {
  const refused = envCollection();
  const said = await envApply().applyEnvBindings(refused as never, storage() as never, 'acc', details({ envBindings: { password: 'FOO_OPTIONS' } }));
  assert.deepEqual(refused.replaced, {}, 'nothing was written under the unknown name');
  assert.deepEqual(said.withheld.map((one) => one.name), ['FOO_OPTIONS']);
  assert.match(said.withheld[0].reason, /is not a name for a secret.*rename the binding/s);

  for (const [field, name] of [['password', 'OPENAI_API_KEY'], ['password', 'PROD_PW']] as const) {
    const env = envCollection();
    const ok = await envApply().applyEnvBindings(env as never, storage() as never, 'acc', details({ envBindings: { [field]: name } }));
    assert.deepEqual(ok.withheld, [], name);
    assert.deepEqual(Object.keys(env.replaced), [name], `${name} is written`);
  }
});
