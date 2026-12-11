import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { logFilesUnder } from '../../scripts/lib/logFiles.cjs';

/**
 * The WSL harness asks which log file a call wrote by listing the log root before and after it. `DailyRunFileSink` writes
 * `<root>/<yyyy-MM-dd>/<app>-<time>-<pid>.log`, so a listing of the root alone sees one folder per day: after the first call of a day the
 * folder is already known, and the second call's file is "not fresh".
 */

const scope = cleanupScope();
after(() => scope.close());

const write = (root: string, relative: string): void => {
  const file = path.join(root, ...relative.split('/'));
  fs.mkdirSync(path.dirname(file), { recursive: true });
  fs.writeFileSync(file, 'x');
};

test('the log files are listed inside the day folders, so a file written on a day that already has a folder is fresh', () => {
  const root = ownedDir(scope, 'logfiles');
  write(root, '2026-12-10/creds-mcp-120000-11.log');
  const before = new Set(logFilesUnder(root));
  assert.deepEqual([...before], ['2026-12-10/creds-mcp-120000-11.log'], 'the fixture: the first file is listed by its path under the day folder');

  write(root, '2026-12-10/creds-mcp-120001-12.log');

  const fresh = logFilesUnder(root).filter((name) => !before.has(name));
  assert.deepEqual(fresh, ['2026-12-10/creds-mcp-120001-12.log'], 'the second call of the day wrote a file, and the listing did not see it');
});

test('a log root that is not there has no files, and a file that is not a log is not one', () => {
  const root = ownedDir(scope, 'logfiles-none');

  assert.deepEqual(logFilesUnder(path.join(root, 'missing')), []);
  write(root, '2026-12-10/notes.txt');
  assert.deepEqual(logFilesUnder(root), []);
});
