/**
 * A cloud storage that a database entry holds (issue #519, step 4): what stands in its secret slot, and the host its requests go to. Pure, no `vscode`.
 *
 * <p>It is no `DbEngine`: a place that does not know cloud storage must find no database here, and never fall back to one. The word stands in the
 * entry's `dbEngine`, which an older version keeps and does not read.</p>
 *
 * <p>No sentence here repeats a value of the entry: it can reach an agent.</p>
 */

export const CLOUD_ENGINES = ['s3', 'azureblob', 'azuretables'] as const;
export type CloudEngine = (typeof CLOUD_ENGINES)[number];
export type AzureEngine = Exclude<CloudEngine, 's3'>;

/** What the person typed for "all of them". */
export const ALL = '*';

export interface S3Store {
  readonly engine: 's3';
  readonly region: string;
  readonly keyId: string;
  readonly secret: string;
  readonly token?: string;
  /** The 12 digits of the account that must own the bucket. */
  readonly owner?: string;
  /** One bucket, or {@link ALL}. */
  readonly scope: string;
}

/** `key` is the account key in base64, as Azure writes it; `sas` is the query of a shared access signature without its `?`, never changed. */
export type AzureAuth = { readonly key: string } | { readonly sas: string };

export interface AzureStore {
  readonly engine: AzureEngine;
  readonly account: string;
  /** `core.windows.net`, or that of China or the US government. */
  readonly suffix: string;
  readonly auth: AzureAuth;
  /** One container or table, or {@link ALL}. */
  readonly scope: string;
}

export type CloudStore = S3Store | AzureStore;
export type CloudRead<S extends CloudStore = CloudStore> = { readonly ok: true; readonly store: S } | { readonly ok: false; readonly sentence: string };

export interface CloudFields {
  readonly dbType?: string;
  readonly dbEngine?: string;
}

/** An entry that an older version saved in its form has a `dbType` again, and that is the later word. */
export function cloudEngineOf({ dbType, dbEngine }: CloudFields): CloudEngine | undefined {
  return dbType === undefined ? CLOUD_ENGINES.find((engine) => engine === dbEngine) : undefined;
}

const AZURE_KEY = /AccountKey\s*=|SharedAccessSignature\s*=|[?&;]sig=/i;

/**
 * Whether a connection is that of a cloud storage while the type of its entry says a database: a save that ended between the secret and the rest, or an older
 * version, can leave that. Azure's own text is that only in an entry that was for Azure once; people keep it under a database type too, for a variable of their own.
 */
export function isLeftByCloud(fields: CloudFields, stored: string): boolean {
  const wasAzure = cloudEngineOf({ dbEngine: fields.dbEngine }) !== undefined && AZURE_KEY.test(stored);
  return cloudEngineOf(fields) === undefined && (wasAzure || /^\s*s3:\/\//i.test(stored));
}

export const CLOUD_NAMES: Readonly<Record<CloudEngine, string>> = { s3: 'Amazon S3', azureblob: 'Azure Blob', azuretables: 'Azure Tables' };
/** What one entry is bound to. */
export const SCOPE_WORDS: Readonly<Record<CloudEngine, string>> = { s3: 'bucket', azureblob: 'container', azuretables: 'table' };

const SCOPE_SHAPES: Readonly<Record<CloudEngine, RegExp>> = {
  // No access point (an alias ends in -s3alias) and no directory bucket (--x-s3): they have hosts of their own.
  s3: /^(?!.*(?:\.\.|-s3alias$|--[a-z0-9]+-s3$))[a-z0-9][a-z0-9.-]{1,61}[a-z0-9]$/,
  azureblob: /^(?:\$(?:root|web|logs)|(?=.{3,63}$)[a-z0-9]+(?:-[a-z0-9]+)*)$/,
  // Under the name "Tables" Azure answers with the list of all of them.
  azuretables: /^(?!tables$)[a-z][a-z0-9]{2,62}$/i,
};

export const isScopeName = (engine: CloudEngine, name: string): boolean => SCOPE_SHAPES[engine].test(name);

/** Azure compares the names of tables without their case. */
const asCompared = (engine: CloudEngine, name: string): string => (engine === 'azuretables' ? name.toLowerCase() : name);

export const isSameScope = (engine: CloudEngine, one: string, other: string): boolean => asCompared(engine, one) === asCompared(engine, other);

/** Ends the reading of an entry; it never leaves this module. */
class NotAStore extends Error {}

function must(holds: boolean, sentence: string): asserts holds {
  if (!holds) {
    throw new NotAStore(sentence);
  }
}

function read<S extends CloudStore>(work: () => S): CloudRead<S> {
  try {
    return { ok: true, store: work() };
  } catch (error) {
    if (error instanceof NotAStore) {
      return { ok: false, sentence: error.message };
    }
    throw error;
  }
}

function checkScope(engine: CloudEngine, scope: string): void {
  const word = SCOPE_WORDS[engine];
  must(scope !== '', `The entry names no ${word}. Type its name, or ${ALL} for all of them.`);
  must(scope === ALL || isScopeName(engine, scope), `The name of the ${word} is not one that ${CLOUD_NAMES[engine]} allows.`);
}

// ---- Amazon S3 ----

const REGION = /^(?:af|ap|ca|cn|eu|il|me|mx|sa|us|us-gov)-[a-z]{4,12}-\d{1,2}$/;
const VISIBLE = /^[!-~]+$/;

const S3_RULES: readonly (readonly [(store: S3Store) => boolean, string])[] = [
  [({ region }) => REGION.test(region), 'The region is not one of Amazon S3, such as eu-central-1.'],
  [({ keyId }) => /^\w{16,128}$/.test(keyId), 'The access key ID is missing, or has a character that it cannot have.'],
  [({ secret }) => VISIBLE.test(secret), 'The secret access key is missing, or has a character that it cannot have.'],
  [({ token }) => token === undefined || VISIBLE.test(token), 'The session token has a character that it cannot have.'],
  [({ owner }) => owner === undefined || /^\d{12}$/.test(owner), 'The account of the bucket owner is a number of 12 digits.'],
];

/** The store, or what is wrong with it: the form asks the same before it saves. */
export const checkedS3 = (store: S3Store): CloudRead<S3Store> =>
  read(() => {
    S3_RULES.forEach(([holds, sentence]) => must(holds(store), sentence));
    checkScope('s3', store.scope);
    return store;
  });

const S3_FORM = /^s3:\/\/([^:/?#@]*):([^:/?#@]*)@([^:/?#@]*)\/([^/?#]*)(?:\?([^#]*))?$/;
const S3_BROKEN = 'The stored text is not one of Amazon S3. Open the entry and fill in its fields.';

function decoded(part: string): string {
  try {
    return decodeURIComponent(part);
  } catch {
    return '';
  }
}

/** One part, each percent-encoded: a secret can hold `/`, `+` and `=`. */
export function writeS3({ keyId, secret, region, scope, token, owner }: Omit<S3Store, 'engine'>): string {
  const options = Object.entries({ token, owner }).flatMap(([name, value]) => (value ? [`${name}=${encodeURIComponent(value)}`] : []));
  const [id, key, where, bucket] = [keyId, secret, region, scope].map(encodeURIComponent);
  return `s3://${id}:${key}@${where}/${bucket}${options.length === 0 ? '' : `?${options.join('&')}`}`;
}

/** The options by name; `undefined` when one is unknown or stands there twice. */
function optionsIn(query: string | undefined): ReadonlyMap<string, string> | undefined {
  const parts = query?.split('&') ?? [];
  const pairs = parts.flatMap((part) => [...part.matchAll(/^(token|owner)=(.+)$/g)].map(([, name, value]) => [name, decoded(value)] as const));
  const options = new Map(pairs);
  return options.size === parts.length ? options : undefined;
}

/** The parts as they stand, for the form: a person must be able to mend what does not pass. */
export function s3Parts(stored: string): S3Store | undefined {
  const [, ...parts] = S3_FORM.exec(stored) ?? [];
  const options = optionsIn(parts[4]);
  if (parts.length === 0 || options === undefined) {
    return undefined;
  }
  const [keyId, secret, region, scope] = parts.slice(0, 4).map(decoded);
  return { engine: 's3', region, keyId, secret, scope, token: options.get('token'), owner: options.get('owner') };
}

function readS3(stored: string): CloudRead<S3Store> {
  const store = s3Parts(stored);
  return store === undefined ? { ok: false, sentence: S3_BROKEN } : checkedS3(store);
}

// ---- Azure ----

const SUFFIXES = ['core.windows.net', 'core.chinacloudapi.cn', 'core.usgovcloudapi.net'] as const;
const SERVICES: Readonly<Record<AzureEngine, string>> = { azureblob: 'blob', azuretables: 'table' };
const ACCOUNT = /^[a-z0-9]{3,24}$/;

const AZURE_BROKEN = 'The stored text is neither a connection string of Azure Storage nor an address with a shared access signature.';
const AZURE_HOST = 'The entry names a host that is not one of Azure Storage. Only https and the addresses of Azure itself are used.';
const ONE_BLOB = 'The shared access signature is for a single blob, a directory or a snapshot. Make one for the container or for the account.';
const OTHER_SERVICE = 'The address is the one of another service of Azure Storage. Copy the one of this type.';

/** What a text of Azure says, before the field beside it is asked. */
interface AzureSaid {
  readonly account: string;
  readonly suffix: string;
  readonly auth: AzureAuth;
  /** Every container or table that an address or a signature names. */
  readonly named: readonly string[];
}

interface Endpoint {
  readonly account: string;
  readonly service: string;
  readonly suffix: string;
  readonly path: string;
  readonly query: string;
}

const ENDPOINT = /^https:\/\/([a-z0-9]{3,24})\.([a-z]+)\.([a-z.]+)(?:\/([^?#]*))?(?:\?([^#]*))?$/;

/** An address of Azure itself: no port, no user, no other host. */
function endpointOf(text: string): Endpoint {
  const [, account, service, suffix, path = '', query = ''] = ENDPOINT.exec(text) ?? [];
  must(isSuffix(suffix), AZURE_HOST);
  return { account, service, suffix, path, query };
}

const isSuffix = (text: string): boolean => SUFFIXES.some((known) => known === text);

const sasValue = (sas: string, name: string): string | undefined => sas.split('&').map((part) => part.split('=')).find(([key]) => key === name)?.[1];

/** The parameters that Azure writes into a signature. Another one would steer the request that the signature is put beside. */
const SAS_NAMES: readonly string[] =
  'sv ss srt sp st se spr sip sig sr si tn spk srk epk erk sdd skoid sktid skt ske sks skv skdutid sduoid saoid suoid scid ses srh srq rscc rscd rsce rscl rsct api-version'.split(' ');
const SAS_PARAMETERS = 'The shared access signature holds a parameter that is not one of a signature, or one that stands there twice. Copy it again from Azure.';

/** A signature of a service names what it is for in `sr`, or in `tn` for a table; one of the account names neither. */
function checkSas(sas: string): void {
  must(VISIBLE.test(sas) && Boolean(sasValue(sas, 'sig')), AZURE_BROKEN);
  const names = sas.split('&').map((part) => part.split('=', 1)[0]);
  must(names.every((name) => SAS_NAMES.includes(name)) && new Set(names).size === names.length, SAS_PARAMETERS);
  must((sasValue(sas, 'sr') ?? 'c') === 'c', ONE_BLOB);
}

/** A name that cannot be read stays as an empty one, which no entry has: leaving it out would make an entry for everything. */
const namesIn = (...written: readonly (string | undefined)[]): readonly string[] => given(written).map(decoded);

function fromAddress(text: string, engine: AzureEngine): AzureSaid {
  const { account, service, suffix, path, query } = endpointOf(text);
  must(service === SERVICES[engine], OTHER_SERVICE);
  checkSas(query);
  return { account, suffix, auth: { sas: query }, named: namesIn(sasValue(query, 'tn'), path.replace(/\/$/, '')) };
}

const ENDPOINT_KEYS: Readonly<Record<string, string>> = { BlobEndpoint: 'blob', QueueEndpoint: 'queue', FileEndpoint: 'file', TableEndpoint: 'table' };
const PLAIN_KEYS: readonly string[] = ['DefaultEndpointsProtocol', 'AccountName', 'AccountKey', 'EndpointSuffix', 'SharedAccessSignature'];

/** The pairs of a connection string: each word is one that Azure writes there, and stands there once. */
function pairsOf(text: string): ReadonlyMap<string, string> {
  const parts = text.split(';').filter((part) => part !== '');
  const pairs = new Map(parts.flatMap((part) => [...part.matchAll(/^(\w+)=(.+)$/g)].map(([, name, value]) => [name, value] as const)));
  must(pairs.size === parts.length && [...pairs.keys()].every(isKnownKey), AZURE_BROKEN);
  return pairs;
}

const isKnownKey = (name: string): boolean => PLAIN_KEYS.includes(name) || name in ENDPOINT_KEYS;

function endpointIn([name, value]: readonly [string, string]): Endpoint {
  const at = endpointOf(value);
  must(at.service === ENDPOINT_KEYS[name] && at.path + at.query === '', AZURE_HOST);
  return at;
}

/** The one value that all parts of the string agree on. */
function agreed(values: readonly (string | undefined)[], otherwise = ''): string {
  const [one = otherwise, ...others] = new Set(values.filter((value) => value !== undefined));
  must(others.length === 0, AZURE_HOST);
  return one;
}

/** Every endpoint is asked, those of the services that are not used here too. */
function placeIn(pairs: ReadonlyMap<string, string>): Pick<AzureSaid, 'account' | 'suffix'> {
  const endpoints = [...pairs].filter(([name]) => name in ENDPOINT_KEYS).map(endpointIn);
  const account = agreed([pairs.get('AccountName'), ...endpoints.map((at) => at.account)]);
  const suffix = agreed([pairs.get('EndpointSuffix'), ...endpoints.map((at) => at.suffix)], SUFFIXES[0]);
  must(ACCOUNT.test(account) && isSuffix(suffix) && agreed([pairs.get('DefaultEndpointsProtocol')], 'https') === 'https', AZURE_HOST);
  return { account, suffix };
}

/** In the base64 that Azure writes. */
const isAccountKey = (key: string): boolean => /^[A-Za-z0-9+/]+={0,2}$/.test(key) && Buffer.from(key, 'base64').toString('base64') === key;

function keyAuth(key: string): AzureAuth {
  must(isAccountKey(key), 'The AccountKey of the entry is not complete.');
  return { key };
}

function sasAuth(text: string): AzureAuth {
  const sas = text.replace(/^\?/, '');
  checkSas(sas);
  return { sas };
}

/** A key or a signature, never both. */
function authIn(pairs: ReadonlyMap<string, string>): AzureAuth {
  const [key, sas] = [pairs.get('AccountKey'), pairs.get('SharedAccessSignature')];
  must((key === undefined) !== (sas === undefined), AZURE_BROKEN);
  return key === undefined ? sasAuth(String(sas)) : keyAuth(key);
}

function fromPairs(text: string): AzureSaid {
  const pairs = pairsOf(text);
  const auth = authIn(pairs);
  return { ...placeIn(pairs), auth, named: namesIn('sas' in auth ? sasValue(auth.sas, 'tn') : undefined) };
}

const isAddress = (text: string): boolean => /^[a-z]+:\/\//i.test(text);

const readAzure = (engine: AzureEngine, stored: string, scope: string): CloudRead<AzureStore> =>
  read(() => {
    const text = stored.trim();
    const { account, suffix, auth, named } = isAddress(text) ? fromAddress(text, engine) : fromPairs(text);
    checkScope(engine, scope);
    // What names a container or a table is for that one alone, and `*` would promise more.
    must(named.every((name) => isSameScope(engine, name, scope)), `The shared access signature is for one ${SCOPE_WORDS[engine]}, and the entry names another one.`);
    return { engine, account, suffix, auth, scope };
  });

// ---- All three ----

/** What the slot of an entry holds. `scope` is the field beside it, for the two of Azure; that of S3 stands in its text. */
export function readCloudStore(engine: CloudEngine, stored: string, scope: string | undefined): CloudRead {
  return engine === 's3' ? readS3(stored) : readAzure(engine, stored, (scope ?? '').trim());
}

/** The one host of an entry: built from parts that passed their own shape. */
export function cloudHost(store: CloudStore): string {
  if (store.engine === 's3') {
    return `s3.${store.region}.amazonaws.com${store.region.startsWith('cn-') ? '.cn' : ''}`;
  }
  return `${store.account}.${SERVICES[store.engine]}.${store.suffix}`;
}

/** Where an entry leads, without its secret: the host, and for Amazon S3 the key, which stands for the account. It is saved beside the secret and shown in the question. */
export const cloudSite = (store: CloudStore): string => (store.engine === 's3' ? `${cloudHost(store)}, key ${store.keyId}` : cloudHost(store));

const given = (values: readonly (string | undefined)[]): string[] => values.filter((value) => value !== undefined && value !== '') as string[];

const inText = (stored: string, pattern: RegExp): string[] => [...stored.matchAll(pattern)].flatMap(([, value]) => [value, decoded(value)]);

/** Wider than what is accepted, and asked of every type: a text typed by hand can have a raw `/` or `@` in its key, blanks, or belong to another type. */
const SECRETS: readonly RegExp[] = [
  /^\s*s3:\/\/[^:]*:(.+)@/gi, /^\s*s3:\/\/[^:]*:([^@]+)@/gi, /[?&]token=([^&#]+)/gi,
  /AccountKey\s*=([^;]+)/gi, /(?:SharedAccessSignature\s*=\s*\??|\?)([^;#]+)/gi, /(?:^|[?&=;\s])sig=([^&;#]+)/gi,
];

/**
 * Every value of the slot that must not be shown, each on its own, as it is and as it was written. It also answers for a text that {@link readCloudStore}
 * refuses, and never throws: a mask that misses a broken entry is no mask.
 */
export function cloudSecrets(stored: string): readonly string[] {
  return [...new Set(given(SECRETS.flatMap((pattern) => inText(stored, pattern)).map((value) => value.trim())))];
}
