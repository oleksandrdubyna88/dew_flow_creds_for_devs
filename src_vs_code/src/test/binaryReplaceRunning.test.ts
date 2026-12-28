import assert from 'node:assert/strict';
import * as childProcess from 'node:child_process';
import { once } from 'node:events';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { CREDS_CLI, CREDS_MCP, CredsRid, ridFor } from '../credsInstall';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { Failures, VERSION, hostIn, installerWorld, oldInstall, withDownload } from './binaryInstallWorld';
import { restoreAside } from '../binaryReplace';

/**
 * An update of a program that is RUNNING (PLAN_session_start_login_shell.md D5). Windows refuses a rename over a running executable and allows
 * renaming it away, so the old file is renamed aside, the new one takes its name, and the aside file goes once nothing holds it. Here the refusals
 * are stood in for, so that every system runs them; the last test uses a really running program and runs on Windows alone (CI, `runner-windows`).
 */

const scope = cleanupScope();
after(() => scope.close());

const RID = ridFor('linux', 'x64') as CredsRid;

/** A running program: a rename over `name` is refused while it stands there, and the file cannot be removed under any name. */
function running(name: string, code = 'EPERM'): Failures {
  return {
    renameRefuses: (from, to) => (path.basename(to) === name && path.basename(from).startsWith('.installing-') && fs.existsSync(to) ? code : undefined),
    removalRefuses: (file) => (file.includes('.old-') ? code : undefined),
  };
}

const bin = (target: string): string[] => fs.readdirSync(path.dirname(target)).sort((a, b) => a.localeCompare(b));
const asideOf = (target: string): string[] => bin(target).filter((name) => name.includes('.old-'));

for (const code of ['EPERM', 'EACCES', 'EBUSY']) {
  test(`a rename refused with ${code} renames the running program aside, puts the new one in its place, and says to restart it`, async () => {
    const { subject, told } = installerWorld(CREDS_CLI, RID, running('creds', code));
    const host = hostIn(ownedDir(scope, 'replaceRunning'), '1.0.0');
    const target = oldInstall(subject, host, CREDS_CLI, RID);
    await withDownload(() => subject.performInstall(host, CREDS_CLI, RID, VERSION));
    assert.equal(fs.readFileSync(target, 'utf8'), 'NEW');
    const aside = asideOf(target);
    assert.equal(aside.length, 1);
    assert.match(aside[0] ?? '', /^creds\.old-\d+-1\.0\.0$/, 'the old name, the time and the version it was');
    assert.equal(fs.readFileSync(path.join(path.dirname(target), aside[0] ?? ''), 'utf8'), 'OLD');
    assert.equal(host.recorded.length, 1, 'the new version is recorded');
    assert.ok(told.some((message) => /restart/i.test(message) && message.includes(VERSION)), told.join(' | '));
  });
}

test('an update of a program that is not running says nothing about a restart and leaves nothing beside it', async () => {
  const { subject, told } = installerWorld(CREDS_CLI, RID);
  const host = hostIn(ownedDir(scope, 'replaceIdle'), '1.0.0');
  const target = oldInstall(subject, host, CREDS_CLI, RID);
  await withDownload(() => subject.performInstall(host, CREDS_CLI, RID, VERSION));
  assert.deepEqual(bin(target), ['creds']);
  assert.deepEqual(told, []);
});

test('when the new file cannot take the name either, the old one is renamed back and no version is recorded', async () => {
  const { subject } = installerWorld(CREDS_CLI, RID, { renameRefuses: (from) => (path.basename(from).startsWith('.installing-') ? 'EPERM' : undefined) });
  const host = hostIn(ownedDir(scope, 'replaceRollback'), '1.0.0');
  const target = oldInstall(subject, host, CREDS_CLI, RID);
  await withDownload(async () => assert.rejects(subject.performInstall(host, CREDS_CLI, RID, VERSION), /EPERM/));
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD');
  assert.deepEqual(bin(target), ['creds']);
  assert.deepEqual(host.recorded, []);
});

test('a failure that is not a file in use renames nothing aside', async () => {
  const asked: string[] = [];
  const { subject } = installerWorld(CREDS_CLI, RID, {
    renameRefuses: (from, to) => {
      asked.push(path.basename(to));
      return path.basename(from).startsWith('.installing-') ? 'ENOSPC' : undefined;
    },
  });
  const host = hostIn(ownedDir(scope, 'replaceFull'), '1.0.0');
  const target = oldInstall(subject, host, CREDS_CLI, RID);
  await withDownload(async () => assert.rejects(subject.performInstall(host, CREDS_CLI, RID, VERSION), /ENOSPC/));
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD');
  assert.deepEqual(asked, ['creds'], 'one rename was tried, over the target');
});

/** The bin folder as an earlier update left it, without the program itself unless `present`. */
function leftBehind(dir: string, names: Record<string, string>): string {
  const folder = path.join(dir, 'bin');
  fs.mkdirSync(folder, { recursive: true });
  for (const [name, content] of Object.entries(names)) {
    fs.writeFileSync(path.join(folder, name), content);
  }
  return folder;
}

/** The names the programs have on the system these tests run on: the window-start tidy reads it itself. */
const here = ridFor(process.platform, process.arch) as CredsRid;
const mcpName = here.startsWith('win') ? 'creds-mcp.exe' : 'creds-mcp';

test('at window start a recorded program whose file is missing gets the newest renamed-aside file back, and the others go', async () => {
  const dir = ownedDir(scope, 'replaceRestore');
  const folder = leftBehind(dir, { [`${mcpName}.old-999-0.1.0`]: 'OLDEST', [`${mcpName}.old-1000-0.2.0`]: 'NEWEST', 'notes.txt': 'kept' });
  const { subject } = installerWorld(CREDS_MCP, here);
  const warned: string[] = [];
  await subject.tidyInstalled(dir, hostIn(dir, '0.2.0').state, (message) => warned.push(message));
  assert.equal(fs.readFileSync(path.join(folder, mcpName), 'utf8'), 'NEWEST');
  assert.deepEqual(fs.readdirSync(folder).sort((a, b) => a.localeCompare(b)), [mcpName, 'notes.txt']);
  assert.deepEqual(warned, []);
});

test('at window start nothing comes back for a program that is not recorded, and a present one is left as it is', async () => {
  const { subject } = installerWorld(CREDS_MCP, here);
  const unrecorded = ownedDir(scope, 'replaceUnrecorded');
  const gone = leftBehind(unrecorded, { [`${mcpName}.old-5-0.1.0`]: 'OLD' });
  await subject.tidyInstalled(unrecorded, hostIn(unrecorded).state, () => {});
  assert.deepEqual(fs.readdirSync(gone), []);
  const present = ownedDir(scope, 'replacePresent');
  const folder = leftBehind(present, { [mcpName]: 'CURRENT', [`${mcpName}.old-5-0.1.0`]: 'OLD' });
  await subject.tidyInstalled(present, hostIn(present, '0.2.0').state, () => {});
  assert.deepEqual(fs.readdirSync(folder), [mcpName]);
  assert.equal(fs.readFileSync(path.join(folder, mcpName), 'utf8'), 'CURRENT');
});

test('a window start with no bin folder is quiet, and a renamed-aside file still in use stays for the next time', async () => {
  const none = ownedDir(scope, 'replaceNoBin');
  const warned: string[] = [];
  await installerWorld(CREDS_MCP, here).subject.tidyInstalled(none, hostIn(none, '0.2.0').state, (message) => warned.push(message));
  assert.equal(warned.length, 0, warned.join());
  const held = ownedDir(scope, 'replaceHeld');
  const folder = leftBehind(held, { [mcpName]: 'CURRENT', [`${mcpName}.old-5-0.1.0`]: 'HELD' });
  await installerWorld(CREDS_MCP, here, { removalRefuses: () => 'EPERM' }).subject.tidyInstalled(held, hostIn(held, '0.2.0').state, (message) => warned.push(message));
  assert.equal(fs.readdirSync(folder).length, 2);
  assert.deepEqual(warned, []);
});

test('a renamed-aside file that cannot be removed for another reason is told to the person, and the install stands', async () => {
  const { subject, told } = installerWorld(CREDS_CLI, RID, { removalRefuses: (file) => (file.includes('.old-') ? 'EIO' : undefined) });
  const host = hostIn(ownedDir(scope, 'replaceSweepFails'), '1.0.0');
  const target = oldInstall(subject, host, CREDS_CLI, RID);
  fs.writeFileSync(`${target}.old-5-0.9.0`, 'OLDER');
  await withDownload(() => subject.performInstall(host, CREDS_CLI, RID, VERSION));
  assert.equal(fs.readFileSync(target, 'utf8'), 'NEW');
  assert.equal(told.filter((message) => message.includes('EIO')).length, 1, told.join(' | '));
});

test('a removal takes the renamed-aside files with it', async () => {
  const { subject } = installerWorld(CREDS_CLI, RID);
  const host = hostIn(ownedDir(scope, 'replaceRemove'), '1.0.0');
  const target = oldInstall(subject, host, CREDS_CLI, RID);
  fs.writeFileSync(`${target}.old-5-0.9.0`, 'OLDER');
  await subject.removeInstall(host, CREDS_CLI, RID);
  assert.deepEqual(bin(target), []);
});

test('installing or removing one program leaves what was renamed aside of another', async () => {
  const { subject } = installerWorld(CREDS_CLI, RID);
  const host = hostIn(ownedDir(scope, 'replaceOther'), '1.0.0');
  const target = oldInstall(subject, host, CREDS_CLI, RID);
  const other = path.join(path.dirname(target), 'creds-mcp.old-5-0.9.0');
  fs.writeFileSync(other, 'MCP');
  await withDownload(() => subject.performInstall(host, CREDS_CLI, RID, VERSION));
  assert.equal(fs.existsSync(other), true, 'an install of the CLI keeps what the MCP server may need back');
  await subject.removeInstall(host, CREDS_CLI, RID);
  assert.deepEqual(bin(target), ['creds-mcp.old-5-0.9.0']);
});

/** A folder with one renamed-aside program and no program, as a window that died between the two renames leaves it. */
function leftAside(name: string): string {
  const target = path.join(ownedDir(scope, name), 'creds');
  fs.writeFileSync(`${target}.old-5-0.1.0`, 'OLD');
  return target;
}

test('a program another window installs while the old one is being put back is not replaced by it', async (t) => {
  const target = leftAside('restoreRace');
  const readdir = fs.promises.readdir;
  const arriving = async (folder: string): Promise<string[]> => {
    const names = await readdir(folder);
    fs.writeFileSync(target, 'NEW');
    return names;
  };
  t.mock.method(fs.promises, 'readdir', arriving as unknown as typeof fs.promises.readdir);
  await restoreAside(target);
  assert.equal(fs.readFileSync(target, 'utf8'), 'NEW');
});

test('where the file system refuses a hard link, the old program is put back as a copy', async (t) => {
  const target = leftAside('restoreNoLink');
  t.mock.method(fs.promises, 'link', async () => {
    throw Object.assign(new Error('no links here'), { code: 'EPERM' });
  });
  await restoreAside(target);
  assert.equal(fs.readFileSync(target, 'utf8'), 'OLD');
  assert.deepEqual(bin(target), ['creds']);
});

test('a really running program is replaced, and the renamed-aside file goes once the program has ended', { skip: process.platform === 'win32' ? false : 'only Windows refuses a rename over a running program' }, async () => {
  const rid = ridFor('win32', 'x64') as CredsRid;
  const { subject } = installerWorld(CREDS_CLI, rid, { stubNodeFs: false });
  const dir = ownedDir(scope, 'replaceReally');
  const host = hostIn(dir, '1.0.0');
  const target = subject.binaryPath(host, CREDS_CLI, rid).fsPath;
  fs.mkdirSync(path.dirname(target), { recursive: true });
  fs.copyFileSync(process.execPath, target);
  const program = childProcess.spawn(target, ['-e', 'process.stdout.write("up"); setInterval(() => {}, 1000);'], { stdio: ['ignore', 'pipe', 'ignore'] });
  try {
    await once(program.stdout, 'data');
    await withDownload(() => subject.performInstall(host, CREDS_CLI, rid, VERSION));
    assert.equal(fs.readFileSync(target, 'utf8'), 'NEW');
    assert.equal(asideOf(target).length, 1, 'the running program was renamed aside and could not be removed yet');
  } finally {
    const ended = once(program, 'exit');
    program.kill();
    await ended;
  }
  await subject.tidyInstalled(dir, host.state, () => {});
  assert.deepEqual(asideOf(target), []);
});
