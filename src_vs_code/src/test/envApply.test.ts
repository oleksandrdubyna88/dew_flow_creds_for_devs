import * as assert from 'node:assert/strict';
import { stored } from '../storedSecret';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { BINDABLE_FIELDS, heldEnvValues } from '../envBinding';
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

test('the db password is parsed out of the connection string, not stored separately', async () => {
  const mod = envApply();

  assert.equal(
    await mod.bindableFieldValue(storage({ dbConnection: undefined }) as never, 'acc', details(), 'dbPassword'),
    undefined,
    'no connection string means no db password, rather than a crash',
  );
});

test('a bound field with a value is written, and the collection says who did it', async () => {
  const env = envCollection();

  const { written } = await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
  );

  assert.deepEqual(written, ['PROD_PW']);
  assert.deepEqual(env.replaced, { PROD_PW: 'THE-PASSWORD' });
  assert.equal(env.description, 'CredsForDevs: secrets exposed as terminal variables');
});

test('a name bound to something NOT stored writes nothing at all', async () => {
  // An empty variable reads as "this is set, and the secret is empty" — a shell script that
  // tests `-n "$PW"` then takes the wrong branch silently. Absent is the honest answer.
  const env = envCollection();

  const { written } = await envApply().applyEnvBindings(
    env as never,
    storage({ password: undefined }) as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
  );

  assert.deepEqual(written, []);
  assert.deepEqual(env.replaced, {});
  assert.equal(env.description, undefined, 'and it does not claim to have exposed anything');
});

test('an empty stored value is treated as nothing, not as a value', async () => {
  const env = envCollection();

  await envApply().applyEnvBindings(
    env as never,
    storage({ password: '' }) as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
  );

  assert.deepEqual(env.replaced, {});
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

test('a name still bound is not deleted just because it was there before', async () => {
  const env = envCollection();

  await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
    { password: 'PROD_PW' },
  );

  assert.deepEqual(env.deleted, [], 'unchanged bindings are left alone');
  assert.deepEqual(env.replaced, { PROD_PW: 'THE-PASSWORD' });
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

test('several bindings are written together, each from its own field', async () => {
  const env = envCollection();

  const { written } = await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({ envBindings: { password: 'PW', dbPassword: 'DB_PW', publicKey: 'PUB_KEY' } }),
  );

  assert.deepEqual([...written].sort(), ['DB_PW', 'PUB_KEY', 'PW']);
  assert.deepEqual(env.replaced, {
    PW: 'THE-PASSWORD',
    DB_PW: 'THE-DB-PASSWORD',
    PUB_KEY: 'THE-PUBLIC-KEY',
  });
});

/**
 * The three answers, and why two were not enough — a reviewer's finding on the woven-password
 * branch. Every automatic path returned `string | undefined`, so "there is nothing here" and
 * "there is something here and you may not have it" arrived identically, and each caller invented
 * its own sentence. The one that had not been taught about woven passwords invented the wrong one.
 */
test('a withheld field reads as WITHHELD, carrying the reason — never as an absence', async () => {
  const mod = envApply();

  const reading = await mod.bindableFieldReading(
    storage() as never,
    'acc',
    details({ passwordWoven: true }),
    'password',
  );

  assert.equal(reading.kind, 'withheld');
  assert.match(reading.kind === 'withheld' ? reading.reason : '', /cannot be used automatically/);
});

test('an empty field reads as ABSENT, and a stored one as a VALUE', async () => {
  const mod = envApply();

  const nothing = await mod.bindableFieldReading(storage({ password: undefined }) as never, 'acc', details(), 'password');
  const something = await mod.bindableFieldReading(storage() as never, 'acc', details(), 'password');

  assert.equal(nothing.kind, 'absent', 'an entry with no password is not refusing you one');
  assert.deepEqual(something, { kind: 'value', value: 'THE-PASSWORD' });
});

test('the value-only reader is the reading, narrowed — the two cannot disagree', async () => {
  // `bindableFieldValue` stays for `applyEnvBindings`, which writes what it can and skips what it
  // cannot. It must be the SAME decision, not a second one: a withheld field yields no value.
  const mod = envApply();

  assert.equal(
    await mod.bindableFieldValue(storage() as never, 'acc', details({ passwordWoven: true }), 'password'),
    undefined,
  );
  assert.equal(await mod.bindableFieldValue(storage() as never, 'acc', details(), 'password'), 'THE-PASSWORD');
});

// ---------------------------------------------------------------------------------------------
// Issue #48 — a withheld value is REPORTED, never dropped, and the save can hand over the values
// it holds so a binding is applied from the plaintext BEFORE the entry is sealed under its PIN.
// ---------------------------------------------------------------------------------------------

test('a PIN-locked stored value is WITHHELD with the reason, and nothing is written', async () => {
  // D2: the loop read through `valueOf`, which collapses `withheld` into `undefined`, and skipped
  // it in silence — an entry created with a PIN and a binding wrote nothing and said nothing.
  const env = envCollection();
  const locked = await lockSecret('THE-PASSWORD', 'acc', 'correct-horse-battery');

  const result = await envApply().applyEnvBindings(
    env as never,
    storage({ password: locked }) as never,
    'acc',
    details({ envBindings: { password: 'PROD_PW' } }),
  );

  assert.deepEqual(result.written, []);
  assert.equal(result.withheld.length, 1, `withheld: ${JSON.stringify(result.withheld)}`);
  assert.equal(result.withheld[0].name, 'PROD_PW');
  assert.match(result.withheld[0].reason, /protected with its own PIN/);
  assert.deepEqual(env.replaced, {});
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

test('ONE function answers whether a field may be used automatically at all — woven, PIN, or neither', async () => {
  // The code round's ask: a third policy gets one home, not two call sites. Both roads in — the
  // storage reading and the held-value reading — ask this and nothing else, so the notice prints the
  // same sentence whichever road the value took.
  const mod = envApply();
  const locked = await lockSecret('THE-PASSWORD', 'acc', 'correct-horse-battery');

  assert.match(mod.automaticFieldRefusal(details({ passwordWoven: true }), 'password', stored('plain')), /woven with a decoy/);
  assert.match(mod.automaticFieldRefusal(details(), 'password', stored(locked)), /protected with its own PIN/);
  assert.equal(mod.automaticFieldRefusal(details(), 'password', stored('plain')), '', 'an ordinary value is handed over');
  assert.equal(mod.automaticFieldRefusal(details(), 'password', undefined), '', 'and nothing stored is not a refusal');
});

/**
 * A binding this build cannot act on is SAID, not skipped (the code round of 2026-09-12).
 *
 * <p>Two ways one arrives, and neither is reachable from this build's own form. `envBindings` is
 * metadata, so it SYNCS: a newer build's field name can land in an older build's vault, where the
 * held-value table has no entry for it and calling that entry throws in the middle of a save. And a
 * name that is not a shell identifier — a space, an `=`, a leading digit — can arrive the same way
 * or from a hand-edited file, and writing it would set a variable no shell can read.</p>
 *
 * <p>Both are withheld WITH a reason rather than dropped, because a binding that is on screen and
 * does nothing, silently, is the whole shape of issue #48.</p>
 */
test('a binding this build does not understand is withheld with its reason, never thrown and never dropped', async () => {
  const env = envCollection();
  const result = await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({
      envBindings: {
        password: 'GOOD_NAME_KEY',
        // A field from a build this one does not have — `Object.entries` hands it over all the same.
        apiToken: 'API_TOKEN',
        // A name no shell can read, so writing it would be a variable nobody can use.
        privateKey: 'NOT A NAME',
      } as never,
    }),
  );

  assert.deepEqual(env.replaced, { GOOD_NAME_KEY: 'THE-PASSWORD' }, 'the binding it understands is written');
  const withheld = Object.fromEntries(result.withheld.map((one) => [one.name, one.reason]));
  assert.match(String(withheld.API_TOKEN), /apiToken|does not know|newer/i, 'the unknown field is named');
  assert.match(String(withheld['NOT A NAME']), /letter|name|underscore/i, 'the unusable name is named');
});

test('a held connection string feeds the db-password binding, and a held value never overrides a woven refusal', async () => {
  const env = envCollection();
  await envApply().applyEnvBindings(
    env as never,
    storage({ dbConnection: undefined }) as never,
    'acc',
    details({ envBindings: { dbPassword: 'DB_PW' } }),
    undefined,
    { dbConnection: 'postgresql://user:HELD-DB-PW@host:5432/db' },
  );
  assert.deepEqual(env.replaced, { DB_PW: 'HELD-DB-PW' }, 'the password is parsed out of the HELD string');

  // The refusal is about the entry, not about where the value came from.
  const wovenEnv = envCollection();
  const woven = await envApply().applyEnvBindings(
    wovenEnv as never,
    storage() as never,
    'acc',
    details({ envBindings: { password: 'PW' }, passwordWoven: true }),
    undefined,
    { password: 'HELD' },
  );
  assert.deepEqual(wovenEnv.replaced, {});
  assert.equal(woven.withheld[0]?.name, 'PW');
});

test('the values a save holds are the three the form can carry — and only the ones it did carry', () => {
  // The bridge from the form's result to `applyEnvBindings`: an absent field stays absent, so
  // storage is read for it, rather than arriving as `undefined` and reading as "nothing stored".
  assert.deepEqual(
    heldEnvValues({ newPassword: 'typed', newDbConnection: 'postgresql://u:p@h/db' }),
    { password: 'typed', dbConnection: 'postgresql://u:p@h/db' },
  );

  // An EMPTY box is not a value. The form uses it to mean "keep what is stored" — that is
  // `wovenSave`'s first row, and the password box says so in its own hint. Carried through as a
  // held value it would out-rank storage and write an EMPTY variable, reported as written: editing
  // an entity's URL would silently blank its bound password in every terminal opened afterwards.
  assert.deepEqual(
    heldEnvValues({ newPassword: '', newPrivateKey: 'typed', newDbConnection: '' }),
    { privateKey: 'typed' },
    'an empty box means "keep what is stored", so it is not a held value',
  );
  assert.deepEqual(heldEnvValues({}), {});
});

/**
 * Two bindings, one variable name — the last half of the automated reviewer's finding.
 *
 * <p>Nothing stops two fields naming the same variable: `envBindings` is metadata, it syncs, and a
 * person can type the same name into both boxes. Once anything that is not a value DELETES the name,
 * the order of `Object.entries` decides the outcome — a readable password written first and then
 * erased by an unreadable db connection that happens to share its name, reported as written.</p>
 *
 * <p>So the decision is per NAME, not per binding: a name any binding can write is written, and only
 * a name NO binding can write is deleted. That is also the only order-independent answer, which is
 * what a map whose key order is an implementation detail needs.</p>
 */
test('a name two bindings share is written when either can write it, whatever the order', async () => {
  const locked = await lockSecret('THE-PASSWORD', 'acc', 'correct-horse-battery');
  const env = envCollection();

  const result = await envApply().applyEnvBindings(
    env as never,
    storage({ password: locked, dbConnection: 'postgres://u:pw@h/db' }) as never,
    'acc',
    details({ envBindings: { password: 'SHARED_KEY', dbConnection: 'SHARED_KEY' } }),
  );

  assert.deepEqual(env.deleted, [], 'the readable binding is not erased by the refused one');
  assert.equal(env.replaced.SHARED_KEY, 'postgres://u:pw@h/db');
  assert.deepEqual(result.written, ['SHARED_KEY']);
  assert.deepEqual(result.withheld, [], 'and nothing claims to have been withheld from a variable that is set');
});

test('a shared name every binding refuses is still deleted, and said once', async () => {
  const env = envCollection();

  const result = await envApply().applyEnvBindings(
    env as never,
    storage() as never,
    'acc',
    details({ envBindings: { password: 'SHARED_KEY', dbConnection: 'SHARED_KEY' }, pinProtected: true }),
  );

  assert.deepEqual(env.replaced, {});
  assert.ok(env.deleted.includes('SHARED_KEY'), 'no binding can write it, so it goes');
  assert.deepEqual(result.written, []);
  assert.equal(result.withheld.length, 2, 'each refused binding still says its own reason');
});

test('the DB password of a SEALED connection string reads as WITHHELD, mark or no mark — never as an absence', async () => {
  // Found by the per-function reader scan (review of 2026-09-30): `dbPassword` parsed the stored
  // string BEFORE the refusal saw it, and an envelope parses to no password — so an entry whose mark
  // was lost read "absent" (rule R2: every refusal is said), while every other field read withheld.
  const mod = envApply();
  const sealed = await lockSecret('postgresql://user:THE-DB-PASSWORD@host:5432/db', 'acc', 'correct-horse-battery');

  const reading = await mod.bindableFieldReading(storage({ dbConnection: sealed }) as never, 'acc', details(), 'dbPassword');

  assert.equal(reading.kind, 'withheld', `read as ${reading.kind}`);
  assert.match(reading.kind === 'withheld' ? reading.reason : '', /PIN/);
});

test('a DAMAGED stored value reads as WITHHELD, naming the damage — never handed to a terminal as text', async () => {
  // Typed-secrets plan T3: the bindings read through `automaticOpener` + `fieldReadingOf`. Before, a
  // damaged wrap was not a refusal at all, and its text was written into the environment as the value.
  const mod = envApply();
  const damaged = '{"v":1,"lock":{"wrap":';
  const fields = ['password', 'privateKey', 'dbConnection', 'dbPassword'] as const;
  const readings = await Promise.all(
    fields.map((field) => mod.bindableFieldReading(storage({ password: damaged, privateKey: damaged, dbConnection: damaged }) as never, 'acc', details(), field)),
  );

  assert.deepEqual(readings.map((r) => r.kind), ['withheld', 'withheld', 'withheld', 'withheld'], `read as ${JSON.stringify(readings).slice(0, 120)}`);
  for (const reading of readings) {
    assert.match(reading.kind === 'withheld' ? reading.reason : '', /"prod" holds a protected value that cannot be read/);
  }
});

/**
 * A binding whose NAME decides what a program runs is withheld with its reason (security review 2026-12-06, finding 2).
 *
 * <p>`envBindings` syncs, so a writer of the shared vault chooses the name. A binding to `PROMPT_COMMAND` or `NODE_OPTIONS` put
 * the secret of the entry into the variable every later terminal reads at start-up, and a name chosen as `BASH_ENV` made that
 * terminal run a file of the writer's. Each is refused by the one list (`reservedEnvNames.ts`) that the script variables read.</p>
 */
test('a binding to a name that makes a process run something else is withheld, named, and writes nothing', async () => {
  for (const name of ['PROMPT_COMMAND', 'BASH_ENV', 'NODE_OPTIONS', 'PATH', 'LD_PRELOAD', 'path']) {
    const env = envCollection();
    const result = await envApply().applyEnvBindings(env as never, storage() as never, 'acc', details({ envBindings: { password: name } }));
    assert.deepEqual(env.replaced, {}, `${name}: nothing was written`);
    assert.deepEqual(result.withheld.map((one) => one.name), [name], name);
    assert.match(result.withheld[0].reason, /decides what a program runs/, name);
  }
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

// ---- code review of PR #467 (CodeRabbit threads AnWgd, AnWhL) -------------------------------------------------------------------------

test('T21 a connection string bound to DATABASE_URL is written under the rule of ITS field, and is reported written only because it was', async () => {
  const env = envCollection();
  const said = await envApply().applyEnvBindings(env as never, storage() as never, 'acc', details({ envBindings: { dbConnection: 'DATABASE_URL' } }));
  assert.deepEqual(Object.keys(env.replaced), ['DATABASE_URL'], 'the variable is in the collection');
  assert.deepEqual(said.written, ['DATABASE_URL']);
  assert.deepEqual(said.withheld, []);
});

test('T21 the same name under the password field is refused by that field: not written, not reported written, and said', async () => {
  const env = envCollection();
  const said = await envApply().applyEnvBindings(env as never, storage() as never, 'acc', details({ envBindings: { password: 'DATABASE_URL' } }));
  assert.deepEqual(env.replaced, {});
  assert.deepEqual(said.written, []);
  assert.deepEqual(said.withheld.map((one) => one.name), ['DATABASE_URL']);
});
