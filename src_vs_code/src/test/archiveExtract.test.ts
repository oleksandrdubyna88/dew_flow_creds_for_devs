import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { unpackArchive } from '../archiveExtract';
import { systemProgram } from '../programLookup';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * CWE-426, the rest of it (security review 2026-12-06): the installer unpacks a download with the system's `tar` by absolute path.
 * An earlier `PATH` entry that holds a `tar` of its own — a user-writable folder, a repository's tool folder — is not what runs.
 */

const scope = cleanupScope();
after(() => scope.close());

const ON_POSIX = process.platform !== 'win32' && systemProgram('tar') !== undefined;

test('T8 systemProgram answers the system folders, never PATH, and the Windows System32 of an absolute root', () => {
  const has = (...files: string[]) => (candidate: string): boolean => files.includes(candidate);
  assert.equal(systemProgram('tar', 'linux', has('/usr/bin/tar', '/bin/tar')), '/usr/bin/tar');
  assert.equal(systemProgram('tar', 'linux', has('/bin/tar')), '/bin/tar');
  assert.equal(systemProgram('tar', 'darwin', has('/usr/bin/tar')), '/usr/bin/tar');
  assert.equal(systemProgram('tar', 'linux', has('/opt/fake/tar')), undefined, 'a file outside the system folders is not found');
  assert.equal(systemProgram('tar', 'win32', has('C:\\Windows\\System32\\tar.exe'), {}), 'C:\\Windows\\System32\\tar.exe');
  assert.equal(systemProgram('tar', 'win32', has('D:\\Win\\System32\\tar.exe'), { SystemRoot: 'D:\\Win' }), 'D:\\Win\\System32\\tar.exe');
  assert.equal(systemProgram('tar', 'win32', has('C:\\Windows\\System32\\tar.exe'), { SystemRoot: '.\\planted' }), 'C:\\Windows\\System32\\tar.exe', 'a relative root is not taken');
  assert.equal(systemProgram('tar', 'win32', () => false, {}), undefined);
});

test('T8 a system without tar says so and starts nothing', async () => {
  await assert.rejects(unpackArchive('a.tar', '/x', { platform: 'linux', exists: () => false }), /no tar in its own folders/);
});

test('T8 a fake tar in an earlier PATH folder is not run; the real archive is unpacked', { skip: ON_POSIX ? false : 'skipped: needs the system tar on a POSIX host' }, async () => {
  const dir = ownedDir(scope, 'unpack');
  const fake = path.join(dir, 'fakebin');
  const marker = path.join(dir, 'FAKE_TAR_RAN');
  fs.mkdirSync(fake);
  fs.writeFileSync(path.join(fake, 'tar'), `#!/bin/sh\ntouch ${JSON.stringify(marker)}\nexit 0\n`, { mode: 0o755 });
  const source = path.join(dir, 'src');
  const out = path.join(dir, 'out');
  fs.mkdirSync(source);
  fs.mkdirSync(out);
  fs.writeFileSync(path.join(source, 'creds'), 'binary');
  const archive = path.join(dir, 'a.tar');
  const made = spawnSync(systemProgram('tar') as string, ['-cf', archive, '-C', source, 'creds'], { encoding: 'utf8' });
  assert.equal(made.status, 0, made.stderr);

  await unpackArchive(archive, out, { env: { ...process.env, PATH: `${fake}:${process.env.PATH ?? ''}` } });

  assert.equal(fs.existsSync(marker), false, 'the fake tar of the earlier PATH folder ran');
  assert.equal(fs.readFileSync(path.join(out, 'creds'), 'utf8'), 'binary', 'the real tar unpacked the archive');
});
