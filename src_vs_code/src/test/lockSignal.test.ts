import assert from 'node:assert/strict';
import { execFileSync, spawn } from 'node:child_process';
import nodeFs from 'node:fs';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { TestContext, after, test } from 'node:test';
import { LockSignal, LockSignalFs, STAMP_READ_MAX, STAMP_REMOVED, goneStampFile, lockSignalIn, lockStampFile, nodeLockSignalFs, sweepDrafts } from '../lockSignal';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The signal one VS Code window gives the others when its vault locks (#270): one stamp file in the storage folder
 * every window of a profile shares. What a window DOES with a signal is `sshAgentWindows.test.ts` and
 * `sshAgentLockElsewhere.test.ts`; what is only true here is when the stamp is a signal and when it is not.
 *
 * <p>G1-G10 and G14-G16 run over a fake port, so a failure can be planted; G11-G13 and G17-G20 run over the real file
 * system, because "the next synchronous read sees the rename" — and "the old bytes put back are another file" — are
 * claims about a file system and not about this module.</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const FILE = '/shared/lock-signal/stamp';

/** What rests on POSIX file semantics — inode and change time, links, FIFOs, a rename under a reader. Windows was not measured. */
const POSIX_ONLY = { skip: process.platform === 'win32' };

/** The compiled module, for a second process. */
const LOCK_SIGNAL_JS = path.resolve(__dirname, '..', 'lockSignal.js');

/**
 * From here to the end of the test no draft can be taken away again (`unlinkSync` of a `*.tmp` fails); every other
 * removal is the real one. The one way to a draft that is LEFT now that a draft's name cannot be known beforehand.
 */
function draftsCannotBeRemoved(t: TestContext): void {
  const unlink = nodeFs.unlinkSync;
  t.mock.method(nodeFs, 'unlinkSync', (target: fs.PathLike) => {
    if (String(target).endsWith('.tmp')) {
      throw Object.assign(new Error('EACCES: planted'), { code: 'EACCES', syscall: 'unlink' });
    }
    unlink(target);
  });
}

interface FakeFs extends LockSignalFs {
  files: Map<string, string>;
  asked: number[];
  /** Every write that was tried, in order: `replace`, `overwrite`, `remove`. */
  tried: string[];
  failRead?: Error;
  /** Thrown by every `replace`. */
  failReplace?: Error;
  /** Thrown by the next `replace` only. */
  failReplaceOnce?: Error;
  failOverwrite?: Error;
}

function thrown(error: Error | undefined): void {
  if (error !== undefined) {
    throw error;
  }
}

function mustExist(files: Map<string, string>, file: string): void {
  if (!files.has(file)) {
    throw new Error('ENOENT: no such file');
  }
}

/** A file system in a Map, shared by every "window" built over it: what was asked of it, and failures on demand. */
function fakeFs(): FakeFs {
  const self: FakeFs = {
    files: new Map<string, string>(),
    asked: [],
    tried: [],
    read(file: string, max: number): string | undefined {
      self.asked.push(max);
      thrown(self.failRead);
      return self.files.get(file)?.slice(0, max);
    },
    replace(file: string, text: string): void {
      self.tried.push('replace');
      const once = self.failReplaceOnce;
      self.failReplaceOnce = undefined;
      thrown(once ?? self.failReplace);
      self.files.set(file, text);
    },
    overwrite(file: string, text: string): void {
      self.tried.push('overwrite');
      thrown(self.failOverwrite);
      mustExist(self.files, file);
      self.files.set(file, text);
    },
    remove(file: string, gone: string): void {
      self.tried.push('remove');
      mustExist(self.files, file);
      self.files.set(gone, String(self.files.get(file)));
      self.files.delete(file);
    },
  };
  return self;
}

function windowOver(port: LockSignalFs, unreadable: string[] = [], notes: string[] = []): LockSignal {
  return new LockSignal(
    port,
    FILE,
    (reason) => unreadable.push(reason),
    (line) => notes.push(line),
  );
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

test('G5 the same mark read again is no signal: what the port reads is compared, never a clock of this window', () => {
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
});

test('G6b once a stamp was seen, NO stamp is never "no lock": the first look is a lock, every later one is unreadable until a stamp is written again', () => {
  const port = fakeFs();
  port.files.set(FILE, 'seen');
  const reasons: string[] = [];
  const b = windowOver(port, reasons);
  port.files.delete(FILE);
  assert.equal(b.look(), 'locked');

  // A lock published now and taken away again before this window looks leaves the same nothing behind.
  assert.equal(b.look(), 'unreadable', 'nothing there twice read as "no lock was made"');
  assert.equal(b.look(), 'unreadable');
  assert.equal(reasons.length, 1, 'said once for the episode');
  assert.match(reasons[0], /the lock stamp was removed/);

  port.files.set(FILE, 'written again');
  assert.equal(b.look(), 'locked', 'the stamp that came back is a lock');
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
  assert.deepEqual(port.asked, [128, 128, 128], 'the two reads at the start — the stamp, and what a removal leaves of one — and the look');
});

test('G9 a publish of which EVERY step fails throws with every reason, and the window still sees a later lock made elsewhere', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const b = windowOver(port);

  port.failReplace = new Error('ENOSPC: no space left on device');
  assert.throws(
    () => b.publish(),
    /^Error: a new stamp: ENOSPC: no space left on device; a new stamp, tried again: ENOSPC: no space left on device; writing over the stamp in place: ENOENT: no such file; removing the stamp: ENOENT: no such file$/,
  );
  assert.deepEqual(port.tried, ['replace', 'replace', 'overwrite', 'remove'], 'the steps, in order, each once');
  port.failReplace = undefined;
  assert.equal(port.files.has(FILE), false, 'nothing was published');
  a.publish();

  assert.equal(b.look(), 'locked');
});

// ---- a publish that fails must not leave the others signing (the security review, 2026-12-06) ---------------------------

test('G14 the replace fails once: it is tried again, and the lock is told', () => {
  const port = fakeFs();
  const notes: string[] = [];
  const a = windowOver(port, [], notes);
  const b = windowOver(port);

  port.failReplaceOnce = new Error('EBUSY: resource busy');
  a.publish();

  assert.deepEqual(port.tried, ['replace', 'replace']);
  assert.equal(b.look(), 'locked');
  assert.equal(a.look(), 'no', 'and it is not a signal to the window that published it');
  assert.deepEqual(notes, ['the lock was told to the other VS Code windows by a new stamp, tried again, after: a new stamp: EBUSY: resource busy']);
});

test('G14b a publish that works at once says nothing', () => {
  const port = fakeFs();
  const notes: string[] = [];

  windowOver(port, [], notes).publish();

  assert.deepEqual(port.tried, ['replace']);
  assert.deepEqual(notes, []);
});

test('G15 the stamp cannot be replaced: it is written over in place — any change of it is the signal', () => {
  const port = fakeFs();
  const notes: string[] = [];
  const a = windowOver(port, [], notes);
  a.publish();
  const b = windowOver(port);
  const before = port.files.get(FILE);

  port.failReplace = new Error('EACCES: permission denied');
  a.publish();

  assert.deepEqual(port.tried.slice(1), ['replace', 'replace', 'overwrite']);
  assert.notEqual(port.files.get(FILE), before);
  assert.equal(b.look(), 'locked');
  assert.equal(a.look(), 'no');
  assert.equal(notes.length, 1);
  assert.match(notes[0], /^the lock was told to the other VS Code windows by writing over the stamp in place, after: a new stamp: EACCES.*; a new stamp, tried again: EACCES/);
});

test('G16 nor written over: the stamp is taken away, which every window that saw one reads as a lock — and none keeps a window until one is written again', () => {
  const port = fakeFs();
  const notes: string[] = [];
  const reasons: string[] = [];
  const a = windowOver(port, [], notes);
  a.publish();
  const b = windowOver(port, reasons);

  port.failReplace = new Error('ENOSPC');
  port.failOverwrite = new Error('ENOSPC');
  a.publish();

  assert.deepEqual(port.tried.slice(1), ['replace', 'replace', 'overwrite', 'remove']);
  assert.equal(port.files.has(FILE), false);
  assert.match(notes[0], /^the lock was told to the other VS Code windows by removing the stamp, after: /);
  assert.equal(b.look(), 'locked');
  assert.equal(b.look(), 'unreadable', 'with no stamp, a second lock could not be told at all');
  assert.deepEqual(reasons, [STAMP_REMOVED]);
  assert.equal(a.look(), 'unreadable', 'the window that removed it knows no more than the others');

  port.failReplace = undefined;
  a.publish();
  assert.equal(b.look(), 'locked', 'the next lock writes a stamp again');
  assert.equal(b.look(), 'no');
  assert.equal(a.look(), 'no');
});

/** From here on a publish through this port can only take the stamp away: no new one, and none written over. */
function onlyRemovalWorks(port: FakeFs): void {
  port.failReplace = new Error('ENOSPC');
  port.failOverwrite = new Error('ENOSPC');
}

test('G21 a window that NEVER read a stamp: the first lock makes one, a second can only take it away, and then it looks — a lock, never "no lock was made"', () => {
  const port = fakeFs();
  const a = windowOver(port);
  const reasons: string[] = [];
  const b = windowOver(port, reasons); // no stamp when it starts, and it does not look until both locks are made
  a.publish();
  onlyRemovalWorks(port);

  a.publish();

  assert.equal(port.files.has(FILE), false, 'the fixture: the second lock took the stamp away');
  assert.equal(b.look(), 'locked', 'nothing where nothing was read as "no lock was made": b keeps a window across two locks');
  assert.equal(b.look(), 'unreadable', 'from then on b knows that a stamp was there: no stamp is never "no lock"');
  assert.deepEqual(reasons, [STAMP_REMOVED]);

  port.failReplace = undefined;
  a.publish();
  assert.equal(b.look(), 'locked', 'the next lock writes a stamp again');
  assert.equal(b.look(), 'no');
});

test('G21b a window that STARTS where a stamp was taken away keeps no window until a lock writes one again', () => {
  const port = fakeFs();
  const a = windowOver(port);
  a.publish();
  onlyRemovalWorks(port);
  a.publish();
  const reasons: string[] = [];

  const late = windowOver(port, reasons);

  assert.equal(late.look(), 'unreadable', 'a lock made now could not be told to it: it must not read "no stamp" as "no lock"');
  assert.deepEqual(reasons, [STAMP_REMOVED]);
  port.failReplace = undefined;
  a.publish();
  assert.equal(late.look(), 'locked');
  assert.equal(late.look(), 'no');
});

test('G21c what is left of a removed stamp cannot be read: a window that never read a stamp is "unreadable", not "no"', () => {
  const port = fakeFs();
  const never = windowOver(port);
  port.read = (file) => {
    if (file !== FILE) {
      throw new Error('EACCES: planted');
    }
    return undefined;
  };

  assert.equal(never.look(), 'unreadable');
});

test('G16b a stamp that is empty or half-written is a change like any other: a lock, never "no stamp"', () => {
  const port = fakeFs();
  const a = windowOver(port);
  a.publish();
  const b = windowOver(port);

  port.files.set(FILE, String(port.files.get(FILE)).slice(0, 10));
  assert.equal(b.look(), 'locked');
  port.files.set(FILE, '');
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

test('G12e REAL files: a draft the failed publish could not remove is said to the window, and the publish still throws its own error', (t) => {
  const dir = ownedDir(scope, 'locksig-stuck');
  const left: string[] = [];
  const a = lockSignalIn(dir, undefined, (problem) => left.push(problem));
  const file = lockStampFile(dir);
  // A folder that is not empty where the stamp should be, and one where a removed stamp is left: no rename lands on either.
  for (const place of [file, goneStampFile(file)]) {
    fs.mkdirSync(path.join(place, 'kept'), { recursive: true });
  }
  draftsCannotBeRemoved(t);

  assert.throws(() => a.publish(), /^Error: a new stamp: .*rename.*; a new stamp, tried again: .*rename.*; writing over the stamp in place: .*; removing the stamp: /);

  assert.equal(left.length, 2, JSON.stringify(left));
  for (const line of left) {
    assert.match(line, new RegExp(`^the draft .*stamp\\.${process.pid}\\.[0-9a-f]{16}\\.tmp could not be removed: EACCES: planted$`));
  }
});

test('G12f REAL files, TWO PROCESSES: while another process publishes 2000 locks, every read here is a whole stamp, and a read that changed is never "no lock"', POSIX_ONLY, async () => {
  const dir = ownedDir(scope, 'locksig-atomic');
  lockSignalIn(dir).publish(); // a stamp is there before the reader starts: from here on "none" would be a failure too
  const marks: Array<string | undefined> = [];
  const real = nodeLockSignalFs(() => undefined);
  const stamp = lockStampFile(dir);
  // Every read of the STAMP is kept; the one other read, of what a removal leaves, is made once at the start.
  const reading: LockSignalFs = { ...real, read: (file, max) => (file === stamp ? marks[marks.push(real.read(file, max)) - 1] : real.read(file, max)) };
  const b = new LockSignal(reading, stamp);
  const done = path.join(dir, 'done');
  const script = `const a = require(${JSON.stringify(LOCK_SIGNAL_JS)}).lockSignalIn(${JSON.stringify(dir)}); for (let i = 0; i < 2000; i += 1) { a.publish(); } require('node:fs').writeFileSync(${JSON.stringify(done)}, '');`;
  const child = spawn(process.execPath, ['-e', script], { stdio: 'ignore' });
  const exited = new Promise<number | null>((resolve) => child.once('exit', resolve));
  const looks: string[] = [];

  for (const until = Date.now() + 60_000; !fs.existsSync(done) && Date.now() < until; ) {
    looks.push(b.look()); // a spin, on purpose: the reader must be reading WHILE the other process renames
  }
  looks.push(b.look(), b.look());

  assert.equal(await exited, 0, 'the publishing process failed');
  const wrong = looks.filter((look, i) => look !== (marks[i + 1] === marks[i] ? 'no' : 'locked'));
  assert.deepEqual(wrong, [], 'a look did not follow what it read');
  assert.ok(looks.includes('locked'), 'no lock of 2000 was seen');
  assert.equal(looks.at(-1), 'no');
  const partial = marks.filter((mark) => !/^\d+:\d+:[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/.test(String(mark)));
  assert.deepEqual(partial, [], 'a read found a partial stamp, or none');
  assert.deepEqual(fs.readdirSync(path.dirname(lockStampFile(dir))), ['stamp'], 'a draft was left beside the stamp');
});

test('G18 REAL files: the write in place and the removal each change what a window reads, and neither makes a stamp', () => {
  const dir = ownedDir(scope, 'locksig-inplace');
  const file = lockStampFile(dir);
  const port = nodeLockSignalFs(() => undefined);
  assert.throws(() => port.overwrite(file, 'x'), 'a write in place made a stamp where there was none');
  lockSignalIn(dir).publish();
  const b = lockSignalIn(dir);

  port.overwrite(file, 'y'.repeat(36));
  assert.equal(b.look(), 'locked');
  port.overwrite(file, 'short');
  assert.equal(fs.readFileSync(file, 'latin1'), 'short', 'what was there before is cut off');
  assert.equal(b.look(), 'locked');

  port.remove(file, goneStampFile(file));
  assert.equal(b.look(), 'locked');
  assert.equal(b.look(), 'unreadable');
  assert.throws(() => port.remove(file, goneStampFile(file)), 'removing nothing changes nothing a reader could see: it must not count as told');
  assert.equal(fs.existsSync(file), false);
});

test('G22 REAL files: a window that never read a stamp sees a lock whose stamp a second lock took away before it looked', () => {
  const dir = ownedDir(scope, 'locksig-gone');
  const file = lockStampFile(dir);
  const a = lockSignalIn(dir);
  const b = lockSignalIn(dir); // no stamp, and no folder, when it starts
  assert.equal(b.look(), 'no', 'the fixture: nothing yet');
  a.publish();
  const made = fs.readFileSync(file, 'latin1');

  nodeLockSignalFs(() => undefined).remove(file, goneStampFile(file)); // the last step of a second lock that could not write

  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['stamp.gone'], 'the stamp was not taken away, or nothing says that it was there');
  assert.equal(fs.readFileSync(goneStampFile(file), 'latin1'), made, 'what is left is the stamp itself, moved');
  assert.equal(b.look(), 'locked', 'b read nothing where it had read nothing, and kept its window across two locks');
  assert.equal(b.look(), 'unreadable');
  assert.equal(lockSignalIn(dir).look(), 'unreadable', 'a window that starts now cannot be told of a lock either');

  a.publish();
  nodeLockSignalFs(() => undefined).remove(file, goneStampFile(file));
  assert.deepEqual(fs.readdirSync(path.dirname(file)), ['stamp.gone'], 'a second removal: the older one is replaced, nothing piles up');
  sweepDrafts(path.dirname(file), Date.now() + 120_000);
  assert.equal(fs.existsSync(goneStampFile(file)), true, 'the sweep of old drafts took the removed stamp for a draft');
});

test('G13 a draft a killed window left is removed when it is older than a minute; a fresh one is left alone', () => {
  const dir = ownedDir(scope, 'locksig-sweep');
  lockSignalIn(dir).publish();
  const folder = path.dirname(lockStampFile(dir));
  const old = path.join(folder, 'stamp.111.0123456789abcdef.tmp');
  const fresh = path.join(folder, 'stamp.222.fedcba9876543210.tmp');
  const other = path.join(folder, 'notes.txt');
  const now = Date.now();
  for (const file of [old, fresh, other]) {
    fs.writeFileSync(file, 'x');
  }
  fs.utimesSync(old, new Date(now - 61_000), new Date(now - 61_000));
  fs.utimesSync(other, new Date(now - 61_000), new Date(now - 61_000));

  sweepDrafts(folder, now);

  assert.deepEqual(fs.readdirSync(folder).sort(), ['notes.txt', 'stamp', 'stamp.222.fedcba9876543210.tmp']);
  assert.doesNotThrow(() => sweepDrafts(path.join(dir, 'no-such-folder'), now), 'a folder that is not there has nothing to sweep');
});

// ---- a process that runs as the person tries to hide a lock (the security review, 2026-12-06) -----------------------------

/** Wait until the file system's clock has certainly moved on: an older kernel stamps changes in ticks of a few ms. */
function pastTheTick(): void {
  for (const until = Date.now() + 30; Date.now() < until; ) {
    // a short spin: nothing here can await
  }
}

test('G17 REAL files: the old bytes put back after a lock are still a lock — the file is not the one this window saw', POSIX_ONLY, () => {
  const dir = ownedDir(scope, 'locksig-restore');
  const file = lockStampFile(dir);
  const a = lockSignalIn(dir);
  a.publish();
  const b = lockSignalIn(dir);
  const old = fs.readFileSync(file);

  a.publish();
  fs.writeFileSync(file, old); // the same bytes as b saw, in the file the lock made

  assert.equal(b.look(), 'locked', 'the lock was hidden by writing the old bytes back');
});

test('G17b REAL files: nor does moving the very file this window saw back into place hide it', POSIX_ONLY, () => {
  const dir = ownedDir(scope, 'locksig-relink');
  const file = lockStampFile(dir);
  const a = lockSignalIn(dir);
  a.publish();
  const b = lockSignalIn(dir);
  const kept = path.join(dir, 'kept-link');
  pastTheTick(); // so the link's change of the file is in another tick than the publish b read it after
  fs.linkSync(file, kept); // the same inode, kept alive across the lock
  assert.equal(b.look(), 'locked', 'the fixture: a new link changed the file, and b has now seen that');
  pastTheTick();

  a.publish();
  fs.renameSync(kept, file); // the old inode and the old bytes are back

  assert.equal(b.look(), 'locked', 'the same inode with the same bytes hid the lock: its change time was not compared');
});

test('G19 REAL files: a link where the stamp should be is not followed — unreadable, so no window is kept', POSIX_ONLY, () => {
  const dir = ownedDir(scope, 'locksig-symlink');
  const file = lockStampFile(dir);
  const b = lockSignalIn(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(path.join(dir, 'elsewhere'), 'bytes that are not a stamp');
  fs.symlinkSync(path.join(dir, 'elsewhere'), file);

  assert.equal(b.look(), 'unreadable');
  assert.throws(() => nodeLockSignalFs(() => undefined).overwrite(file, 'written through the link'));
  assert.equal(fs.readFileSync(path.join(dir, 'elsewhere'), 'utf8'), 'bytes that are not a stamp', 'the write in place followed the link');
});

test('G20 REAL files: a FIFO where the stamp should be cannot hang the window — unreadable, at once', POSIX_ONLY, () => {
  const dir = ownedDir(scope, 'locksig-fifo');
  const file = lockStampFile(dir);
  fs.mkdirSync(path.dirname(file), { recursive: true });
  execFileSync('mkfifo', [file]);
  // In a child: a look that blocks on the FIFO blocks its whole process, and no timer of that process could end it.
  const script = `const { lockSignalIn } = require(${JSON.stringify(LOCK_SIGNAL_JS)}); process.stdout.write(lockSignalIn(${JSON.stringify(dir)}).look());`;

  const said = execFileSync(process.execPath, ['-e', script], { timeout: 10_000, encoding: 'utf8' });

  assert.equal(said, 'unreadable');
});
