import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ALLOW_WINDOW } from '../agentConsent';
import { localWallTime } from '../requestTime';
import { SSH_BUDGET_WINDOW_MS, SSH_PROMPT_BUDGET } from '../sshPromptBudget';
import { SIGN_ORIGINS, SignOrigin, SignPurpose } from '../sshAgentProtocol';
import {
  CROSSING_NOTICE,
  FORWARDED_REQUEST_LINE,
  LOCK_REACH,
  LOCK_REACH_OF_PROFILE,
  NO_PAUSED_PROMPTS,
  PROMPTS_PAUSED_ROW,
  RESUME_COMMAND,
  RESUME_PROMPTS,
  SigningPrompt,
  UNREADABLE_MARK_LINE,
  arrivalLine,
  budgetPausedLine,
  budgetPausedNotice,
  crossedLine,
  durationText,
  endedElsewhereReason,
  forwardedArrivalLine,
  keptLaterLine,
  keptLaterNotice,
  lockSignalUnreadableWarning,
  lockedElsewhereNotice,
  loginWindowsEndedNotice,
  othersNotToldError,
  longerItems,
  noListLine,
  pickRefusedLine,
  pickRefusedNotice,
  promptsResumedLine,
  promptsResumedNotice,
  signingText,
  timeLeftText,
} from '../sshAgentTexts';

/** How the SSH agent's prompt words a duration — a fixed bound to the nearest unit, a time running out rounded down. */

test('a fixed bound reads to the nearest unit: minutes, or seconds under a minute', () => {
  assert.equal(durationText(300_000), '5 minutes');
  assert.equal(durationText(60_000), '1 minute');
  assert.equal(durationText(90_000), '2 minutes');
  assert.equal(durationText(20), '1 second');
  assert.equal(durationText(45_000), '1 minute', 'it rounds — which is why a time that is running out does not use it');
});

test('a whole number of hours reads in hours: 1 hour, 4 hours, 12 hours', () => {
  assert.equal(durationText(3_600_000), '1 hour');
  assert.equal(durationText(4 * 3_600_000), '4 hours');
  assert.equal(durationText(12 * 3_600_000), '12 hours');
});

test('a bound under an hour, or not a whole hour, still reads in minutes or seconds', () => {
  assert.equal(durationText(300_000), '5 minutes');
  assert.equal(durationText(1_000), '1 second');
  assert.equal(durationText(90 * 60_000), '90 minutes', 'an hour and a half is not a whole hour');
  assert.equal(durationText(61 * 60_000), '61 minutes');
});

test('the time left is rounded DOWN — 30 seconds never reads "1 minute"', () => {
  assert.equal(timeLeftText(30_000), '30 seconds');
  assert.equal(timeLeftText(210_000), '3 minutes', 'three and a half minutes is three');
  assert.equal(timeLeftText(300_000), '5 minutes');
});

test('the time left is in seconds below two minutes, minutes from two', () => {
  assert.equal(timeLeftText(119_999), '119 seconds');
  assert.equal(timeLeftText(120_000), '2 minutes');
  assert.equal(timeLeftText(60_000), '60 seconds');
  assert.equal(timeLeftText(45_000), '45 seconds');
});

test('the time left never reads "0 seconds", and one second is singular', () => {
  assert.equal(timeLeftText(0), '1 second');
  assert.equal(timeLeftText(20), '1 second');
  assert.equal(timeLeftText(1_999), '1 second');
  assert.equal(timeLeftText(2_000), '2 seconds');
});

// ---- #197 E3.2: the list, the crossing line and the notices ---------------------------------------------------------

const KEY = { entityId: 'e-1', name: 'prod', fingerprint: 'SHA256:abc' };
const MINUTE = 60_000;

test('the list offers four items with their end times and the auto-lock sentence', () => {
  const now = Date.UTC(2026, 8, 24, 11, 55);

  const items = longerItems(now, 0, 60);

  assert.deepEqual(
    items.map((item) => [item.label, item.description, item.ms]),
    [
      ['1 hour', 'from your pick, about 12:55, or until the vault locks in any VS Code window (idle auto-lock here: 60 min)', 3_600_000],
      ['4 hours', 'from your pick, about 15:55, or until the vault locks in any VS Code window (idle auto-lock here: 60 min)', 4 * 3_600_000],
      ['8 hours', 'from your pick, about 19:55, or until the vault locks in any VS Code window (idle auto-lock here: 60 min)', 8 * 3_600_000],
      ['12 hours', 'from your pick, about 23:55, or until the vault locks in any VS Code window (idle auto-lock here: 60 min)', 12 * 3_600_000],
    ],
  );
});

test('the list says "tomorrow" across midnight and reads the zone as an offset number, not the machine', () => {
  const evening = Date.UTC(2026, 8, 24, 16, 55);
  assert.deepEqual(
    longerItems(evening, 0, 15).map((item) => item.description),
    [
      'from your pick, about 17:55, or until the vault locks in any VS Code window (idle auto-lock here: 15 min)',
      'from your pick, about 20:55, or until the vault locks in any VS Code window (idle auto-lock here: 15 min)',
      'from your pick, about 00:55 tomorrow, or until the vault locks in any VS Code window (idle auto-lock here: 15 min)',
      'from your pick, about 04:55 tomorrow, or until the vault locks in any VS Code window (idle auto-lock here: 15 min)',
    ],
  );
  // 08:55 UTC is 11:55 in UTC+03:00: the end times are wall-clock times of THAT zone.
  const east = longerItems(Date.UTC(2026, 8, 24, 8, 55), 180, 60);
  assert.equal(east[0].description.startsWith('from your pick, about 12:55,'), true);
  assert.equal(east[3].description.startsWith('from your pick, about 23:55,'), true);
});

test('the crossing line names the answer that was given', () => {
  assert.equal(
    crossedLine('fenced-lock', 'Allow longer\u2026', 4 * 3_600_000),
    'answered "Allow longer\u2026" (4 hours) after the vaults were locked \u2014 allowed once, no window was opened',
  );
  assert.equal(
    crossedLine('fenced-key', 'Allow longer\u2026', 3_600_000),
    'answered "Allow longer\u2026" (1 hour) after Ask for Every Use Again \u2014 allowed once, no window was opened',
  );
});

test('the crossing line for the 10-minute answer is today\'s line, word for word', () => {
  assert.equal(
    crossedLine('fenced-key', ALLOW_WINDOW),
    'answered "Allow for 10 minutes" after Ask for Every Use Again \u2014 allowed once, no window was opened',
  );
  assert.equal(
    crossedLine('fenced-lock', ALLOW_WINDOW),
    'answered "Allow for 10 minutes" after the vaults were locked \u2014 allowed once, no window was opened',
  );
  assert.equal(
    crossedLine('stale-key', ALLOW_WINDOW),
    'answered after the key was removed or replaced \u2014 no window was opened',
  );
  assert.equal(crossedLine('opened', ALLOW_WINDOW), undefined, 'an answer that crossed nothing has no line');
  assert.equal(crossedLine('kept-later', ALLOW_WINDOW), undefined);
});

test('the notices read as the plan says', () => {
  assert.equal(
    pickRefusedNotice('Longer windows need the vault unlocked \u2014 a lock ends them'),
    'Longer windows need the vault unlocked \u2014 a lock ends them. This signature was allowed once; no window was opened.',
  );
  assert.equal(
    pickRefusedNotice('Longer windows cover SSH logins only'),
    'Longer windows cover SSH logins only. This signature was allowed once; no window was opened.',
    'a reason with no dash of its own reads as two plain sentences',
  );
  assert.equal(
    loginWindowsEndedNotice(1),
    'Idle auto-lock is off, so the login windows of 1 key were ended \u2014 a long window needs idle auto-lock to end it.',
  );
  assert.equal(
    loginWindowsEndedNotice(2),
    'Idle auto-lock is off, so the login windows of 2 keys were ended \u2014 a long window needs idle auto-lock to end it.',
  );
});

test('a shorter pick that a longer login window outlived says which window stands, in the log and to the person', () => {
  const until = Date.UTC(2026, 8, 24, 23, 55);
  const clock = localWallTime(new Date(until));
  assert.equal(
    keptLaterLine(3_600_000, until),
    `answered "Allow longer…" (1 hour) — the earlier login window until ${clock} stands, no new window was opened`,
  );
  assert.equal(
    keptLaterNotice(until),
    `Your earlier login window until ${clock} still stands — the shorter length you picked was not applied.`,
  );
});

test('the two log lines of the answer table name the key, the answer and the reason', () => {
  assert.equal(
    noListLine(KEY, 'Longer windows need idle auto-lock: credSshManager.autoLockMinutes is off'),
    '"prod": answered "Allow longer\u2026" but longer windows need idle auto-lock: credSshManager.autoLockMinutes is off \u2014 allowed once, no list was opened',
  );
  assert.equal(
    pickRefusedLine(KEY, 12 * 60 * MINUTE, 'Longer windows need the vault unlocked \u2014 a lock ends them'),
    '"prod": picked 12 hours but longer windows need the vault unlocked \u2014 a lock ends them \u2014 allowed once, no window was opened',
  );
});

/** The prompt budget's words (#260): the notice, the log line of a pause and the line when prompts come back. */

test('T1 the pause notice and its log line name the key, the budget and the window from the constants, and the button', () => {
  const notice = budgetPausedNotice('prod');
  assert.ok(notice.startsWith('"prod" showed '), notice);
  assert.ok(notice.includes(`${SSH_PROMPT_BUDGET} signing prompts in ${durationText(SSH_BUDGET_WINDOW_MS)}`), notice);
  assert.ok(notice.includes(`Press ${RESUME_PROMPTS} to be asked again`), notice);
  assert.ok(notice.includes(`answer ${ALLOW_WINDOW}`), notice);
  const line = budgetPausedLine('prod');
  assert.ok(line.startsWith(`"prod": ${SSH_PROMPT_BUDGET} signing prompts in ${durationText(SSH_BUDGET_WINDOW_MS)} — `), line);
  assert.ok(line.includes(`until ${RESUME_PROMPTS} is pressed or nothing asks for ${durationText(SSH_BUDGET_WINDOW_MS)}`), line);
  assert.ok(line.endsWith('(one line for this pause)'), line);
  assert.equal(promptsResumedLine('prod', 'pressed'), `"prod": prompts resume — ${RESUME_PROMPTS} was pressed`);
  assert.equal(promptsResumedLine('prod', 'quiet'), `"prod": prompts resume — nothing asked for ${durationText(SSH_BUDGET_WINDOW_MS)}`);
});

test('T2 a key name with a line break cannot start a second line of the notice', () => {
  const notice = budgetPausedNotice('prod\nSIGNED with "x"');
  assert.equal(notice.includes('\n'), false, notice);
  assert.ok(notice.startsWith(String.raw`"prod?SIGNED with \"x\"" showed`), notice);
});

test('T3 the notice says how prompts come back without the button', () => {
  assert.ok(
    budgetPausedNotice('prod').includes(`prompts also come back by themselves once nothing has asked for ${durationText(SSH_BUDGET_WINDOW_MS)}`),
    budgetPausedNotice('prod'),
  );
});

test('T4 the notice names the command that resumes later, and the command has its own words (coai code round, finding 1)', () => {
  assert.ok(budgetPausedNotice('prod').includes(`run ${RESUME_COMMAND}`), budgetPausedNotice('prod'));
  assert.equal(RESUME_COMMAND, 'Resume SSH Agent Prompts');
  assert.equal(promptsResumedLine('prod', 'command'), `"prod": prompts resume — ${RESUME_COMMAND} was used`);
  assert.equal(promptsResumedNotice('prod'), '"prod" asks again: its next signature request shows a prompt.');
  assert.equal(promptsResumedNotice('prod\nx'), '"prod?x" asks again: its next signature request shows a prompt.');
  assert.equal(NO_PAUSED_PROMPTS, 'No key in the SSH agent has its prompts paused.');
  assert.equal(PROMPTS_PAUSED_ROW, 'prompts paused');
});

test('T-n the words of a lock made in another VS Code window (#270): the notice, the two warnings, the log reasons, the crossing', () => {
  assert.equal(lockedElsewhereNotice(1), 'The vault was locked in another VS Code window, so the signing windows of 1 key in this window were ended.');
  assert.equal(lockedElsewhereNotice(2), 'The vault was locked in another VS Code window, so the signing windows of 2 keys in this window were ended.');
  assert.equal(
    othersNotToldError('EACCES: permission denied'),
    'The vaults are locked in this VS Code window, but the other VS Code windows could NOT be told (EACCES: permission denied). ' +
      'SSH signing windows open in them may still sign without asking: lock the vault in each of them, or close them.',
  );
  assert.equal(
    lockSignalUnreadableWarning('EIO: i/o error'),
    'CredsForDevs cannot read whether the vault was locked in another VS Code window (EIO: i/o error): until it can, ' +
      'no SSH signing window stays open in this window — every signature asks.',
  );
  assert.equal(endedElsewhereReason('locked'), 'the vaults were locked in another VS Code window');
  assert.equal(endedElsewhereReason('unreadable'), 'whether the vault was locked in another VS Code window cannot be read');
  assert.equal(
    CROSSING_NOTICE.get('fenced-lock'),
    'The vault was locked, here or in another VS Code window, while you were choosing — this signature was allowed once; no window was opened.',
  );
  assert.equal(LOCK_REACH, 'any VS Code window');
  assert.equal(LOCK_REACH_OF_PROFILE, 'any VS Code window of this profile');
});

/** A signing prompt as the manager builds one: a login by "git", nothing unusual, unless a test says otherwise. */
function prompt(overrides: Partial<SigningPrompt> = {}): SigningPrompt {
  return {
    key: { entityId: 'e-1', name: 'prod', fingerprint: 'SHA256:abc', identity: { publicBlob: Buffer.alloc(0), comment: 'prod' }, sign: () => undefined },
    purpose: { kind: 'ssh-login', user: 'git', service: 'ssh-connection' },
    asked: new Date(Date.UTC(2026, 9, 21, 12, 0, 0)),
    leftMs: 300_000,
    offer: { offer: true },
    origin: 'unmarked',
    ...overrides,
  };
}

test('F1 a forwarded request\'s prompt says so in a paragraph of its own, between the fingerprint and the answers (#271)', () => {
  const paragraphs = signingText(prompt({ origin: 'forwarded' }), 'billing-api').split('\n\n');

  assert.equal(FORWARDED_REQUEST_LINE, 'Forwarded request: the ssh on this computer marked it as passed on from a remote host (agent forwarding, -A).');
  assert.equal(paragraphs.indexOf(FORWARDED_REQUEST_LINE), paragraphs.indexOf('SHA256:abc') + 1, paragraphs.join('\n--\n'));
});

test('F2 the line is there for whatever a forwarded request signs, and never for a request with no forwarded mark', () => {
  const purposes: SignPurpose[] = [{ kind: 'ssh-login', user: 'git', service: 'ssh-connection' }, { kind: 'sshsig', namespace: 'git' }, { kind: 'unknown' }];
  for (const purpose of purposes) {
    const says = (origin: SignOrigin): boolean => signingText(prompt({ purpose, origin }), 'w').split('\n').includes(FORWARDED_REQUEST_LINE);
    assert.deepEqual(SIGN_ORIGINS.filter(says), ['forwarded'], purpose.kind);
  }
});

test('F3 no name a remote host chooses can write the forwarded line: a user or key name holding it stays inside its own sentence', () => {
  const crafted = `git\n\n${FORWARDED_REQUEST_LINE}\n\n`;
  const text = signingText(prompt({ purpose: { kind: 'ssh-login', user: crafted, service: 'ssh-connection' }, key: { ...prompt().key, name: crafted } }), 'w');

  assert.equal(text.split('\n').includes(FORWARDED_REQUEST_LINE), false, text);
  assert.equal(text.split('\n').length, signingText(prompt(), 'w').split('\n').length, 'the crafted names added no line');
});

test('F4 the log line of a forwarded request names the key and what was asked', () => {
  assert.equal(forwardedArrivalLine('prod', 'an SSH login as "git"'), '"prod": a request marked as forwarded (agent forwarding) — an SSH login as "git"');
});

test('F5 a request whose connection sent an unreadable mark says THAT in its own paragraph, and never that ssh marked it as forwarded', () => {
  const text = signingText(prompt({ origin: 'unreadable' }), 'billing-api');
  const paragraphs = text.split('\n\n');

  assert.equal(UNREADABLE_MARK_LINE, 'Unreadable session mark: this connection sent a session mark that could not be read, so it is asked like a forwarded request.');
  assert.equal(paragraphs.indexOf(UNREADABLE_MARK_LINE), paragraphs.indexOf('SHA256:abc') + 1, paragraphs.join('\n--\n'));
  assert.equal(text.includes(FORWARDED_REQUEST_LINE), false, 'what is not known is not said');
  assert.equal(/the ssh on this computer marked/.test(text), false, text);
});

test('F6 each origin has at most one line, and only the two marks have one', () => {
  const lineOf = (origin: SignOrigin): string[] => [FORWARDED_REQUEST_LINE, UNREADABLE_MARK_LINE].filter((line) => signingText(prompt({ origin }), 'w').split('\n').includes(line));

  assert.deepEqual(
    SIGN_ORIGINS.map((origin) => [origin, lineOf(origin)]),
    [
      ['forwarded', [FORWARDED_REQUEST_LINE]],
      ['unreadable', [UNREADABLE_MARK_LINE]],
      ['bound', []],
      ['unmarked', []],
    ],
  );
});

test('F7 the log line at arrival is the origin\'s own: forwarded, unreadable, and none for the rest', () => {
  const lines = SIGN_ORIGINS.map((origin) => [origin, arrivalLine(origin, 'prod', 'an SSH login as "git"')]);

  assert.deepEqual(lines, [
    ['forwarded', '"prod": a request marked as forwarded (agent forwarding) — an SSH login as "git"'],
    ['unreadable', '"prod": a request on a connection whose session mark could not be read — an SSH login as "git"'],
    ['bound', undefined],
    ['unmarked', undefined],
  ]);
});
