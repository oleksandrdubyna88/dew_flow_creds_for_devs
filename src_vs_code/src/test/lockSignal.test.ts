import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { LockSignal, LockSignalFs, STAMP_REMOVED, goneStampFile, lockSignalIn, lockStampFile, nodeLockSignalFs, sweepDrafts } from '../lockSignal';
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

// ---- a process that runs as the person tries to hide a lock (the security review, 2026-12-06) -----------------------------

