import type { EntityFields } from './entityFields';
import type { EntityMetadata } from './types';

/**
 * Where an entry's login lives, said once (issue #242, *Copy Login*) — pure, so the row's token and the click read it the same way.
 *
 * <p>Two places, by kind. An SSH or VPN entry keeps it in the plain `user` of its record, which the tree already holds. A
 * credential keeps it in the keychain beside its URL (`entityFields.ts`), so the row learns of it from the flag walk, the way
 * `:url` does. Neither is a secret: the viewer shows both in the clear.</p>
 */

/** The record's own login — trimmed, or nothing for a missing, empty or blank one. */
export function plainLogin(details: EntityMetadata | undefined): string | undefined {
  const login = (details?.user ?? '').trim();
  return login === '' ? undefined : login;
}

/** The login a click copies: the stored record's when it has one (a credential), else the record's own. */
export function loginToCopy(details: EntityMetadata, fields: EntityFields): string | undefined {
  return fields.login ?? plainLogin(details);
}
