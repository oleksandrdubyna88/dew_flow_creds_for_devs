import { type CloudEngine, cloudEngineOf } from './cloudStore';
import { DB_TYPES, type DbType, type EntityMetadata } from './types';

/**
 * The database an entry holds, with those that came after the first four (issue #519, steps 2 and 3). Pure, no `vscode`.
 *
 * <p>A later one is no {@link DbType}: a version before it refuses a whole vault over one unknown `dbType`. Such an entry has no `dbType` and the field `dbEngine`, which an older
 * version keeps and does not read. If the entry was edited there, it has a `dbType` again, and that is the later word.</p>
 */

const LATER = ['redis', 'clickhouse', 'elasticsearch', 'cassandra'] as const;
type LaterEngine = (typeof LATER)[number];

export type DbEngine = DbType | LaterEngine;

export const DB_ENGINES: readonly DbEngine[] = [...DB_TYPES, ...LATER];

const laterEngine = (word: unknown): LaterEngine | undefined => LATER.find((engine) => engine === word);

type EngineFields = Pick<EntityMetadata, 'dbType' | 'dbEngine'>;

export function dbEngineOf({ dbType, dbEngine }: EngineFields): DbEngine | undefined {
  return dbType ?? laterEngine(dbEngine);
}

/** The word for the type of an entry of this kind, a cloud storage among them: to be shown, never to be asked as a database. */
export const engineWordOf = (fields: EngineFields): DbEngine | CloudEngine | undefined => dbEngineOf(fields) ?? cloudEngineOf(fields);

/** They are sent the password as it is, by a login that hides nothing: where it goes without TLS, or to a certificate nobody vouches for, is the person's to allow. */
export const sendsPasswordAsIs = (engine: DbEngine): engine is LaterEngine => laterEngine(engine) !== undefined;

const isDbType = (engine: string): engine is DbType => (DB_TYPES as readonly string[]).includes(engine);

/** The two fields that say `engine`, none for a word that names neither a database nor a cloud storage. The other field is cleared, or an edit would leave the old engine in it. */
export function engineFields(engine: string): EngineFields {
  return isDbType(engine) ? { dbType: engine, dbEngine: undefined } : { dbType: undefined, dbEngine: laterEngine(engine) ?? cloudEngineOf({ dbEngine: engine }) };
}
