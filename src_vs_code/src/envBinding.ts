import { isReservedEnvName } from './reservedEnvNames';

/**
 * Secret fields exported as environment variables in the integrated terminal.
 *
 * <p>The NAME of a variable travels with the entity's metadata — it is not a secret and
 * syncing it means the binding exists on every machine. The VALUE is written only
 * locally, into VS Code's environment variable collection, from this machine's own
 * SecretStorage — so a synced binding on a fresh machine is a name waiting for the
 * `Set env` button, never a secret that travelled in plaintext.</p>
 *
 * <p>The collection injects variables into every integrated terminal opened after the
 * write, and persists across reloads. It can still be lost with the extension's storage
 * — which is why the viewer keeps a manual button alongside the automatic write on
 * save.</p>
 */

/** The fields that can be exported. Exactly the ones the viewer masks, plus the public key. */
export const BINDABLE_FIELDS = ['password', 'privateKey', 'publicKey', 'dbConnection', 'dbPassword'] as const;

export type BindableField = (typeof BINDABLE_FIELDS)[number];

export type EnvBindings = Partial<Record<BindableField, string>>;

/**
 * POSIX-and-Windows-safe: a letter or underscore, then letters, digits, underscores — and not a name that decides what a process
 * runs (`reservedEnvNames.ts`, the ONE list: `PROMPT_COMMAND`, `BASH_ENV`, `NODE_OPTIONS`, `PATH`, `LD_PRELOAD`, …). The name of a
 * binding and of a script variable arrives from the vault, so a writer of the shared vault chooses it.
 */
export function isValidEnvName(name: string): boolean {
  return /^[A-Za-z_][A-Za-z0-9_]*$/.test(name) && !isReservedEnvName(name);
}

/**
 * `git key` + `privateKey` -> `ENV_GITKEY_PRIVATEKEY` — the entity name flattened to
 * the characters a shell accepts, the field appended as-is in caps.
 */
export function defaultEnvName(entityName: string, field: BindableField): string {
  const flat = entityName.toUpperCase().replace(/[^A-Z0-9]+/g, '');
  const base = flat.length > 0 ? flat : 'ENTITY';
  return `ENV_${base}_${field.toUpperCase()}`;
}

/**
 * Variable names the save must DELETE from the collection: bound before, and no field
 * binds them any more. Without this a renamed or switched-off binding stays set in every
 * future terminal forever — the collection has no idea the entity moved on.
 */
export function staleEnvNames(
  before: EnvBindings | undefined,
  after: EnvBindings | undefined,
): string[] {
  const keep = new Set(Object.values(after ?? {}));
  return [...new Set(Object.values(before ?? {}))].filter((name) => !keep.has(name));
}

/**
 * The values a save HOLDS in memory — what the form just carried — so an edit's binding is written
 * from what was just typed rather than re-read (issue #48). Storage is read for the fields absent
 * here; the public key lives in the metadata and needs no entry.
 *
 * <p><b>They never outrank the policy.</b> An earlier draft applied them BEFORE the entry was sealed
 * under its PIN, so that an entry created with both would get its variable — and that was a PIN
 * bypass. The seal runs first, `applyEnvBindings` asks the STORED reading, and a held value stands
 * in only where that reading is not a refusal. A locked slot refuses whatever the save is holding
 * for it.</p>
 */
export interface EnvValues {
  readonly password?: string;
  readonly privateKey?: string;
  readonly dbConnection?: string;
}

/**
 * The three fields the form can carry, as `EnvValues` — an absent field stays ABSENT, so storage is
 * read for it.
 *
 * <p><b>An EMPTY box is absent too</b>, and that is not a convenience: the form uses an empty field
 * to mean "keep what is stored" — `wovenSave`'s first row keeps the password, its mark and all, for
 * an untyped one. Carried through as a held value, `''` would out-rank storage and write an EMPTY
 * variable, reported as written, so editing an entity's URL would silently blank its bound password
 * in every terminal opened afterwards.</p>
 */
export function heldEnvValues(form: {
  readonly newPassword?: string;
  readonly newPrivateKey?: string;
  readonly newDbConnection?: string;
}): EnvValues {
  return {
    ...(carried(form.newPassword) ? { password: form.newPassword } : {}),
    ...(carried(form.newPrivateKey) ? { privateKey: form.newPrivateKey } : {}),
    ...(carried(form.newDbConnection) ? { dbConnection: form.newDbConnection } : {}),
  };
}

/** A field the save actually carried: present, and not the empty box that means "keep what is stored". */
function carried(value: string | undefined): value is string {
  return value !== undefined && value.length > 0;
}
