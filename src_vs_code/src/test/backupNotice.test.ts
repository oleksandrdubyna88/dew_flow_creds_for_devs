import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  NOTICE_WINDOWS,
  backupNotice,
  healthOf,
  remember,
} from '../backupNotice';
import { BackupStatus } from '../orgBackupClient';

/**
 * The nag's cadence and its wording.
 *
 * <p>The property that matters is not the words but the SILENCE: a notice that fires too often
 * teaches people to dismiss it, and a dismissed notice is the same as no notice at all on the day it
 * would have mattered. So every case here is about when it stays quiet.</p>
 */

const HOUR = 60 * 60 * 1000;
const NOW = 1_757_260_800_000;

const BASE: BackupStatus = {
    configured: true,
    keyState: 'Ready',
    scheduleHourUtc: 3,
    retentionDays: 30,
    lastRunAt: NOW - HOUR,
    lastResult: 'ok',
    lastError: '',
    running: false,
    localArchiveBytes: 4096,
    localArchiveName: 'cred-vault-20260907-030405Z.cvbk',
  targets: [],
};

function status(over: Partial<BackupStatus> = {}): BackupStatus {
  return { ...BASE, ...over };
}

/** A notice's words, so an assertion is not four operators deep. */
function words(notice: { message: string } | undefined): string {
  return notice === undefined ? '' : notice.message;
}

test('a key nobody has acknowledged counts as UNCONFIGURED, because every run is refusing', () => {
  // The silent state this notice exists to end: the scheduler ticks every five minutes, refuses
  // every time, and says so once per tick at Information — which is the definition of nowhere.
  const awaiting = status({ keyState: 'AwaitingAcknowledgement' });

  assert.equal(healthOf(awaiting), 'unconfigured');
  const notice = backupNotice('acct-1', 'anna@corp.com', awaiting, {}, NOW);
  assert.match(words(notice), /nobody has confirmed/);
  assert.match(words(notice), /Mint again/);
});

test('a failed run interrupts once an HOUR, because every hour is an hour with no fresh copy', () => {
  const failed = status({ lastResult: 'failed', lastError: 'the bucket refused: 403' });
  const shown = remember({}, ['acct-1'], NOW);

  assert.equal(healthOf(failed), 'failing');
  assert.equal(backupNotice('acct-1', 'anna@corp.com', failed, shown, NOW + HOUR - 1), undefined);
  const later = backupNotice('acct-1', 'anna@corp.com', failed, shown, NOW + HOUR);
  assert.equal(later?.windowMs, NOTICE_WINDOWS.failing);
  assert.match(words(later), /403/, 'the reason travels, not just the word "failed"');
});

test('a PARTIAL run is failing too — an archive that reached one target of two is not fine', () => {
  assert.equal(healthOf(status({ lastResult: 'partial' })), 'failing');
});
