import { DB_TYPES, type DbType, type EntityMetadata } from './types';

/**
 * The database an entry holds, Redis included (issue #519, step 2). Pure, no `vscode`.
 *
 * <p>Redis is no {@link DbType}: a version before it refuses a whole vault over one unknown `dbType`. Such an entry has no `dbType` and the field `dbEngine`, which an older
 * version keeps and does not read. If the entry was edited there, it has a `dbType` again, and that is the later word.</p>
 */

const REDIS = 'redis';

export type DbEngine = DbType | typeof REDIS;

export const DB_ENGINES: readonly DbEngine[] = [...DB_TYPES, REDIS];

type EngineFields = Pick<EntityMetadata, 'dbType' | 'dbEngine'>;

export function dbEngineOf({ dbType, dbEngine }: EngineFields): DbEngine | undefined {
  return dbType ?? (dbEngine === REDIS ? REDIS : undefined);
}

const isDbType = (engine: string): engine is DbType => (DB_TYPES as readonly string[]).includes(engine);

/** The two fields that say `engine`, none for a word that names no database. The other field is cleared, or an edit would leave the old engine in it. */
export function engineFields(engine: string): EngineFields {
  return isDbType(engine) ? { dbType: engine, dbEngine: undefined } : { dbType: undefined, dbEngine: engine === REDIS ? REDIS : undefined };
}
