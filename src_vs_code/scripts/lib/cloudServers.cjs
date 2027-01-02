'use strict';
// The servers of the check of the cloud storages (`cloud-storage-itest.cjs`, issue #519, step 4), on a private docker network. Nothing of them is a real account.
//
//   azurite   Microsoft's own emulator of Azure Storage: Blob and Table, both with TLS and Shared Key.
//   gateway   VersityGW, which speaks S3 and checks its signatures. It keeps its objects in `azurite` and not in files, because `a//b` and `a/../b` are names of S3 and no paths of a disk.
//
// Each shows a certificate for the hosts of the real clouds, signed by an authority that this run makes and only this run trusts. So the clients and the sending are those of the product, to the last
// header; only the address of the connection is another one.
const { execFileSync } = require('node:child_process');
const { randomBytes } = require('node:crypto');
const fs = require('node:fs');
const https = require('node:https');
const path = require('node:path');
const { until } = require('./dbRoadTool.cjs');

const IMAGES = {
  azurite: 'mcr.microsoft.com/azure-storage/azurite:3.38.0@sha256:c26024d62bf4a5b88a40968afd217234c00e1fc9a4790dc6105d1ca7979f6eec',
  gateway: 'versity/versitygw:v1.12.0@sha256:6c597c8e9f7aa4ea25ebc1c414349949d1b385a08eac84705e1ec2a876bb8158',
};

const REGION = 'eu-central-1';
const ACCOUNT = 'rigaccount';
const HOSTS = { s3: `s3.${REGION}.amazonaws.com`, blob: `${ACCOUNT}.blob.core.windows.net`, table: `${ACCOUNT}.table.core.windows.net` };

/** Made anew in every run. */
const madeKeys = () => ({ azure: randomBytes(64).toString('base64'), s3: { keyId: `RIG${randomBytes(8).toString('hex').toUpperCase()}`, secret: randomBytes(30).toString('base64') } });

/** `ca.crt`, `server.crt` and `server.key` in `dir`; answers the certificate of the authority. */
function makeCertificates(dir) {
  const openssl = (...args) => execFileSync('openssl', args, { cwd: dir, stdio: 'pipe' });
  const names = [...Object.values(HOSTS), 'azurite', 'localhost'].map((name) => `DNS:${name}`).join(',');
  fs.writeFileSync(path.join(dir, 'server.ext'), `basicConstraints=CA:FALSE\nsubjectAltName=${names}\n`);
  openssl('req', '-x509', '-newkey', 'rsa:2048', '-nodes', '-days', '2', '-subj', '/CN=creds-rig-ca', '-addext', 'basicConstraints=critical,CA:TRUE', '-keyout', 'ca.key', '-out', 'ca.crt');
  openssl('req', '-new', '-newkey', 'rsa:2048', '-nodes', '-subj', '/CN=rig', '-keyout', 'server.key', '-out', 'server.csr');
  openssl('x509', '-req', '-in', 'server.csr', '-CA', 'ca.crt', '-CAkey', 'ca.key', '-CAcreateserial', '-days', '2', '-extfile', 'server.ext', '-out', 'server.crt');
  return fs.readFileSync(path.join(dir, 'ca.crt'), 'utf8');
}

/** What each server is started with. `at` is the folder of the certificates as the server sees it, `azurite` the address of the other one as the gateway sees it. */
const azuriteStart = ({ azure }, at) => ({
  env: { AZURITE_ACCOUNTS: `${ACCOUNT}:${azure}` },
  // The gateway asks in a version of Azure's protocol that is newer than this emulator. That of the product's clients is one it knows.
  command: ['azurite', '-l', '/data', '--blobHost', '0.0.0.0', '--tableHost', '0.0.0.0', '--cert', `${at}/server.crt`, '--key', `${at}/server.key`, '--skipApiVersionCheck', '--disableTelemetry'],
});
const gatewayStart = ({ azure, s3 }, at, azurite) => ({
  env: {
    ROOT_ACCESS_KEY: s3.keyId, ROOT_SECRET_KEY: s3.secret, VGW_REGION: REGION, VGW_CERT: `${at}/server.crt`, VGW_KEY: `${at}/server.key`, SSL_CERT_FILE: `${at}/ca.crt`,
    AZ_ACCOUNT_NAME: ACCOUNT, AZ_ACCESS_KEY: azure, AZ_ENDPOINT: `${azurite}/${ACCOUNT}`,
  },
  command: ['azure'],
});

async function portOf(tool, name, inside) {
  const [, port] = /:(\d+)$/m.exec(await tool.must(['port', name, String(inside)])) ?? [];
  return Number(port);
}

/** Waits until the server answers anything over TLS: what it answers is judged later. */
async function answers(storage, port, ca) {
  const asked = () => new Promise((resolve) => {
    const request = https.get({ host: '127.0.0.1', port, servername: HOSTS[storage], ca, headers: { Host: HOSTS[storage] }, timeout: 2_000 }, (answer) => resolve(answer.resume() === answer));
    request.on('timeout', () => request.destroy());
    request.on('error', () => resolve(false));
  });
  if (!(await until(asked, 90_000))) {
    throw new Error(`rig: ${storage} did not answer in 90 s`);
  }
}

/** Starts both and answers the port of each storage on this computer. The scope removes the containers first and then the network. */
async function startServers({ tool, scope, dir, keys, ca }) {
  const network = tool.nameOf('cloud-net');
  scope.after(() => tool.call(['network', 'rm', network], { ms: 30_000 }));
  await tool.must(['network', 'create', ...tool.label, network]);
  const shared = ['--network', network, '-v', `${dir}:/rig:ro`];
  const azurite = azuriteStart(keys, '/rig');
  const emulator = await tool.start(scope, 'azurite', { args: [...shared, '--network-alias', 'azurite', '-p', '127.0.0.1::10000', '-p', '127.0.0.1::10002'], env: azurite.env }, IMAGES.azurite, azurite.command);
  const ports = { blob: await portOf(tool, emulator, 10000), table: await portOf(tool, emulator, 10002) };
  await answers('blob', ports.blob, ca); // the gateway looks for its storage when it starts
  await answers('table', ports.table, ca);
  const gateway = gatewayStart(keys, '/rig', 'https://azurite:10000');
  const started = await tool.start(scope, 'gateway', { args: [...shared, '-p', '127.0.0.1::7070'], env: gateway.env }, IMAGES.gateway, gateway.command);
  ports.s3 = await portOf(tool, started, 7070);
  await answers('s3', ports.s3, ca);
  return ports;
}

module.exports = { ACCOUNT, HOSTS, IMAGES, REGION, answers, azuriteStart, gatewayStart, madeKeys, makeCertificates, startServers };
