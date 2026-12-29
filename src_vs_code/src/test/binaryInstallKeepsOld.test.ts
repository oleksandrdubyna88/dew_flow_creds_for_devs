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
