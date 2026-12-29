import assert from 'node:assert/strict';
import { system32Tool } from '../programLookup';
import { test } from 'node:test';
import { restrictToOwnerArgv } from '../fileAcl';

/**
 * Locking a written secret file down to its owner.
 *
 * On Windows `fs.chmod(path, 0o600)` is very nearly a no-op — it toggles the read-only
 * attribute and says nothing about WHO may read the file. The real access list is the
 * NTFS ACL, and by default it is inherited: SYSTEM and the local Administrators group
 * both have full control of everything under the user profile. On a machine where the
 * operator is not the administrator — a corporate laptop, a shared build box — that is
 * exactly the audience a credential manager exists to keep out.
 */

// eslint-disable-next-line complexity
test('windows gets an icacls argv that breaks inheritance and grants only the owner', () => {
  const argv = restrictToOwnerArgv('C:\keys\id.key', 'win32', 'HOST\\dev');

  assert.equal(argv?.[0], system32Tool('icacls', 'win32'));
  assert.match(String(argv?.[0]), /icacls\.exe$/);
  assert.equal(argv?.includes('C:\keys\id.key'), true);
  // Without /inheritance:r the inherited Administrators and SYSTEM entries survive and
  // the grant adds nothing.
  assert.equal(argv?.includes('/inheritance:r'), true);
  assert.equal(argv?.some((a) => a.startsWith('/grant:r') || a === '/grant:r'), true);
  assert.equal(argv?.some((a) => a.includes('HOST\\dev')), true);
});
