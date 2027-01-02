import { unsealedText } from './secretOpener';
import { SecondKey, parseSecondValues } from './secondValues';
import { type CloudFields, cloudEngineOf, cloudSecrets, isLeftByCloud } from './cloudStore';
import { parseDbConnectionString } from './dbConnString';
import type { MaskEntry } from './secretMasker';
import { EntityMetadata, TreeNode } from './types';
import { SshLink, sshLinkOf } from './remoteLaunch';
import type { StoredSecret } from './storedSecret';

/**
 * The values to mask out of one entity's own command output, and what to call them.
 *
 * <p>Scoped to the entity the grant points at — never the whole vault. Building the table
 * from every secret of every unlocked account would put N keychain reads on a per-call path,
 * which is exactly the cost class 0.57.0 removed from the tree (`hasPassword` per row) and
 * from the sync cycle. One entity is five reads at most, only when a grant is actually used,
 * and it is the entity whose credential produced the output in the first place — a command
 * run with `prod-db`'s password cannot print `staging`'s.</p>
 *
 * <p>Labels come from the entity's own env-binding names when it has them, so a masked value
 * reads as `&lt;CREDS_MASKED:PROD_DB_PASSWORD&gt;` — the name the person already chose — and only
 * falls back to the generic field name when no binding exists.</p>
 *
 * <p>Kept apart from `secretMasker.ts` because that module is pure text and this one knows
 * about storage; and apart from `credsAgentServer.ts` because the server should not know how
 * a secret is stored.</p>
 */

/** Just the reads this needs — so the unit test does not build a StorageManager. */
export interface SecretSource {
  getNode(accountId: string, id: string): { details?: EntityMetadata } | undefined;
  getPassword(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getPrivateKey(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getVpnConfig(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getDbConnection(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getNotes(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
  getSecondRaw(accountId: string, entityId: string): Thenable<StoredSecret | undefined>;
}

/** Secret field -> the fallback label, and the env-binding key that can override it. */
const FIELDS = [
  { field: 'password', label: 'PASSWORD' },
  { field: 'privateKey', label: 'PRIVATE_KEY' },
  { field: 'vpnConfig', label: 'VPN_CONFIG' },
  { field: 'dbConnection', label: 'DB_CONNECTION' },
  { field: 'notes', label: 'NOTES' },
] as const;

/** What a masked second value is called in output — never the record key nobody has seen. */
const SECOND_MASK_LABELS: Readonly<Record<SecondKey, string>> = {
  password2: 'SECOND_PASSWORD',
  number2: 'SECOND_CARD_NUMBER',
  cvv2: 'SECOND_CVV',
  pin2: 'SECOND_PIN',
  iban2: 'SECOND_IBAN',
  accountNumber2: 'SECOND_ACCOUNT_NUMBER',
};

/**
 * Thrown when the entity a grant points at is not in the vault any more.
 *
 * <p>Its own type because the broker must tell it apart from "this entry holds no secrets", and
 * before audit finding #1 it could not: a missing node produced an EMPTY table, the masker then
 * matched nothing, and the audit line said `hits: 0` — which is exactly what a passwordless script
 * entry says. One of the two is a normal call and the other is a call that must not run.</p>
 */
export class MaskSourceUnavailable extends Error {}

export async function maskEntriesFor(
  source: SecretSource,
  accountId: string,
  entityId: string,
): Promise<readonly MaskEntry[]> {
  const node = source.getNode(accountId, entityId);
  if (node === undefined) {
    throw new MaskSourceUnavailable(
      'The entry this grant points at is no longer in the vault, so its values cannot be redacted.',
    );
  }
  const details = node.details;
  const bindings = details?.envBindings ?? {};

  // What is stored, as it is — except a SEALED value, which is nothing to mask (see `present`).
  const values = (
    await Promise.all([
      source.getPassword(accountId, entityId),
      source.getPrivateKey(accountId, entityId),
      source.getVpnConfig(accountId, entityId),
      source.getDbConnection(accountId, entityId),
      source.getNotes(accountId, entityId),
    ])
  ).map((stored) => unsealedText(stored));

  const entries = FIELDS.flatMap(({ field, label }, index) =>
    present(values[index]).map((value) => ({ value, label: bindings[field] ?? label })),
  );

  // Every SECOND value this entry holds, masked one by one rather than as the record that carries
  // them: what a tool prints is a password, never a JSON object, so masking the serialised record
  // would match nothing and leave each value in the clear. The label names which one it was.
  const seconds = Object.entries(parseSecondValues(unsealedText(await source.getSecondRaw(accountId, entityId))))
    .flatMap(([key, value]) => present(value).map((one) => ({ value: one, label: SECOND_MASK_LABELS[key as SecondKey] })));
  // A DB connection string carries the password inside it; the password on its own is what a
  // tool actually prints (PGPASSWORD, a client's own error message), so it is masked as its
  // own value rather than only as part of the connection string it came from.
  const embedded = present(values[3]).flatMap((stored) => secretsIn(stored, details ?? {}));
  return [
    ...entries,
    ...seconds,
    ...embedded.map((value) => ({ value, label: bindings.dbPassword ?? 'DB_PASSWORD' })),
  ];
}

/**
 * A value worth masking, or nothing — a non-empty string as a one-element list, so absent values
 * compose away.
 *
 * <p><b>A PIN-protected value is skipped, and there is nothing lost by it.</b> The stored values reach
 * here through `secretOpener.unsealedText`, which answers nothing for a sealed one: the masker replaces
 * secrets that appear in a command's output; what is stored for a protected entry is the wrap, and the
 * wrap is not what any tool prints — the PLAINTEXT would be, and this cannot read it. Masking the
 * ciphertext would be masking a string that will never occur. Everything else it can see is masked, a
 * woven envelope and a damaged wrap included (`maskFailClosed`).</p>
 *
 * <p>It also cannot leak: an entry whose values are locked has already refused every automatic path
 * that could put one in a command line, so there is no run whose output could carry it.</p>
 */
function present(value: string | undefined): string[] {
  return typeof value === 'string' && value.length > 0 ? [value] : [];
}

/**
 * The password inside a connection string, in whichever dialect it is written.
 *
 * <p>Both dialects, because both are stored: `postgresql://user:pw@host/db` for postgres,
 * MySQL and MongoDB, and `Server=host,1433;…;Password=pw` for MSSQL — which is what
 * the entity form's own builder produces, and what people paste
 * out of Azure and SSMS. An earlier version parsed only URLs, so for MSSQL the bare password
 * was never masked at all; the whole string still was, which hid it until the password
 * appeared on its own — a client error, or `SQLCMDPASSWORD`, which is precisely the value
 * `buildDbQueryLaunch` puts into the environment of the process whose output is being masked.
 *
 * <p>Decoded, because that is the form a client prints it in: a URL carries it
 * percent-encoded, the process holds it raw. `parseDbConnectionString` is the one parser both
 * this and the launcher use, so they cannot disagree about what the credential is — and it
 * never throws, returning `{}` for anything it does not understand, which is the property
 * this path needs.</p>
 */
function loginFromConnection(connection: string): readonly string[] {
  const { user = '', password = '' } = parseDbConnectionString(connection);
  // HTTP Basic is the base64 of both together, and that of the password alone stands in it only after a user of some lengths.
  return password === '' ? [] : [password, `${user}:${password}`];
}

/** The secrets inside a stored connection: the keys and signatures of a cloud storage, the login of a database. */
function secretsIn(stored: string, details: CloudFields): readonly string[] {
  const login = cloudEngineOf(details) === undefined ? loginFromConnection(stored) : cloudSecrets(stored);
  return isLeftByCloud(details, stored) ? [...login, ...cloudSecrets(stored)] : login;
}

/** What the linked table reads: a `SecretSource` whose node is a whole tree node, because `sshLinkOf` walks it. */
export interface LinkedSecretSource extends SecretSource {
  getNode(accountId: string, id: string): TreeNode | undefined;
}

/** The id of the SSH entry a Terminal entry runs over, when `sshLinkOf` accepts the link; `undefined` for no link, a missing entry or a refused one. */
function linkedSshId(source: LinkedSecretSource, accountId: string, entityId: string): string | undefined {
  const link = linkOf(source, accountId, source.getNode(accountId, entityId)?.details);
  return link.kind === 'linked' ? link.ssh.id : undefined;
}

function linkOf(source: LinkedSecretSource, accountId: string, details: EntityMetadata | undefined): SshLink {
  return details === undefined ? { kind: 'none' } : sshLinkOf(details, (id) => source.getNode(accountId, id));
}

/**
 * The table of a call on `entityId`: its own values and, when it is a Terminal entry linked to an SSH entry, that entry's too (E3.S2
 * security spec §7, D15). The run over SSH uses the SSH entry's credential, so what it can print is masked as a `creds_exec` on that entry
 * would be; a password can reach the remote through the person's own `SendEnv`. Widened at this one place, never in an action. The Terminal
 * entry still throws `MaskSourceUnavailable` when it is gone; a missing or refused SSH entry adds nothing and throws nothing — the run is
 * refused by the gate anyway. `sshLinkOf` is the one reader of the link.
 */
export async function maskEntriesWithLink(source: LinkedSecretSource, accountId: string, entityId: string): Promise<readonly MaskEntry[]> {
  const own = await maskEntriesFor(source, accountId, entityId);
  const sshId = linkedSshId(source, accountId, entityId);
  return sshId === undefined ? own : [...own, ...(await maskEntriesFor(source, accountId, sshId))];
}
