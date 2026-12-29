import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import { BRIDGED_CONFIG_FILE, bridgedCallFolder, callKeyName, materializedKeysDir, safeFileComponent } from '../materializedKeys';
import { cleanupScope, tempRoot } from '../../scripts/lib/leftovers.cjs';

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
