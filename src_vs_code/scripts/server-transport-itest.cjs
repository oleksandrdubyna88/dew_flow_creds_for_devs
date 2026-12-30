// Integration test: drives the extension's compiled ServerTransport against
// a RUNNING Cred Vault Server started with the Local auth scheme. CI runs it in the
// `http · contract suite` job of ci-server.yml, against the server that job starts.
//
//   # terminal 1 (repo root ../cred-vault-server/src)
//   Vault__DataDir=/tmp/cv Vault__AllowedDomains=example.com \
//     Auth__Microsoft__Tenant= Auth__Local__SigningKey=itest-key-itest-key-itest-key-32x \
//     ASPNETCORE_URLS=http://127.0.0.1:5113 dotnet run
//
//   # to run the event-log half too, the server needs a roster — corp mode is what creates the log:
//   Vault__CorpRecovery__OfficerEmails=officer@example.com,officer2@example.com,officer3@example.com \
//     Vault__CorpRecovery__Threshold=2 ...   (the checks SKIP loudly without it; with CI=true that is a FAIL)
//   # a server started with another signing key: set VAULT_LOCAL_SIGNING_KEY to it for this script
//
//   # terminal 2
//   npm run compile && node scripts/server-transport-itest.cjs
const path = require('path');
const crypto = require('crypto');
const Module = require('module');
const { writeStub } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const orig = Module._resolveFilename;
// The transport imports `vscode` for config/Uri only — stub it out. Written into an owned folder inside `main` (never at load).
const STUB_SOURCE = 'module.exports = { workspace: { onDidChangeConfiguration(){}, getConfiguration: () => ({ get: (_k, d) => d }) }, Uri: { file: (p) => ({ fsPath: p }) } };';

const EXT = path.join(__dirname, '..', 'out');
// The recipient's own build. Past LEGACY_SHARES_UNTIL an unbound FOLDER share is refused, so
// running this at 0.0.0 would hide exactly the refusal the user hit.
const EXT_VERSION = require(path.join(__dirname, '..', 'package.json')).version;

// Sign local-scheme JWTs (same shape the server validates). CI mints a key per run; by hand the constant of the header.
const KEY = process.env.VAULT_LOCAL_SIGNING_KEY || 'itest-key-itest-key-itest-key-32x';
function jwt(email, name) {
  const b64 = (o) => Buffer.from(JSON.stringify(o)).toString('base64url');
  const head = b64({ alg: 'HS256', typ: 'JWT' });
  const body = b64({ iss: 'cred-vault-local', email, name, exp: Math.floor(Date.now()/1000) + 600 });
  const sig = crypto.createHmac('sha256', KEY).update(`${head}.${body}`).digest('base64url');
  return `${head}.${body}.${sig}`;
}
const alice = { accountId: 'a-1', email: 'alice@example.com', provider: 'microsoft' };
const bob   = { accountId: 'b-1', email: 'bob@example.com',   provider: 'microsoft' };
const tokens = { 'a-1': jwt(alice.email, 'Alice'), 'b-1': jwt(bob.email, 'Bob') };

// Point this at whatever is running: a bare `dotnet run`, or the real deployment
// stack over HTTPS. Testing the deployed stack is the whole point — a transport
// that works against plain HTTP on loopback has not been shown to work through
// nginx, TLS termination and the forwarded-proto guard.
//
//   node scripts/server-transport-itest.cjs https://vault.example.com
//
// Against a certificate signed by a CA Node does not know, set NODE_EXTRA_CA_CERTS
// to the CA file. The transport uses global fetch with no certificate override —
// deliberately — so this is exactly the constraint a real user faces.
const BASE_URL = process.argv[2] || process.env.VAULT_URL || 'http://127.0.0.1:5113';
console.log(`target: ${BASE_URL}\n`);

let fails = 0;
const check = (what, ok) => { console.log(`${ok ? '  ok' : 'FAIL'}  ${what}`); if (!ok) fails++; };
/** A check that cannot run on this server: a SKIP by hand, a FAIL on CI, where a skipped live check proves nothing. */
const skipped = (why) => {
  if (process.env.CI === 'true') check(`the outcome round-trip ran (${why})`, false);
  else console.log(`  skip  the outcome round-trip: ${why}`);
};

// A rejection is exit 1 and the scope still removes the stub (the old IIFE had no `.catch`).
harnessScope.run(async (scope) => {
  const stub = writeStub(scope, 'srv-stub', STUB_SOURCE);
  Module._resolveFilename = (req, ...a) => (req === 'vscode' ? stub : orig.call(Module, req, ...a));
  const { ServerTransport } = require(path.join(EXT, 'serverTransport.js'));
  const { OrgEventsClient } = require(path.join(EXT, 'orgEventsClient.js'));
  const { sealShare, openShare } = require(path.join(EXT, 'shareFormat.js'));
  const t = new ServerTransport(BASE_URL, (acc) => Promise.resolve(tokens[acc.accountId]));
  const vault = JSON.stringify({ format: 'cred-ssh-manager-backup', data: 'ciphertext-A' });
  await t.writeVault(alice, vault, []);
  check('vault round-trips through the server', (await t.readVault(alice)) === vault);
  await t.writeVault(bob, JSON.stringify({ format: 'cred-ssh-manager-backup', data: 'ciphertext-B' }), []);

  const team = await t.listTeam([alice, bob]);
  const bobMember = team.find((m) => m.account.email === bob.email);

  // Alice shares an entity with Bob.
  const payload = {
    node: { id: 'e1', name: 'prod db', type: 'entity', parentId: null,
            details: { id: 'e1', name: 'prod db', isSshEnabled: false, isDb: true, dbType: 'mysql' } },
    secrets: { dbConnection: 'mysql://u:secret@h/db' },
  };
  // Which form to seal in is the SERVER's answer, exactly as ShareInbox.deliverBatch asks it:
  // a server below contract 2 drops `format`, so a bound share would arrive unopenable.
  const form = t.carriesShareFormat ? 'server' : 'legacy';
  console.log(`  ..  server contract ${t.serverContract} -> sealing in the '${form}' form`);
  const item = sealShare(payload, bobMember.shareKeyId, alice, 'PIN-9', Date.now(), { form });
  await t.appendShares(alice, bobMember, [item]);

  const inbox = await t.listShares(bob);

  // Alice's share and no other: the server may already hold one for Bob (the contract suite leaves one, #489), and it lists an inbox
  // in no promised order. The server gives the share its own id, so it is told by its ciphertext.
  const mine = inbox.find((share) => share.item.data === item.data);
  if (mine === undefined) {
    check('the share arrives in the recipient\'s inbox', false);
    return 1;
  }

  // The recipient opens it with the PIN. `true` = came off a vault server, which is what
  // ShareInbox passes and what makes the server form honourable.
  const opened = openShare(mine.item, mine.shareKeyId, 'PIN-9', EXT_VERSION, true);
  check('payload decrypts with the right PIN', opened.secrets.dbConnection === 'mysql://u:secret@h/db');

  const acceptedId = mine.item.id;
  await t.removeShare(bob, mine, 'accepted');

  // THE LIVE CONTRACT CHECK. The word this client sends and the kind the server records are two
  // implementations of one agreement, and two suites each reading their own copy of the names prove
  // nothing about it (testing.md — "a contract with TWO IMPLEMENTATIONS"). So the extension's own
  // event client reads the row back off the running server and looks for the kind the word maps to.
  //
  // The log exists only in corp mode. A server without a roster answers rows to nobody, so the check
  // SKIPS LOUDLY rather than passing quietly — a skip that says why is the convention every harness
  // here follows, and a silent pass is the failure this check exists to prevent.
  const events = new OrgEventsClient(BASE_URL, (acc) => Promise.resolve(tokens[acc.accountId]));
  const page = await events.readEvents(bob, { kind: 'share.', limit: 50 });
  if (page.noLogHere) {
    skipped('this server is older than GET /api/org/events');
  } else if (page.items.length === 0) {
    skipped('this server keeps no event log (no officer roster configured)');
    console.log('        start it with Vault__CorpRecovery__OfficerEmails set to three addresses to run this check');
  } else {
    const row = page.items.find((e) => e.shareId === acceptedId && e.kind === 'share.accepted');
    check('the server recorded the ACCEPT this client reported', row !== undefined);
  }

  console.log(fails === 0 ? '\nALL TRANSPORT CHECKS PASSED' : `\n${fails} FAILED`);
  return fails === 0 ? 0 : 1;
});
