import { bridgedDbConnection } from './bridgedDbProfile';
import { DB_DEFAULT_PORTS, type DbAddress } from './bridgedDbRoad';
import type { DbEngine } from './dbEngine';

/**
 * The address a bridged query of a stored connection goes to. One function for the consent dialog and for the road, so the address a person
 * reads is the address that is used. Pure, no `vscode`.
 */

/** The host and the port, the type's default port filled in; `undefined` when the profile cannot build the connection. Nothing else of the connection leaves here. */
export function bridgedDbAddress(dbType: DbEngine, stored: string, entityName: string): DbAddress | undefined {
  const connection = bridgedDbConnection(dbType, stored, entityName, 'container');
  return connection.ok ? withPort(connection.host, connection.port ?? DB_DEFAULT_PORTS[dbType]) : undefined;
}

const withPort = (host: string, port: string | number | undefined): DbAddress | undefined => (port === undefined ? undefined : { host, port: Number(port) });

/** `host:port` as a person reads it, an IPv6 host in brackets. */
export function hostPort(address: DbAddress): string {
  return address.host.includes(':') ? `[${address.host}]:${address.port}` : `${address.host}:${address.port}`;
}
