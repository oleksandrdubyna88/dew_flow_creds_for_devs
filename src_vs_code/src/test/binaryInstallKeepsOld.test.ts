import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { CREDS_CLI, CredsRid, ridFor } from '../credsInstall';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { Failures, Host, Installer, VERSION, hostIn, installerWorld, oldInstall as oldInstallOf, withDownload } from './binaryInstallWorld';

/**
 * An update of an installed tool replaces the old binary only with a file that is already complete and executable: a `chmod` that fails
 * leaves the OLD install in place, readable by the menu as the version it was (CodeRabbit thread CVGIS of PR #467). The editor's file
 * system is stood in for by the real one, the download by a fixed answer, and the unpacking and the mode by the two functions
 * `binaryInstaller` imports from `archiveExtract`.
 */

const scope = cleanupScope();
after(() => scope.close());

const RID = ridFor('linux', 'x64') as CredsRid;
const installer = (failures: Failures): Installer => installerWorld(CREDS_CLI, RID, failures).subject;
const host = (dir: string): Host => hostIn(dir);
const oldInstall = (subject: Installer, h: Host): string => oldInstallOf(subject, h, CREDS_CLI, RID);

test('T42 an update whose chmod fails keeps the old binary, records no version, and leaves no half-made file beside it', async () => {
  const dir = ownedDir(scope, 'installKeepsOld');
  const subject = installer({ modeFails: true });
  const h = host(dir);
  const target = oldInstall(subject, h);
  await withDownload(async () => assert.rejects(subject.performInstall(h, CREDS_CLI, RID, VERSION), /could not make .* executable/));
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD', 'the installed file is still the one that was working');
  assert.deepEqual(h.recorded, [], 'no new version was recorded');
  assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)], 'no staged file is left in the bin folder');
});

test('T42 an update that succeeds replaces the old binary with the new, executable one and records the version (the positive of the same fixture)', async () => {
  const dir = ownedDir(scope, 'installReplaces');
  const subject = installer({});
  const h = host(dir);
  const target = oldInstall(subject, h);
  const returned = await withDownload(() => subject.performInstall(h, CREDS_CLI, RID, VERSION));
  assert.equal(returned.fsPath, target);
  assert.equal(fs.readFileSync(target, 'utf8'), 'NEW');
  if (process.platform !== 'win32') {
    assert.equal(fs.statSync(target).mode & 0o111, 0o111, 'executable'); // Windows keeps no POSIX execute bits: chmod there changes only the write permission (CodeRabbit thread Czb9s)
  }
  assert.equal(h.recorded.length, 1);
  assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)]);
});

test('T52 an update whose final rename fails keeps the old binary: the old file is not deleted before the rename (CodeRabbit thread Czb8r)', async () => {
  const dir = ownedDir(scope, 'installRenameFails');
  const subject = installer({ renameFails: true });
  const h = host(dir);
  const target = oldInstall(subject, h);
  await withDownload(async () => assert.rejects(subject.performInstall(h, CREDS_CLI, RID, VERSION), /EBUSY/));
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD', 'the installed file is still the one that was working');
  assert.deepEqual(h.recorded, [], 'no new version was recorded');
  assert.deepEqual(fs.readdirSync(path.dirname(target)), [path.basename(target)], 'the staged file is gone');
});
