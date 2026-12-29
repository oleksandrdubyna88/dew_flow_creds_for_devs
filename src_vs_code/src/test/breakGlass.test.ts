import assert from 'node:assert/strict';
import * as crypto from 'node:crypto';
import { test } from 'node:test';
import {
  Contribution,
  keyMatchesPublished,
  newSessionKeys,
  recoverOrgKey,
  sealShareToSession,
} from '../breakGlass';
import {
  ESCROW_WRAP_INFO,
  generateOrgRecoveryKeypair,
  openWithPrivateKey,
  sealToPublicKey,
} from '../orgEscrowCrypto';
import * as shamir from '../shamir';
import { mintShareSet } from '../shamir';

/**
 * What happens on the initiating officer's machine. The server counts contributions and cannot
 * check a single one, so every guarantee about a recovery being genuine is made here.
 */

const ORG = generateOrgRecoveryKeypair();
const SET = mintShareSet(ORG.privateKey, 3, 2);

function contribute(
  officerEmail: string,
  shareIndex: number,
  bytes: Buffer,
  sessionPublicKey: Buffer,
): Contribution {
  const sealed = sealShareToSession({ index: shareIndex, bytes }, sessionPublicKey);
  return { officerEmail, shareIndex, sealed };
}

function realContribution(officer: string, which: number, sessionPublicKey: Buffer): Contribution {
  const share = SET.shares[which];
  return contribute(officer, share.index, share.bytes, sessionPublicKey);
}

test('a bogus contribution does not poison a quorum that also holds two real ones', () => {
  // The reason subsets are tried rather than "the first two that arrived". Interpolation over a
  // wrong subset does not FAIL — it returns a well-formed key that is simply not the right one,
  // and the failure would surface a step later as "the escrow wrap will not open", pointing at
  // the wrong thing entirely.
  const session = newSessionKeys();
  const contributions = [
    contribute('impostor@x.dev', 7, crypto.randomBytes(32), session.publicKey),
    realContribution('cto@x.dev', 0, session.publicKey),
    realContribution('lead@x.dev', 1, session.publicKey),
  ];

  const outcome = recoverOrgKey(contributions, session.privateKey, 2, 3, SET.integrityTag);

  assert.ok(outcome.kind === 'recovered');
  assert.deepEqual(outcome.orgPrivateKey, ORG.privateKey);
  assert.deepEqual(
    outcome.contributors,
    ['cto@x.dev', 'lead@x.dev'],
    'and it names who actually did it, not who merely turned up',
  );
});

test('shares from a superseded ceremony are refused rather than rebuilding a useless key', () => {
  // They combine perfectly well — into the key of a ceremony nothing is sealed to any more.
  // Saying so here beats failing one step later against a wrap.
  const session = newSessionKeys();
  const older = mintShareSet(generateOrgRecoveryKeypair().privateKey, 3, 2);
  const contributions = [
    contribute('cto@x.dev', older.shares[0].index, older.shares[0].bytes, session.publicKey),
    contribute('lead@x.dev', older.shares[1].index, older.shares[1].bytes, session.publicKey),
  ];

  const outcome = recoverOrgKey(contributions, session.privateKey, 2, 3, SET.integrityTag);

  assert.deepEqual(outcome, { kind: 'noValidQuorum', opened: 2 });
});

test('a contribution sealed to the WRONG session is dropped, not fatal', () => {
  // One officer resealing to a stale session id must not stop the others from finishing.
  const session = newSessionKeys();
  const other = newSessionKeys();
  const contributions = [
    realContribution('confused@x.dev', 2, other.publicKey),
    realContribution('cto@x.dev', 0, session.publicKey),
    realContribution('lead@x.dev', 1, session.publicKey),
  ];

  const outcome = recoverOrgKey(contributions, session.privateKey, 2, 3, SET.integrityTag);

  assert.ok(outcome.kind === 'recovered');
  assert.deepEqual(outcome.contributors, ['cto@x.dev', 'lead@x.dev']);
});

test('a recovered key that does not match the published one is caught before it opens anything', () => {
  const impostor = generateOrgRecoveryKeypair();
  assert.equal(keyMatchesPublished(impostor.privateKey, ORG.publicKey), false);
  assert.equal(keyMatchesPublished(ORG.privateKey, ORG.publicKey), true);
});

test('the whole recovery, end to end: session → contributions → key → the target vault opens', () => {
  const session = newSessionKeys();
  const targetMaster = crypto.randomBytes(32);
  // Sealed long ago by the departed employee's client, to a key nobody held assembled.
  const escrowWrap = sealToPublicKey(targetMaster, ORG.publicKey, ESCROW_WRAP_INFO);

  const outcome = recoverOrgKey(
    [
      realContribution('cto@x.dev', 0, session.publicKey),
      realContribution('devops@x.dev', 2, session.publicKey),
    ],
    session.privateKey, 2, 3, SET.integrityTag);

  assert.ok(outcome.kind === 'recovered');
  assert.equal(keyMatchesPublished(outcome.orgPrivateKey, ORG.publicKey), true);
  assert.deepEqual(
    openWithPrivateKey(escrowWrap, outcome.orgPrivateKey, ESCROW_WRAP_INFO),
    targetMaster,
  );
});

test('a flood of contributions cannot make the search unbounded', async (t) => {
  // `combinations` builds every C(n, t) subset eagerly, and the server chooses n. At n=26, t=8
  // that is 1.5M subsets built before the first is tried — on the extension-host thread.
  //
  // The bound is the WORK, counted — how many subsets were rebuilt — not the seconds it took: a wall-clock
  // limit failed once under a loaded full run (#266, 6.4 s for 62 key openings) and would pass a search that
  // is unbounded on a fast machine. The server may post as many contributions as it likes, but the field has
  // only so many points: one per share index, each index inside 1..255 (`usableContributions`).
  const session = newSessionKeys();
  const real = [
    realContribution('cto@x.dev', 0, session.publicKey),
    realContribution('lead@x.dev', 1, session.publicKey),
  ];
  const DISTINCT_FILLERS = 60;
  const filler = (i: number, shareIndex: number): Contribution => ({
    ...real[0],
    officerEmail: `filler${i}@x.dev`,
    shareIndex,
  });
  const distinct = Array.from({ length: DISTINCT_FILLERS }, (_, i) => filler(i, i + 3));
  // The same points posted again and again, and points outside the field: each would multiply the subsets if it counted.
  const repeats = Array.from({ length: 200 }, (_, i) => filler(1_000 + i, (i % DISTINCT_FILLERS) + 3));
  const outside = [0, 256, 1_000].map((shareIndex, i) => filler(2_000 + i, shareIndex));
  const usable = DISTINCT_FILLERS + real.length;
  const mostSubsets = (usable * (usable - 1)) / 2; // C(usable, 2)
  const rebuilt = t.mock.method(shamir, 'combineShares');

  const outcome = recoverOrgKey([...distinct, ...repeats, ...outside, ...real], session.privateKey, 2, 3, SET.integrityTag);

  assert.ok(
    rebuilt.mock.callCount() <= mostSubsets,
    `the search rebuilt ${rebuilt.mock.callCount()} subsets; ${usable} usable points allow ${mostSubsets} at most, however many were posted`,
  );
  assert.ok(rebuilt.mock.callCount() > 0, 'precondition: the search ran, so the count means something');
  assert.equal(outcome.kind, 'recovered', 'the two genuine contributions still rebuild the key among the flood');
});
