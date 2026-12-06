import assert from 'node:assert/strict';
import nodeFs from 'node:fs';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { replaceFileSync } from '../replaceFile';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The draft-and-rename write several VS Code windows share (`bridgeOptIns.ts`, `lockSignal.ts`), on the real file
 * system. What is only true here: a write that failed throws the ORIGINAL error, and a draft it could not take away
 * again is SAID — never dropped — beside that error (#270, the code gate's finding).
 */

const scope = cleanupScope();
after(() => scope.close());

/** A reporter that collects what it is told. */
function told(): { problems: string[]; report: (problem: string) => void } {
  const problems: string[] = [];
  return { problems, report: (problem) => problems.push(problem) };
}

test('R1 the file is replaced as a whole, is the owner\'s alone, and no draft is left', () => {
  const dir = ownedDir(scope, 'replace-ok');
  const file = path.join(dir, 'list.json');
  const { problems, report } = told();

  replaceFileSync(file, 'one', report);
  replaceFileSync(file, 'two', report);

  assert.equal(fs.readFileSync(file, 'utf8'), 'two');
  assert.deepEqual(fs.readdirSync(dir), ['list.json']);
  assert.deepEqual(problems, []);
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(file).mode & 0o777, 0o600);
  }
});

test('R2 a rename that fails throws its own error; the draft is taken away and nothing more is said', () => {
  const dir = ownedDir(scope, 'replace-rename');
  const file = path.join(dir, 'list.json');
  fs.mkdirSync(path.join(file, 'kept'), { recursive: true }); // a folder that is not empty: no rename lands on it
  const { problems, report } = told();

  assert.throws(() => replaceFileSync(file, 'text', report), (error: NodeJS.ErrnoException) => error.syscall === 'rename');

  assert.deepEqual(fs.readdirSync(dir), ['list.json'], 'the draft was left behind');
  assert.deepEqual(problems, []);
});

test('R3 a folder that is not there: the write\'s own ENOENT is thrown, and the draft that never existed is no second failure', () => {
  const file = path.join(ownedDir(scope, 'replace-missing'), 'no', 'such', 'folder', 'list.json');
  const { problems, report } = told();

  assert.throws(() => replaceFileSync(file, 'text', report), (error: NodeJS.ErrnoException) => error.code === 'ENOENT' && error.syscall === 'open');

  assert.deepEqual(problems, [], 'ENOENT from the cleanup is the one failure that is not a failure');
});

test('R5 the draft is made new, under a name nobody can guess, and is the owner\'s alone from its first byte', (t) => {
  const dir = ownedDir(scope, 'replace-draft');
  const file = path.join(dir, 'list.json');
  const made: Array<{ draft: string; flag: unknown; mode: unknown }> = [];
  const write = nodeFs.writeFileSync;
  t.mock.method(nodeFs, 'writeFileSync', (target: string, text: string, options: { flag?: string; mode?: number }) => {
    made.push({ draft: target, flag: options.flag, mode: options.mode });
    write(target, text, options);
  });

  replaceFileSync(file, 'one', () => undefined);
  replaceFileSync(file, 'two', () => undefined);

  assert.equal(made.length, 2);
  for (const one of made) {
    assert.match(path.basename(one.draft), new RegExp(`^list\\.json\\.${process.pid}\\.[0-9a-f]{16}\\.tmp$`));
    assert.equal(one.flag, 'wx', 'a file already there under the draft\'s name — a link someone planted — must fail the write, not be written through');
    assert.equal(one.mode, 0o600);
  }
  assert.notEqual(made[0].draft, made[1].draft, 'two drafts of one process had one name');
  assert.equal(fs.readFileSync(file, 'utf8'), 'two');
});

test('R4 a draft that cannot be removed is SAID, with its path and the reason — and the caller still gets the first error', (t) => {
  const dir = ownedDir(scope, 'replace-stuck');
  const file = path.join(dir, 'list.json');
  fs.mkdirSync(path.join(file, 'kept'), { recursive: true }); // the rename fails, as in R2
  t.mock.method(nodeFs, 'unlinkSync', () => {
    throw Object.assign(new Error('EACCES: planted'), { code: 'EACCES', syscall: 'unlink' });
  });
  const { problems, report } = told();

  assert.throws(() => replaceFileSync(file, 'text', report), (error: NodeJS.ErrnoException) => error.syscall === 'rename', 'the caller\'s error is the rename\'s, not the cleanup\'s');

  const drafts = fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'));
  assert.equal(drafts.length, 1, 'the fixture: the draft really is still there');
  assert.deepEqual(problems, [`the draft ${path.join(dir, drafts[0])} could not be removed: EACCES: planted`]);
});

test('R6 the draft\'s name is taken: the write fails, and what is there — not made here — is neither written nor removed', (t) => {
  const dir = ownedDir(scope, 'replace-taken');
  const file = path.join(dir, 'list.json');
  const planted = path.join(dir, 'planted');
  fs.writeFileSync(planted, 'someone else\'s file');
  const write = nodeFs.writeFileSync;
  // The name cannot be guessed, so the test takes it in the one instant it is known: just before the draft is made.
  t.mock.method(nodeFs, 'writeFileSync', (target: string, text: string, options: fs.WriteFileOptions) => {
    fs.copyFileSync(planted, target);
    write(target, text, options);
  });
  const { problems, report } = told();

  assert.throws(() => replaceFileSync(file, 'text', report), (error: NodeJS.ErrnoException) => error.code === 'EEXIST');

  const left = fs.readdirSync(dir).filter((name) => name.endsWith('.tmp'));
  assert.equal(left.length, 1, 'a file this write did not make was removed');
  assert.equal(fs.readFileSync(path.join(dir, left[0]), 'utf8'), 'someone else\'s file', 'and it was written through');
  assert.equal(fs.existsSync(file), false);
  assert.deepEqual(problems, []);
});
