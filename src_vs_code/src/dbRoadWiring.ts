import * as nodePath from 'node:path';
import type { ContainerDeps } from './containerDbQuery';
import { DbCertStore } from './dbCertStore';
import { dbRoadPerson } from './dbRoadPerson';
import type { DbRoad } from './dbRoadQuery';
import { openTunnelOverSsh } from './sshTunnel';
import type { SshUseDeps } from './sshUseActions';

/** Where the certificates of databases are remembered, under the extension's storage folder; every window of the profile shares it. */
const CERTS_DIR = 'db-certs';

/** The road of this window's bridged queries, on Windows, where their client runs in a Linux container; nothing elsewhere. One for the window: each `dbRoadPerson` counts its own open notices. */
export function dbRoadOf(deps: SshUseDeps, container: ContainerDeps | undefined): { container?: ContainerDeps; road?: DbRoad } {
  return container === undefined
    ? {}
    : { container, road: { openTunnel: openTunnelOverSsh(deps), person: dbRoadPerson({ log: deps.note }), certs: new DbCertStore(nodePath.join(deps.storageDir, CERTS_DIR)) } };
}
