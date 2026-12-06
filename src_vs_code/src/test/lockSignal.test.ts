import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { LockSignal, LockSignalFs, STAMP_READ_MAX, lockSignalIn, lockStampFile, nodeLockSignalFs, sweepDrafts } from '../lockSignal';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The signal one VS Code window gives the others when its vault locks (#270): one stamp file in the storage folder
 * every window of a profile shares. What a window DOES with a signal is `sshAgentWindows.test.ts` and
 * `sshAgentLockElsewhere.test.ts`; what is only true here is when the stamp is a signal and when it is not.
 *
 * <p>G1-G10 run over a fake port, so a failure can be planted; G11-G13 run over the real file system, because "the next
 * synchronous read sees the rename" is a claim about a file system and not about this module.</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const FILE = '/shared/lock-signal/stamp';

/** A file system in a Map, shared by every "window" built over it: what was asked of it, and failures on demand. */
function fakeFs(): LockSignalFs & { files: Map<string, string>; asked: number[]; failRead?: Error; failReplace?: Error } {
  const self = {
    files: new Map<string, string>(),
    asked: [] as number[],
    failRead: undefined as Error | undefined,
    failReplace: undefined as Error | undefined,
    read(file: string, max: number): string | undefined {
      self.asked.push(max);
      if (self.failRead !== undefined) {
        throw self.failRead;
      }
      return self.files.get(file)?.slice(0, max);
    },
    replace(file: string, text: string): void {
      if (self.failReplace !== undefined) {
        throw self.failReplace;
      }
      self.files.set(file, text);
    },
  };
  return self;
}

function windowOver(port: LockSignalFs, unreadable: string[] = []): LockSignal {
  return new LockSignal(port, FILE, (reason) => unreadable.push(reason));
}

test('G1 the stamp a window finds when it starts is not a signal', () => {
  const port = fakeFs();
  port.files.set(FILE, 'a-lock-made-before-this-window-started');

  const late = windowOver(port);

  assert.equal(late.look(), 'no');
});

test('G2 a lock published by another window is seen at the next look, once', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const b = windowOver(port);

  a.publish();

  assert.equal(b.look(), 'locked');
  assert.equal(b.look(), 'no', 'one lock is one signal');
});

test('G3 a window never reads its own lock as a lock made elsewhere', () => {
  const port = fakeFs();
  const a = windowOver(port);

  a.publish();

  assert.equal(a.look(), 'no');
});

test('G4 two locks published before one look are one signal', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const b = windowOver(port);

  a.publish();
  a.publish();

  assert.equal(b.look(), 'locked');
  assert.equal(b.look(), 'no');
});

test('G5 the same bytes written again are no signal: bytes are compared, never a time', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const b = windowOver(port);
  a.publish();
  assert.equal(b.look(), 'locked');

  port.files.set(FILE, String(port.files.get(FILE)));

  assert.equal(b.look(), 'no');
});

test('G6 a stamp that was seen and is gone is a signal once; one never there and still not there is none', () => {
  const port = fakeFs();
  const never = windowOver(port);
  assert.equal(never.look(), 'no', 'no stamp at the start and none now');
  port.files.set(FILE, 'seen');
  const b = windowOver(port);

  port.files.delete(FILE);

  assert.equal(b.look(), 'locked', 'the stamp this window saw was taken away: it cannot know no lock was made');
  assert.equal(b.look(), 'no');
});

test('G7 a read that fails is "unreadable", said once per episode; what was seen before is kept', () => {
  const port = fakeFs();
  port.files.set(FILE, 'seen');
  const reasons: string[] = [];
  const b = windowOver(port, reasons);

  port.failRead = new Error('EACCES: permission denied');
  assert.equal(b.look(), 'unreadable');
  assert.equal(b.look(), 'unreadable');
  assert.deepEqual(reasons, ['EACCES: permission denied'], 'one episode is said once');

  port.failRead = undefined;
  assert.equal(b.look(), 'no', 'the stamp reads the same as before the episode: no lock was made');

  port.failRead = new Error('EIO: i/o error');
  assert.equal(b.look(), 'unreadable');
  assert.deepEqual(reasons, ['EACCES: permission denied', 'EIO: i/o error'], 'a new episode is said again');
});

test('G7b a lock made while the stamp could not be read is seen by the first look that can read it', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const b = windowOver(port);
  port.failRead = new Error('EACCES');
  assert.equal(b.look(), 'unreadable');
  port.failRead = undefined;

  a.publish();

  assert.equal(b.look(), 'locked');
});

test('G7c a window that could not read the stamp when it started treats the first one it can read as a lock', () => {
  const port = fakeFs();
  port.files.set(FILE, 'unknown-to-the-new-window');
  port.failRead = new Error('EACCES');
  const reasons: string[] = [];
  const b = windowOver(port, reasons);
  assert.deepEqual(reasons, [], 'a start is not a look: a person with no SSH key in use is told nothing');
  port.failRead = undefined;

  assert.equal(b.look(), 'locked', 'what was there before is unknown, so it cannot be called "no lock"');
  assert.equal(b.look(), 'no');
});

test('G8 a look asks for at most 128 bytes, whatever is in the file', () => {
  const port = fakeFs();
  port.files.set(FILE, 'x'.repeat(10_000));
  const b = windowOver(port);

  b.look();

  assert.equal(STAMP_READ_MAX, 128);
  assert.deepEqual(port.asked, [128, 128], 'the read at the start and the look');
});

test('G9 a publish that fails throws, and the window still sees a later lock made elsewhere', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const b = windowOver(port);

  port.failReplace = new Error('ENOSPC: no space left on device');
  assert.throws(() => b.publish(), /ENOSPC/);
  port.failReplace = undefined;
  assert.equal(port.files.has(FILE), false, 'nothing was published');
  a.publish();

  assert.equal(b.look(), 'locked');
});

test('G10 every publish is a new stamp', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const stamps = new Set<string>();

  for (let i = 0; i < 50; i += 1) {
    a.publish();
    stamps.add(String(port.files.get(FILE)));
  }

  assert.equal(stamps.size, 50);
  assert.ok([...stamps].every((stamp) => stamp.length <= STAMP_READ_MAX), 'a stamp fits the read');
});

// ---- the real file system -------------------------------------------------------------------------------------------

test('G11 REAL files: a lock published by one window is seen by the very next look of another, with no wait', () => {
  const dir = ownedDir(scope, 'locksig');
  const a = lockSignalIn(dir);
  const b = lockSignalIn(dir);
  assert.equal(b.look(), 'no', 'no stamp yet');

  a.publish();

  assert.equal(b.look(), 'locked');
  assert.equal(b.look(), 'no');
  assert.equal(a.look(), 'no', 'and it is not a signal to the window that published it');
  const late = lockSignalIn(dir);
  assert.equal(late.look(), 'no', 'a window started after the lock finds the stamp and reads it as seen');
});

test('G12 REAL files: 200 locks — every look reads a whole stamp, no draft is left, the folder and the file are the owner\'s', () => {
  const dir = ownedDir(scope, 'locksig-many');
  const a = lockSignalIn(dir);
  const b = lockSignalIn(dir);
  const file = lockStampFile(dir);

  for (let i = 0; i < 200; i += 1) {
    a.publish();
    assert.equal(b.look(), 'locked', `lock ${i} was not seen`);
    assert.match(fs.readFileSync(file, 'latin1'), /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/);
  }

  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['stamp'], 'a draft was left beside the stamp');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(path.dirname(file)).mode & 0o777, 0o700);
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});

test('G12b REAL files: a draft beside the stamp is never read — a half-written lock is no lock', () => {
  const dir = ownedDir(scope, 'locksig-draft');
  const a = lockSignalIn(dir);
  a.publish();
  const b = lockSignalIn(dir);

  fs.writeFileSync(`${lockStampFile(dir)}.4242.tmp`, 'half-a-sta');

  assert.equal(b.look(), 'no');
});

test('G12c REAL files: a stamp that cannot be read is "unreadable", and a missing folder is only "no stamp"', () => {
  const dir = ownedDir(scope, 'locksig-broken');
  const reasons: string[] = [];
  const b = new LockSignal(nodeLockSignalFs(() => undefined), lockStampFile(dir), (reason) => reasons.push(reason));
  assert.equal(b.look(), 'no', 'no folder and no stamp: nothing was ever locked here');
  assert.equal(reasons.length, 0);

  // A FOLDER where the stamp should be: reading it fails with something other than "no such file".
  fs.mkdirSync(lockStampFile(dir), { recursive: true });

  assert.equal(b.look(), 'unreadable');
  assert.equal(b.look(), 'unreadable');
  assert.equal(reasons.length, 1, 'said once');
  assert.ok(reasons[0].length > 0, 'with the reason the file system gave');
});

test('G12d REAL files: a publish into a place that cannot be written throws and leaves no draft', () => {
  const dir = ownedDir(scope, 'locksig-nowrite');
  fs.writeFileSync(path.join(dir, 'lock-signal'), 'a file where the folder should be');
  const left: string[] = [];
  const a = new LockSignal(nodeLockSignalFs((problem) => left.push(problem)), lockStampFile(dir));

  assert.throws(() => a.publish());

  assert.deepEqual(fs.readdirSync(dir), ['lock-signal']);
  assert.deepEqual(left, [], 'no draft was made, so none was left');
});

test('G12e REAL files: a draft the failed publish could not remove is said to the window, and the publish still throws its own error', { skip: process.platform === 'win32' || process.getuid?.() === 0 }, () => {
  const dir = ownedDir(scope, 'locksig-stuck');
  const left: string[] = [];
  const a = lockSignalIn(dir, undefined, (problem) => left.push(problem));
  const folder = path.dirname(lockStampFile(dir));
  fs.mkdirSync(folder, { recursive: true });
  const draft = path.join(folder, `stamp.${process.pid}.tmp`);
  fs.writeFileSync(draft, 'an older draft');
  fs.chmodSync(folder, 0o500);

  try {
    assert.throws(() => a.publish(), (error: NodeJS.ErrnoException) => error.syscall === 'rename');
  } finally {
    fs.chmodSync(folder, 0o700);
  }

  assert.equal(left.length, 1, JSON.stringify(left));
  assert.ok(left[0].includes(draft), left[0]);
});

test('G13 a draft a killed window left is removed when it is older than a minute; a fresh one is left alone', () => {
  const dir = ownedDir(scope, 'locksig-sweep');
  lockSignalIn(dir).publish();
  const folder = path.dirname(lockStampFile(dir));
  const old = path.join(folder, 'stamp.111.tmp');
  const fresh = path.join(folder, 'stamp.222.tmp');
  const other = path.join(folder, 'notes.txt');
  const now = Date.now();
  for (const file of [old, fresh, other]) {
    fs.writeFileSync(file, 'x');
  }
  fs.utimesSync(old, new Date(now - 61_000), new Date(now - 61_000));
  fs.utimesSync(other, new Date(now - 61_000), new Date(now - 61_000));

  sweepDrafts(folder, now);

  assert.deepEqual(fs.readdirSync(folder).sort(), ['notes.txt', 'stamp', 'stamp.222.tmp']);
  assert.doesNotThrow(() => sweepDrafts(path.join(dir, 'no-such-folder'), now), 'a folder that is not there has nothing to sweep');
});
