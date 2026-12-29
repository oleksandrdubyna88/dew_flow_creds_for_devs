import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  shouldSeedDefaults,
} from '../defaultFolders';

test('an account whose remote vault could not be read is NOT seeded', () => {
  // The duplicate-folder bug. Sign-in pulls first, quietly, and a fresh machine has no
  // sync PIN yet — so the pull cannot open the vault and reports nothing. The local tree
  // is empty, which is indistinguishable from "brand new", so the defaults were created.
  // The next real sync then pulled the account's ACTUAL folders, whose ids differ, and
  // the merge kept both: two `db`, two `vpn`, two of everything.
  assert.equal(shouldSeedDefaults(0, false, 'unknown'), false);
});
