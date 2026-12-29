import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';

import { ENV_FILES_DIR, sweepEnvFiles, writeEnvFile } from '../containerDb';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Change 11.1, the 72-hour slice, S3: the pieces of the container road, each alone. */

const scope = cleanupScope();
after(() => scope.close());


test('S3: the activation sweep removes every env file a killed run left, and nothing else', () => {
  const storage = ownedDir(scope, 'sweep');
  const left = writeEnvFile(storage, { SQLCMDPASSWORD: 'left behind' });
  fs.writeFileSync(path.join(storage, ENV_FILES_DIR, 'keep.txt'), 'not an env file');
  assert.equal(sweepEnvFiles(storage), 1);
  assert.equal(!('refused' in left) && fs.existsSync(left.path), false);
  assert.deepEqual(fs.readdirSync(path.join(storage, ENV_FILES_DIR)), ['keep.txt']);
  assert.equal(sweepEnvFiles(ownedDir(scope, 'sweep-none')), 0, 'no folder: nothing to sweep');
});
