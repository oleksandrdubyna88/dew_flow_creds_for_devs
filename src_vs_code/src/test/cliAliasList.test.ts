import assert from 'node:assert/strict';
import { test } from 'node:test';
import { AliasMap, AliasNodeSource, aliasEntry, listAliases } from '../cliAliases';

/** A store that knows the entries it is given, as `account/entity`. */
const storeWith = (...known: string[]): AliasNodeSource => ({
  getNode: (accountId, entityId) =>
    known.includes(`${accountId}/${entityId}`) ? { name: entityId, details: { kind: 'ssh' } as never } : undefined,
});

test('creds ls lists a name only while its entry exists, and the resolver agrees on every name', () => {
  // The same entity id in two accounts: only the name of the account that has it may be listed.
  const map: AliasMap = {
    stage: { accountId: 'a', entityId: 'one', kind: 'ssh' },
    prod: { accountId: 'b', entityId: 'one', kind: 'ssh' },
    local: { accountId: 'a', entityId: 'two', kind: 'db' },
  };
  const agreed = (store: AliasNodeSource): string[] => {
    const listed = listAliases(store, map).map((row) => row.name);
    const resolved = Object.keys(map).filter((name) => aliasEntry(store, map, name) !== undefined);
    assert.deepEqual(listed, resolved.sort());
    return listed;
  };

  assert.deepEqual(agreed(storeWith('a/one', 'a/two')), ['local', 'stage']);
  // The entry is back, the stored names were never touched.
  assert.deepEqual(agreed(storeWith('a/one', 'a/two', 'b/one')), ['local', 'prod', 'stage']);
  assert.deepEqual(listAliases(storeWith('a/two'), map), [{ name: 'local', kind: 'db' }]);
});
