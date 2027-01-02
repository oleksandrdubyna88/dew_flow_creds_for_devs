import { engineWordOf } from './dbEngine';
import { CLOUD_NAMES, type CloudEngine, type CloudFields, type CloudStore, SCOPE_WORDS, cloudEngineOf, cloudHost, readCloudStore, s3Parts } from './cloudStore';
import type { DbConnParts } from './dbConnString';

/** What is shown of an entry of a cloud storage, to the person and to an agent (issue #519, step 4). Pure. No secret of the entry is in it. */

/** The names of the viewer's rows for the parts of a connection. */
export type PartLabels = Readonly<Record<'host' | 'database' | 'user' | 'password', string>>;

/** What the type is called where a person reads it. */
export const typeRow = (details: Parameters<typeof engineWordOf>[0]): readonly [label: string, value: string] => {
  const engine = cloudEngineOf(details);
  return engine === undefined ? ['DB type', engineWordOf(details) ?? 'other'] : ['Type', CLOUD_NAMES[engine]];
};

export const DB_LABELS: PartLabels = { host: 'DB host', database: 'DB name', user: 'DB user', password: 'DB password' };

const SCOPE_LABELS: Readonly<Record<CloudEngine, string>> = { s3: 'Bucket', azureblob: 'Container', azuretables: 'Table' };

export const partLabelsOf = (details: CloudFields): PartLabels => {
  const engine = cloudEngineOf(details);
  return engine === undefined ? DB_LABELS : { host: 'Address', database: SCOPE_LABELS[engine], user: engine === 's3' ? 'Access key ID' : 'Account', password: 'Secret access key' };
};

/** The parts without a secret; those of an entry that cannot be used are the few that can be read for certain. */
export function cloudParts(engine: CloudEngine, stored: string, scope: string | undefined): DbConnParts {
  const read = readCloudStore(engine, stored, scope);
  return read.ok ? partsOf(read.store) : { user: s3Parts(stored)?.keyId, database: scope };
}

const partsOf = (store: CloudStore): DbConnParts => ({ host: cloudHost(store), database: store.scope, user: store.engine === 's3' ? store.keyId : store.account });

/** What an agent is told of the entry: the host, and the one name it can ask for. */
export function cloudShown(engine: CloudEngine, stored: string, scope: string | undefined): string | undefined {
  const { host, database } = cloudParts(engine, stored, scope);
  return host === undefined ? undefined : `https://${host} (${database === '*' ? `every ${SCOPE_WORDS[engine]}` : `${SCOPE_WORDS[engine]} "${database}"`})`;
}
