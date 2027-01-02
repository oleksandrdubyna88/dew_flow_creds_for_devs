import assert from 'node:assert/strict';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { ENTITY_KINDS, EntityKind } from '../types';
import { SHUFFLE_CODES } from '../shuffle';
import { HOST_CHK, chooseAsk, mcpPage } from './mcpFormFixture';
import { runFragment } from './miniDom';
import { mcpSwitchScript } from '../mcpSwitchScript';
import type { McpAccess } from '../mcpAccess';
import type { EntityFormOptions } from '../entityFormShape';

/**
 * What the form's posted data becomes — and specifically, which fields survive the entity's KIND.
 *
 * <p>This module had no test at all, in a repository with 267 of them, and it is the one that
 * decides whether a one-time-code seed is kept or thrown away. The rule also existed TWICE: here,
 * and as `totpSection.kinds` in `formSections.ts`, which is a pure module with its own test. The
 * two disagreed — `config` passed this gate and had no section in the form — and nothing could
 * notice, because only one of the two was ever asserted.</p>
 *
 * <p>These tests pin the behaviour that matters when a seed is at stake: it is accepted for the
 * kind, it is not silently dropped, and the two gates cannot drift apart again.</p>
 */

type Panel = typeof import('../entityFormPanel');

function world(): Panel {
  return loadWithVscode<Panel>('../entityFormPanel', {
    window: { createWebviewPanel: () => ({}), showErrorMessage: () => Promise.resolve(undefined) },
    workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
    Uri: { file: (p: string) => ({ fsPath: p }), joinPath: () => ({ fsPath: '' }) },
    ViewColumn: { One: 1 },
    EventEmitter: class {
      event = (): void => undefined;
      fire(): void {}
      dispose(): void {}
    },
  });
}

/** The smallest posted form that names a kind — every other field left at its empty default. */
const posted = (kind: EntityKind, extra: Record<string, unknown> = {}): Record<string, unknown> => ({
  name: 'an entry',
  entityType: kind,
  lifetime: 'keep',
  ...extra,
});

/** A real base32 seed, so `parseTotpSecret` has something valid to accept. */
const SEED = 'JBSWY3DPEHPK3PXP';

test('*Run again by itself* is the form\'s own answer, never part of the entry, and only where the form had the box', () => {
  const panel = world();
  const saved = (kind: EntityKind, had?: boolean): unknown[] => {
    const values = panel.toValues(posted(kind, { command: 'ls', alwaysRun: true }), { entityId: 'e1', alwaysRun: had } as never);
    return [values.alwaysRun, JSON.stringify(values.details).includes('alwaysRun')];
  };
  assert.deepEqual([saved('terminal', false), saved('credential', false), saved('terminal')], [[true, false], [false, false], [undefined, false]]);
});

test('a one-time-code seed is accepted for EVERY kind of entry', () => {
  // The feature: a second factor is not the property of a login. A saved terminal command that
  // runs `aws sso login`, a script that deploys, an SSH key behind a hardware token — each can
  // have a code attached to it, and until 0.92 four of the eight kinds silently refused.
  const panel = world();

  for (const kind of ENTITY_KINDS) {
    const values = panel.toValues(posted(kind, { totp: SEED }), { entityId: 'e1' } as never);

    assert.equal(
      values.details.hasTotp,
      true,
      `${kind}: a pasted seed was dropped instead of stored`,
    );
    assert.notEqual(values.newTotp, undefined, `${kind}: nothing was handed to the caller to store`);
  }
});

test('switching an entry to another kind no longer scrubs its stored seed', () => {
  // The behaviour this changes, stated so nobody re-adds the scrub by accident. It used to be
  // deliberate — "a second factor belongs to a login: keys, commands and scripts have none" — so
  // retyping a credential as a script destroyed the seed without saying so. Now no kind drops it,
  // and the only way to remove one is the explicit "Remove the stored seed" box below.
  const panel = world();

  for (const kind of ENTITY_KINDS) {
    const values = panel.toValues(posted(kind), {
      entityId: 'e1',
      hasStoredTotp: true,
    } as never);

    assert.equal(values.details.hasTotp, true, `${kind}: retyping the entry threw the seed away`);
    assert.equal(values.clearTotp, false, `${kind}: the caller was told to delete the seed`);
  }
});

test('the explicit "remove the stored seed" box still removes it, for every kind', () => {
  // The counterpart of the test above: making the seed universal must not make it unremovable.
  const panel = world();

  for (const kind of ENTITY_KINDS) {
    const values = panel.toValues(posted(kind, { clearTotp: true }), {
      entityId: 'e1',
      hasStoredTotp: true,
    } as never);

    assert.equal(values.clearTotp, true, `${kind}: the box did not clear the seed`);
    // Absent rather than `false`: the flag is only written when it is true.
    assert.notEqual(values.details.hasTotp, true, `${kind}: the entry still claims a seed`);
  }
});

test('a woven password survives an edit that did not touch it', () => {
  // The other side of the same line: only CLEARING drops the mark. An ordinary save of an entry
  // whose password was not retyped must keep it, or every rename unweaves a secret.
  const panel = world();

  const values = panel.toValues(posted('credential'), {
    entityId: 'e1',
    initial: { passwordWoven: true },
  } as never);

  assert.equal(values.details.passwordWoven, true);
});

/**
 * The cadence round trip on the entity form (#95, S3.2).
 *
 * <p>What the page POSTS is asserted next door, in `mcpSwitchScript.test.ts`. This is what that
 * becomes after `toValues` — the shape written to the vault, which is the only place the per-axis
 * regression is visible: an entry handed an all-off ladder because somebody chose a cadence is an
 * entry that has silently stopped inheriting rights from its folder.</p>
 */
function storedMcp(mcp: McpAccess | undefined, pick: string): unknown {
  const document = mcpPage(mcp);
  const lifted = runFragment(`${HOST_CHK}\n${mcpSwitchScript(mcp)}`, document, ['collectMcp']);
  chooseAsk(document, pick);
  // Through JSON, which is where an `undefined` would vanish on the way to the host.
  const data = JSON.parse(JSON.stringify({ ...posted('credential'), mcp: lifted.collectMcp() }));
  return world().toValues(data, formOptions()).details.mcp;
}

test('saving with only the cadence touched updates ask and leaves the entry ladder ABSENT', () => {
  const stored = storedMcp(undefined, 'never');

  assert.deepEqual(stored, { ask: 'never' }, 'an all-off ladder was written because a cadence was chosen');
});

/**
 * A real `EntityFormOptions`, with no cast.
 *
 * <p>The file's older tests reach `toValues` with `{ entityId: 'e1' } as never`, which is what the
 * TypeScript rule forbids: a cast is a promise to keep a shape by hand, and it comes due silently
 * when the shape gains a required field. This one is checked, so it breaks instead.</p>
 */
function formOptions(): EntityFormOptions {
  return {
    mode: 'edit',
    entityId: 'e1',
    hasStoredPassword: false,
    hasStoredPrivateKey: false,
    hasStoredAttachment: false,
    hasStoredImage: false,
    hasStoredVpnConfig: false,
    hasStoredDbConnection: false,
    hasStoredTotp: false,
    hasStoredHostKey: false,
    keyCandidates: [],
    jumpCandidates: [],
    dependencyFolders: [],
    dependencyColors: {},
  };
}

/* ── the password's own second half is REFUSED, not confirmed (#52, owner decision 4) ──────── */

/**
 * Every dialog the save chain opens, with the buttons it offered. The stub answers each one with
 * "Save anyway" — the worst case: a question with a way through is taken, so only a REFUSAL can
 * stop the save.
 */
interface Dialog {
  readonly text: string;
  readonly buttons: readonly string[];
}

function gatedPanel(): { panel: Panel; dialogs: Dialog[] } {
  const dialogs: Dialog[] = [];
  const panel = loadWithVscode<Panel>('../entityFormPanel', {
    window: {
      createWebviewPanel: () => ({}),
      showErrorMessage: () => Promise.resolve(undefined),
      showWarningMessage: (text: string, ...rest: unknown[]) => {
        const buttons = rest.filter((one): one is string => typeof one === 'string');
        dialogs.push({ text, buttons });
        return Promise.resolve(buttons.includes('Save anyway') ? 'Save anyway' : undefined);
      },
    },
    workspace: { getConfiguration: () => ({ get: (_k: string, d: unknown) => d }) },
    Uri: { file: (p: string) => ({ fsPath: p }), joinPath: () => ({ fsPath: '' }) },
    ViewColumn: { One: 1 },
    EventEmitter: class {
      event = (): void => undefined;
      fire(): void {}
      dispose(): void {}
    },
  });
  return { panel, dialogs };
}

/** A password save with weaving on and the person supplying the other half themselves. */
const ownHalf = (password: string, password2: string): Record<string, unknown> =>
  posted('credential', {
    password,
    weavePassword: true,
    weaveMethod: SHUFFLE_CODES[0],
    weaveSecondMode: 'own',
    secondValues: { password2 },
  });

test('a password pair that cannot pair is REFUSED — no "Save anyway", and the save does not happen', async () => {
  // Payment fields have refused a mismatched pair since #52 shipped; the password offered to save
  // itself IN THE CLEAR instead, under a sentence that ended "Nothing has been saved".
  const { panel, dialogs } = gatedPanel();

  const saved = await panel.agreed(ownHalf('hunter2!', 'hunter2x'), formOptions());

  assert.equal(saved, false, 'the save must not happen');
  assert.equal(dialogs.length, 1, 'one message, and it is the refusal');
  assert.match(dialogs[0].text, /different kinds of character/);
  assert.match(dialogs[0].text, /Nothing has been saved/);
  assert.deepEqual(dialogs[0].buttons, [], 'a refusal offers no way through');
});

/**
 * `beforeSave` — the caller's own last gate (entry-PIN plan §5.2). A protected entry's Save
 * re-checks the PIN through it; answering `false` keeps the form open with everything typed, the
 * contract `confirmInvalidSave` already has. It runs LAST, so the person is not asked for a PIN and
 * then told their config does not parse.
 */
test('a beforeSave that answers false keeps the form open — agreed() is false, and it ran after every other gate', async () => {
  const { panel, dialogs } = gatedPanel();
  const order: string[] = [];
  const options: EntityFormOptions = {
    ...formOptions(),
    lockedKind: 'config',
    beforeSave: () => {
      order.push('beforeSave');
      return Promise.resolve(false);
    },
  };
  // A config that does not parse, so `confirmInvalidSave` asks — and its "Save anyway" is taken.
  const data = posted('config', { configFormat: 'json', configBody: '{ not json' });

  assert.equal(await panel.agreed(data, options), false, 'the save must not happen');
  assert.equal(dialogs.length, 1, 'the config question was asked');
  assert.deepEqual(dialogs[0].buttons, ['Save anyway']);
  assert.deepEqual(order, ['beforeSave'], 'and beforeSave ran, after it');
});

test('the #103 fields survive a save WHOLE — the literal toValues writes is what the entry keeps', () => {
  // `toValues` rebuilds `details` from a literal on every save; a field missing from it is deleted
  // by the next unrelated edit. These are the three this issue added, round-tripped.
  const panel = world();

  const terminal = panel.toValues(posted('terminal', { command: 'ls', terminalOs: 'linux' }), { entityId: 't1' } as never);
  assert.equal(terminal.details.terminalOs, 'linux');

  const vpn = panel.toValues(
    posted('vpn', {
      vpnType: 'ikev2',
      vpnLauncherEntityId: 't1',
      dependsOn: [{ targetId: 't1', color: '' }],
      runDependencies: true,
    }),
    { entityId: 'v1' } as never,
  );
  assert.equal(vpn.details.vpnLauncherEntityId, 't1');
  assert.equal(vpn.details.runDependencies, true);
  assert.deepEqual(vpn.details.dependsOn, ['t1']);
});

test('the_ssh_link_survives_a_save_whole', () => {
  const panel = world();
  const post = (kind: EntityKind) => panel.toValues(posted(kind, { command: 'ls', sshEntityId: 's1' }), { entityId: 't1' } as never).details.sshEntityId;
  assert.equal(post('terminal'), 's1');
  assert.equal(post('ssh'), undefined);
});

/* ── a stored binding the new name rule refuses is never lost silently (code gate 2026-12-07) ───────────────────────────────────── */

const OLD_BINDINGS = { password: 'MY_CONFIG', dbConnection: 'DATABASE_HOST' };

function oldEntryOptions(): EntityFormOptions {
  return { ...formOptions(), initial: { id: 'e1', name: 'an entry', envBindings: OLD_BINDINGS } as never };
}

test('T20 a refused name typed NOW (or a stored one edited to another refused name) blocks the save, naming the field and the rule', async () => {
  const { panel, dialogs } = gatedPanel();
  assert.equal(await panel.agreed(posted('db', { envBindings: { password: 'MY_CONFIG', dbConnection: 'OTHER_HOST' } }), oldEntryOptions()), false);
  assert.equal(dialogs.length, 1);
  assert.match(dialogs[0].text, /"dbConnection".*"OTHER_HOST".*not a name for a secret.*Nothing has been saved/s);
  const fresh = gatedPanel();
  assert.equal(await fresh.panel.agreed(posted('db', { envBindings: { password: 'LD_PRELOAD' } }), formOptions()), false);
  assert.match(fresh.dialogs[0].text, /"password".*"LD_PRELOAD".*decides what a program runs/s);
});

test('T20 a binding the person switched off (the field absent from the post) is removed on purpose, and an allowed rename passes', async () => {
  const { panel, dialogs } = gatedPanel();
  const off = posted('db', { envBindings: { dbConnection: 'DATABASE_URL' } });
  assert.equal(await panel.agreed(off, oldEntryOptions()), true);
  assert.deepEqual(dialogs, []);
  assert.deepEqual(panel.toValues(off, oldEntryOptions()).details.envBindings, { dbConnection: 'DATABASE_URL' });
});

test('a port forward that cannot be read refuses the save and is named by its place, never by its text; it used to be gone without a word (#611)', async () => {
  const { panel, dialogs } = gatedPanel();
  const agreed = (rows: unknown[], kind: EntityKind = 'ssh'): Promise<boolean> =>
    panel.agreed(posted(kind, { host: 'web.example', portForwards: rows }), { ...formOptions(), lockedKind: kind });
  const good = { kind: 'local', rule: '5432:db.example.com:5432' };

  assert.equal(await agreed([good, { kind: 'remote', rule: '5432:db' }]), false);
  assert.match(dialogs[0].text, /^Port forward 2 cannot be read\. Write it as port:host:hostport/);
  assert.doesNotMatch(dialogs[0].text, /5432:db\b(?!\.)/, 'what was pasted by mistake may be a secret');
  assert.equal(await agreed([good, { kind: 'local', rule: ' ' }]), true, 'a row nobody filled in is left out');
  assert.equal(await agreed([{ kind: 'local', rule: '5432:db' }], 'credential'), true, 'an entry of another type stores no forward');
});

test('the key of a cloud storage is bound to no variable, also when the entry was a database with one', () => {
  const cloud = { region: 'eu-central-1', keyId: 'DEMOKEYID0000000', secret: 'demo/secret', bucket: 'demo-reports' };
  const envBindings = { dbConnection: 'DATABASE_URL', dbPassword: 'DB_PASSWORD', password: 'OTHER' };
  const panel = world();
  const values = panel.toValues({ ...posted('db'), dbType: 's3', cloud, envBindings }, { entityId: 'e1', initial: { envBindings } } as never);
  assert.deepEqual(values.details.envBindings, { password: 'OTHER' });
  assert.deepEqual([values.details.cloudScope, values.details.cloudSite], ['demo-reports', 's3.eu-central-1.amazonaws.com, key DEMOKEYID0000000']);
  const database = panel.toValues({ ...posted('db'), dbType: 'postgres', cloud, envBindings }, { entityId: 'e1' } as never);
  assert.deepEqual([database.details.envBindings?.dbConnection, database.details.cloudScope], ['DATABASE_URL', undefined]);
});
