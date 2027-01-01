import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, mock, test } from 'node:test';
import { BRIDGED_CONFIG_FILE, bridgedCallFolder, callKeyName, materializedKeysDir, safeFileComponent, writeWhole } from '../materializedKeys';
import { cleanupScope, ownedDir, tempRoot } from '../../scripts/lib/leftovers.cjs';

/** Every folder this file makes is owned and claimed, and removed when the file's tests end. */
const scope = cleanupScope();
after(() => scope.close());

/**
 * Where a materialized private key is written, and how it is locked down (audit A3).
 *
 * <p>`materializedKeysDir` encodes a fixed defect. Key material used to live directly in
 * `keys/`, shared by every window of the same profile — so any window's activate or dispose
 * purged the WHOLE directory and deleted a live SSH session's key out from under a window
 * that had done nothing but open. The per-pid subdirectory is what makes one window's purge
 * unable to reach another's in-use file, so "the path contains this process's pid" is the
 * guarantee, not an implementation detail.</p>
 */

test('each window writes under its OWN pid, so one window cannot purge another', () => {
  const dir = materializedKeysDir('/profile/storage');

  assert.equal(dir, path.join('/profile/storage', 'keys', String(process.pid)));
});

/**
 * `safeFileComponent` — the reason a vault id cannot become a path.
 *
 * <p>Four places build a file name out of vault data: the materialized private key, the VPN
 * config, the per-entity `known_hosts`, and the script body. A share cannot reach any of them —
 * `shareInbox` gives every accepted entry a fresh local id, on purpose — but IMPORT and RESTORE
 * write an envelope's nodes with their own ids, so a crafted backup someone is talked into
 * importing puts an arbitrary id into the tree.</p>
 *
 * <p>The prefix each caller adds (`known_hosts-`, `script-`) defeats the obvious `../` and
 * nothing else: `x/../../../../evil` still resolves clean out of the directory, because the
 * prefixed segment is popped by the `..` that follows it.</p>
 */

/** A single backslash, spelled once — a path separator on Windows. */
const BS = String.fromCharCode(92);

test('a separator cannot survive into the name', () => {
  for (const hostile of ['x/../../../../evil', '..' + BS + '..' + BS + 'evil', 'a/b', 'a' + BS + 'b']) {
    const safe = safeFileComponent(hostile);
    assert.ok(!safe.includes('/'), `${hostile} -> ${safe}`);
    assert.ok(!safe.includes(BS), `${hostile} -> ${safe}`);
  }
});

test('the result always stays inside the directory it is joined to', () => {
  // The property that actually matters, asserted the way the callers use it.
  const base = path.join(tempRoot(), 'creds-base');
  for (const hostile of ['x/../../../../evil', '../../evil', '..', '.', '...', '/etc/passwd']) {
    const joined = path.join(base, safeFileComponent(hostile));
    assert.ok(path.resolve(joined).startsWith(path.resolve(base)), `${hostile} -> ${joined}`);
  }
});

test('two different ids never collapse onto one name', () => {
  // The worse bug the sanitiser could introduce: two entities sharing a key file means a
  // connection authenticating with the wrong credential, and it looks like a working feature.
  const names = ['a/b', 'a_b', 'a' + BS + 'b', 'a:b', 'a..b', '../b', 'b'].map(safeFileComponent);

  assert.equal(new Set(names).size, names.length, names.join(' | '));
});

test('U1: a call name is call- and a random uuid, new for each call, and the sanitiser gives it back with no change', () => {
  const first = callKeyName();
  const second = callKeyName();

  assert.match(first, /^call-[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/);
  assert.notEqual(first, second);
  assert.equal(safeFileComponent(first), first);
  assert.equal(callKeyName.length, 0, 'no parameter: no id of an entry can arrive in the name');
});

test('P1: the folder of one bridged call is in keys/<pid>/, holds the file c.conf, and a name with ../ cannot leave it', () => {
  const name = callKeyName();
  const folder = bridgedCallFolder('/profile/storage', name);

  assert.equal(folder.dir, path.join(materializedKeysDir('/profile/storage'), name));
  assert.equal(folder.file, path.join(folder.dir, 'c.conf'));
  assert.equal(BRIDGED_CONFIG_FILE, 'c.conf');
  const hostile = bridgedCallFolder('/profile/storage', '../../evil');
  assert.equal(path.dirname(hostile.dir), materializedKeysDir('/profile/storage'));
  assert.equal(path.basename(hostile.file), 'c.conf');
  assert.equal(fs.existsSync(folder.dir), false, 'it creates nothing');
});

// ---- writeWhole (#241): a file that running ssh calls share -----------------------------------------------------------------------------------

/** `fs.renameSync` refuses the first `times` calls the way Windows does while a reader has the file open. */
function readerHolds(times: number, code = 'EPERM'): { calls: () => number } {
  const real = fs.renameSync;
  let calls = 0;
  mock.method(process.getBuiltinModule('node:fs'), 'renameSync', (from: string, to: string) => {
    calls += 1;
    if (calls <= times) {
      throw Object.assign(new Error(code), { code });
    }
    real(from, to);
  });
  return { calls: () => calls };
}

test('a shared file is replaced whole, and the same text is not written again but made the owner\'s alone', () => {
  const dir = ownedDir(scope, 'whole');
  const file = path.join(dir, 'askpass.sh');
  const secured: string[] = [];
  const secure = (one: string): void => void secured.push(`${path.basename(one) === 'askpass.sh' ? 'file' : 'draft'}:${fs.readFileSync(one, 'utf8')}`);
  writeWhole(file, 'one', 0o600, secure);
  fs.utimesSync(file, 1, 1);
  const first = fs.statSync(file, { bigint: true });
  fs.chmodSync(file, 0o666);

  writeWhole(file, 'one', 0o600, secure);
  const again = fs.statSync(file, { bigint: true });
  assert.deepEqual([again.ino, again.mtimeNs], [first.ino, first.mtimeNs]);
  if (process.platform !== 'win32') {
    assert.equal(Number(again.mode) & 0o777, 0o600);
    const reader = fs.openSync(file, 'r');
    writeWhole(file, 'two', 0o600, secure);
    assert.equal(fs.readFileSync(reader, 'utf8'), 'one', 'who has the old file open reads it to its end');
    fs.closeSync(reader);
  }
  writeWhole(file, 'three', 0o600, secure);
  assert.equal(fs.readFileSync(file, 'utf8'), 'three');
  assert.deepEqual(secured.filter((one) => one !== 'draft:two'), ['draft:one', 'file:one', 'draft:three']);
});

test('a reader that holds the file is waited for; when it stays, the old file stays and no draft is left', () => {
  const dir = ownedDir(scope, 'held');
  const file = path.join(dir, 'known_hosts-e1');
  writeWhole(file, 'one', 0o600);
  try {
    readerHolds(2);
    writeWhole(file, 'two', 0o600);
    assert.equal(fs.readFileSync(file, 'utf8'), 'two');

    mock.restoreAll();
    readerHolds(99);
    assert.throws(() => writeWhole(file, 'three', 0o600), /EPERM/);
    mock.restoreAll();
    const other = readerHolds(99, 'ENOSPC');
    assert.throws(() => writeWhole(file, 'three', 0o600), /ENOSPC/);
    assert.equal(other.calls(), 1, 'no other error is tried again');
  } finally {
    mock.restoreAll();
  }
  assert.equal(fs.readFileSync(file, 'utf8'), 'two');
  assert.deepEqual(fs.readdirSync(dir), ['known_hosts-e1']);
});
