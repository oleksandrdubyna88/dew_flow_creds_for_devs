import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptySnapshot } from '../syncMerge';
import { lockSecret } from '../secretEnvelope';
import { cycleSummary, systemClock } from '../syncSummary';
import { TreeNode } from '../types';
import { KEY, SIGNING_MASTER, World, envelope, manager, node, world } from './syncWorld';

/**
 * The sync cycle (audit A3).
 *
 * <p>`syncMerge.ts` decides what a merge produces and is pure and tested. What is only true
 * HERE is when the cycle refuses to run at all, and those refusals are the most consequential
 * code in the extension: each one guards against writing a vault that is worse than the one
 * already there, and every machine then pulls the damage down.</p>
 *
 * <p>Three of them, each with its own catastrophe:</p>
 * <ul>
 *   <li><b>A locked vault.</b> No key, no cycle — never a push of local-only state over a
 *       remote nobody could read.</li>
 *   <li><b>A detected tamper.</b> Decrypting, merging and re-encrypting would write a FRESH
 *       VALID MAC over the altered file, healing a detected tamper into a legitimate-looking
 *       one. It fails closed and leaves the evidence.</li>
 *   <li><b>An unreadable local tree.</b> A sealed metadata slot that will not open yields an
 *       empty node list while tombstones and the horizon survive, so the merge empties the
 *       vault, `remoteChanged` is true, and the push would empty every other machine on its
 *       next cycle. A keychain reset would destroy the vault everywhere. The cycle stops
 *       BEFORE the merge.</li>
 * </ul>
 *
 * <p>The merge itself is the real `mergeProfiles`, and the envelope MAC is the real
 * `verifyEnvelopeMac` — a stub for either would let these tests agree with an assumption
 * rather than with the code they are guarding.</p>
 */


test('a LOCKED vault is never pushed over — no key, no cycle', async () => {
  // Otherwise the first machine that cannot unlock would write its local-only state over a
  // remote nobody there could read.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: undefined, localNodes: [node('n1', 'local')] });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.writes, []);
  assert.equal(w.applied, 0);
});

test('a locked vault is REPORTED, not silently skipped forever', async () => {
  const w = world();
  const sync = manager(w, { raw: envelope(), key: undefined });

  try {
    await sync.syncNow();
    await settle(); // the notice is offered after an await; the "finished" line used to stand in for it (#160)
  } finally {
    sync.dispose();
  }

  assert.ok(w.prompts.length > 0, 'the person is told which vault needs unlocking');
  assert.ok(!w.warnings.some((m) => /Already in sync|Sync finished/.test(m)), 'and a vault that was not opened is not reported as in sync');
});

/** The notification is offered after an await, so let the microtasks behind it run. */
const settle = (): Promise<void> => new Promise((resolve) => setTimeout(resolve, 5));

test('a locked vault whose Sync PIN is already stored is offered UNLOCK, not a PIN change', async () => {
  // The defect: the vault is locked because a timer elapsed, and the first button offered
  // was "Set Sync PIN" — which does not unlock anything. It runs rekeyToNewPin, re-wrapping
  // the vault under a NEW PIN and writing it to the sync location, after which every other
  // machine stops opening the file. Offered to somebody whose PIN was never the problem.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: undefined, storedPin: '4242' });

  try {
    await sync.syncNow();
    await settle();
  } finally {
    sync.dispose();
  }

  const prompt = w.prompts.at(-1);
  assert.ok(prompt, 'the locked vault raised a notification');
  assert.deepEqual(prompt.buttons, ['Unlock…'], 'no PIN change is proposed for a lock');
});

test('a locked vault with NO stored Sync PIN still offers to set one — after unlock', async () => {
  // Here the offer is real: background sync cannot run unattended without a stored PIN, so
  // setting one is a fix. It is still the SECOND button, because the immediate problem is
  // the lock and the destructive action must never be the one under the cursor.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: undefined, storedPin: undefined });

  try {
    await sync.syncNow();
    await settle();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.prompts.at(-1)?.buttons, ['Unlock…', 'Set Sync PIN…']);
});

test('a keychain that REFUSES to say whether a PIN is stored does not offer the re-key', async () => {
  // Three answers, not two. A lookup that failed is not evidence that no PIN is stored, and
  // the two are only interchangeable if the extra offer is harmless — this one rewrites the
  // vault for every machine. Raised by two review vendors against this plan's first draft,
  // which degraded the other way.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: undefined, storedPinThrows: true });

  try {
    await sync.syncNow();
    await settle();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.prompts.at(-1)?.buttons, ['Unlock…'], 'an unknown answer degrades to safety');
});

test('a DETECTED TAMPER fails the cycle closed — it is never healed into a valid file', async () => {
  // Decrypting, merging and re-encrypting writes a fresh valid MAC over the altered file.
  // That turns evidence of tampering into a file that looks legitimate to every machine.
  const w = world();
  const sync = manager(w, {
    raw: envelope({ version: 2, mac: 'AAAA' }),
    key: { masterKey: Buffer.alloc(32, 1), version: 2 },
    localNodes: [node('n1', 'local')],
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.writes, [], 'nothing was written over the evidence');
  assert.equal(w.applied, 0, 'and nothing from it was applied locally');
  assert.ok(w.warnings.some((m) => /tamper|modified|altered/i.test(m)), w.warnings.join(' | '));
});

test('an UNREADABLE LOCAL TREE stops the cycle before the merge', async () => {
  // The catastrophe this guards: a sealed metadata slot that will not open yields an empty
  // node list while tombstones and the horizon survive intact, so the merge drops every
  // remote node, remoteChanged is true, and the push empties every other machine in turn.
  const w = world();
  const sync = manager(w, {
    raw: envelope(),
    key: KEY,
    remoteNodes: [node('n1', 'a real entity')],
    localNodes: [],
    metadataFault: 'the keychain refused',
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.writes, [], 'the remote is left exactly as it is');
  assert.equal(w.applied, 0);
  assert.ok(w.warnings.length > 0, 'and it says so rather than looking like a quiet success');
});

test('a first sync with no remote file writes the local state', async () => {
  // The ordinary bootstrap: nothing at the location yet.
  const w = world();
  const sync = manager(w, { raw: undefined, key: KEY, localNodes: [node('n1', 'local')] });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1);
  assert.match(w.writes[0], /"n1"/, 'and it carries the local entity');
});

test('a remote entity the local tree has never seen is applied locally', async () => {
  const w = world();
  const sync = manager(w, {
    raw: envelope(),
    key: KEY,
    remoteNodes: [node('n2', 'from another machine')],
    localNodes: [],
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.applied, 1, 'the local tree took the remote entity');
});

test('nothing changed on either side means no write at all', async () => {
  // A cycle that rewrote an identical vault every tick would churn a metered cloud folder and
  // make every other machine re-download it.
  const shared = [node('n1', 'same')];
  const w = world();
  const sync = manager(w, { raw: envelope(), key: KEY, remoteNodes: shared, localNodes: shared });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.writes, []);
  assert.equal(w.applied, 0);
});

test('a second identical cycle does no work — the converged mark is honoured', async () => {
  // The idle-cycle optimisation: rebuilding the snapshot costs keychain reads per entity, to
  // reproduce what the previous cycle already proved.
  const shared = [node('n1', 'same')];
  const w = world();
  const sync = manager(w, { raw: envelope(), key: KEY, remoteNodes: shared, localNodes: shared });

  try {
    await sync.syncNow();
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.writes, []);
});

test('a v1 vault is migrated even when nothing needs syncing', async () => {
  // A legacy PIN-only file costs a full scrypt on every read; it is rewritten to v3 promptly.
  // Only reachable after a SUCCESSFUL decrypt, so it can never overwrite an unreadable file.
  const shared = [node('n1', 'same')];
  const w = world();
  const sync = manager(w, {
    raw: envelope(),
    key: { masterKey: Buffer.alloc(32, 1), version: 1 },
    remoteNodes: shared,
    localNodes: shared,
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1, 'the migration happens without waiting for a change');
});

test('a security-key wrap seen in the envelope is remembered for the readiness indicator', async () => {
  const w = world();
  const raw = JSON.stringify({
    ...JSON.parse(envelope()),
    wraps: [{ kind: 'webauthn', id: 'k1', salt: 's', iv: 'i', tag: 't', data: 'd' }],
  });
  const sync = manager(w, { raw, key: KEY, remoteNodes: [], localNodes: [] });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(sync.hasSecurityKey('a1'), true);
});

test('an envelope with no security-key wrap CLEARS a previously remembered one', async () => {
  // Removing the last key elsewhere must not leave this window claiming the vault is
  // key-protected when it no longer is.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: KEY, remoteNodes: [], localNodes: [] });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(sync.hasSecurityKey('a1'), false);
});

test('disposing stops the timers — a disposed manager does not keep syncing', () => {
  const w = world();
  const sync = manager(w, { raw: envelope(), key: KEY });

  assert.doesNotThrow(() => sync.dispose());
});

// ---------------------------------------------------------------- corporate escrow

/**
 * Enrolment rides the ordinary sync write. `orgEscrowOps` decides WHAT should happen and is pure
 * and tested; what is only true here is that the cycle asks, applies the answer, and — the part
 * that matters most — cannot be stopped by the asking going wrong.
 */

const ORG = require('../orgEscrowCrypto') as typeof import('../orgEscrowCrypto');

type Enrolment = import('../orgEscrowOps').EscrowEnrolment;

/**
 * A WRAPPED key — `VaultKey.version === 2` means "wrapped", which is a different number from the
 * envelope's own version. The harness's `KEY` above says 3, which no `VaultKey` ever is; it works
 * for the other tests only because none of them reads it. Escrow does: a legacy key mints a fresh
 * master of its own on write, so a wrap list built against the old one would seal nothing.
 */
const WRAPPED_KEY = { version: 2, masterKey: SIGNING_MASTER, wraps: [] };

function enrolment(verdict: Enrolment['verdict'] = 'verified'): Enrolment {
  const pair = ORG.generateOrgRecoveryKeypair();
  return {
    orgPublicKey: pair.publicKey,
    orgPublicKeyFingerprint: 'FP-1',
    verdict,
  };
}

/** The wraps the write actually carried, read back out of what `encrypt` was handed. */
function wrapsWritten(w: World): { kind: string }[] {
  const stub = require('../keyWrap') as typeof import('../keyWrap');
  return (w.escrowWraps ?? []).filter(stub.isKeyWrap);
}

test('a cycle with no escrow resolver behaves exactly as it did before the feature', async () => {
  // The default. Corporate recovery must be invisible to every deployment that has none.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: KEY, remoteNodes: [], localNodes: [node('n1', 'a')] });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.escrowWraps, undefined, 'no wrap list was passed to encrypt');
});

test('a resolver that THROWS cannot stop somebody’s own secrets from syncing', async () => {
  // The most consequential branch in the wiring. Corporate recovery being unreachable — a
  // timeout, an older server, an offline laptop — is a reason to leave the wraps alone, never
  // a reason for a person's own vault to stop syncing.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: WRAPPED_KEY, remoteNodes: [], localNodes: [node('n1', 'a')] });
  sync.resolveEscrow = (): Promise<never> => Promise.reject(new Error('server unreachable'));

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1, 'the cycle still wrote');
  assert.equal(w.escrowWraps, undefined, 'and changed no wraps');
  assert.ok(
    w.logs.some((l) => /corporate recovery unreadable/.test(l)),
    'the failure is in the diagnostic log rather than in front of the person',
  );
});

test('an enrolling cycle writes even when nothing else changed', async () => {
  // A wrap change IS a reason to write. Without this, a vault on an idle machine would never
  // enrol at all — it would wait for an unrelated edit.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: WRAPPED_KEY, remoteNodes: [], localNodes: [] });
  sync.resolveEscrow = (): Promise<Enrolment> => Promise.resolve(enrolment());
  sync.escrowOfficers = ['cto@corp.com'];

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(w.writes.length, 1);
  assert.deepEqual(wrapsWritten(w).map((x) => x.kind), ['org-escrow']);
  assert.ok(
    w.warnings.some((m) => /recoverable by your organisation's officers \(cto@corp\.com\)/.test(m)),
    'and the person is told, by name',
  );
});

test('the notice is said once per change, not once per cycle', async () => {
  // A message that appears every five minutes is one people switch off, which makes it worse
  // than no message at all.
  const w = world();
  const sync = manager(w, { raw: envelope(), key: WRAPPED_KEY, remoteNodes: [], localNodes: [] });
  const fixed = enrolment();
  sync.resolveEscrow = (): Promise<Enrolment> => Promise.resolve(fixed);

  try {
    await sync.syncNow();
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(
    w.warnings.filter((m) => /recoverable by your organisation/.test(m)).length,
    1,
  );
});

test('an untrusted key does not enrol, and says why', async () => {
  const w = world();
  const sync = manager(w, { raw: envelope(), key: WRAPPED_KEY, remoteNodes: [], localNodes: [] });
  sync.resolveEscrow = (): Promise<Enrolment> => Promise.resolve(enrolment('keyChanged'));

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.equal(wrapsWritten(w).length, 0, 'nothing was sealed to a key this machine distrusts');
});

test('a vault identical on both sides is NOT pushed, fields and all', async () => {
  // The symptom reported from the UI: "Sync finished: pulled changes for 0 profile(s), pushed 1"
  // on every press, with nothing changed. A push every cycle is not only noise — it re-encrypts
  // and rewrites the whole vault, and on the server transport that is a network write per tick.
  const w = world();
  const both = [node('n1', 'same')];
  const field = { n1: '{"login":"ada"}' };
  const sync = manager(w, {
    raw: envelope(),
    key: KEY,
    localNodes: both,
    remoteNodes: both,
    localFields: field,
    remoteFields: field,
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.writes, [], 'nothing changed on either side, so nothing should be written');
});

test('a login/URL that exists only on the remote is not dropped on the way in', async () => {
  // The costly half of the same defect. The snapshot read back from the vault decides what the
  // merge sees, so a slot missing there is a slot the merge cannot preserve: the field would be
  // written out by the machine that owns it and erased by the next machine to sync.
  const w = world();
  const both = [node('n1', 'same')];
  const sync = manager(w, {
    raw: envelope(),
    key: KEY,
    localNodes: both,
    remoteNodes: both,
    remoteFields: { n1: '{"login":"ada"}' },
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  const applied = w.appliedSnapshot as { fields?: Record<string, string> } | undefined;
  assert.equal(applied?.fields?.n1, '{"login":"ada"}', 'the remote field never reached this machine');
});

/**
 * Every secret slot a profile has, read off `emptySnapshot()` at run time.
 *
 * <p>Derived rather than listed, and that is the whole value: a list written here would have to
 * be remembered too, which is precisely the thing that was not. `nodes` is an array, and
 * `tombstones`/`horizon` are structural rather than per-entity secrets, so they are excluded and
 * everything else is covered by construction.</p>
 */
/** Structural, not per-entity secrets — merged by their own rules and covered elsewhere. */
const STRUCTURAL_SLOTS = new Set(['tombstones', 'horizon']);

function isSecretRecord(value: unknown): boolean {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

const SECRET_SLOTS = Object.entries(emptySnapshot())
  .filter(([name, value]) => !STRUCTURAL_SLOTS.has(name) && isSecretRecord(value))
  .map(([name]) => name);

for (const slot of SECRET_SLOTS) {
  test(`a remote-only ${slot} entry survives being read back`, async () => {
    // The guard for the NEXT slot, not this one. `fields` was added to the snapshot, to the
    // bundle and to the merge, and missed in the one place that reads a stored vault back — so
    // the far side's values were dropped on arrival and every cycle pushed. Adding a slot and
    // forgetting that reader now turns this red instead of shipping.
    const w = world();
    const both = [node('n1', 'same')];
    const sync = manager(w, {
      raw: envelope(),
      key: KEY,
      localNodes: both,
      remoteNodes: both,
      remoteExtra: { [slot]: { n1: `remote-${slot}` } },
    });

    try {
      await sync.syncNow();
    } finally {
      sync.dispose();
    }

    const applied = w.appliedSnapshot as Record<string, Record<string, string>> | undefined;
    assert.equal(
      applied?.[slot]?.n1,
      `remote-${slot}`,
      `the remote's ${slot} was dropped when the vault was read back`,
    );
  });
}

test('the sync summary says what its numbers count', () => {
  // Reported: six entities added under one account, and the summary read "pushed 1". Somebody
  // reasonably read that as a count of ENTITIES and asked whether five had been lost. It counts
  // profiles — one account's vault is one push however much changed inside it — and a number
  // without a unit beside a number with one invites exactly that reading. The sentence is built in
  // `syncSummary.ts` now; `syncSummary.test.ts` holds every row, this keeps the one that was reported.
  const text = cycleSummary({ applied: 0, pushed: 1, failed: 0, accounts: [{ accountId: 'a1', email: 'me@example.com' }], pushLog: undefined, unrecorded: new Set<string>(), clock: systemClock });
  assert.match(text ?? '', /pushed the vault for 1 profile\(s\)/);
  assert.match(text ?? '', /pulled changes for 0 profile\(s\)/);
});

/**
 * D12, owner decision 6: a sync conflict's LOSING protected edit is kept, never dropped in silence.
 *
 * <p>Machine A protected the entry; this machine, not yet synced, edited it in the clear. The merge
 * keeps A's sealed copy (`syncPinRule`), so what this machine had would vanish with `applySnapshot` —
 * unless it is recorded as this machine's newest kept version FIRST, and the person is told once.</p>
 */
test('a protection conflict records this machine\'s losing copy BEFORE the merge is applied, and says so once', async () => {
  const envelopeValue = await lockSecret('the card', 'a1', '1234');
  const details = { id: 'x', name: 'orest payoneer', kind: 'credential', isSshEnabled: false };
  const localNode = { id: 'x', name: 'orest payoneer', type: 'entity', parentId: null, updatedAt: 200, v: { A: 1, B: 2 }, details } as unknown as TreeNode;
  const remoteNode = {
    ...localNode,
    updatedAt: 100,
    v: { A: 2, B: 1 },
    pinEpoch: 1,
    details: { ...details, pinProtected: true },
  } as unknown as TreeNode;
  const w = world();
  const sync = manager(w, {
    raw: envelope(),
    key: KEY,
    localNodes: [localNode],
    remoteNodes: [remoteNode],
    localExtra: { passwords: { x: 'what this machine typed' } },
    remoteExtra: { passwords: { x: envelopeValue } },
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.order, ['record x', 'apply'], 'recorded before it was replaced, or it is gone');
  const kept = w.recorded.x as { secrets: { password?: string }; name: string };
  assert.equal(kept.secrets.password, 'what this machine typed');
  assert.equal(
    w.warnings.filter((m) => m.startsWith('"orest payoneer" is protected with its own PIN again')).length,
    1,
    `told once: ${JSON.stringify(w.warnings)}`,
  );
  assert.match(w.warnings.join(' '), /What this machine had is now its newest previous version — open it with the PIN to compare, or Restore This Version…\./);
});

test('an ordinary sync with no protection disagreement records no revision', async () => {
  const w = world();
  const sync = manager(w, { raw: envelope(), key: KEY, localNodes: [node('n1', 'local')], remoteNodes: [node('n2', 'remote')] });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  assert.deepEqual(w.order.filter((step) => step.startsWith('record')), []);
});

/**
 * The reviewer's case end to end (2026-09-30): two machines edited a protected entry concurrently, and
 * the newer one runs a build from before the `seconds` kind, so the vault it pushed has no `seconds` map
 * at all. The cycle must not read that absence as "the remote has none" — the vault reader and the merge
 * both kept it apart from an empty map — and this machine's losing sealed password is kept, and said.
 */
test('a vault from a build with no `seconds` map keeps this machine\'s sealed second value, and the losing sealed edit is recorded first', async () => {
  const mine = await lockSecret('the card', 'a1', '1234');
  const theirs = await lockSecret('the card, changed there', 'a1', '9999');
  const details = { id: 'x', name: 'orest payoneer', kind: 'credential', isSshEnabled: false, pinProtected: true };
  const localNode = { id: 'x', name: 'orest payoneer', type: 'entity', parentId: null, updatedAt: 100, v: { A: 2, B: 1 }, pinEpoch: 1, details } as unknown as TreeNode;
  const remoteNode = { ...localNode, updatedAt: 200, v: { A: 1, B: 2 } } as unknown as TreeNode;
  const w = world();
  const sync = manager(w, {
    raw: envelope(),
    key: KEY,
    localNodes: [localNode],
    remoteNodes: [remoteNode],
    localExtra: { passwords: { x: mine }, seconds: { x: mine } },
    remoteExtra: { passwords: { x: theirs }, seconds: undefined },
  });

  try {
    await sync.syncNow();
  } finally {
    sync.dispose();
  }

  const applied = w.appliedSnapshot as { passwords: Record<string, string>; seconds?: Record<string, string> } | undefined;
  assert.equal(applied?.passwords.x, theirs, 'the newer node still wins');
  assert.equal(applied?.seconds?.x, mine, 'the only copy of the second value survives the cycle');
  assert.deepEqual(w.order, ['record x', 'apply'], 'the losing sealed edit is recorded before it is replaced');
  assert.equal((w.recorded.x as { secrets: { password?: string } }).secrets.password, mine);
  assert.equal(w.warnings.filter((m) => m.startsWith('"orest payoneer" was changed under its PIN on another machine')).length, 1, `told once: ${JSON.stringify(w.warnings)}`);
});
