import assert from 'node:assert/strict';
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

const NOT_POSIX_OWNER = process.platform === 'win32' || process.getuid?.() === 0;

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

test('R4 a draft that cannot be removed is SAID, with its path and the reason — and the caller still gets the first error', { skip: NOT_POSIX_OWNER }, () => {
  const dir = ownedDir(scope, 'replace-stuck');
  const file = path.join(dir, 'list.json');
  const draft = `${file}.${process.pid}.tmp`;
  fs.writeFileSync(draft, 'an older draft'); // a draft that exists can be written in a folder that takes no change
  fs.chmodSync(dir, 0o500);
  const { problems, report } = told();

  try {
    assert.throws(
      () => replaceFileSync(file, 'text', report),
      (error: NodeJS.ErrnoException) => error.syscall === 'rename' && error.code === 'EACCES',
      'the caller\'s error is the rename\'s, not the cleanup\'s',
    );
  } finally {
    fs.chmodSync(dir, 0o700);
  }

  assert.equal(problems.length, 1, JSON.stringify(problems));
  assert.ok(problems[0].includes(draft), problems[0]);
  assert.match(problems[0], /could not be removed: .*EACCES/);
  assert.equal(fs.existsSync(draft), true, 'the fixture: the draft really is still there');
});
