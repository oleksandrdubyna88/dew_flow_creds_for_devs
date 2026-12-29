import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { emptySnapshot } from '../syncMerge';
import { lockSecret } from '../secretEnvelope';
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
