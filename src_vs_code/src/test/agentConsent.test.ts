import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  ALLOW_LONGER,
  ALLOW_ONCE,
  ALLOW_WINDOW,
  ALLOW_WINDOW_MS,
  DENY,
  LONGER_WINDOWS_MS,
  LONG_WINDOW_CLAIMS,
  SIGNING_BUTTONS,
  LongWindowClaim,
  SigningAnswer,
  answerFromModal,
  answerFromList,
  answerFromPick,
  autoLockIsOn,
  decideSigning,
  longWindowClaim,
  longerOffer,
  withinAllowWindow,
} from '../agentConsent';
import { MAX_WINDOW_MS } from '../allowWindows';
import { SIGN_ORIGINS, SignOrigin, SignPurpose, describeSignRequest } from '../sshAgentProtocol';
import { certTypeOf } from './sshCertificate';
import { CertificateFixture, ECDSA_P256_CERTIFICATE, ED25519_CERTIFICATE, RSA_CERTIFICATE } from './sshCertificateFixtures';
import { userauth } from './sshUserauth';

const NOW = 1_800_000_000_000;

// `consentFromChoice` is gone (#197 E3.3): its guarantees — Allow once remembers nothing, Allow for 10 minutes is the
// only one-click answer that arms a window, Deny is presence but not remembered, a dismissal is neither, an
// unrecognised label allows once — are `answerFromModal` + `decideSigning`, tested below.

test('the window covers requests until it expires, and not one after', () => {
  const until = NOW + ALLOW_WINDOW_MS;
  assert.equal(withinAllowWindow(until, NOW), true);
  assert.equal(withinAllowWindow(until, until - 1), true);
  assert.equal(withinAllowWindow(until, until), false, 'the boundary expires, it does not linger');
  assert.equal(withinAllowWindow(until, until + 1), false);
});

test('no window at all means ask, which is the default state of every key', () => {
  assert.equal(withinAllowWindow(undefined, NOW), false);
});

test('ten minutes is the stated number, not an accident of arithmetic', () => {
  assert.equal(ALLOW_WINDOW_MS, 600_000);
  assert.match(ALLOW_WINDOW, /10 minutes/);
});

// ---- #197 E3.2: what an answer means, what may be offered ---------------------------------------------------------

const H = 3_600_000;
const LOGIN: SignPurpose = { kind: 'ssh-login', user: 'git', service: 'ssh-connection' };
const GIT_SIGNATURE: SignPurpose = { kind: 'sshsig', namespace: 'git' };
const UNKNOWN: SignPurpose = { kind: 'unknown' };

/** The answer a label means, which for every label but `ALLOW_LONGER` is a `SigningAnswer`. */
function answer(label: string | undefined): SigningAnswer {
  const read = answerFromModal(label);
  assert.notEqual(read, 'pick-longer', `${label} is not an answer by itself`);
  return read as SigningAnswer;
}

test('the label of the longer answer is "Allow longer" and ONE ellipsis character, never three dots', () => {
  assert.equal(ALLOW_LONGER.startsWith('Allow longer'), true);
  assert.deepEqual([...ALLOW_LONGER.slice('Allow longer'.length)].map((c) => c.codePointAt(0)), [0x2026]);
  assert.equal(ALLOW_LONGER.includes('...'), false);
  assert.deepEqual([...SIGNING_BUTTONS], [ALLOW_ONCE, ALLOW_WINDOW, ALLOW_LONGER, DENY], 'it stands third, before Deny');
});

test('how the list ended: a pick is its length, Escape declines (present), a list that failed answers nobody', () => {
  assert.deepEqual(answerFromList({ kind: 'picked', ms: 4 * H }), { kind: 'window', scope: 'login', ms: 4 * H });
  assert.deepEqual(decideSigning(answerFromList({ kind: 'escaped' }), NOW), { allow: false, present: true });
  const failed = decideSigning(answerFromList({ kind: 'failed' }), NOW);
  assert.deepEqual(failed, { allow: false, present: false }, 'a rejected list is a dismissal, NOT Escape: no presence');
  assert.deepEqual(answerFromList({ kind: 'picked', ms: 2 * H }), { kind: 'declined-longer' }, 'a length the list never offered is refused');
});

test('Allow longer… authorises nothing by itself: it asks for the list', () => {
  assert.equal(answerFromModal(ALLOW_LONGER), 'pick-longer');
});

test('each label means what the table says', () => {
  assert.deepEqual(answer(ALLOW_ONCE), { kind: 'once' });
  assert.deepEqual(answer(DENY), { kind: 'deny' });
  assert.deepEqual(answer(ALLOW_WINDOW), { kind: 'window', scope: 'all', ms: 10 * 60_000 });
  assert.deepEqual(answer(undefined), { kind: 'unanswered' });
});

test('an unrecognised label allows once and arms nothing', () => {
  const odd = answer('Allow, I suppose');
  assert.deepEqual(odd, { kind: 'once' });
  assert.deepEqual(decideSigning(odd, NOW), { allow: true, present: true });
});

test('each offered length arms exactly its duration, from the pick', () => {
  for (const ms of LONGER_WINDOWS_MS) {
    const decision = decideSigning(answerFromPick(ms), NOW);
    assert.deepEqual(decision, { allow: true, present: true, window: { scope: 'login', until: NOW + ms } }, `${ms / H} hours`);
  }
  const fourHours = decideSigning(answerFromPick(4 * H), NOW + 7);
  assert.equal(fourHours.window?.until, NOW + 7 + 4 * H, 'the clock handed in at the pick is the start');
});

test('the 10-minute answer arms an `all` window from the click', () => {
  assert.deepEqual(decideSigning(answer(ALLOW_WINDOW), NOW), {
    allow: true,
    present: true,
    window: { scope: 'all', until: NOW + ALLOW_WINDOW_MS },
  });
});

test('Escape on the list refuses and counts as presence; the bound running out does not', () => {
  assert.deepEqual(answerFromPick(undefined), { kind: 'declined-longer' });
  assert.deepEqual(decideSigning(answerFromPick(undefined), NOW), { allow: false, present: true });
  assert.deepEqual(decideSigning({ kind: 'unanswered' }, NOW), { allow: false, present: false });
  assert.deepEqual(decideSigning(answer(DENY), NOW), { allow: false, present: true });
});

test('a length the list never offered is a driver, not a person: it refuses, as Escape does, and arms nothing', () => {
  // The list offers four lengths and nothing else, so any other value did not come from a click on it. An "allow" is
  // the wrong failure for that: the signature is refused (a person is present — someone reached the list).
  for (const ms of [2 * H, 0, -H, 13 * H, 3_600_001, Number.NaN]) {
    const picked = answerFromPick(ms);
    assert.deepEqual(picked, { kind: 'declined-longer' }, `${ms}`);
    assert.deepEqual(decideSigning(picked, NOW), { allow: false, present: true }, `${ms}`);
  }
});

test('the lengths are 1, 4, 8 and 12 hours, shortest first, none past the login ceiling', () => {
  assert.deepEqual([...LONGER_WINDOWS_MS], [1 * H, 4 * H, 8 * H, 12 * H]);
  assert.equal(Math.max(...LONGER_WINDOWS_MS), MAX_WINDOW_MS.login);
  assert.equal(LONGER_WINDOWS_MS.every((ms) => ms <= MAX_WINDOW_MS.login), true);
});

test('a login with a SHA-2 or non-RSA signature may have a long window; SHA-1 RSA and every other purpose may not', () => {
  assert.equal(longWindowClaim(LOGIN, false, 'unmarked'), 'login');
  assert.equal(longWindowClaim(LOGIN, true, 'unmarked'), 'sha1-login');
  assert.equal(longWindowClaim(GIT_SIGNATURE, false, 'unmarked'), 'not-login');
  assert.equal(longWindowClaim(UNKNOWN, false, 'unmarked'), 'not-login');
  assert.equal(longWindowClaim(GIT_SIGNATURE, true, 'unmarked'), 'not-login', 'SHA-1 does not turn a signature into a login');
});

/** The reason a forwarded login gets, written out: a rewording must turn this red. */
const FORWARDED = 'Longer windows never cover a request that ssh marked as forwarded';

test('a login on a connection marked as forwarded is never the login a long window covers (#271)', () => {
  assert.equal(longWindowClaim(LOGIN, false, 'forwarded'), 'forwarded-login');
  assert.equal(longWindowClaim(LOGIN, true, 'forwarded'), 'forwarded-login', 'forwarded is said before SHA-1: it is the reason that stays true with any key');
  assert.equal(longWindowClaim(GIT_SIGNATURE, false, 'forwarded'), 'not-login', 'a forwarded signature is still not a login');
  assert.equal(longWindowClaim(UNKNOWN, false, 'forwarded'), 'not-login');
});

test('Q1 at its default: a login with no forwarded mark — unmarked or bound — is still the login a long window covers', () => {
  // The mark is the client's cooperation (OpenSSH 8.9 or newer). An older ssh, another client, or a socket passed on
  // by other means sends none, and nothing here can tell such a request from the person's own.
  for (const origin of ['unmarked', 'bound'] as const) {
    assert.equal(longWindowClaim(LOGIN, false, origin), 'login', origin);
    assert.equal(longWindowClaim(LOGIN, true, origin), 'sha1-login', origin);
  }
  assert.deepEqual(
    SIGN_ORIGINS.filter((origin) => longWindowClaim(LOGIN, false, origin) !== 'login'),
    ['forwarded', 'unreadable'],
    'of every origin there is, only a mark — read as forwarding, or not readable — takes the claim away',
  );
});

test('a login on a connection whose mark could not be read is refused like a forwarded one, under a claim of its own', () => {
  assert.equal(longWindowClaim(LOGIN, false, 'unreadable'), 'unreadable-login');
  assert.equal(longWindowClaim(LOGIN, true, 'unreadable'), 'unreadable-login', 'whatever its digest');
  assert.equal(longWindowClaim(GIT_SIGNATURE, false, 'unreadable'), 'not-login');
});

test('an origin nobody foresaw is refused a long window, and is not called forwarded: nothing is known about it', () => {
  for (const origin of ['', 'FORWARDED', 'local', undefined] as unknown as SignOrigin[]) {
    assert.equal(longWindowClaim(LOGIN, false, origin), 'unreadable-login', `origin ${JSON.stringify(origin)}`);
  }
});

/** A real `ssh-keygen` certificate per key type the agent holds, with an algorithm OpenSSH sends for it (SHA-2 for RSA). */
const REAL_CERTIFICATES: ReadonlyArray<readonly [CertificateFixture, string]> = [
  [ED25519_CERTIFICATE, 'ssh-ed25519'],
  [ECDSA_P256_CERTIFICATE, 'ecdsa-sha2-nistp256'],
  [RSA_CERTIFICATE, 'rsa-sha2-512'],
];

test('a certificate login (#279) on a marked connection is refused a long window like a plain login; with no mark it is covered', () => {
  for (const [fixture, algorithm] of REAL_CERTIFICATES) {
    // The purpose is what the REAL classifier says of the request, never a literal: the claim must fit what #279 built.
    const purpose = describeSignRequest(userauth({ blob: fixture.certificate, algorithm: certTypeOf(algorithm) }), fixture.key);
    assert.deepEqual(purpose, { ...LOGIN, certificate: true }, `${algorithm}: not read as a certificate login — the lines below would prove nothing`);

    assert.equal(longWindowClaim(purpose, false, 'forwarded'), 'forwarded-login', `${algorithm}: forwarded`);
    assert.equal(longWindowClaim(purpose, true, 'forwarded'), 'forwarded-login', `${algorithm}: forwarded, whatever its digest`);
    assert.equal(longWindowClaim(purpose, false, 'unreadable'), 'unreadable-login', `${algorithm}: a mark that could not be read`);
    assert.deepEqual(
      SIGN_ORIGINS.filter((origin) => longWindowClaim(purpose, false, origin) === 'login'),
      ['bound', 'unmarked'],
      `${algorithm}: the positive pair — with no mark, a certificate login is the login a long window covers`,
    );
  }
});

test('an unreadable login is not offered the longer answer, and its reason does not say ssh marked it', () => {
  const UNREADABLE = 'Longer windows never cover a request whose connection sent a session mark that could not be read';
  assert.deepEqual(longerOffer('unreadable-login', false, 60, false), { offer: false, why: UNREADABLE });
  assert.equal((longerOffer('unreadable-login', true, 0, true) as { why: string }).why, UNREADABLE, 'locked, auto-lock off and overdue do not hide it');
});

test('a forwarded login is not offered the longer answer, and its reason comes before every other', () => {
  assert.deepEqual(longerOffer('forwarded-login', false, 60, false), { offer: false, why: FORWARDED });
  assert.equal((longerOffer('forwarded-login', true, 0, true) as { why: string }).why, FORWARDED, 'locked, auto-lock off and overdue do not hide it');
});

test('of every claim there is, only "login" is ever offered the longer answer, and each of the others has a reason of its own', () => {
  const offers = LONG_WINDOW_CLAIMS.map((claim) => [claim, longerOffer(claim, false, 60, false)] as const);

  assert.deepEqual(offers.filter(([, offer]) => offer.offer).map(([claim]) => claim), ['login']);
  const reasons = offers.filter(([, offer]) => !offer.offer).map(([, offer]) => (offer as { why: string }).why);
  assert.equal(new Set(reasons).size, LONG_WINDOW_CLAIMS.length - 1, `one reason per claim:\n${reasons.join('\n')}`);
});

test('the longer answer is offered only for a login: never for SHA-1, locked, or with auto-lock off — and says which', () => {
  assert.deepEqual(longerOffer('login', false, 60, false), { offer: true });
  assert.deepEqual(longerOffer('login', false, 1, false), { offer: true });
  assert.deepEqual(longerOffer('not-login', false, 60, false), { offer: false, why: 'Longer windows cover SSH logins only' });
  assert.deepEqual(longerOffer('sha1-login', false, 60, false), {
    offer: false,
    why: 'Longer windows need a SHA-2 signature: this RSA login asked for SHA-1',
  });
  assert.deepEqual(longerOffer('login', true, 60, false), {
    offer: false,
    why: 'Longer windows need the vault unlocked — a lock ends them',
  });
  const off = { offer: false, why: 'Longer windows need idle auto-lock: credSshManager.autoLockMinutes is off' };
  assert.deepEqual(longerOffer('login', false, 0, false), off);
  assert.deepEqual(longerOffer('login', false, -5, false), off, 'a negative value is off too');
  assert.deepEqual(longerOffer('login', false, Number.NaN, false), off, 'a value that is not a number is not "on"');
});

test('an auto-lock that is overdue is not offered a long window either — the gate would not honour it, so the offer does not make it', () => {
  assert.deepEqual(longerOffer('login', false, 60, true), {
    offer: false,
    why: 'Longer windows need the vault unlocked — idle auto-lock is about to lock it',
  });
});

test('a claim nobody foresaw is never offered a long window, and gets the "logins only" reason', () => {
  // `forwarded-login` stood in this list as the unforeseen claim until #271 made it a real one, with a reason of its own.
  for (const claim of ['proxied-login', '', 'LOGIN', 'sshsig'] as unknown as LongWindowClaim[]) {
    assert.deepEqual(
      longerOffer(claim, false, 60, false),
      { offer: false, why: 'Longer windows cover SSH logins only' },
      `claim "${claim}"`,
    );
  }
  assert.equal((longerOffer('proxied-login' as unknown as LongWindowClaim, true, 0, false) as { why: string }).why, 'Longer windows cover SSH logins only');
});

test('the answers shared by every prompt are frozen, so no caller can turn "once" into something else', () => {
  assert.equal(Object.isFrozen(answerFromModal(ALLOW_ONCE)), true, 'allow once');
  assert.equal(Object.isFrozen(answerFromModal(undefined)), true, 'unanswered');
  assert.equal(Object.isFrozen(answerFromModal('Allow, I suppose')), true, 'an unrecognised label allows once');
  assert.equal(Object.isFrozen(answerFromPick(2 * H)), true, 'a length never offered is refused');
  assert.equal(Object.isFrozen(answerFromPick(undefined)), true, 'Escape on the list');
});

test('when several reasons apply, the first in the order is the one said: logins only, SHA-1, locked, auto-lock off, overdue', () => {
  assert.equal((longerOffer('not-login', true, 0, true) as { why: string }).why, 'Longer windows cover SSH logins only');
  assert.match((longerOffer('sha1-login', true, 0, true) as { why: string }).why, /SHA-2/);
  assert.match((longerOffer('login', true, 0, true) as { why: string }).why, /unlocked — a lock ends them/);
  assert.match((longerOffer('login', false, 0, true) as { why: string }).why, /autoLockMinutes is off/, 'overdue means nothing when auto-lock is off');
});

test('idle auto-lock is on only for a positive finite NUMBER: a string "60" from a hand-edited settings.json is OFF, and so is every other non-number', () => {
  for (const minutes of [60, 1, 0.5]) {
    assert.equal(autoLockIsOn(minutes), true, `${minutes}: the control — a positive number is on`);
  }
  for (const minutes of ['60', '1', ' 60 ', true, [60], { valueOf: () => 60 }, null, undefined, NaN, Infinity, 0, -5]) {
    assert.equal(autoLockIsOn(minutes as unknown as number), false, `${String(minutes)}: not a positive finite number reads as off`);
  }
  assert.equal((longerOffer('login', false, '60' as unknown as number, false) as { offer: boolean }).offer, false, 'the offer reads a string as off too');
});
