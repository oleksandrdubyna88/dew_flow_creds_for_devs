import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import type { BridgedCallFiles, BridgedCallInput, BridgedLeg, bridgedSpawn as BridgedSpawn, writeBridgedCall as WriteBridgedCall } from '../bridgedSshCall';
import { pinRefusalFor } from '../pinGate';
import { materializedKeysDir } from '../materializedKeys';
import { resolveJumpChain } from '../sshOptions';
import type { EntityMetadata } from '../types';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { loadWithVscode } from './vscodeStub';
import { locked } from './pinWorld';

/**
 * The files of one bridged `ssh:exec` call (E1.6 spec B5, scenarios W1-W16): real files in an owned folder, the real `keyInstaller` under a
 * `vscode` stub, and a journal that is a list. What is asserted is what is on disk and what the journal got, never a flag.
 */

const scope = cleanupScope();
after(() => scope.close());

const KEY_A = 'AAAAC3NzaC1lZDI1NTE5AAAAIH87I+9WwO/5xAFxGCubfsyPx4wDNKN+ark5SZ/fA6J7';
const KEY_B = 'AAAAC3NzaC1lZDI1NTE5AAAAIMdHRIAcg5/4YUPpnXHk6Jokvd3AYVjUTeWon2kAGnik';
const PIN_A = `ssh-ed25519 ${KEY_A}`;
const PIN_B = `ssh-ed25519 ${KEY_B}`;

const stub = { window: { showWarningMessage: (): Promise<undefined> => Promise.resolve(undefined) } };
const realInstaller = loadWithVscode<{ materializeCallKey(dir: string, content: string): string }>('../keyInstaller', stub);

interface World {
  readonly write: (input: BridgedCallInput) => BridgedCallFiles;
  readonly spawn: typeof BridgedSpawn;
  readonly notes: string[];
  readonly storageDir: string;
  readonly home: string;
  readonly keysDir: string;
  /** The second `materializeCallKey` call throws. */
  failSecondKey(): void;
  /** How many key files the call asked the installer to write: a refusal of pass 1 is a call that wrote none. */
  keyWrites(): number;
}

function world(storageName = 'bridged-call storage'): World {
  const storageDir = ownedDir(scope, storageName);
  const home = ownedDir(scope, 'bridged-call home');
  const notes: string[] = [];
  let writes = 0;
  let failAt = Infinity;
  const mocks = {
    './keyInstaller': {
      materializeCallKey: (dir: string, content: string): string => {
        writes += 1;
        if (writes === failAt) {
          throw new Error('EACCES: the second key could not be written');
        }
        return realInstaller.materializeCallKey(dir, content);
      },
      writeAskpassScriptFile: (): string => path.join(storageDir, 'askpass.sh'),
    },
  };
  const mod = loadWithVscode<{ writeBridgedCall: typeof WriteBridgedCall; bridgedSpawn: typeof BridgedSpawn }>('../bridgedSshCall', stub, mocks);
  const base = { storageDir, home, platform: process.platform, note: (message: string): void => void notes.push(message) };
  return {
    write: (input) => mod.writeBridgedCall(base, input),
    spawn: mod.bridgedSpawn,
    notes,
    storageDir,
    home,
    keysDir: materializedKeysDir(storageDir),
    failSecondKey: () => {
      failAt = writes + 2;
    },
    keyWrites: () => writes,
  };
}

const entry = (id: string, extra: Partial<EntityMetadata> = {}): EntityMetadata => ({ id, name: id, kind: 'ssh', isSshEnabled: true, host: `${id}.example.com`, user: 'u', ...extra }) as EntityMetadata;
const storedKey = (content = 'PRIVATE KEY BODY'): BridgedLeg['credential'] => ({ kind: 'storedKey', keyEntityId: 'keyent', content });
const typedKey = (value: string): BridgedLeg['credential'] => ({ kind: 'keyPath', path: value });
const leg = (entity: EntityMetadata, credential: BridgedLeg['credential'] = storedKey()): BridgedLeg => ({ entity, credential });
const call = (destination: EntityMetadata, hops: BridgedLeg[] = [], extra: Partial<BridgedCallInput> = {}): BridgedCallInput => ({ destination, auth: 'key', keyPath: undefined, hops, ...extra });

function okFiles(files: BridgedCallFiles): Extract<BridgedCallFiles, { ok: true }> {
  assert.ok(files.ok, `refused: ${JSON.stringify(files)}`);
  return files;
}

function refused(files: BridgedCallFiles): { code: string; reason: string } {
  assert.equal(files.ok, false, 'the call was not refused');
  return files as { code: string; reason: string };
}

/** Everything under a folder, as relative names: files and folders. */
function tree(dir: string): string[] {
  return fs.existsSync(dir) ? fs.readdirSync(dir, { recursive: true, encoding: 'utf8' }).sort() : [];
}

const posix = process.platform !== 'win32';

test('W1: a hop with a stored key — one random key file 0600, c.conf alone in a folder, no id or name in a path or in the text, -J as resolveJumpChain gives it', () => {
  const w = world();
  const hop = entry('jumpid', { name: 'Jump Name', host: 'jump.example.com', user: 'hop' });
  const dest = entry('destid', { name: 'prod', host: 'prod.corp.com', user: 'deploy', jumpHostEntityId: 'jumpid', hostKey: PIN_A });

  const files = okFiles(w.write(call(dest, [leg(hop)])));

  const names = fs.readdirSync(w.keysDir);
  const keyFile = names.filter((name) => name.endsWith('.key'));
  assert.equal(keyFile.length, 1);
  assert.match(keyFile[0], /^call-[0-9a-f-]{36}\.key$/);
  if (posix) {
    assert.equal(fs.statSync(path.join(w.keysDir, keyFile[0])).mode & 0o777, 0o600);
    assert.equal(fs.statSync(files.cwd).mode & 0o777, 0o700);
    assert.equal(fs.statSync(path.join(files.cwd, 'c.conf')).mode & 0o777, 0o600);
  }
  assert.equal(fs.readFileSync(path.join(w.keysDir, keyFile[0]), 'utf8').trim(), 'PRIVATE KEY BODY');
  assert.deepEqual(fs.readdirSync(files.cwd), ['c.conf'], 'the folder holds the file and nothing else');
  assert.equal(path.dirname(files.cwd), w.keysDir);
  const conf = fs.readFileSync(path.join(files.cwd, 'c.conf'), 'utf8');
  assert.ok(conf.includes(path.join(w.keysDir, keyFile[0])), 'the hop block names the key file');
  const everything = [...tree(w.storageDir), conf, JSON.stringify(files, (_, v: unknown) => (typeof v === 'function' ? undefined : v))].join('\n');
  for (const word of ['jumpid', 'keyent', 'Jump Name', 'destid']) {
    assert.ok(!everything.includes(word), `${word} is in no path and no text`);
  }
  const chain = resolveJumpChain(dest, (id) => (id === 'jumpid' ? hop : undefined));
  assert.ok(chain.ok);
  assert.equal(files.jump, chain.value);
  assert.equal(files.configFile, 'c.conf');
  assert.equal(files.pinned, true);
  files.remove();
  assert.deepEqual(fs.readdirSync(w.keysDir), []);
});

test('W2: a hop with a typed key path — the block names the path as typed, no key file is written, and the file at that path outlives remove()', () => {
  const w = world();
  const typedFile = path.join(ownedDir(scope, 'bridged-call typed'), 'hop-key');
  fs.writeFileSync(typedFile, 'KEY', { mode: 0o600 });
  const files = okFiles(w.write(call(entry('dest'), [leg(entry('hop'), typedKey(typedFile))])));

  assert.ok(fs.readFileSync(path.join(files.cwd, 'c.conf'), 'utf8').includes(`IdentityFile "${typedFile}"`));
  assert.deepEqual(fs.readdirSync(w.keysDir).filter((name) => name.endsWith('.key')), []);
  files.remove();
  assert.ok(fs.existsSync(typedFile), 'the person\'s own file is never touched');
});

test('W3: a hop with a password, with none, with a PIN-sealed key, with a sealed stored content and with an empty key path is refused with the sentence of R1, R2 or R3 and leaves no file', async () => {
  const sealed = await locked('SEALED KEY');
  const cases: ReadonlyArray<readonly [BridgedLeg['credential'], string]> = [
    [{ kind: 'password', password: 'pw' }, 'The jump host "hop" logs in by password. Through a Remote Bridge a jump host needs a key of its own.'],
    [{ kind: 'none' }, 'The jump host "hop" has no key. Through a Remote Bridge a jump host needs a key of its own.'],
    [{ kind: 'stopped', reason: '', ownerName: 'k', ownerId: 'k1' }, '"k" is protected with its own PIN, and it was not opened.'],
    [{ kind: 'stopped', reason: 'a sentence of the opener', ownerName: 'k', ownerId: 'k1' }, 'a sentence of the opener'],
    [storedKey(sealed), pinRefusalFor('hop')],
    [typedKey(''), 'The jump host "hop" has no key. Through a Remote Bridge a jump host needs a key of its own.'],
  ];
  for (const [credential, sentence] of cases) {
    const w = world();
    const result = refused(w.write(call(entry('dest'), [leg(entry('hop'), credential)])));
    assert.deepEqual([result.code, result.reason], ['no_credential', sentence]);
    assert.deepEqual(tree(w.keysDir), [], 'no new file and no folder');
  }
});

test('W4: equal hosts among the legs are refused (R4): the destination and a hop, two hops, another letter case, and a hop [::1] with the destination ::1', () => {
  const cases: ReadonlyArray<readonly [BridgedCallInput, string]> = [
    [call(entry('d', { host: 'same.example' }), [leg(entry('h', { host: 'same.example' }))]), 'same.example'],
    [call(entry('d'), [leg(entry('h1', { host: 'a.example' })), leg(entry('h2', { host: 'a.example' }))]), 'a.example'],
    [call(entry('d', { host: 'Same.Example' }), [leg(entry('h', { host: 'sAME.eXAMPLE' }))]), 'sAME.eXAMPLE'],
    [call(entry('d', { host: '::1' }), [leg(entry('h', { host: '[::1]' }))]), '::1'],
  ];
  for (const [input, word] of cases) {
    const w = world();
    const result = refused(w.write(input));
    assert.deepEqual([result.code, result.reason], ['no_credential', `Two connections of this call go to the host "${word}". Through a Remote Bridge the destination and each jump host need a different host.`]);
    assert.deepEqual(tree(w.keysDir), []);
    assert.equal(w.keyWrites(), 0, 'it was refused in pass 1: no key file was even asked for (the text function refuses again, but later, and after a write)');
  }
});

test('W5: a password destination with no pin is refused (R5) and nothing is written; with a pin it is pinned and has a destination block', () => {
  const w = world();
  const result = refused(w.write(call(entry('prod'), [], { auth: 'askpass' })));
  assert.deepEqual([result.code, result.reason], ['no_credential', '"prod" logs in by password and pins no host key. Through a Remote Bridge a password goes only to a host whose key is pinned.']);
  assert.deepEqual(tree(w.keysDir), []);

  const files = okFiles(w.write(call(entry('prod', { hostKey: PIN_A }), [], { auth: 'askpass' })));
  assert.equal(files.pinned, true);
  const conf = fs.readFileSync(path.join(files.cwd, 'c.conf'), 'utf8');
  assert.match(conf, /Host prod\.example\.com\n  StrictHostKeyChecking yes\n  UserKnownHostsFile "[^"]+\.known_hosts"\n/);
  files.remove();
});

test('W6: pin lines are written for the lower-case Host word with the port: HOP.Example:2222, [::1], and an unpinned hop gets accept-new with the two files', () => {
  const w = world();
  const hops = [
    leg(entry('h1', { host: 'HOP.Example', port: 2222, hostKey: PIN_A })),
    leg(entry('h2', { host: '[::1]', hostKey: PIN_B })),
    leg(entry('h3', { host: 'third.example' })),
  ];

  const files = okFiles(w.write(call(entry('dest'), hops)));

  const conf = fs.readFileSync(path.join(files.cwd, 'c.conf'), 'utf8');
  const pinOf = (host: string): string => {
    const block = conf.split('\n').slice(conf.split('\n').indexOf(`Host ${host}`));
    return /UserKnownHostsFile "([^"]+)"/.exec(block.join('\n'))?.[1] ?? assert.fail(`no pin for ${host}`);
  };
  assert.equal(fs.readFileSync(pinOf('HOP.Example'), 'utf8'), `[hop.example]:2222 ${PIN_A}\n`);
  assert.equal(fs.readFileSync(pinOf('::1'), 'utf8'), `::1 ${PIN_B}\n`);
  assert.match(path.basename(pinOf('::1')), /^call-[0-9a-f-]{36}\.known_hosts$/);
  assert.ok(conf.includes('Host third.example\n  IdentityFile'));
  assert.match(conf, /Host third\.example\n  IdentityFile ".*"\n  StrictHostKeyChecking accept-new\n  UserKnownHostsFile ".*bridges[\\/]known_hosts" ".*known_hosts"\n/);
  files.remove();
});

test('W7: remove() takes every file and the folder, and not bridges/known_hosts; a removal that fails throws nothing and leaves one note', () => {
  const w = world();
  const files = okFiles(w.write(call(entry('dest'), [leg(entry('hop'))])));
  assert.ok(fs.existsSync(path.join(w.storageDir, 'bridges', 'known_hosts')), 'a first-contact leg opened it');
  files.remove();
  assert.deepEqual(fs.readdirSync(w.keysDir), []);
  assert.ok(fs.existsSync(path.join(w.storageDir, 'bridges', 'known_hosts')));
  assert.deepEqual(w.notes, []);

  const second = okFiles(w.write(call(entry('dest'), [leg(entry('hop'))])));
  const nodeFs = require('node:fs') as typeof fs;
  const real = nodeFs.rmSync;
  const failing = mock.method(nodeFs, 'rmSync', (): void => {
    throw new Error('EPERM: operation not permitted');
  });
  try {
    assert.doesNotThrow(() => second.remove());
  } finally {
    failing.mock.restore();
  }
  assert.ok(failing.mock.callCount() > 0);
  assert.deepEqual(w.notes, ['ssh:exec — a file of the call could not be removed: EPERM: operation not permitted']);
  real(w.keysDir, { recursive: true, force: true });
});

test('W8: when the second key write fails the answer is internal (R7) and the first key file is gone', () => {
  const w = world();
  w.failSecondKey();

  const result = refused(w.write(call(entry('dest'), [leg(entry('h1')), leg(entry('h2'))])));

  assert.deepEqual([result.code, result.reason], ['internal', 'Could not write the files of this call: EACCES: the second key could not be written']);
  assert.deepEqual(tree(w.keysDir), []);
});

const USER_REFUSAL = (field: string): string => `A value of this call cannot be given to ssh through a Remote Bridge: ${field} is not a valid user name, or holds "$" or a backslash.`;

test('W11: a hop user with $ or a backslash, and the same two as the destination\'s user, are refused (R6); alice and alice-name are written', () => {
  for (const user of ['$BRIDGE_PROBE', 'CORP\\alice']) {
    const asHop = world();
    assert.equal(refused(asHop.write(call(entry('dest'), [leg(entry('hop1', { user }))]))).reason, USER_REFUSAL('the user of the jump host "hop1"'));
    assert.deepEqual(tree(asHop.keysDir), []);
    const asDest = world();
    assert.equal(refused(asDest.write(call(entry('dest', { user })))).reason, USER_REFUSAL('the user of "dest"'));
    assert.deepEqual(tree(asDest.keysDir), []);
  }
  for (const user of ['alice', 'alice-name']) {
    const w = world();
    okFiles(w.write(call(entry('dest', { user }), [leg(entry('hop', { user }))]))).remove();
  }
});


/* ---------------------------------------------------------------------------------------------------------------
 * The review items of E1.6: DISPLAY, the second line's sentences, the errors that were swallowed, and a storage folder with a "%"
 * ------------------------------------------------------------------------------------------------------------- */





const R11_LINE = (who: string): string => `The host key stored for ${who} cannot be read as a host key. Through a Remote Bridge a host key that an entry holds must be one ssh can check.`;

test('Y5: a hostKey that does not parse — "garbage", or a whole known_hosts line — is R11 for a key destination and for a hop, writes no file, and leaves bridges/known_hosts byte for byte', () => {
  const knownHostsLine = `prod.example.com ssh-ed25519 ${KEY_A}`;
  const before = 'earlier.example ssh-ed25519 AAAA\n';
  const cases: ReadonlyArray<readonly [string, (hostKey: string) => BridgedCallInput, string]> = [
    ['the key destination', (hostKey) => call(entry('prod', { hostKey })), 'the host of "prod"'],
    ['a hop', (hostKey) => call(entry('prod'), [leg(entry('hop', { hostKey }))]), 'the host of the jump host "hop"'],
  ];
  for (const [what, build, who] of cases) {
    for (const hostKey of ['garbage', knownHostsLine, 'ssh-ed25519', `ssh-ed25519 ${KEY_A.slice(0, 20)}`]) {
      const w = world();
      fs.mkdirSync(path.join(w.storageDir, 'bridges'), { recursive: true });
      fs.writeFileSync(path.join(w.storageDir, 'bridges', 'known_hosts'), before);
      const result = refused(w.write(build(hostKey)));
      assert.deepEqual([result.code, result.reason], ['no_credential', R11_LINE(who)], `${what}: ${hostKey}`);
      assert.equal(fs.readFileSync(path.join(w.storageDir, 'bridges', 'known_hosts'), 'utf8'), before, `${what}: bridges/known_hosts is as it was`);
      assert.deepEqual(tree(w.keysDir), [], `${what}: no pin file, no key file, no folder`);
      assert.equal(w.keyWrites(), 0);
    }
    const control = world();
    okFiles(control.write(build(PIN_A))).remove();
  }
});


