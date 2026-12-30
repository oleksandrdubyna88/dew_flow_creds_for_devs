import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';

import { BRIDGED_DB_PROFILES, type DbClient } from '../bridgedDbProfile';
import { LONGEST_RUN_MS, containerVerdict, sweepEnvFiles, writeEnvFile } from '../containerDb';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/** Change 11.1, the 72-hour slice, S3: the pieces of the container road, each alone. */

const scope = cleanupScope();
after(() => scope.close());


/** A number no process has: above the highest that Linux, macOS and Windows give in practice. */
const GONE = 2 ** 30;

test('S3: the activation sweep removes the env files no run needs, and never the one another live window is using', () => {
  const storage = ownedDir(scope, 'sweep');
  const mine = writeEnvFile(storage, { SQLCMDPASSWORD: 'left behind' });
  assert.ok(!('refused' in mine));
  const dir = path.dirname(mine.path);
  const put = (name: string, ageMs = 0): void => {
    fs.writeFileSync(path.join(dir, name), 'PGPASSWORD=x\n');
    const written = (Date.now() - ageMs) / 1000;
    fs.utimesSync(path.join(dir, name), written, written);
  };
  put(`${process.ppid}-aa.env`);
  put(`${process.ppid}-bb.env`, LONGEST_RUN_MS + 60_000); // the number is alive, but no run is this old
  put(`${GONE}-cc.env`);
  put('0123456789abcdef01234567.env'); // an older version's name: it says no window
  put('keep.txt');
  assert.equal(sweepEnvFiles(storage), 4);
  assert.deepEqual(fs.readdirSync(dir).sort(), [`${process.ppid}-aa.env`, 'keep.txt']);
  assert.equal(sweepEnvFiles(ownedDir(scope, 'sweep-none')), 0, 'no folder: nothing to sweep');
});

/** What the image built from `containers/db-clients.Containerfile` prints to the probe. */
const PROBED = [
  '== psql', 'psql (PostgreSQL) 16.16 (Ubuntu 16.16-0ubuntu0.24.04.1)',
  '== mysql', '/opt/creds/mysql  Ver 8.0.46-0ubuntu0.24.04.6 for Linux on x86_64 ((Ubuntu))',
  '== sqlcmd', 'Microsoft (R) SQL Server Command Line Tool', 'Version 18.7.0001.1 Linux',
  '== files', '/opt/microsoft/msodbcsql18/lib64/libmsodbcsql-18.7.so.1.1', 'missing 0', '',
].join('\n');

test('#519: a client is served only on its own version line, and none on an image that lacks a file (without its key, mysql gives the password to a server that asks)', () => {
  const served = (client: DbClient, stdout: string): boolean => containerVerdict(BRIDGED_DB_PROFILES, client, 0, stdout).ok;
  const clients: readonly DbClient[] = ['psql', 'mysql', 'sqlcmd'];
  assert.deepEqual(clients.map((client) => served(client, PROBED)), [true, true, true]);
  assert.deepEqual(clients.map((client) => served(client, PROBED.replace('missing 0', 'missing 1'))), [false, false, false]);
  assert.deepEqual(clients.map((client) => served(client, PROBED.replace('8.0.46', '8.0.47'))), [true, false, true]);
});
