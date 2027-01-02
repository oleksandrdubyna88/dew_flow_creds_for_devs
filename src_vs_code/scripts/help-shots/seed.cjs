// The made-up vault of the help pictures. Nothing here is anybody's: the names are invented, the hosts are `example.com` and the
// address ranges kept for documentation (RFC 5737), the card number is a test number of the card networks, and every key is made
// while the script runs.
'use strict';

const crypto = require('node:crypto');

const ACCOUNT = { accountId: 'demo-anna', email: 'anna@example.com', provider: 'microsoft' };
const NOW = Date.now();
const DAY = 24 * 60 * 60 * 1000;
const ALL_OPEN = { view: true, use: true, edit: true, create: true, delete: 'own', folderCreate: true, folderEdit: true };
const USE_ONLY = { view: true, use: true };

const folder = (id, name, parentId, folderType, more = {}) => ({ id, name, type: 'folder', parentId, folderType, ...more });
const FLAG = { ssh: 'isSshEnabled', sshkey: 'isSshKey', vpn: 'isVpn', db: 'isDb', terminal: 'isTerminal', script: 'isScript', config: 'isConfig', payment: 'isPayment' };
const entry = (id, name, parentId, kind, details = {}) => ({
  id, name, type: 'entity', parentId, createdAt: NOW - 40 * DAY, updatedAt: NOW - 3 * DAY,
  details: { id, name, kind, isSshEnabled: false, ...(FLAG[kind] === undefined ? {} : { [FLAG[kind]]: true }), ...details },
});

/** An unencrypted PKCS#8 Ed25519 key, made now. */
const newKey = () => crypto.generateKeyPairSync('ed25519').privateKey.export({ type: 'pkcs8', format: 'pem' });

const FOLDERS = [
  folder('f-shop', 'Online shop', null, 'any', { details: undefined }),
  folder('f-web', 'Servers', 'f-shop', 'ssh'),
  folder('f-db', 'Databases', 'f-shop', 'db'),
  folder('f-term', 'Terminals', 'f-shop', 'terminal', { mcp: { view: true, use: true, create: true } }),
  folder('f-scr', 'Scripts', 'f-shop', 'script'),
  folder('f-conf', 'Configs', 'f-shop', 'config'),
  folder('f-cloud', 'Cloud accounts', null, 'credential'),
  folder('f-office', 'Office', null, 'any'),
];

const ENTRIES = [
  entry('e-key', 'deploy key', 'f-web', 'sshkey', { tags: ['prod'] }),
  entry('e-web1', 'web-1', 'f-web', 'ssh', { host: '192.0.2.10', user: 'anna', port: 22, sshKeyEntityId: 'e-key', tags: ['prod'], mcp: USE_ONLY }),
  entry('e-web2', 'web-2', 'f-web', 'ssh', { host: '192.0.2.11', user: 'anna', port: 22, tags: ['staging'], mcp: { ...ALL_OPEN, delete: 'any' } }),
  entry('e-bastion', 'bastion', 'f-web', 'ssh', { host: 'bastion.example.com', user: 'anna', port: 22, sshKeyEntityId: 'e-key' }),
  entry('e-pg', 'orders', 'f-db', 'db', { dbType: 'postgres', tags: ['prod'], mcp: USE_ONLY }),
  entry('e-mongo', 'catalog', 'f-db', 'db', { dbType: 'mongodb' }),
  entry('e-s3', 'shop reports', 'f-db', 'db', { dbEngine: 's3', cloudScope: 'shop-reports', cloudSite: 's3.eu-central-1.amazonaws.com, key EXAMPLEKEYID0000', mcp: USE_ONLY }),
  entry('e-t-api', 'api logs', 'f-term', 'terminal', { command: 'kubectl logs', commandArgs: [{ value: '--follow' }, { value: '--tail=100', note: 'the last 100 lines' }, { value: 'deploy/api' }], commandNote: 'The log of the shop API' }),
  entry('e-t-web', 'web dev server', 'f-term', 'terminal', { command: 'npm run dev', commandNote: 'The shop on this computer' }),
  entry('e-t-tests', 'tests', 'f-term', 'terminal', { command: 'npm test', commandArgs: [{ value: '-- --watch' }] }),
  entry('e-t-claude', 'shop-api', 'f-term', 'terminal', { claudeTmux: { folder: '/srv/shop-api' }, sshEntityId: 'e-web1' }),
  entry('e-t-mask', 'show masking', 'f-term', 'terminal', { command: 'shop-login', commandArgs: [{ value: 'creds://anna@example.com/Databases/orders/dbPassword' }] }),
  entry('e-t-draft', 'draft', 'f-term', 'terminal', {}),
  entry('e-t-count', 'count orders', 'f-term', 'terminal', { command: 'shop-report', commandArgs: [{ value: '--password=creds://anna@example.com/Databases/orders/dbPassword', note: 'password of the orders database' }] }),
  entry('e-script', 'clean old images', 'f-scr', 'script', { scriptLanguage: 'bash', script: 'echo "cleaning ${HOST_LABEL}"\ndocker image prune --all --force --filter "until=${MAX_AGE}"\n', scriptVars: [{ name: 'MAX_AGE', value: '240h', note: 'older than ten days' }, { name: 'HOST_LABEL', value: 'web-1' }] }),
  entry('e-config', 'shop api settings', 'f-conf', 'config', { configFormat: 'json', configFileName: 'appsettings.json', tags: ['dev'] }),
  entry('e-aws', 'AWS console', 'f-cloud', 'credential', { hasTotp: true, totpShowNext: true, tags: ['prod'] }),
  entry('e-mail', 'Mail service', 'f-cloud', 'credential', { mcp: USE_ONLY, attachmentFileName: 'backup-codes.txt', imageFileName: 'setup-page.png' }),
  entry('e-dns', 'DNS provider', 'f-cloud', 'credential', { notForExport: true }),
  entry('e-vpn', 'office VPN', 'f-office', 'vpn', { vpnType: 'wireguard', vpnConfigFileName: 'office.conf', depColor: 'blue' }),
  entry('e-card', 'company card', 'f-office', 'payment', { paymentForm: 'card' }),
  folder('f-trash', 'Trash', null, 'any', { isTrash: true }),
  entry('e-old', 'old web server', 'f-trash', 'ssh', { host: '192.0.2.9', user: 'anna', port: 22 }),
  entry('e-wifi', 'guest Wi-Fi', 'f-office', 'credential', { expiresAt: NOW + 5 * 3_600_000, burnPolicy: 'ttl' }),
];

const TREE = [...FOLDERS, ...ENTRIES];

const PASSWORDS = { 'e-aws': 'Correct-Horse-7-Battery', 'e-mail': 'sunny-Lemon-42-River', 'e-dns': 'summer1', 'e-web1': 'plain-Tulip-19-Cloud', 'e-wifi': 'guest-2027', 'e-web2': 'plain-Tulip-19-Cloud' };
const FIELDS = {
  'e-aws': { login: 'anna@example.com', url: 'https://console.example.com' },
  'e-mail': { login: 'shop-mailer', url: 'https://mail.example.com' },
  'e-dns': { login: 'anna@example.com', url: 'https://dns.example.com' },
};
const WG = ['[Interface]', 'PrivateKey = (made up)', 'Address = 192.0.2.10/32', '', '[Peer]', 'PublicKey = (made up)', 'AllowedIPs = 198.51.100.0/24', 'Endpoint = vpn.example.com:51820', ''].join('\n');

/** A small drawn picture: made while the script runs, set by `editor.cjs`. */
const PICTURE = process.env.HELP_SHOTS_PICTURE ?? '';

/** Writes the vault with the product's own storage class. `lib` is the compiled output of the extension. */
async function seed(storage, { stored, folders }, world) {
  if (world === 'empty') return;
  await storage.upsertAccount(ACCOUNT);
  const id = ACCOUNT.accountId;
  if (world === 'start') {
    for (const node of folders(() => crypto.randomUUID())) await storage.addNode(id, node);
    return;
  }
  for (const node of TREE) await storage.addNode(id, node);
  for (const [entity, value] of Object.entries(PASSWORDS)) await storage.setPassword(id, entity, stored(value));
  for (const [entity, value] of Object.entries(FIELDS)) await storage.setFields(id, entity, value);
  await storage.setPrivateKey(id, 'e-key', stored(newKey()));
  await storage.setVpnConfig(id, 'e-vpn', stored(WG));
  await storage.setDbConnection(id, 'e-s3', stored('s3://EXAMPLEKEYID0000:example-only@eu-central-1/shop-reports'));
  await storage.setDbConnection(id, 'e-pg', stored('postgresql://shop:example-only@db.example.com:5432/orders'));
  await storage.setDbConnection(id, 'e-mongo', stored('mongodb://shop:plain-Tulip-77-Harbour@catalog.example.com:27017/catalog'));
  await storage.setTotp(id, 'e-aws', stored('otpauth://totp/Example:anna@example.com?secret=JBSWY3DPEHPK3PXP&issuer=Example'));
  for (const [days, value] of [[21, 'postgresql://shop:first-example@db.example.com:5432/orders'], [9, 'postgresql://shop:second-example@db.example.com:5432/orders']]) {
    await storage.recordRevision(id, 'e-pg', { at: NOW - days * DAY, name: 'orders', details: TREE.find((node) => node.id === 'e-pg').details, secrets: { dbConnection: stored(value) } });
  }
  await storage.setAttachment(id, 'e-mail', Buffer.from('1111-2222 (made up)\n3333-4444 (made up)\n').toString('base64'));
  await storage.setImage(id, 'e-mail', PICTURE);
  await storage.setNotes(id, 'e-mail', stored('Backup codes are in the file.'));
  await storage.setNotes(id, 'e-aws', stored('Root account of the demo shop.\nAsk Boris before you change the billing address.'));
  await storage.setConfigBody(id, 'e-config', stored(`${JSON.stringify({ ShopUrl: 'https://shop.example.com', ConnectionStrings: { Default: 'Host=db.example.com;Database=orders' }, ApiToken: 'example-only' }, null, 2)}\n`));
  await storage.setPayment(id, 'e-card', { number: '4111111111111111', expiry: '12/30', holder: 'ANNA EXAMPLE', cvv: '123', brand: 'visa' });
}

/** The demo vault is in a folder of the demo home, and opens with this. */
const PIN = 'demo-Lemon-2027';

module.exports = { PIN, ACCOUNT, TREE, seed };
