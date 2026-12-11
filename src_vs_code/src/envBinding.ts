import { isHookLikeBindingName, isReservedEnvName } from './reservedEnvNames';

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

/** The endings of a name that says "this holds a secret of mine" (compared without case, as the last word or glued to it: `PGPASSWORD`). */
const SECRET_ENDINGS: readonly string[] = ['KEY', 'TOKEN', 'SECRET', 'PASSWORD', 'PASSWD', 'PASS', 'PWD', 'PW', 'CREDENTIAL', 'CREDENTIALS', 'CRED', 'CREDS', 'USER', 'USERNAME', 'LOGIN', 'PEM', 'PRIVATEKEY', 'PUBLICKEY', 'SSHKEY'];

/** The endings a connection string's name has, accepted for the `dbConnection` field only (a `DATABASE_URL`). */
const CONNECTION_ENDINGS: readonly string[] = ['URL', 'URI', 'DSN', 'CONN', 'CONNECTION', 'CONNSTR', 'CONNECTIONSTRING'];

/**
 * Whether a BINDING may take this name — the allow rule. The binding is window-wide, so the name must be one the person or the
 * kind plainly defines for a secret: the default `ENV_<ENTRY>_<FIELD>`, or a name that ends the way the names of secrets end
 * (`OPENAI_API_KEY`, `GITHUB_TOKEN`, `PGPASSWORD`, `PROD_PW`; and for a connection string `DATABASE_URL`). A name of anything
 * else — `FOO_OPTIONS`, a variable a tool reads for its behaviour that nobody has listed yet — is refused by default, not
 * allowed by default. And not a name that decides what a program runs (`isHookLikeBindingName`). The script variables do not use this:
 * they are named in the body the person approved.
 */
export function isBindableEnvName(name: string, field?: BindableField): boolean {
  return isValidEnvName(name) && !isHookLikeBindingName(name) && namesASecret(name.toUpperCase(), field);
}

/** The default `ENV_…`, or an ending the names of secrets have (the connection endings too for a connection string). */
function namesASecret(upper: string, field: BindableField | undefined): boolean {
  const endings = field === 'dbConnection' ? [...SECRET_ENDINGS, ...CONNECTION_ENDINGS] : SECRET_ENDINGS;
  return upper.startsWith('ENV_') || endings.some((ending) => upper.endsWith(ending));
}

/** Why a variable name may not carry this field's value — or `undefined`. The ONE judgement of a name: the save paths and the viewer's button both ask it. */
export function nameRefusal(name: string, field?: BindableField): string | undefined {
  if (isBindableEnvName(name, field)) {
    return undefined;
  }
  return isValidEnvName(name) && !isReservedEnvName(name) ? notASecretSentence(name) : otherRefusal(name);
}

function notASecretSentence(name: string): string {
  return `"${name}" is not a name for a secret: a binding may take the default name (ENV_…) or a name that ends like one (\`_KEY\`, \`_TOKEN\`, \`_SECRET\`, \`_PASSWORD\`, \`_PW\`, \`_USER\`, and \`_URL\` for a connection string), and not a name a tool reads as an option or a hook. Nothing was written; rename the binding in Edit.`;
}

function otherRefusal(name: string): string {
  return isReservedEnvName(name)
    ? `"${name}" is a name that decides what a program runs (a search path, a start-up hook, a loader option), so a binding may not set it. Nothing was written.`
    : `"${name}" is not a name a shell can read: a variable name starts with a letter or underscore, then letters, digits or underscores. Nothing was written.`;
}

/** What a form posted for the bindings: each non-blank name, trimmed, with the field it is for (anything that is not an object holds none). */
export function postedBindings(raw: unknown): [BindableField, string][] {
  const posted = typeof raw === 'object' && raw !== null ? (raw as Record<string, unknown>) : {};
  return BINDABLE_FIELDS.flatMap((field): [BindableField, string][] => {
    const name = posted[field];
    return typeof name === 'string' && name.trim().length > 0 ? [[field, name.trim()]] : [];
  });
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
