/**
 * Where Cassandra keeps the password hashes, and where it keeps or shows the statements of others: a `CREATE ROLE` that was prepared or traced stands there with its password
 * (measured on 4.1 and 5.0). `system_views` shows the running statements too (issue #519, step 3). Pure.
 */
const CLOSED = ['system_auth', 'system_traces', 'system_views', 'prepared_statements'] as const;

/** The closed name that stands in `text`. */
export const closedIn = (text: string): string | undefined => CLOSED.find((name) => text.toLowerCase().includes(name));

/** A keyspace an entry may name: in `system_auth` a statement would not have to name it. */
export const isCassandraKeyspace = (keyspace: string): boolean => /^\w{1,48}$/.test(keyspace) && closedIn(keyspace) === undefined;
