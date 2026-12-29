import assert from 'node:assert/strict';
import { test } from 'node:test';
import { ENTITY_KINDS, EntityMetadata } from '../types';
import { canBurnOnAgentUse, keepsPassword, stampKind } from '../entityKind';

/**
 * The `config` kind: a configuration file kept in the vault instead of passed between developers
 * by hand.
 *
 * <p>Its own kind rather than a switch on `script`, and the reason is a verb: `creds script
 * &lt;token&gt;` means "run the saved script", which on an `appsettings.json` is nonsense. A kind
 * gets its own icon, its own validation, its own lifetime rules — and, because `kindIcon` ends in
 * `assertNever`, a compile error in every switch that has not been taught about it.</p>
 *
 * <p>What is NOT here, deliberately: the config BODY. It is a secret and lives in SecretStorage
 * beside the notes, so nothing in `EntityMetadata` can carry it and no test can find it there.</p>
 */

function details(over: Partial<EntityMetadata> = {}): EntityMetadata {
  return { id: 'e1', name: 'appsettings.Development.json', isSshEnabled: false, ...over };
}

test('a config cannot burn on first agent use', () => {
  // The whole point is that an application reads it at EVERY start. A one-use burn would destroy
  // it the first time it worked, and the second `dotnet run` is where you would find that out.
  assert.equal(canBurnOnAgentUse('config'), false);
  assert.equal(stampKind(details({ kind: 'config', burnPolicy: 'oneUse' })).burnPolicy, undefined);
});

test('a config holds no password, so switching an entity to one scrubs a stored password', () => {
  // Found by the owner asking how they had just shared a config. They had not — that entry was a
  // script — but the question exposed a real hole one step away.
  //
  // `setPassword(undefined)` means "keep whatever is stored", so an entity converted from a
  // credential into a config KEEPS its password: invisible, since the form hides the slot, and
  // uneditable. And `isShareable` returns true for anything with a stored password — so that
  // config becomes shareable, and a share carries `password` while the config BODY stays behind.
  // The silent half-delivery, reached by a route nobody would look down.
  //
  // The same rule TOTP already follows: a second factor belongs to a login, so switching to a kind
  // that cannot hold one scrubs the seed.
  assert.equal(keepsPassword('config'), false);
  // `payment` refuses one too, for the same shape of reason: its values are one JSON record under
  // one keychain key, the form shows no slot, so a stored password there would be invisible and
  // uneditable. Named here rather than only in `paymentKind.test.ts` so this list stays the whole
  // truth about which kinds refuse a password.
  assert.equal(keepsPassword('payment'), false);
  for (const kind of ENTITY_KINDS.filter((one) => one !== 'config' && one !== 'payment')) {
    assert.equal(keepsPassword(kind), true, kind);
  }
});
