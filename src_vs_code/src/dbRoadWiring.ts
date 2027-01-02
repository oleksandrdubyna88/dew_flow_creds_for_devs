import * as nodePath from 'node:path';
import type { CloudServices } from './cloudUse';
import { cloudServices } from './cloudWiring';
import type { ContainerDeps } from './containerDbQuery';
import { DbCertStore } from './dbCertStore';
import { plainStoreIn } from './dbPlainStore';
import { dbRoadPerson } from './dbRoadPerson';
import type { DbRoad } from './dbRoadCall';
import { openTunnelOverSsh } from './sshTunnel';
import type { SshUseDeps } from './sshUseActions';

/** Where the certificates of databases are remembered, under the extension's storage folder; every window of the profile shares it. */
const CERTS_DIR = 'db-certs';

/** The road of this window's bridged queries, with the container of their client on Windows, and the cloud storages. One for the window: each `dbRoadPerson` counts its own open notices. */
export function dbRoadOf(deps: SshUseDeps, container: ContainerDeps | undefined): { container?: ContainerDeps; road: DbRoad; cloud: CloudServices } {
  const road = {
    openTunnel: openTunnelOverSsh(deps), person: dbRoadPerson({ log: deps.note }), certs: new DbCertStore(nodePath.join(deps.storageDir, CERTS_DIR)), plain: plainStoreIn(deps.storageDir),
  };
  const cloud = cloudServices();
  return container === undefined ? { road, cloud } : { container, road, cloud };
}
