import type { DbEngine } from './dbEngine';
import { DbType } from './types';

/** Well-known default ports, used when a connection string omits one. */
export const DB_DEFAULT_PORTS: Record<DbEngine, string> = {
  postgres: '5432',
  mysql: '3306',
  mssql: '1433',
  mongodb: '27017',
  redis: '6379',
  clickhouse: '8123',
  elasticsearch: '9200',
  cassandra: '9042',
};

/** A scheme or a port without TLS, and the one with it. */
type PlainAndTls = readonly [string, string];

/** The types whose form has the checkbox "Require TLS", and what it writes. Where one scheme stands for both, it writes `?tls=true`. */
export const TLS_CHECKBOX: Readonly<Partial<Record<DbEngine, { readonly schemes: PlainAndTls; readonly ports: PlainAndTls }>>> = {
  clickhouse: { schemes: ['http', 'https'], ports: ['8123', '8443'] },
  elasticsearch: { schemes: ['http', 'https'], ports: ['9200', '9200'] },
  cassandra: { schemes: ['cassandra', 'cassandra'], ports: ['9042', '9042'] },
};

/** `https:`, or `tls=true` in the query, decoded. The form's own copy is in `dbFormScript.ts`. */
function asksForTls(connection: string): boolean {
  const query = connection.split('#')[0].split('?').slice(1).join('?');
  return /^https:/i.test(connection) || query.split('&').some((part) => safeDecode(part).toLowerCase() === 'tls=true');
}

/** The port a connection string means when it names none. */
export function defaultDbPort(engine: DbEngine, connection: string): string {
  const ports = TLS_CHECKBOX[engine]?.ports;
  return ports !== undefined && asksForTls(connection.trim()) ? ports[1] : DB_DEFAULT_PORTS[engine];
}

/**
 * Parsing/building of DB connection strings — pure and unit-testable.
 * Two dialects:
 *  - URI style (postgresql:// mysql:// mongodb:// mongodb+srv://…)
 *  - key-value style (Server=host,port;Database=db;User Id=u;Password=p)
 * The stored secret remains the STRING; parts are derived on demand.
 */

export interface DbConnParts {
  host?: string;
  port?: string;
  database?: string;
  user?: string;
  password?: string;
}

/** `http://host/path` → `host` — users paste RDS endpoints with a scheme. */
export function cleanHost(value: string): string {
  return value.trim().replace(/^[a-z][a-z0-9+.-]*:\/\//i, '').split('/')[0];
}

/** Collapse an accidental double scheme: `mysql://http://h/db` → `mysql://h/db`. */
function collapseDoubleScheme(value: string): string {
  return value.replace(/^([a-z][a-z0-9+.-]*:\/\/)[a-z][a-z0-9+.-]*:\/\//i, '$1');
}

/** `new URL` leaves out a port that is the scheme's own. */
const OWN_PORTS: Readonly<Record<string, string>> = { 'http:': '80', 'https:': '443' };

function portIn(url: URL, text: string): string | undefined {
  const authority = text.slice(text.indexOf('://') + 3).split(/[/?#]/)[0];
  return url.port === '' && /:\d+$/.test(authority) ? OWN_PORTS[url.protocol] : url.port;
}

// eslint-disable-next-line complexity
export function parseDbConnectionString(value: string): DbConnParts {
  const trimmed = collapseDoubleScheme(value.trim());
  if (trimmed.length === 0) {
    return {};
  }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed)) {
    try {
      const url = new URL(trimmed);
      return clean({
        host: url.hostname,
        port: portIn(url, trimmed),
        database: url.pathname.replace(/^\//, '').split('?')[0],
        user: safeDecode(url.username),
        password: safeDecode(url.password),
      });
    } catch {
      return {};
    }
  }

  // key=value;key=value dialect (MSSQL/ADO-style)
  const kv: Record<string, string> = {};
  for (const part of trimmed.split(';')) {
    const i = part.indexOf('=');
    if (i > 0) {
      kv[part.slice(0, i).trim().toLowerCase()] = part.slice(i + 1).trim();
    }
  }
  const server = kv['server'] ?? kv['host'] ?? kv['data source'] ?? '';
  let host = server;
  let port = kv['port'] ?? '';
  const withPort = server.match(/^(.*?)[,:](\d+)$/);
  if (withPort !== null) {
    host = withPort[1];
    port = port.length > 0 ? port : withPort[2];
  }
  return clean({
    host: cleanHost(host),
    port,
    database: kv['database'] ?? kv['initial catalog'],
    user: kv['user id'] ?? kv['uid'] ?? kv['user'] ?? kv['username'],
    password: kv['password'] ?? kv['pwd'],
  });
}

// eslint-disable-next-line complexity
export function buildDbConnectionString(dbType: DbType, parts: DbConnParts): string {
  parts = { ...parts, host: parts.host !== undefined ? cleanHost(parts.host) : undefined };
  if (dbType === 'mssql') {
    const out: string[] = [];
    if (parts.host) {
      out.push(`Server=${parts.host}${parts.port ? `,${parts.port}` : ''}`);
    }
    if (parts.database) {
      out.push(`Database=${parts.database}`);
    }
    if (parts.user) {
      out.push(`User Id=${parts.user}`);
    }
    if (parts.password) {
      out.push(`Password=${parts.password}`);
    }
    return out.join(';');
  }
  const scheme = dbType === 'postgres' ? 'postgresql' : dbType === 'mongodb' ? 'mongodb' : 'mysql';
  let s = `${scheme}://`;
  if (parts.user) {
    s += encodeURIComponent(parts.user);
    if (parts.password) {
      s += `:${encodeURIComponent(parts.password)}`;
    }
    s += '@';
  }
  s += parts.host ?? '';
  if (parts.port) {
    s += `:${parts.port}`;
  }
  if (parts.database) {
    s += `/${parts.database}`;
  }
  return s;
}

/** Percent-decoding that gives a malformed value back as it is. */
export function safeDecode(value: string): string {
  try {
    return decodeURIComponent(value);
  } catch {
    return value;
  }
}

function clean(parts: DbConnParts): DbConnParts {
  return Object.fromEntries(
    Object.entries(parts).filter(([, v]) => typeof v === 'string' && v.length > 0),
  ) as DbConnParts;
}
