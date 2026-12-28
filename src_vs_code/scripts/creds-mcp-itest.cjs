// Integration test: the REAL .NET `creds-mcp` binary against the REAL broker, over real stdio.
//
//   npm run compile && node scripts/creds-mcp-itest.cjs
//
// What it proves that nothing else does. The unit tests on each side assert what their own half
// answers; neither says the two can talk. Three seams meet here and only here:
//
//   1. JSON-RPC over stdio — the handshake, and the tool list an MCP client would show.
//   2. Discovery — the binary finding a live window through its announcement file and the
//      unauthenticated health probe, exactly as `creds` does.
//   3. The shape — the entries the broker builds, deserialized by a C# record written by hand
//      against a TypeScript interface written by hand. Every field either side renamed silently
//      lands here as a missing value.
//
// Stdin is held OPEN until the answers arrive. This is not politeness: closing it makes the
// server shut down mid-flight and the replies never appear, which cost an hour on 2026-08-27
// while it looked exactly like a broken handshake.
const path = require('path');
const fs = require('fs');
const { spawn } = require('child_process');
const Module = require('module');
const { ownedDir, shortSocketRoot, writeStub } = require('./lib/leftovers.cjs');
const harnessScope = require('./lib/harnessScope.cjs');
const { twoWindowsLeg } = require('./lib/mcpTwoWindowsLeg.cjs');

/** The folder a broker's sockets live in goes under the short socket root, with a short `what` (a macOS temp root is too long for a socket path). */
const brokerDir = () => ownedDir(harnessScope.scope, 'mcp', { parent: shortSocketRoot() });
/** An owned folder with no socket in it: under the temp root. */
const plainDir = (what) => ownedDir(harnessScope.scope, what);
/** The owned folder every child (the binary) gets as its `TMPDIR`, `TEMP` and `TMP`; made in `main`. */
let childTemp;

/**
 * Consent answers the fake window gives, in order, how often it was asked — and the text of every
 * modal, since the modal is the one place the caller's TAB TITLE is shown (issue #136).
 */
const consent = { answers: ['Allow'], asked: 0, messages: [] };
global.__CREDS_MCP_CONSENT__ = consent;
/**
 * Every line the broker wrote to its output channel — the audit surface.
 *
 * <p>Recorded rather than dropped since the consent modal started naming its caller: the one
 * claim about that label nothing else can make is that the name the MCP client sent in its
 * `initialize` reaches the window's audit line through the real binary, and the line is where it
 * can be read back.</p>
 */
const audit = [];
global.__CREDS_MCP_AUDIT__ = audit;

// ---- vscode stub -----------------------------------------------------------
// The modal is real here: an MCP use call raises one, and whether it does — and how often — is
// half of what the level-2 checks below are about.
// Written into an owned folder inside `main` (never at load), and removed by the scope on every way out.
const STUB_SOURCE = `module.exports = {
     window: {
       showWarningMessage: (message) => {
         const c = global.__CREDS_MCP_CONSENT__;
         c.asked += 1;
         c.messages.push(String(message));
         // Held open until the leg answers it, when a leg asks for that — see goneMidConsentLeg.
         return c.held ? new Promise((resolve) => c.held.push(resolve)) : Promise.resolve(c.answers.shift());
       },
       showInformationMessage: () => Promise.resolve(undefined),
       showErrorMessage: () => Promise.resolve(undefined),
       createOutputChannel: () => ({ appendLine(line){ global.__CREDS_MCP_AUDIT__.push(line); }, dispose(){} }),
     },
     workspace: { getConfiguration: () => ({ get: (_k, d) => d }) },
     Uri: { file: (p) => ({ fsPath: p }) },
   };`;
const orig = Module._resolveFilename;

const OUT = path.join(__dirname, '..', 'out');
// Loaded in `loadOut`, called from `main` after the stub is written and `vscode` resolves to it.
let CredsAgentServer;
let UseActionRegistry;
let rotateAction;
let StorageManager;
let folderHooks;
let mcpCreateHooks;
let mcpUseHooks;
let moveEntryToTrash;
let consentStampsFor;
let stampKey;
let ladderKey;
let normalizeMcpAccess;
let folderFieldsFor;
let ENTITY_KINDS;
let SERVICE_NAME;

function loadOut(stub) {
  Module._resolveFilename = (req, ...a) => (req === 'vscode' ? stub : orig.call(Module, req, ...a));
  ({ CredsAgentServer } = require(path.join(OUT, 'credsAgentServer.js')));
  ({ UseActionRegistry } = require(path.join(OUT, 'useActions.js')));
  ({ rotateAction } = require(path.join(OUT, 'rotateAction.js')));
// The folder level runs against the REAL hooks over a REAL StorageManager, not a stub. A stub
// would prove the wire and nothing else, and the one check here with teeth — that `mcp` in a
// request body cannot reach the tree — lives inside `readEdit`, which a stub never calls.
  ({ StorageManager } = require(path.join(OUT, 'storageManager.js')));
  ({ folderHooks } = require(path.join(OUT, 'mcpFolderHooks.js')));
// The REAL lookup for the quiet leg (#95): the policy resolved through a tree and a stamp store,
// not a stub answering `preConsented: true`. A stub would prove the door forwards a flag.
  ({ mcpCreateHooks, mcpUseHooks, moveEntryToTrash } = require(path.join(OUT, 'mcpHooks.js')));
  ({ consentStampsFor, stampKey } = require(path.join(OUT, 'mcpConsentPolicy.js')));
  ({ ladderKey, normalizeMcpAccess } = require(path.join(OUT, 'mcpAccess.js')));
  // The kinds leg's expectations, read off the window's own table rather than retyped here.
  ({ folderFieldsFor } = require(path.join(OUT, 'agentKindFields.js')));
  ({ ENTITY_KINDS } = require(path.join(OUT, 'types.js')));
  ({ SERVICE_NAME } = require(path.join(OUT, 'brokerProtocol.js')));
}

/** An in-memory Memento and SecretStorage — the two things a StorageManager needs. */
/** One POST at the broker, bypassing the binary — what a local process can do unaided. */
function postJson(port, route, body) {
  return new Promise((resolve) => {
    const payload = JSON.stringify(body);
    const req = require('http').request(
      { host: '127.0.0.1', port, path: route, method: 'POST',
        headers: { 'Content-Type': 'application/json', 'Content-Length': Buffer.byteLength(payload) } },
      (res) => {
        let text = '';
        res.on('data', (d) => {
          text += d;
        });
        res.on('end', () => resolve({ status: res.statusCode, body: text }));
      },
    );
    req.on('error', (e) => resolve({ status: 0, body: String(e) }));
    req.end(payload);
  });
}

function memento() {
  const map = new Map();
  return {
    get: (key, fallback) => (map.has(key) ? map.get(key) : fallback),
    update: (key, value) => {
      map.set(key, value !== null && typeof value === 'object' ? JSON.parse(JSON.stringify(value)) : value);
      return Promise.resolve();
    },
  };
}

function secretStore() {
  const map = new Map();
  return {
    get: (k) => Promise.resolve(map.get(k)),
    store: (k, v) => {
      map.set(k, v);
      return Promise.resolve();
    },
    delete: (k) => {
      map.delete(k);
      return Promise.resolve();
    },
    onDidChange: () => ({ dispose() {} }),
  };
}



let fails = 0;
/**
 * How many checks have RUN.
 *
 * <p>Counted because "the suite is green" and "the suite ran" are different claims: a leg that
 * returns early, or one whose registration is lost in a merge, leaves every remaining check
 * unexecuted and the run still reports success. A level that knows how many checks it owns can
 * assert it contributed them.</p>
 */
let checksRun = 0;
const check = (what, ok, extra) => {
  console.log(`${ok ? '  ok' : 'FAIL'}  ${what}${ok || extra === undefined ? '' : `  (${extra})`}`);
  checksRun += 1;
  if (!ok) fails += 1;
};

/**
 * The binary and its freshness check, shared with `emit-mcp-tools.mjs`.
 *
 * <p>`npm run itest:mcp` compiles the TypeScript and NOT the .NET server, so an executable built
 * last week passes every check in this file while proving nothing about today's code. Logging its
 * age is not enough — a number nobody reads is not a check — so the check compares it against the
 * newest source under `src_mcp/src` and FAILS when the binary is older. It moved to
 * `mcpBinary.cjs` when the contract emitter turned out to need the same guard and to have had the
 * same path written out a second time; see that file for what the asymmetry cost.</p>
 */
const { EXE, binaryIsFresherThanItsSource } = require('./mcpBinary.cjs');

const SECRET = 'hunter2-SUPER-SECRET-VALUE';

/** What a window answers in the place of a dependency, and of a `creds://` reference, that the agent may not view (`agentNaming.ts`): the words cross the binary as they are. */
const { HIDDEN_DEPENDENCY, HIDDEN_REFERENCE } = require(path.join(__dirname, '..', 'out', 'agentNaming.js'));

/** What a window would answer for a vault with two entries opened to agents: `e-1`, and `e-2` whose folder is not open to the agent (H1 of the plan of the list fields). */
const ENTRIES = [
  {
    id: 'e-1',
    name: 'orders-db',
    kind: 'db',
    folder: 'Databases',
    host: 'db-01.example.internal',
    port: 3306,
    user: 'app',
    dbType: 'mysql',
    connectionString: 'mysql://app@db-01.example.internal:3306/orders',
    hasPassword: true,
    hasPrivateKey: false,
    hasNotes: true,
    hasTotp: false,
    dependsOn: ['office vpn'],
    can: { use: true, edit: false, create: false, delete: false },
  },
  {
    id: 'e-2',
    name: 'ops',
    kind: 'terminal',
    folder: '',
    hasPassword: false,
    hasPrivateKey: false,
    hasNotes: false,
    hasTotp: false,
    command: `run ${HIDDEN_REFERENCE} now`,
    dependsOn: ['office vpn', HIDDEN_DEPENDENCY],
    can: { use: true, edit: false, create: false, delete: false },
  },
];

/** The session the T14 call claims, and — where a fixture home can be substituted — its tab's title. */
const ITEST_SESSION = '98bf9f23-81ff-4bba-beaf-1fd8269ddc97';
const ITEST_TAB_TITLE = 'creds itest tab';
const ITEST_CLAUDE_PID = '424242';

/**
 * A home folder laid out the way Claude Code lays out ~/.claude: a registry entry naming the
 * session and its folder, and that session's transcript under the folder Claude Code derives from
 * the cwd (every character outside [a-zA-Z0-9] becomes '-'), whose last line is a custom title.
 * The conversation line before it carries a decoy title the reader must never take.
 */
function claudeHomeWithTitle(root, session, title) {
  const home = path.join(root, 'title-home');
  const cwd = path.join(home, 'work', 'itest-repo');
  const sessions = path.join(home, '.claude', 'sessions');
  const project = path.join(home, '.claude', 'projects', cwd.replace(/[^a-zA-Z0-9]/g, '-'));
  fs.mkdirSync(sessions, { recursive: true });
  fs.mkdirSync(project, { recursive: true });
  fs.writeFileSync(path.join(sessions, `${ITEST_CLAUDE_PID}.json`), JSON.stringify({ pid: Number(ITEST_CLAUDE_PID), sessionId: session, cwd }));
  const decoy = { type: 'user', message: { role: 'user', content: '{"type":"custom-title","customTitle":"DECOY"}' } };
  const titled = { type: 'custom-title', customTitle: title, sessionId: session };
  fs.writeFileSync(path.join(project, `${session}.jsonl`), `${JSON.stringify(decoy)}\n${JSON.stringify(titled)}\n`);
  return home;
}

/**
 * Drive the server the way an MCP client does: write requests, hold stdin open, collect replies.
 *
 * <p>Replies are matched by id rather than by order, because a server is free to answer out of
 * order and a test that assumed otherwise would fail for the wrong reason one day.</p>
 */
function speak(env, requests, settleMs = 3000) {
  return new Promise((resolve) => {
    const child = spawn(EXE, [], { env: harnessScope.tempEnv(childTemp, { ...process.env, CREDS_RELAYED_FROM_WSL: '1', ...env }) });
    let out = '';
    let err = '';
    child.stdout.on('data', (d) => {
      out += d;
    });
    child.stderr.on('data', (d) => {
      err += d;
    });
    let i = 0;
    const next = () => {
      if (i < requests.length) {
        child.stdin.write(`${JSON.stringify(requests[i])}\n`);
        i += 1;
        setTimeout(next, 150);
        return;
      }
      setTimeout(() => {
        child.stdin.end();
        child.kill();
        const byId = new Map();
        for (const line of out.split('\n')) {
          if (!line.includes('"jsonrpc"')) continue;
          try {
            const message = JSON.parse(line);
            if (message.id !== undefined) byId.set(message.id, message);
          } catch {
            /* a partial line while the process was killed is not a failure */
          }
        }
        resolve({ byId, out, err });
      }, settleMs);
    };
    next();
  });
}

const HANDSHAKE = [
  {
    jsonrpc: '2.0',
    id: 1,
    method: 'initialize',
    params: {
      protocolVersion: '2024-11-05',
      capabilities: {},
      // What the binary names the caller by: the modal's `creds-itest 9.9` is THIS, read off the
      // handshake through McpServer.ClientInfo — the check below proves the route end to end.
      clientInfo: { name: 'creds-itest', version: '9.9' },
    },
  },
  { jsonrpc: '2.0', method: 'notifications/initialized' },
];

/** How many checks {@link goneMidConsentLeg} owns before its own contribution assertion. */
const EXPECTED_GONE_CHECKS = 4;

const sleep = (ms) => new Promise((resolve) => setTimeout(resolve, ms));

/** Poll until `ready`, or give up after `ms` — answering whether it became true. */
function eventually(ready, ms) {
  const deadline = Date.now() + ms;
  const poll = () => (ready() || Date.now() >= deadline ? Promise.resolve(ready()) : sleep(25).then(poll));
  return poll();
}

/**
 * Level 8 — the client is gone while the consent modal is open (`PLAN_wsl_bridge_outlives_its_client.md`
 * §2.3, §5.7, story E4.S1), through the REAL binary.
 *
 * <p>The unit tests hang up a Node HTTP client. This hangs up the one that matters: the binary, killed
 * mid-call the way a client's process dies, whose broker connection then closes under the window. The
 * modal is held open, answered Allow only after the death, and nothing may run.</p>
 *
 * <p>What it does NOT cover, said so the gap is not read as closed: a client that only closes the
 * binary's STDIN. Until Epic E2 the binary does not cancel its in-flight broker call on EOF (defect A),
 * so its connection stays open and the window cannot know. E2.S3 is the story that closes that.</p>
 *
 * <p>Its own window, for the reason `quietLeg` gives: the prompt budget the levels above have spent.</p>
 */
async function goneMidConsentLeg() {
  const before = checksRun;
  const storageDir = brokerDir();
  const ran = [];
  const server = goneLegWindow(storageDir, ran);
  const auditFrom = audit.length;
  consent.held = [];
  let child;
  try {
    await server.share('a-1', 'e-1', 'orders-db', 'db');
    child = await binaryAskingToQuery(path.join(storageDir, 'endpoints'));
    check('the modal is open while the binary waits on it', await eventually(() => consent.held.length === 1, 15_000), `held ${consent.held.length}`);

    const exited = new Promise((resolve) => child.once('exit', resolve));
    child.kill('SIGKILL');
    await exited;
    await sleep(500);
    consent.held.shift()?.('Allow');
    await sleep(500);

    const lines = audit.slice(auditFrom);
    check('a late Allow ran nothing for the client that died', ran.length === 0, JSON.stringify(ran));
    check('the window recorded the call as abandoned', lines.some((line) => line.includes('ABANDONED')), lines.join(' | ').slice(0, 600));
    check('and allowed nothing', !lines.some((line) => line.includes('ALLOWED')), lines.join(' | ').slice(0, 600));
  } finally {
    consent.held = undefined;
    child?.kill();
    server.dispose();
  }
  check(
    'the gone-client level contributed every check it owns',
    checksRun - before === EXPECTED_GONE_CHECKS,
    `ran ${checksRun - before} of ${EXPECTED_GONE_CHECKS}`,
  );
}

/** The gone-client level's own window: one entry, a query action that records whether it ran. */
function goneLegWindow(storageDir, ran) {
  const actions = new UseActionRegistry();
  actions.register({
    kind: 'db',
    action: 'query',
    mutatesSecrets: false,
    verb: 'run a query on',
    validate: () => ({ ok: true }),
    summarize: (body) => String(body.query ?? ''),
    describeOutcome: () => 'done',
    run: (_ctx, body) => {
      ran.push(String(body.query ?? ''));
      return Promise.resolve({ status: 200, body: { exitCode: 0, rows: 1 } });
    },
  });
  return new CredsAgentServer(actions, () => {}, {
    storageDir,
    listMcpEntries: () => Promise.resolve(ENTRIES),
    resolveMcpUse: (id) =>
      id === 'e-1' ? { kind: 'usable', target: { accountId: 'a-1', entityId: 'e-1', entityName: 'orders-db', kind: 'db' } } : undefined,
  });
}

/** The real binary, handshaken, with one `creds_query` sent and its stdin held open — mid-call. */
async function binaryAskingToQuery(endpointDir) {
  const child = spawn(EXE, [], { env: harnessScope.tempEnv(childTemp, { ...process.env, CREDS_RELAYED_FROM_WSL: '1', CREDS_ENDPOINT_DIR: endpointDir }) });
  child.stdout.resume();
  child.stderr.resume();
  // One message every 150 ms, in order — a chain rather than an await in a loop.
  await [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 95, method: 'tools/call', params: { name: 'creds_query', arguments: { entry: 'e-1', query: 'select gone' } } },
  ].reduce(
    (sent, message) =>
      sent.then(() => {
        child.stdin.write(`${JSON.stringify(message)}\n`);
        return sleep(150);
      }),
    Promise.resolve(),
  );
  return child;
}

/** How many checks {@link quietLeg} owns BEFORE its own contribution assertion, which does not count itself. */
const EXPECTED_QUIET_CHECKS = 10;

/**
 * Level 6 — the quiet path (#95), through the REAL binary.
 *
 * <p>Everything else that covers the consent cadence stops at the extension's own loopback surface.
 * This asks the same question of the binary: an entry a person set to never-ask is used with no
 * dialog, one answered inside the last twelve hours is too, deleting either still asks, and a local
 * process with no token at all reaches the first of them.</p>
 *
 * <p>The lookup is the REAL `mcpUseHooks` over a REAL `StorageManager` and a REAL stamp store, not
 * a stub answering `preConsented: true`. A stub would prove the door forwards a flag, which is
 * already a unit test; what had never been shown is that the POLICY, resolved through a tree,
 * survives the trip through the binary.</p>
 *
 * <p>Its OWN window and its own function, and both for the same reason as level 5: an
 * unauthenticated caller may make a window prompt five times a minute, the levels above have spent
 * that budget, and the delete check needs a prompt of its own. The `finally` is not tidiness — a
 * throw with a listener still open leaves Node alive forever, which is what the outer catch already
 * records having cost four minutes of watching nothing.</p>
 */
async function quietLeg() {
  const before = checksRun;
  const fresh = binaryIsFresherThanItsSource();
  check('the binary under test is newer than the C# it embodies', fresh.fresh, fresh.why);

  const storage = new StorageManager(memento(), secretStore());
  await storage.upsertAccount({ accountId: 'a-1', email: 'me@corp.com', provider: 'google' });
  // Never ask: the whole ladder open, and the cadence set on the FOLDER, so the entry inherits it
  // exactly as one would in a vault.
  await storage.addNode('a-1', {
    id: 'f-never', name: 'Unattended', type: 'folder', parentId: null,
    mcp: { view: true, use: true, edit: true, delete: 'any', ask: 'never' },
  });
  await storage.addNode('a-1', {
    id: 'e-never', name: 'batch-db', type: 'entity', parentId: 'f-never',
    details: { id: 'e-never', name: 'batch-db', kind: 'db', isSshEnabled: false, dbType: 'mysql' },
  });
  // Ask once every twelve hours, with an answer already on record — the other way to be quiet.
  await storage.addNode('a-1', {
    id: 'f-12h', name: 'Daily', type: 'folder', parentId: null,
    mcp: { view: true, use: true, delete: 'any', ask: 'every12h' },
  });
  await storage.addNode('a-1', {
    id: 'e-12h', name: 'report-db', type: 'entity', parentId: 'f-12h',
    details: { id: 'e-12h', name: 'report-db', kind: 'db', isSshEnabled: false, dbType: 'mysql' },
  });
  // And one more under the never-ask folder, for the no-token check further down.
  await storage.addNode('a-1', {
    id: 'e-open', name: 'open-db', type: 'entity', parentId: 'f-never',
    details: { id: 'e-open', name: 'open-db', kind: 'db', isSshEnabled: false, dbType: 'mysql' },
  });

  // The clock is an argument, so the twelve-hour boundary is a value rather than a wait. Nothing
  // compares it to the real one: this leg lives entirely inside its own timeline.
  const AT = 1_700_000_000_000;
  let clock = AT;
  const stampState = memento();
  await consentStampsFor(stampState).remember(
    stampKey('a-1', 'e-12h'),
    ladderKey(normalizeMcpAccess({ view: true, use: true, delete: 'any' })),
    AT,
  );

  const actions = new UseActionRegistry();
  actions.register({
    kind: 'db', action: 'query', verb: 'run a query on',
    validate: () => ({ ok: true }),
    summarize: (body) => String(body.query ?? ''),
    describeOutcome: () => 'done',
    run: (_ctx, body) => Promise.resolve({ status: 200, body: { exitCode: 0, rows: 1, stdout: String(body.query ?? '') } }),
  });
  const storageDir = brokerDir();
  const hooks = mcpUseHooks(storage, stampState, () => clock);
  const quietServer = new CredsAgentServer(actions, () => {}, {
    storageDir,
    listMcpEntries: () => Promise.resolve([]),
    resolveMcpUse: hooks.resolveMcpUse,
    rememberMcpConsent: hooks.rememberMcpConsent,
    // The REAL move, over the REAL storage — so the delete check reads the tree afterwards rather
    // than a spy array agreeing with itself, which is what level 5 does one screen up.
    moveToTrash: (accountId, entityId) => moveEntryToTrash(storage, accountId, entityId),
  });
  try {
    await quietServer.ensureStarted();
    const env = { CREDS_ENDPOINT_DIR: path.join(storageDir, 'endpoints') };

    // Primed for the prompts the LATER checks raise — the past-twelve-hours call and the delete.
    // The six calls below raise none, which is what they are here to show.
    consent.answers = ['Allow', 'Allow', 'Allow'];
    consent.asked = 0;
    const queries = ['select 1', 'select 2', 'select 3', 'select 4', 'select 5', 'select 6'];
    const answers = [];
    for (const [i, query] of queries.entries()) {
      const said = await speak(env, [
        ...HANDSHAKE,
        { jsonrpc: '2.0', id: 60 + i, method: 'tools/call', params: { name: 'creds_query', arguments: { entry: 'e-never', query } } },
      ]);
      answers.push(said.byId.get(60 + i)?.result?.content?.[0]?.text ?? '');
    }
    check(
      'six quiet calls on a never-ask entry all succeed, end to end through the binary',
      answers.every((text, i) => text.includes('"rows":1') && text.includes(queries[i])),
      answers.map((t) => t.slice(0, 60)).join(' | '),
    );
    check('and the human was asked ZERO times', consent.asked === 0, `asked ${consent.asked}`);

    const within = await speak(env, [
      ...HANDSHAKE,
      { jsonrpc: '2.0', id: 70, method: 'tools/call', params: { name: 'creds_query', arguments: { entry: 'e-12h', query: 'select 7' } } },
    ]);
    check(
      'an entry answered inside its twelve hours is quiet too',
      (within.byId.get(70)?.result?.content?.[0]?.text ?? '').includes('"rows":1'),
      (within.byId.get(70)?.result?.content?.[0]?.text ?? '').slice(0, 200),
    );
    check('and still nobody was asked', consent.asked === 0, `asked ${consent.asked}`);

    // Twelve hours and a millisecond later the same entry asks again — the boundary, not a wait.
    clock = AT + 12 * 60 * 60_000 + 1;
    const askedBeforeWindow = consent.asked;
    const past = await speak(env, [
      ...HANDSHAKE,
      { jsonrpc: '2.0', id: 71, method: 'tools/call', params: { name: 'creds_query', arguments: { entry: 'e-12h', query: 'select 8' } } },
    ]);
    check(
      'past twelve hours the same entry asks again, and runs once allowed',
      consent.asked === askedBeforeWindow + 1
        && (past.byId.get(71)?.result?.content?.[0]?.text ?? '').includes('"rows":1'),
      `asked ${consent.asked - askedBeforeWindow}: ${(past.byId.get(71)?.result?.content?.[0]?.text ?? '').slice(0, 120)}`,
    );
    clock = AT;

    // Deleting a NEVER-ASK entry still asks. The policy says never; `handleMcpDelete` passes
    // `prompts: true` whatever it says and `mayBeQuiet` refuses a delete verb — owner decision D2,
    // through the binary rather than by a fixture agreeing with itself. The count is taken around
    // this call alone, so a prompt elsewhere cannot stand in for it.
    const askedBeforeDelete = consent.asked;
    const deleted = await speak(env, [
      ...HANDSHAKE,
      { jsonrpc: '2.0', id: 72, method: 'tools/call', params: { name: 'creds_delete', arguments: { entry: 'e-never' } } },
    ]);
    check(
      'deleting a never-ask entry still asks — exactly once, for this call',
      consent.asked === askedBeforeDelete + 1,
      `asked ${consent.asked - askedBeforeDelete} for the delete`,
    );
    check(
      'and it really moved, in the TREE — not in a spy',
      storage.getNode('a-1', 'e-never')?.parentId !== 'f-never',
      `${(deleted.byId.get(72)?.result?.content?.[0]?.text ?? '').slice(0, 160)} · parent now ${storage.getNode('a-1', 'e-never')?.parentId}`,
    );

    // The boundary the parent plan asked to SEE rather than assume. Deliberately NOT through the
    // binary: the scenario is a local process that is not an MCP client at all — no handshake, no
    // token, no approval, no session — reaching the loopback port directly. The binary's own
    // unattended path is what the six calls above already exercise.
    const askedBeforeUnattended = consent.asked;
    const unattended = await postJson(quietServer.port, '/v1/mcp/use/query', { entry: 'e-open', query: 'select 9' });
    check(
      'a bare local process — no token, no approval, no session, not even an MCP client — reaches a never-ask entry',
      unattended.status === 200 && unattended.body.includes('"rows":1'),
      `${unattended.status}: ${unattended.body.slice(0, 200)}`,
    );
    check(
      'and nobody was asked about it — the boundary this feature buys, recorded rather than assumed',
      consent.asked === askedBeforeUnattended,
      `asked ${consent.asked - askedBeforeUnattended}`,
    );
  } finally {
    // Before any assertion can throw past it. A listener left open keeps Node alive, and a crashed
    // check then looks exactly like a hung test.
    quietServer.dispose();
  }

  check(
    'the quiet leg contributed every check it owns',
    checksRun - before === EXPECTED_QUIET_CHECKS,
    `ran ${checksRun - before} of ${EXPECTED_QUIET_CHECKS}`,
  );
}

/** How many checks {@link kindsLeg} owns BEFORE its own contribution assertion. */
const EXPECTED_KINDS_CHECKS = 14;

/** The text of one tool reply, by request id. */
const replyText = (said, id) => said.byId.get(id)?.result?.content?.[0]?.text ?? '';

/** JSON, or `undefined` — a check reports the text when it is not. */
function parsed(text) {
  try {
    return JSON.parse(text);
  } catch {
    return undefined;
  }
}

/**
 * Level 7 — an agent learns what a folder holds, and creates exactly that kind
 * (`research/PLAN_agent_creates_what_the_folder_holds.md`).
 *
 * <p>The case that produced it: an agent asked to store a PowerShell quota check in a Terminal
 * folder had a tool taking `host` and nothing a terminal entry is made of, so it stored the API
 * endpoint as a host. Every half of the fix has a unit test; what only this can show is that the
 * catalogue routes are reachable through the binary, that `holds` and `fields` survive the C#
 * records the relay re-serialises them through, and that `fields` arrives at the window as the
 * OBJECT it is — through the REAL create hooks over a REAL StorageManager, so the entry is read
 * back from the tree rather than from a spy.</p>
 *
 * <p>Its own window for the reason level 5 has one: the prompt budget of the first is spent.</p>
 */
async function kindsLeg() {
  const before = checksRun;
  const storage = new StorageManager(memento(), secretStore());
  await storage.upsertAccount({ accountId: 'a-1', email: 'me@corp.com', provider: 'google' });
  await storage.addNode('a-1', {
    id: 'f-cmd', name: 'Commands', type: 'folder', parentId: null, folderType: 'terminal',
    mcp: { view: true, create: true },
  });
  const storageDir = brokerDir();
  const kindsServer = new CredsAgentServer(new UseActionRegistry(), () => {}, {
    storageDir,
    mcpCreate: mcpCreateHooks(storage, () => {}),
  });
  kindsServer.setFolderHooks(folderHooks(storage, () => {}));
  try {
    await kindsServer.ensureStarted();
    const env = { CREDS_ENDPOINT_DIR: path.join(storageDir, 'endpoints') };
    await catalogueChecks(env);
    await createChecks(env, storage);
  } finally {
    kindsServer.dispose();
  }

  check(
    'the kinds leg contributed every check it owns',
    checksRun - before === EXPECTED_KINDS_CHECKS,
    `ran ${checksRun - before} of ${EXPECTED_KINDS_CHECKS}`,
  );
}

/** The two catalogue tools and the folder answer, read through the binary. Seven checks. */
async function catalogueChecks(env) {
  const said = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 80, method: 'tools/list', params: {} },
    { jsonrpc: '2.0', id: 81, method: 'tools/call', params: { name: 'creds_kinds', arguments: {} } },
    { jsonrpc: '2.0', id: 82, method: 'tools/call', params: { name: 'creds_kind_help', arguments: { kind: 'terminal' } } },
    { jsonrpc: '2.0', id: 83, method: 'tools/call', params: { name: 'creds_folders', arguments: {} } },
  ]);
  const tools = said.byId.get(80)?.result?.tools ?? [];
  const names = tools.map((t) => t.name);
  check('creds_kinds and creds_kind_help are offered', names.includes('creds_kinds') && names.includes('creds_kind_help'), JSON.stringify(names));
  const fieldsParam = tools.find((t) => t.name === 'creds_create')?.inputSchema?.properties?.fields;
  check('creds_create takes `fields` as an OBJECT', JSON.stringify(fieldsParam?.type ?? '').includes('object'), JSON.stringify(fieldsParam));

  const kinds = parsed(replyText(said, 81))?.kinds ?? [];
  check('creds_kinds lists every kind the vault holds', kinds.map((k) => k.kind).join(',') === ENTITY_KINDS.join(','), replyText(said, 81).slice(0, 240));
  check('and says payment cannot be created by an agent (D-A)', kinds.find((k) => k.kind === 'payment')?.creatable === false, JSON.stringify(kinds.find((k) => k.kind === 'payment')));

  const help = parsed(replyText(said, 82)) ?? {};
  const helpNames = new Set((help.fields ?? []).map((f) => f.name));
  check(
    'creds_kind_help says what a terminal entry takes — a required command, and no host',
    helpNames.has('command') && help.fields.find((f) => f.name === 'command')?.required === true && !helpNames.has('host'),
    replyText(said, 82).slice(0, 240),
  );

  const folder = (parsed(replyText(said, 83)) ?? []).find?.((f) => f.id === 'f-cmd') ?? {};
  check('creds_folders says the folder holds terminal entries', folder.holds === 'terminal', replyText(said, 83).slice(0, 240));
  check(
    'and names the fields an entry there may carry — the window\'s, through the relay\'s records',
    JSON.stringify(folder.fields) === JSON.stringify(folderFieldsFor('terminal')),
    JSON.stringify(folder.fields),
  );
}

/** The owner's case refused, then made right, read back from the tree. Seven checks. */
async function createChecks(env, storage) {
  const entities = () => storage.getNodes('a-1').filter((n) => n.type === 'entity');
  consent.answers = ['Allow'];
  consent.asked = 0;
  const refused = await speak(env, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0', id: 84, method: 'tools/call',
      params: { name: 'creds_create', arguments: { name: 'qwen token plan: quota left', kind: 'terminal', host: 'token-plan.ap-southeast-1.maas.aliyuncs.com' } },
    },
  ]);
  check('a host on a terminal entry is refused with the fields a terminal takes', replyText(refused, 84).includes('is not a field of a terminal entry'), replyText(refused, 84).slice(0, 240));
  check('and nothing was created, and nobody was asked', entities().length === 0 && consent.asked === 0, `${entities().length} entities, asked ${consent.asked}`);

  consent.messages.length = 0;
  const fields = {
    command: 'pwsh',
    args: [{ value: '-File' }, { value: 'check-quota.ps1', note: 'the vendor\'s quota script' }],
    commandNote: 'How much of the token plan is left.',
    terminalOs: 'windows',
  };
  const made = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 85, method: 'tools/call', params: { name: 'creds_create', arguments: { name: 'qwen token plan: quota left', kind: 'terminal', fields } } },
  ]);
  check('the same entry sent with its own fields is created', replyText(made, 85).includes('"created":true'), replyText(made, 85).slice(0, 240));
  const details = entities()[0]?.details ?? {};
  check('the tree holds the command and every argument row', details.command === 'pwsh' && details.commandArgs?.length === 2, JSON.stringify(details));
  check('and no host', details.host === undefined, JSON.stringify(details.host));
  check('the person was asked once', consent.asked === 1, String(consent.asked));
  check(
    'and the prompt showed the whole line that will run',
    consent.messages.some((m) => m.includes('pwsh -File check-quota.ps1')),
    JSON.stringify(consent.messages).slice(0, 240),
  );
}

/**
 * Level 8 — a window older than the catalogue: the relay says so, and sends it no `fields`.
 *
 * <p>An old window ignores `fields` and would store a terminal entry with no command, and the
 * agent would be told "created". So the relay reads the catalogue route before a create that
 * carries `fields`, and a window that answers health but not that route is told apart from a
 * closed one — the handshake `NoAnswer` already has. The window here is a stand-in that knows
 * only health, because an old build is exactly a window that knows fewer routes; it records every
 * POST, so "nothing was sent" is observed rather than assumed.</p>
 */
async function oldWindowLeg() {
  const posts = [];
  const fake = require('node:http').createServer((req, res) => {
    if (req.method === 'POST') posts.push(req.url);
    const healthy = req.method === 'GET' && req.url === '/v1/health';
    res.writeHead(healthy ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(healthy ? JSON.stringify({ ok: true, service: SERVICE_NAME }) : '{"error":{"code":"not_found","message":"no such route"}}');
  });
  await new Promise((resolve) => fake.listen(0, '127.0.0.1', resolve));
  const dir = plainDir('old'); // an endpoint folder: no listener, so the temp root
  fs.writeFileSync(
    path.join(dir, 'window-old.json'),
    JSON.stringify({ pid: process.pid, port: fake.address().port, socket: null, startedAt: new Date().toISOString() }),
  );
  try {
    const said = await speak({ CREDS_ENDPOINT_DIR: dir }, [
      ...HANDSHAKE,
      { jsonrpc: '2.0', id: 90, method: 'tools/call', params: { name: 'creds_kinds', arguments: {} } },
      { jsonrpc: '2.0', id: 91, method: 'tools/call', params: { name: 'creds_create', arguments: { name: 'quota', kind: 'terminal', fields: { command: 'pwsh' } } } },
    ]);
    check('an old window asked for the kinds says to update the extension, not that no window answered', replyText(said, 90).includes('update the CredsForDevs'), replyText(said, 90).slice(0, 240));
    check('a create with fields says the same', replyText(said, 91).includes('update the CredsForDevs'), replyText(said, 91).slice(0, 240));
    check('and the old window was sent nothing to create', posts.length === 0, JSON.stringify(posts));
  } finally {
    fake.close();
  }
}

/** How many checks {@link sessionTerminalLeg} owns before its own contribution assertion. */
const EXPECTED_SESSION_CHECKS = 12;
/** The same for {@link windowOrderLeg}. */
const EXPECTED_WINDOW_CHECKS = 5;

/**
 * A fresh window for a session-terminal level: its own broker and storage folder, and a stub `terminal` action that records every body it
 * runs with. With `canEnd` it also has a stub `endSession`; without it, it is a window older than `creds_end_session`.
 */
function sessionWindow({ canEnd = true } = {}) {
  const { parseSessionRequest } = require(path.join(OUT, 'sshSessionCommand.js'));
  const storageDir = brokerDir();
  const seen = [];
  const state = { echo: true };
  const actions = new UseActionRegistry();
  actions.register({
    kind: 'ssh',
    action: 'terminal',
    mutatesSecrets: false,
    verb: 'open an interactive terminal to',
    validate: (body) => {
      const checked = parseSessionRequest(body.session, body.sessionMode);
      return checked.ok ? { ok: true } : { ok: false, message: checked.error };
    },
    summarize: (body) => (body.session === undefined ? 'open an interactive SSH terminal in VS Code' : `open an interactive SSH terminal in VS Code and attach the tmux session "${body.session}"`),
    describeOutcome: () => 'opened',
    run: (_ctx, body) => {
      seen.push(body);
      const echoed = state.echo && body.session !== undefined ? { session: body.session, sessionMode: body.sessionMode ?? 'create-or-attach', reused: false, terminal: `vm-1 [${body.session}]`, window: { pid: process.pid, remote: '' } } : {};
      return Promise.resolve({ status: 200, body: { opened: true, ...echoed } });
    },
  });
  if (canEnd) {
    actions.register(endStub(seen));
  }
  const server = new CredsAgentServer(actions, () => {}, {
    storageDir,
    listMcpEntries: () => Promise.resolve(ENTRIES),
    resolveMcpUse: (id) => (id === 'e-1' ? { kind: 'usable', target: { accountId: 'a-1', entityId: 'e-1', entityName: 'vm-1', kind: 'ssh' } } : undefined),
  });
  const env = { CREDS_ENDPOINT_DIR: path.join(storageDir, 'endpoints') };
  const call = (id, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'creds_open_terminal', arguments: args } });
  const end = (id, session) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'creds_end_session', arguments: { entry: 'e-1', session } } });
  return { storageDir, seen, state, server, env, call, end };
}

/** The window's `endSession`, stood in: the real consent text and the real name check of the compiled extension, no ssh. */
function endStub(seen) {
  const { endSessionNameOf, endSessionSummary } = require(path.join(OUT, 'sshEndSession.js'));
  return {
    kind: 'ssh',
    action: 'endSession',
    mutatesSecrets: false,
    verb: 'end a tmux session on',
    validate: (body) => (endSessionNameOf(body).ok ? { ok: true } : { ok: false, message: endSessionNameOf(body).error }),
    summarize: (body) => endSessionSummary(body.session),
    describeOutcome: () => 'ended',
    run: (_ctx, body) => {
      seen.push(body);
      return Promise.resolve({ status: 200, body: { session: body.session, outcome: 'ended', exitCode: 0 } });
    },
  };
}

/** `creds_end_session` through the real binary and broker: the wire, a consent not given, and a window that has no such action. */
async function endSessionChecks({ seen, server, env, end }) {
  consent.answers = ['Allow'];
  const firstModal = consent.messages.length;
  const said = await speak(env, [...HANDSHAKE, end(106, 'work')]);
  check(
    'creds_end_session posts the entry, the session and the caller, the dialog names the session, and the outcome reaches the agent whole',
    JSON.stringify(Object.keys(seen.at(-1) ?? {}).sort((a, b) => a.localeCompare(b))) === JSON.stringify(['caller', 'entry', 'session'])
      && consent.messages.slice(firstModal).some((m) => m.includes('end the tmux session "work"'))
      && replyText(said, 106) === '{"session":"work","outcome":"ended","exitCode":0}',
    `${JSON.stringify(seen.at(-1) ?? null).slice(0, 160)} -> ${replyText(said, 106).slice(0, 200)}`,
  );
  const ran = seen.length;
  const askedBeforeBoth = consent.asked;
  const both = await speak(env, [...HANDSHAKE, { jsonrpc: '2.0', id: 109, method: 'tools/call', params: { name: 'creds_end_session', arguments: { entry: 'e-1', session: 'work', start: { program: 'claude' } } } }]);
  check('an end call that also asks for a start is refused by the binary: nothing ran and the person is not asked', replyText(both, 109).includes('starts none') && seen.length === ran && consent.asked === askedBeforeBoth, replyText(both, 109).slice(0, 240));
  consent.answers = [];
  const no = await speak(env, [...HANDSHAKE, end(107, 'work')]);
  check('a dialog the person did not allow is the outcome "declined", and nothing ran', replyText(no, 107).includes('"outcome":"declined"') && seen.length === ran, replyText(no, 107).slice(0, 240));
  server.dispose();
  const older = sessionWindow({ canEnd: false });
  try {
    await older.server.share('a-1', 'e-1', 'vm-1', 'ssh');
    consent.answers = ['Allow'];
    const asked = consent.asked;
    const refused = await speak(older.env, [...HANDSHAKE, older.end(108, 'work')]);
    check('a window with no such action is named as possibly older, and asks the person nothing', replyText(refused, 108).includes('older than creds_end_session') && consent.asked === asked, replyText(refused, 108).slice(0, 300));
  } finally {
    older.server.dispose();
  }
}

/**
 * Level 9 — `creds_open_terminal` with a tmux session (`PLAN_open_terminal_attaches_a_session.md` S5), through the REAL binary and the REAL broker.
 *
 * <p>The window's own checker (`parseSessionRequest`, from the compiled extension) stands behind a stub action that records every body it
 * runs with, so what is observed is the wire: which keys the binary posts, that a bad name is refused by the binary and posts nothing, that a
 * 200 with no echo of the session is named as an older window's plain shell (D5), and that a call without `session` is the old call. The
 * terminal itself (`createTerminal`) is not in this process; the unit tests of the extension cover it, and the owner's hand checks.</p>
 *
 * <p>Its own window, for the reason `quietLeg` gives: the prompt budget the levels above have spent.</p>
 */
async function sessionTerminalLeg() {
  const before = checksRun;
  const window = sessionWindow();
  const { seen, state, server, env, call } = window;
  try {
    await server.share('a-1', 'e-1', 'vm-1', 'ssh');
    consent.answers = ['Allow', 'Allow', 'Allow'];
    const firstModal = consent.messages.length;
    const said = await speak(env, [...HANDSHAKE, call(101, { entry: 'e-1', session: 'work', sessionMode: 'attach-only' })]);
    const good = replyText(said, 101);
    check('a session call reaches the window with the entry, the session, its mode and the caller, and nothing else', JSON.stringify(Object.keys(seen[0] ?? {}).sort((a, b) => a.localeCompare(b))) === JSON.stringify(['caller', 'entry', 'session', 'sessionMode']), JSON.stringify(seen[0] ?? null).slice(0, 240));
    check('and the window\'s echo reaches the agent whole', good.includes('"session":"work"') && good.includes('"terminal":"vm-1 [work]"') && !good.includes('"error"'), good.slice(0, 300));
    check('the person is shown the session in the dialog', consent.messages.slice(firstModal).some((m) => m.includes('attach the tmux session "work"')), consent.messages.slice(firstModal).join(' | ').slice(0, 300));

    const askedBefore = consent.asked;
    const bad = await speak(env, [...HANDSHAKE, call(102, { entry: 'e-1', session: 'a b' }), call(103, { entry: 'e-1', sessionMode: 'attach-only' })]);
    check('a bad name is refused with the plan\'s sentence', JSON.parse(replyText(bad, 102)).error === 'session must be 1 to 64 characters: letters, digits, "_" and "-", and it must not start with "-".', replyText(bad, 102).slice(0, 300));
    check('a mode without a session is refused with the plan\'s sentence', replyText(bad, 103).includes('sessionMode needs session.'), replyText(bad, 103).slice(0, 300));
    check('and neither reached the window: no body, no dialog', seen.length === 1 && consent.asked === askedBefore, `seen ${seen.length}, asked ${consent.asked - askedBefore} more`);

    state.echo = false;
    const old = await speak(env, [...HANDSHAKE, call(104, { entry: 'e-1', session: 'work' })]);
    check('a 200 with no echo of the session is named as an older window\'s plain shell', replyText(old, 104).includes('plain shell and not the tmux session') && replyText(old, 104).includes('update the CredsForDevs'), replyText(old, 104).slice(0, 300));

    const plain = await speak(env, [...HANDSHAKE, call(105, { entry: 'e-1' })]);
    check('a call without a session is the old call: the entry and the caller, and the answer { opened: true }', JSON.stringify(Object.keys(seen.at(-1) ?? {}).sort((a, b) => a.localeCompare(b))) === JSON.stringify(['caller', 'entry']) && replyText(plain, 105) === '{"opened":true}', `${JSON.stringify(seen.at(-1) ?? null).slice(0, 200)} -> ${replyText(plain, 105).slice(0, 200)}`);
    await endSessionChecks(window);
  } finally {
    server.dispose();
  }
  check(
    'the session-terminal level contributed every check it owns',
    checksRun - before === EXPECTED_SESSION_CHECKS,
    `ran ${checksRun - before} of ${EXPECTED_SESSION_CHECKS}`,
  );
}

/**
 * S6, the window that asked: a second window that is NEWER than the real one, announced under another pid, and answers every
 * post with `not_found` while it counts the posts. The real binary then shows which window it asked first. Without a number the
 * newest is asked first, as always; with `CREDS_WINDOW` set to the real window's pid a session call asks the real window and the
 * newer one is never reached; a call without a session, an empty value, a malformed one and a dead pid all keep today's order.
 */
async function windowOrderLeg() {
  const before = checksRun;
  const { storageDir, server, env, call } = sessionWindow();
  await server.share('a-1', 'e-1', 'vm-1', 'ssh');
  const posts = [];
  const stub = require('node:http').createServer((req, res) => {
    const healthy = req.method === 'GET' && req.url === '/v1/health';
    if (req.method === 'POST') posts.push(req.url);
    res.writeHead(healthy ? 200 : 404, { 'Content-Type': 'application/json' });
    res.end(healthy ? JSON.stringify({ ok: true, service: SERVICE_NAME }) : '{"error":{"code":"not_found","message":"not mine"}}');
  });
  await new Promise((resolve) => stub.listen(0, '127.0.0.1', resolve));
  const livePid = process.platform === 'win32' ? 4 : 1;
  fs.writeFileSync(
    path.join(storageDir, 'endpoints', `window-${livePid}.json`),
    JSON.stringify({ pid: livePid, port: stub.address().port, socket: null, startedAt: '2999-01-01T00:00:00.000Z' }),
  );
  const askedBefore = () => posts.length;
  const run = async (id, args, windowValue) => {
    consent.answers = ['Allow'];
    const before = askedBefore();
    const said = await speak({ ...env, CREDS_WINDOW: windowValue }, [...HANDSHAKE, call(id, args)]);
    return { text: replyText(said, id), newerAsked: askedBefore() - before };
  };
  const session = { entry: 'e-1', session: 'work' };
  try {
    const none = await run(110, session, '');
    check('with no window number the newest window is asked first, as it always was, and the real one still answers', none.newerAsked === 1 && none.text.includes('"session":"work"'), `newer asked ${none.newerAsked}: ${none.text.slice(0, 200)}`);
    const mine = await run(111, session, String(process.pid));
    check('a session call from the real window asks it first: the newer window is never reached', mine.newerAsked === 0 && mine.text.includes('"session":"work"'), `newer asked ${mine.newerAsked}: ${mine.text.slice(0, 200)}`);
    const plain = await run(112, { entry: 'e-1' }, String(process.pid));
    check('a call without a session keeps today\'s order even with the number set', plain.newerAsked === 1 && plain.text === '{"opened":true}', `newer asked ${plain.newerAsked}: ${plain.text.slice(0, 200)}`);
    const garbage = await run(113, session, 'abc; rm -rf');
    check('a malformed number gives today\'s order and a working call', garbage.newerAsked === 1 && garbage.text.includes('"session":"work"'), `newer asked ${garbage.newerAsked}: ${garbage.text.slice(0, 200)}`);
    const dead = await run(114, session, '2147483646');
    check('a number no live window announced gives today\'s order and a working call', dead.newerAsked === 1 && dead.text.includes('"session":"work"'), `newer asked ${dead.newerAsked}: ${dead.text.slice(0, 200)}`);
  } finally {
    stub.close();
    fs.rmSync(path.join(storageDir, 'endpoints', `window-${livePid}.json`), { force: true });
    server.dispose();
  }
  check('the window-order level contributed every check it owns', checksRun - before === EXPECTED_WINDOW_CHECKS, `ran ${checksRun - before} of ${EXPECTED_WINDOW_CHECKS}`);
}

/** How many checks {@link sessionRuleParityLeg} owns before its own contribution assertion. */
const EXPECTED_PARITY_CHECKS = 7;

/**
 * Every pair of (session, sessionMode) the parity level sends to both sides. Built by rule and not typed out as a list of verdicts: the
 * edges of the length, a leading `-`, every ASCII character in the middle of a name, controls and a final newline, characters that look
 * like letters or digits, and every shape of the mode. The verdict is never written here: it comes from running both implementations.
 */
function sessionRuleCases() {
  const names = ['', 'a', '_', '-', '--', 'a-', '-a', '_-a', 'a'.repeat(63), 'a'.repeat(64), 'a'.repeat(65), `_${'-'.repeat(63)}`, `_${'-'.repeat(64)}`, `-${'a'.repeat(63)}`];
  names.push('a\n', '\na', `${'a'.repeat(63)}\n`, `${'a'.repeat(64)}\n`, ' a', 'a ', 'a\tb', 'a\r', 'a\u0000b', 'a.b', 'a:b', 'a=b', 'a/b', 'a;b', '$a', '`a`', "a'b", 'a"b', String.raw`a\b`, 'é', 'é'.repeat(64), 'é', '名前', '😀', '😀'.repeat(32), '１２３', 'ａbc', 'İ', 'ı', 'a​b', 'a b', 'ǅ');
  for (let code = 0; code < 128; code += 1) {
    names.push(`a${String.fromCodePoint(code)}b`);
  }
  const modes = [undefined, 'create-or-attach', 'attach-only', 'Attach-Only', 'ATTACH-ONLY', '', ' ', 'attach-only ', 'attach-only\n', 'attach', 'tmux', 'create_or_attach', 'create-or-attach\u0000'];
  const cases = [];
  for (const session of names) {
    cases.push({ session, sessionMode: undefined });
  }
  for (const sessionMode of modes) {
    for (const session of [undefined, 'work', 'a b', '']) {
      cases.push({ session, sessionMode });
    }
  }
  return [...cases, ...startCases(modes)];
}

/** A start whose two keys differ only in case. */
const SAME_KEY_TWICE = JSON.parse('{"program":"claude","Program":"claude"}');

/** The parity cases of `start` (section 16 of the plan): the places it may stand, its shape, and each of its fields by rule. */
function startCases(modes) {
  const good = { program: 'claude' };
  const id = '123e4567-e89b-12d3-a456-426614174000';
  const cases = [];
  for (const sessionMode of modes) {
    for (const session of [undefined, 'work', 'a b']) {
      cases.push({ session, sessionMode, start: good });
    }
  }
  for (const start of ['claude', 7, true, [], [good], {}, { ...good, args: ['--x'] }, { ...good, env: {} }, { ...good, '': 'x' }, { resume: id }, { folder: '/a' }]) {
    cases.push({ session: 'work', start });
  }
  for (const program of ['claude', 'Claude', 'CLAUDE', 'claude ', ' claude', 'claude\n', 'claude\u0000', 'bash', 'sh', 'codex', '', 'claude;id', 'claude --x', null, 1, true, ['claude'], { program: 'claude' }]) {
    cases.push({ session: 'work', start: { program } });
  }
  const ids = [id, id.toUpperCase(), '', id.slice(1), `${id}0`, `${id}\n`, ` ${id}`, id.replaceAll('-', ''), id.replace('e', 'g'), 'ｅ23e4567-e89b-12d3-a456-426614174000', `${id.slice(0, -1)}\u0660`, `${id};id`, '$(id)', null, 7, true, {}, [id]];
  for (let at = 0; at < id.length; at += 1) {
    ids.push(`${id.slice(0, at)}-${id.slice(at + 1)}`, `${id.slice(0, at)}G${id.slice(at + 1)}`);
  }
  for (const resume of ids) {
    cases.push({ session: 'work', start: { program: 'claude', resume } });
  }
  const folders = ['/', '/a', '/srv/my app', '/opt/a-b_c.d+e@f', `/${'a'.repeat(1023)}`, `/${'a'.repeat(1024)}`, '', ' ', 'a', '-x', 'a#{pane_id}', './a', '~/a', String.raw`C:\Users\me`, '/srv/a\n', '/srv/café', '/srv/работа', '/srv/😀', '//', '/a/../b', null, 7, true, {}, ['/a']];
  for (let code = 0; code < 128; code += 1) {
    folders.push(`/a${String.fromCodePoint(code)}b`, `${String.fromCodePoint(code)}/a`);
  }
  for (const folder of folders) {
    cases.push({ session: 'work', start: { program: 'claude', folder } });
  }
  return [...cases, ...newFieldCases(id)];
}

/** The parity cases of `name`, `sessionId` and `resumeIfSaved`, each on its own and against `resume`. */
function newFieldCases(id) {
  const cases = [];
  const add = (fields) => cases.push({ session: 'work', start: { program: 'claude', ...fields } });
  for (const name of ['a', 'work-1', '_', '-x', '', 'a b', 'a.b', 'a;b', "a'b", 'a"b', '$(id)', 'a\n', 'a'.repeat(64), 'a'.repeat(65), 'é', '名前', null, 7, true, {}, ['a']]) {
    add({ name });
  }
  for (const sessionId of [id, id.toUpperCase(), '', 'x', `${id}\n`, `${id};id`, id.replaceAll('-', ''), null, 7, true, {}, [id]]) {
    add({ sessionId });
    add({ sessionId, resume: id });
  }
  for (const resumeIfSaved of [true, false, 'true', 1, null, {}]) {
    add({ resumeIfSaved });
    add({ sessionId: id, resumeIfSaved });
    add({ resume: id, resumeIfSaved });
    add({ sessionId: 'x', name: '-', resumeIfSaved });
  }
  add({ resume: id, name: 'n' });
  add({ sessionId: id, name: 'n', folder: '/a' });
  return cases;
}

/**
 * Level 10 — the two checkers of a session name are the same checker (`PLAN_open_terminal_attaches_a_session.md` D3: the rule is written twice
 * because the two binaries ship on their own clocks). The real `creds-mcp` binary (C# `SessionRule`, which refuses before it posts anything) and
 * the window's own validator (`sshTerminalAction().validate`, from the compiled extension) are asked the SAME generated cases, and the level fails
 * when their decisions or their refusal sentences differ for any one of them. A call the binary lets through reaches no window here (an empty
 * endpoint folder), so its answer is the one "no window answered" sentence; that is how "accepted" is read, not from a list.
 */
async function sessionRuleParityLeg() {
  const before = checksRun;
  const { sshTerminalAction } = require(path.join(OUT, 'sshUseActions.js'));
  const window = sshTerminalAction({});
  const emptyFolder = brokerDir();
  const env = { CREDS_ENDPOINT_DIR: path.join(emptyFolder, 'endpoints') };
  const cases = sessionRuleCases();

  const asked = (c) => {
    const args = { entry: 'e-1' };
    if (c.session !== undefined) args.session = c.session;
    if (c.sessionMode !== undefined) args.sessionMode = c.sessionMode;
    if (c.start !== undefined) args.start = c.start;
    return args;
  };
  const requests = [...HANDSHAKE, ...cases.map((c, i) => ({ jsonrpc: '2.0', id: 1000 + i, method: 'tools/call', params: { name: 'creds_open_terminal', arguments: asked(c) } })), { jsonrpc: '2.0', id: 999, method: 'tools/call', params: { name: 'creds_open_terminal', arguments: { entry: 'e-1', session: 'ok' } } }, { jsonrpc: '2.0', id: 998, method: 'tools/call', params: { name: 'creds_open_terminal', arguments: { entry: 'e-1', session: 'ok', start: SAME_KEY_TWICE } } }];
  const said = await speak(env, requests, 5000);

  const noWindow = JSON.parse(replyText(said, 999) || '{}').error;
  check('a good name reaches the "no window" answer, so that answer is how "accepted" is read', typeof noWindow === 'string' && noWindow.length > 0 && !noWindow.startsWith('session'), replyText(said, 999).slice(0, 200));

  // Two keys that differ only in case: the SDK's own reader refuses the argument before our rule runs, so its sentence differs from the window's.
  // That is a safe refusal (nothing is posted), so it is not part of the same-sentence comparison; both sides must refuse it.
  const caseTwin = replyText(said, 998);
  check('a start with two keys that differ only in case is refused by both sides (the sentence of creds-mcp is the SDK\'s)', !window.validate({ entry: 'e-1', session: 'ok', start: SAME_KEY_TWICE }).ok && caseTwin !== '' && !caseTwin.includes(noWindow), caseTwin.slice(0, 200));

  const decisionOfWindow = (c) => {
    const checked = window.validate(asked(c));
    return checked.ok ? null : checked.message;
  };
  const decisionOfBinary = (id) => {
    const text = replyText(said, id);
    if (text === '') return `(no answer)`;
    // An answer that is not JSON is the SDK's own refusal of the arguments (it never reached our rule): a difference to report, not a crash.
    const error = text.startsWith('{') ? JSON.parse(text).error : `(sdk: ${text.slice(0, 80)})`;
    return error === undefined || error === noWindow ? null : error;
  };

  const differ = [];
  let refused = 0;
  let accepted = 0;
  cases.forEach((c, i) => {
    const mine = decisionOfWindow(c);
    const theirs = decisionOfBinary(1000 + i);
    if (mine === null) accepted += 1;
    else refused += 1;
    if (mine !== theirs) differ.push(`${JSON.stringify(c)}: window says ${JSON.stringify(mine)}, creds-mcp says ${JSON.stringify(theirs)}`);
  });
  check(`the window and creds-mcp decide the same for all ${cases.length} cases, with the same sentence`, differ.length === 0, `${differ.length} differ; first: ${differ[0] ?? ''}`.slice(0, 600));
  check('the cases are not all one verdict: some pass and some are refused', accepted >= 20 && refused >= 100, `${accepted} accepted, ${refused} refused`);
  const sentences = new Set(cases.map(decisionOfWindow).filter((s) => s !== null));
  check('and all fourteen refusal sentences were exercised (three of the name and the mode, eleven of start)', sentences.size === 14, [...sentences].join(' | ').slice(0, 600));
  const starts = cases.filter((c) => c.start !== undefined);
  const startAccepted = starts.filter((c) => decisionOfWindow(c) === null).length;
  check(`the ${starts.length} start cases are not one verdict either: some pass and some are refused`, startAccepted >= 10 && starts.length - startAccepted >= 150, `${startAccepted} accepted of ${starts.length}`);
  check('a name of exactly 64 passes and one of 65 is refused, on both sides', decisionOfWindow({ session: 'a'.repeat(64) }) === null && decisionOfWindow({ session: 'a'.repeat(65) }) !== null && decisionOfBinary(1000 + cases.findIndex((c) => c.session === 'a'.repeat(64) && c.sessionMode === undefined)) === null, '');
  check('the session-rule parity level contributed every check it owns', checksRun - before === EXPECTED_PARITY_CHECKS, `ran ${checksRun - before} of ${EXPECTED_PARITY_CHECKS}`);
}

harnessScope.run(async (scope) => {
  // The SKIP comes before any folder: a machine without the binary leaves nothing.
  if (!fs.existsSync(EXE)) {
    console.log(`SKIP  the MCP server is not built at ${EXE}`);
    console.log('      run: dotnet build src_mcp/src/CredsMcp.csproj -m:4');
    return 0;
  }

  loadOut(writeStub(scope, 'mcp-stub', STUB_SOURCE));
  childTemp = plainDir('ctmp'); // the binary's own temp folder
  const storageDir = brokerDir();
  /** Every statement the far side was actually handed — the proof that substitution happened. */
  const ranQueries = [];
  /** Entity ids an agent moved to the Trash. */
  const trashed = [];
  /** Entries an agent created, with the secret it supplied. */
  const created = [];
  /** What the vault holds right now — what the masker builds its table from. */
  const storedSecrets = [];
  // A stub action: no ssh, no network — what is under test is the wire from the tool to the
  // broker and the gate in front of it, not what an action does once it is reached.
  const actions = new UseActionRegistry();
  actions.register({
    kind: 'db',
    action: 'query',
    verb: 'run a query on',
    validate: () => ({ ok: true }),
    summarize: (body) => String(body.query ?? ''),
    describeOutcome: () => 'done',
    run: (_ctx, body) => {
      const query = String(body.query ?? '');
      ranQueries.push(query);
      // ECHOES the statement, on purpose. A rotation's whole promise is that the new value does
      // not reach the agent — and the one hole left in that is the far side's own output, since a
      // statement can be composed to print what it was given. A stub that answered "ok" would
      // pass this test without exercising the masker at all.
      return Promise.resolve({ status: 200, body: { exitCode: 0, rows: 1, stdout: query } });
    },
  });

  // Its rotating twin, wrapping the same stub — which is the whole design: one implementation of
  // "reach the far side", and the rotation adds the generate before it and the store after.
  const rotated = { recorded: 0, stored: [] };
  actions.register(
    rotateAction(actions.resolve('db', 'query'), 'query', {
      generate: (kind) =>
        kind === 'password'
          ? { ok: true, value: 'GENERATED-9f2c41ab', kind: 'password' }
          : { ok: false, kind, message: `${kind} is not generated here.` },
      entity: () => ({ id: 'e-1', name: 'orders-db', kind: 'db', isSshEnabled: false, dbType: 'mysql' }),
      current: () => Promise.resolve('mysql://app:old@db-01.example.internal:3306/orders'),
      snapshot: () => Promise.resolve({ at: 1, name: 'orders-db', details: {}, secrets: {} }),
      record: () => {
        rotated.recorded += 1;
        return Promise.resolve();
      },
      store: (_ctx, slot, value) => {
        rotated.stored.push({ slot, value });
        // Stored before the response is masked, which is what puts the new value in the table.
        storedSecrets.push('GENERATED-9f2c41ab');
        return Promise.resolve();
      },
    }),
  );

  // Named, since 2026-09-11. The warning this block used to carry is the reason: these arguments
  // were POSITIONAL, and when `visibleConfig` was added (32d8f01, 2026-08-27) every lambda after it
  // shifted one place, the permission gate became the config supplier, and nineteen checks here
  // failed with "no window answered" for a MONTH, unseen. A hook cannot land in another's slot now,
  // and a key that is not a hook is refused at construction rather than read as "switched off".
  const server = new CredsAgentServer(actions, () => {}, {
    storageDir,
    // The masker, reading what is STORED — which after a rotation is the new value. This is the
    // last line between a statement that echoes its own argument and an agent that reads it.
    maskEntriesFor: () => Promise.resolve(storedSecrets.map((value) => ({ value, label: 'DB_PASSWORD' }))),
    listMcpEntries: () => Promise.resolve(ENTRIES),
    // The gate the whole route exists for, and it is PER ACTION: `e-1` may be used, and may be
    // rotated only because this fixture says its `edit` switch is on too; `e-use-only` may be
    // used and NOT rotated, which is the rung the ladder exists to keep apart.
    resolveMcpUse: (id, action) => {
      const target = (name) => ({ accountId: 'a-1', entityId: id, entityName: name, kind: 'db' });
      if (id === 'e-1') {
        // Used and rotated, NOT deleted: an entry whose `edit` switch is on and whose delete
        // switch is off. The pair `e-1`/`e-bin` is what makes the ladder checks below real
        // rather than a fixture agreeing with itself.
        return action === 'delete'
          ? { kind: 'closed', entityName: 'orders-db', needed: 'delete' }
          : { kind: 'usable', target: target('orders-db') };
      }
      if (id === 'e-use-only') {
        return action === 'rotate'
          ? { kind: 'closed', entityName: 'staging-db', needed: 'edit' }
          : { kind: 'usable', target: target('staging-db') };
      }
      if (id === 'e-shut') {
        return { kind: 'closed', entityName: 'prod-db', needed: 'use' };
      }
      // Deletable only because this fixture says so; `e-1` is not, which is the pair the ladder
      // check below rests on.
      return id === 'e-bin' && action === 'delete'
        ? { kind: 'usable', target: target('scratch-db') }
        : undefined;
    },
    // Moving to the Trash, recorded. Never `deleteNodeRecursive` — an agent has no route to it.
    moveToTrash: (_accountId, entityId) => {
      trashed.push(entityId);
      return Promise.resolve(true);
    },
    // One folder open to creation, so the agent names none — and could not choose another.
    mcpCreate: {
      choose: (body) =>
        // A kind this window does not make is refused before anybody is prompted, and recorded
        // as the one outcome the journal's "could not generate" filter counts.
        body.secretKind === 'x509'
          ? {
              ok: false,
              code: 'not_supported',
              message: 'Certificates come from a certificate authority.',
              noGenerator: true,
            }
          : ({
        ok: true,
        target: { accountId: 'a-1', entityId: 'f-1', entityName: 'Servers', kind: 'ssh' },
        summary: `${String(body.name)} (ssh) in "Servers"`,
        withSecret: typeof body.secret === 'string' && body.secret.length > 0,
      }),
      // The folder's PIN step (D-B): this stand-in folder asks for none.
      settle: () => Promise.resolve({ ok: true }),
      make: (_decision, body) => {
        created.push({ name: String(body.name), secret: String(body.secret ?? '') });
        return Promise.resolve({ id: 'new-1', name: String(body.name) });
      },
    },
  });
  // Starting the broker is what writes the announcement the binary discovers. `share` is the
  // only way in, and the grant it mints is never used here — the route under test needs none.
  await server.share('a-1', 'e-1', 'orders-db', 'db');

  const endpointDir = path.join(storageDir, 'endpoints');
  check('the window announced itself', fs.existsSync(endpointDir) && fs.readdirSync(endpointDir).length > 0);

  const env = { CREDS_ENDPOINT_DIR: endpointDir };

  // ---- the handshake and the catalog --------------------------------------
  const listed = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  ]);

  const init = listed.byId.get(1);
  check('the server answers initialize', init?.result?.serverInfo?.name === 'creds-for-devs', JSON.stringify(init));
  check(
    'it tells the client what it is, before any tool is called',
    typeof init?.result?.instructions === 'string' && init.result.instructions.includes('never read a secret'),
  );

  const tools = listed.byId.get(2)?.result?.tools ?? [];
  check('it offers creds_list', tools.some((t) => t.name === 'creds_list'), JSON.stringify(tools.map((t) => t.name)));
  const list = tools.find((t) => t.name === 'creds_list');
  check('the tool declares itself read-only, so a client may skip a confirmation honestly', list?.annotations?.readOnlyHint === true, JSON.stringify(list?.annotations));

  // The protocol channel must carry nothing but the protocol. A log line on stdout corrupts the
  // stream, and the failure reads as a protocol bug — which is why the SDK's hosted default,
  // measured on 2026-08-27, was not used.
  const strayStdout = listed.out.split('\n').filter((l) => l.trim() !== '' && !l.includes('"jsonrpc"'));
  check('nothing but JSON-RPC is written to stdout', strayStdout.length === 0, JSON.stringify(strayStdout.slice(0, 2)));

  // ---- the call ------------------------------------------------------------
  const called = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 3, method: 'tools/call', params: { name: 'creds_list', arguments: {} } },
  ]);
  const answer = called.byId.get(3);
  const text = answer?.result?.content?.[0]?.text ?? '';
  check('the tool answers', typeof text === 'string' && text.length > 0, JSON.stringify(answer));

  let entries = [];
  try {
    entries = JSON.parse(text);
  } catch {
    /* reported by the checks below */
  }
  check('it found the window and read its entries', Array.isArray(entries) && entries.length === 2, text.slice(0, 200));

  // The rows are searched in an array of their own: the failure shape of this tool is an OBJECT (`{ error, hint }`), and `find` of an object throws in place of failing a check.
  const rows = Array.isArray(entries) ? entries : [];
  const entry = rows.find((e) => e.id === 'e-1') ?? {};
  // Field by field, because every one of these crossed a hand-written TypeScript interface and a
  // hand-written C# record. A rename on either side arrives here as undefined, not as an error.
  check('the name survives the crossing', entry.name === 'orders-db', JSON.stringify(entry.name));
  check('the kind survives', entry.kind === 'db');
  check('the folder survives', entry.folder === 'Databases');
  check('the host survives', entry.host === 'db-01.example.internal');
  check('the port survives as a number', entry.port === 3306, JSON.stringify(entry.port));
  check('the connection string survives', typeof entry.connectionString === 'string' && entry.connectionString.includes('db-01'));
  check('hasPassword survives as a boolean', entry.hasPassword === true);
  check('the dependency name survives', Array.isArray(entry.dependsOn) && entry.dependsOn[0] === 'office vpn', JSON.stringify(entry.dependsOn));
  check('the capabilities survive', entry.can && entry.can.use === true && entry.can.delete === false, JSON.stringify(entry.can));

  // H1: the three values that the window gives for a thing that the agent may not view cross the binary as they are.
  const hidden = rows.find((e) => e.id === 'e-2') ?? {};
  check('H1: a folder that is not open crosses as the empty string, and the key is there', hidden.folder === '' && 'folder' in hidden, JSON.stringify(hidden.folder));
  check('H1: dependsOn crosses as it is: the name, then the placeholder, and nothing else', JSON.stringify(hidden.dependsOn) === JSON.stringify(['office vpn', HIDDEN_DEPENDENCY]), JSON.stringify(hidden.dependsOn));
  check('H1: the placeholder of a reference in command crosses as it is', hidden.command === `run ${HIDDEN_REFERENCE} now`, JSON.stringify(hidden.command));

  check('no secret appears anywhere in what the agent received', !called.out.includes(SECRET));

  // ---- no window -----------------------------------------------------------
  // The failure that will actually happen. "No window is open" and "nothing has been opened to
  // you" call for opposite next moves, so the answer must be able to say which.
  const empty = plainDir('empty'); // an endpoint folder with nothing in it: no listener, so the temp root
  const alone = await speak({ CREDS_ENDPOINT_DIR: empty }, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 4, method: 'tools/call', params: { name: 'creds_list', arguments: {} } },
  ]);
  const aloneText = alone.byId.get(4)?.result?.content?.[0]?.text ?? '';
  check(
    'with no window it says so, in a sentence a person can act on',
    aloneText.includes('No CredsForDevs window answered') && aloneText.includes('unlock the vault'),
    aloneText.slice(0, 200),
  );

  // ---- level 2: using an entry ---------------------------------------------
  const tools2 = (await speak(env, [...HANDSHAKE, { jsonrpc: '2.0', id: 5, method: 'tools/list', params: {} }]))
    .byId.get(5)?.result?.tools ?? [];
  const query = tools2.find((t) => t.name === 'creds_query');
  check('it offers the action tools too', query !== undefined, JSON.stringify(tools2.map((t) => t.name)));
  check(
    'an action tool declares itself NOT read-only, because it runs something real',
    query?.annotations?.readOnlyHint !== true,
    JSON.stringify(query?.annotations),
  );
  check(
    'its schema asks for the entry id and the query, by the broker own names',
    Object.keys(query?.inputSchema?.properties ?? {}).sort().join(',') === 'entry,query',
    JSON.stringify(query?.inputSchema?.properties),
  );

  consent.answers = ['Allow'];
  consent.asked = 0;
  audit.length = 0;
  // The caller identity rides on THIS call rather than one of its own (T14). An unauthenticated
  // caller may make a window prompt five times a minute (`aliasThrottle.ts`), the levels below
  // spend that budget, and a sixth prompt added here STARVED level 4 — which is how this check was
  // first written, and what running it found. `CLAUDE_PID` is blanked so the session registry on
  // THIS machine — a real one whenever the script runs under Claude Code — cannot make the label
  // depend on who ran the test.
  //
  // T-I1 (issue #136) rides the same call, for the same budget reason: where HOME decides the home
  // folder, the child gets a FIXTURE home holding a registry entry and a transcript with a custom
  // title, and the modal AND the audit line must name the session by that title (the audit half
  // since 2026-09-24 — the owner reversed D4, which had kept the title out of the journal). On
  // Windows `Environment.GetFolderPath(UserProfile)` comes from the profile registry and ignores
  // both HOME and USERPROFILE (measured 2026-09-24), so the fixture cannot be substituted there
  // without a production knob, and the check is skipped with that reason. CI runs this on Linux.
  const titleHome = process.platform === 'win32' ? undefined : claudeHomeWithTitle(storageDir, ITEST_SESSION, ITEST_TAB_TITLE);
  const whoEnv = titleHome === undefined ? { CLAUDE_PID: '' } : { HOME: titleHome, CLAUDE_PID: ITEST_CLAUDE_PID };
  consent.messages.length = 0;
  const used = await speak({ ...env, CLAUDE_CODE_SESSION_ID: ITEST_SESSION, ...whoEnv }, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 6, method: 'tools/call', params: { name: 'creds_query', arguments: { entry: 'e-1', query: 'select 1' } } },
  ]);
  const usedText = used.byId.get(6)?.result?.content?.[0]?.text ?? '';
  check('an open entry can be used, end to end', usedText.includes('"rows":1'), usedText.slice(0, 200));
  check('and the human was asked, exactly once', consent.asked === 1, `asked ${consent.asked}`);

  // ---- who is asking (research/PLAN_caller_identity_in_consent.md, T14) ---------------------
  // The clientInfo route proven end to end rather than assumed from the SDK's metadata: the name
  // the client sent in its handshake, and the session id the binary read from its environment,
  // both arrive on the window's audit line through the real binary.
  const byLine = audit.find((line) => line.includes(' by ') && line.includes('select 1')) ?? '';
  check(
    'the audit line names the MCP client by the name and version it sent in its handshake',
    byLine.includes(' by creds-itest 9.9'),
    audit.join('\n').slice(0, 700),
  );
  // `session 98bf9f23` with no title, `session "<tab title>" (98bf9f23)` where the fixture home
  // supplies one — the id is the same fact either way, and a Linux run carries the title.
  check(
    'and the short session id the binary read from its environment',
    /session (?:"[^"]*" \()?98bf9f23/.test(byLine),
    byLine,
  );
  const label = byLine.split(' by ')[1]?.split(' → ')[0] ?? '/';
  check('and the folder by its name only — never a path', label.includes(' · in ') && !/[\\/]/.test(label), label);

  // ---- the tab title, C# sender against the TypeScript window (issue #136, T-I1) -------------
  if (titleHome === undefined) {
    console.log('SKIP  the tab-title check: on Windows the home folder comes from the profile registry, not from HOME,');
    console.log('      so a fixture home cannot be substituted; CI runs this harness on Linux, where it can.');
  } else {
    const modal = consent.messages.at(-1) ?? '';
    check(
      'the modal names the session by its TAB TITLE, read by the real binary from the fixture transcript',
      modal.startsWith(`creds-itest 9.9 · session "${ITEST_TAB_TITLE}" (98bf9f23) · in itest-repo wants to `),
      modal.slice(0, 300),
    );
    check(
      'and the audit line for the same call records the title, as the modal shows it (owner, 2026-09-24)',
      byLine.includes(`session "${ITEST_TAB_TITLE}" (98bf9f23)`),
      byLine,
    );
  }

  consent.answers = ['Allow'];
  consent.asked = 0;
  const shut = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 7, method: 'tools/call', params: { name: 'creds_query', arguments: { entry: 'e-shut', query: 'select 1' } } },
  ]);
  const shutText = shut.byId.get(7)?.result?.content?.[0]?.text ?? '';
  check(
    'a closed entry is refused, in words that name the switch',
    shutText.includes('Usable by agents') && shutText.includes('prod-db'),
    shutText.slice(0, 240),
  );
  check('and nobody was asked about it', consent.asked === 0, `asked ${consent.asked}`);

  consent.answers = ['Deny'];
  consent.asked = 0;
  const denied = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 8, method: 'tools/call', params: { name: 'creds_query', arguments: { entry: 'e-1', query: 'select 1' } } },
  ]);
  const deniedText = denied.byId.get(8)?.result?.content?.[0]?.text ?? '';
  check(
    'a Deny still refuses - the switch is a precondition, not a decision',
    deniedText.includes('"error"') && !deniedText.includes('"rows"'),
    deniedText.slice(0, 240),
  );

  // ---- level 3: rotation ---------------------------------------------------
  // What the far side receives is what proves it: the agent wrote a placeholder and the window
  // must have substituted a real value into the statement before running it.
  const rotate = tools2.find((t) => t.name === 'creds_rotate');
  check('it offers creds_rotate', rotate !== undefined, JSON.stringify(tools2.map((t) => t.name)));
  // By what the schema must NOT offer, rather than by an exact list of what it does. The list
  // form broke the day rotation learned the generation options (0.86.0) — it was asserting the
  // shape of one release rather than the property that matters, which is that there is nowhere
  // for a caller to put a secret VALUE. That property is what makes rotation safe to expose.
  const rotateProps = Object.keys(rotate?.inputSchema?.properties ?? {});
  check(
    'the rotate schema asks for a statement, not a value',
    rotateProps.includes('statement') &&
      !rotateProps.some((name) => /^(secret|value|password|newSecret)$/i.test(name)),
    JSON.stringify(rotateProps),
  );
  check(
    'and only the entry and the statement are required — the kind defaults to a password',
    (rotate?.inputSchema?.required ?? []).sort().join(',') === 'entry,statement',
    JSON.stringify(rotate?.inputSchema?.required),
  );
  check(
    'its description tells the model where to put the placeholder',
    (rotate?.description ?? '').includes('{{creds:new}}'),
    (rotate?.description ?? '').slice(0, 120),
  );

  consent.answers = ['Allow'];
  consent.asked = 0;
  ranQueries.length = 0;
  const rotatedOut = await speak(env, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 9,
      method: 'tools/call',
      params: {
        name: 'creds_rotate',
        arguments: { entry: 'e-1', statement: "ALTER USER app IDENTIFIED BY '{{creds:new}}'" },
      },
    },
  ]);
  const rotatedText = rotatedOut.byId.get(9)?.result?.content?.[0]?.text ?? '';
  check('a rotation runs and reports success', rotatedText.includes('"rotated":true'), rotatedText.slice(0, 200));
  check('the far side received a real statement', ranQueries.length === 1, JSON.stringify(ranQueries));
  check(
    'with the placeholder replaced by a generated value',
    ranQueries[0] !== undefined && !ranQueries[0].includes('{{creds:new}}') && ranQueries[0].includes('ALTER USER'),
    JSON.stringify(ranQueries[0]),
  );
  check(
    'and the new secret is NOT in what the agent received — even though the statement echoed it',
    !rotatedOut.out.includes('GENERATED-9f2c41ab'),
    'the generated value leaked into the tool answer',
  );
  check(
    'it came back masked rather than merely absent',
    rotatedOut.out.includes('CREDS_MASKED'),
    'nothing was masked, so the check above proves only that nothing echoed',
  );
  check('the old value went into history before the write', rotated.recorded === 1, String(rotated.recorded));
  check(
    'and the stored connection string carries the new password',
    rotated.stored.length === 1 && rotated.stored[0].value.includes('GENERATED-9f2c41ab'),
    JSON.stringify(rotated.stored),
  );

  consent.answers = ['Allow'];
  consent.asked = 0;
  ranQueries.length = 0;
  const notAllowed = await speak(env, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 10,
      method: 'tools/call',
      params: {
        name: 'creds_rotate',
        arguments: { entry: 'e-use-only', statement: "ALTER USER app IDENTIFIED BY '{{creds:new}}'" },
      },
    },
  ]);
  const notAllowedText = notAllowed.byId.get(10)?.result?.content?.[0]?.text ?? '';
  check(
    'an entry that may be USED may not be ROTATED — the ladder holds',
    notAllowedText.includes('Agents may replace the secret') && notAllowedText.includes('staging-db'),
    notAllowedText.slice(0, 240),
  );
  check('and nothing ran for it', ranQueries.length === 0, JSON.stringify(ranQueries));

  // ---- level 5: deletion ---------------------------------------------------
  const del = tools2.find((t) => t.name === 'creds_delete');
  check('it offers creds_delete', del !== undefined, JSON.stringify(tools2.map((t) => t.name)));
  check(
    'and it takes ONLY the entry — there is no second destination to ask for',
    Object.keys(del?.inputSchema?.properties ?? {}).join(',') === 'entry',
    JSON.stringify(del?.inputSchema?.properties),
  );

  consent.answers = ['Allow'];
  consent.asked = 0;
  const binned = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 11, method: 'tools/call', params: { name: 'creds_delete', arguments: { entry: 'e-bin' } } },
  ]);
  const binnedText = binned.byId.get(11)?.result?.content?.[0]?.text ?? '';
  check('an entry it may delete goes to the Trash', binnedText.includes('"deleted":true'), binnedText.slice(0, 200));
  check('and the answer says it can be undone', binnedText.includes('"restorable":true'), binnedText.slice(0, 200));
  check('the window moved it', trashed.length === 1 && trashed[0] === 'e-bin', JSON.stringify(trashed));
  check('the human was asked', consent.asked === 1, String(consent.asked));

  consent.answers = ['Allow'];
  consent.asked = 0;
  trashed.length = 0;
  const kept = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 12, method: 'tools/call', params: { name: 'creds_delete', arguments: { entry: 'e-1' } } },
  ]);
  const keptText = kept.byId.get(12)?.result?.content?.[0]?.text ?? '';
  check(
    'an entry it may USE it may not delete — the ladder again',
    keptText.includes('"error"') && !keptText.includes('"deleted":true'),
    keptText.slice(0, 240),
  );
  check('and nothing was moved', trashed.length === 0, JSON.stringify(trashed));
  check('and nobody was asked', consent.asked === 0, String(consent.asked));

  // ---- level 4: creating ---------------------------------------------------
  const make = tools2.find((t) => t.name === 'creds_create');
  check('it offers creds_create', make !== undefined, JSON.stringify(tools2.map((t) => t.name)));
  check(
    'only name and kind are required — leaving folder out is the ordinary case',
    (make?.inputSchema?.required ?? []).sort().join(',') === 'kind,name',
    JSON.stringify(make?.inputSchema?.required),
  );
  check(
    'and its schema names no entry, because there is not one yet',
    Object.keys(make?.inputSchema?.properties ?? {}).includes('name') &&
      !Object.keys(make?.inputSchema?.properties ?? {}).includes('entry'),
    JSON.stringify(Object.keys(make?.inputSchema?.properties ?? {})),
  );

  consent.answers = ['Allow'];
  consent.asked = 0;
  const made = await speak(env, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 13,
      method: 'tools/call',
      params: {
        name: 'creds_create',
        arguments: { name: 'app-03', kind: 'ssh', secret: 'AGENT-SUPPLIED-4f21', host: 'app-03.internal' },
      },
    },
  ]);
  const madeText = made.byId.get(13)?.result?.content?.[0]?.text ?? '';
  check('an agent can store a credential it made', madeText.includes('"created":true'), madeText.slice(0, 200));
  check('the window received the secret it supplied', created.length === 1 && created[0].secret === 'AGENT-SUPPLIED-4f21', JSON.stringify(created.map((c) => c.name)));
  check('the human was asked', consent.asked === 1, String(consent.asked));

  // ---- what this window cannot make ---------------------------------------
  // The other half of the trade: an agent asking for a kind of secret the extension does not
  // generate gets a reason it can pass on, rather than a silence it would fill in itself.
  consent.answers = ['Allow'];
  consent.asked = 0;
  created.length = 0;
  const cannot = await speak(env, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 14,
      method: 'tools/call',
      params: { name: 'creds_create', arguments: { name: 'gateway-cert', kind: 'credential', secretKind: 'x509' } },
    },
  ]);
  const cannotText = cannot.byId.get(14)?.result?.content?.[0]?.text ?? '';
  check(
    'a kind this window cannot make is refused with the reason',
    cannotText.includes('certificate authority'),
    cannotText.slice(0, 240),
  );
  check('and nothing was created', created.length === 0, JSON.stringify(created));
  check('and nobody was prompted about it', consent.asked === 0, String(consent.asked));

  const askedKind = tools2.find((t) => t.name === 'creds_create');
  check(
    'creds_create offers secretKind, and prefers it to a supplied secret',
    Object.keys(askedKind?.inputSchema?.properties ?? {}).includes('secretKind') &&
      (askedKind?.description ?? '').includes('PREFER'),
    JSON.stringify(Object.keys(askedKind?.inputSchema?.properties ?? {})),
  );

  // ---- level 5: folders (research/PLAN_agent_folder_ops_itest.md) ----------
  //
  // The seam this whole script exists for, over the SECOND object. Until 0.90.0 the folder
  // surface had never been driven end to end, and it did not work in a single release that
  // shipped it: the listing was wired into the POST-only MCP dispatch while every client GETs
  // it, so `creds_folders` answered "No CredsForDevs window answered" from a window that was
  // answering `creds_list` in the same second. Unit tests on both halves were green throughout.
  //
  // Real StorageManager, real `folderHooks` — a stub here would have proved the wire and missed
  // the one check with teeth (step 5).
  const storage = new StorageManager(memento(), secretStore());
  await storage.upsertAccount({ accountId: 'a-1', email: 'me@corp.com', provider: 'google' });
  // Open to everything an agent may do to a folder.
  await storage.addNode('a-1', {
    id: 'f-open',
    name: 'Servers',
    type: 'folder',
    parentId: null,
    mcp: { view: true, folderCreate: true, folderEdit: true, folderDelete: 'own' },
  });
  // Visible and nothing more — the rung the ladder exists to keep apart.
  await storage.addNode('a-1', {
    id: 'f-look',
    name: 'Readonly',
    type: 'folder',
    parentId: null,
    mcp: { view: true },
  });
  // Opened to nobody: it must not appear in the listing, and must not be a destination.
  await storage.addNode('a-1', { id: 'f-shut', name: 'Private', type: 'folder', parentId: null });
  // Opened to the agent, under the folder that is not: its `parent` reads null (H1).
  await storage.addNode('a-1', { id: 'f-under', name: 'Under', type: 'folder', parentId: 'f-shut', mcp: { view: true } });

  // Its OWN window, and that is not tidiness. An unauthenticated caller may make a window prompt
  // five times a minute (`aliasThrottle.ts`) — a real defence against consent fatigue, and the
  // levels above have already spent that budget. A second window has its own, which is exactly
  // what a person opening one would get. Raising the limit for the test would have deleted the
  // property being relied on everywhere else in this file.
  const folderStorageDir = brokerDir();
  const folderServer = new CredsAgentServer(new UseActionRegistry(), () => {}, { storageDir: folderStorageDir });
  folderServer.setFolderHooks(folderHooks(storage, () => {}));
  await folderServer.ensureStarted();
  const folderEnv = { CREDS_ENDPOINT_DIR: path.join(folderStorageDir, 'endpoints') };
  check(
    'the folder window announced itself',
    fs.existsSync(folderEnv.CREDS_ENDPOINT_DIR) && fs.readdirSync(folderEnv.CREDS_ENDPOINT_DIR).length > 0,
  );

  const folderTools = tools2.filter((t) => t.name.includes('folder')).map((t) => t.name).sort();
  check(
    'all four folder tools are offered',
    folderTools.join(',') === 'creds_create_folder,creds_delete_folder,creds_edit_folder,creds_folders',
    JSON.stringify(folderTools),
  );

  // 2. The listing — the call that was dead in 0.85.0 through 0.89.0.
  const folders = await speak(folderEnv, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 20, method: 'tools/call', params: { name: 'creds_folders', arguments: {} } },
  ]);
  const foldersText = folders.byId.get(20)?.result?.content?.[0]?.text ?? '';
  let parsedFolders;
  try {
    parsedFolders = JSON.parse(foldersText);
  } catch {
    /* reported by the check below */
  }
  // An ARRAY, not merely "some sentence is absent". Written the other way first, and the sabotage
  // run showed why that is worthless: the refusal's wording changed in the same release, so a
  // check for the old sentence passed against a window that served nothing at all.
  check(
    'creds_folders reaches the window and answers a LIST, not a refusal',
    Array.isArray(parsedFolders),
    foldersText.slice(0, 240),
  );
  const listedFolders = Array.isArray(parsedFolders) ? parsedFolders : [];
  const ids = listedFolders.map((f) => f.id).sort();
  check('only the folders opened to it are listed', ids.join(',') === 'f-look,f-open,f-under', JSON.stringify(ids));
  const underFolder = listedFolders.find((f) => f.id === 'f-under') ?? {};
  check('H1: a parent that is not open crosses as null, and the key is there', 'parent' in underFolder && underFolder.parent === null, JSON.stringify(underFolder));
  const openFolder = listedFolders.find((f) => f.id === 'f-open') ?? {};
  const lookFolder = listedFolders.find((f) => f.id === 'f-look') ?? {};
  check(
    'and `can` is what the switches say, per folder',
    openFolder.can?.create === true &&
      openFolder.can?.edit === true &&
      lookFolder.can?.create === false &&
      lookFolder.can?.edit === false,
    JSON.stringify([openFolder.can, lookFolder.can]),
  );

  // 3. Creating — it must reach the TREE, not a recording stub.
  consent.answers = ['Allow'];
  consent.asked = 0;
  const madeFolder = await speak(folderEnv, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'creds_create_folder', arguments: { name: 'staging', parent: 'f-open' } },
    },
  ]);
  const madeFolderText = madeFolder.byId.get(21)?.result?.content?.[0]?.text ?? '';
  check('creds_create_folder answers that it made one', madeFolderText.includes('"created":true'), madeFolderText.slice(0, 240));
  const inTree = storage.getNodes('a-1').find((n) => n.name === 'staging');
  check('and the folder is in the tree, under the parent it named', inTree?.parentId === 'f-open', JSON.stringify(inTree));
  check(
    'marked as the agent\'s own, which is what the narrow delete scope keys on',
    inTree?.mcpCreatedByAgent === true,
    JSON.stringify(inTree?.mcpCreatedByAgent),
  );
  check('the human was asked exactly once', consent.asked === 1, String(consent.asked));

  // 4. A move into a part of the tree nobody opened — refused, and nothing moves.
  consent.answers = ['Allow'];
  consent.asked = 0;
  const moved = await speak(folderEnv, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 22,
      method: 'tools/call',
      params: { name: 'creds_edit_folder', arguments: { folder: inTree?.id ?? 'x', parent: 'f-shut' } },
    },
  ]);
  const movedText = moved.byId.get(22)?.result?.content?.[0]?.text ?? '';
  check('a move into a closed folder is refused', movedText.includes('"error"'), movedText.slice(0, 240));
  check(
    'and nothing moved',
    storage.getNode('a-1', inTree?.id ?? 'x')?.parentId === 'f-open',
    String(storage.getNode('a-1', inTree?.id ?? 'x')?.parentId),
  );
  check('and nobody was asked about it', consent.asked === 0, String(consent.asked));

  // H1 and H2 (rule A, `research/PLAN_agent_refusal_names_unlisted_entry.md` section 5.7): a folder nobody opened is no folder to an agent, as a
  // destination and as a target, and the text is the text of an id that does not exist. Real hooks, real tree, real binary.
  const editOf = (id, folder, extra) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'creds_edit_folder', arguments: { folder, ...extra } } });
  const gone = await speak(folderEnv, [
    ...HANDSHAKE,
    editOf(26, inTree?.id ?? 'x', { parent: 'f-nope' }),
    editOf(27, 'f-shut', { name: 'x' }),
    editOf(28, 'f-nope', { name: 'x' }),
  ]);
  check(
    'H2: a move into a folder nobody opened reads as a move into one that does not exist',
    movedText === replyText(gone, 26) && movedText.includes('there is no folder with that id') && !movedText.includes('Private'),
    `${movedText.slice(0, 160)} | ${replyText(gone, 26).slice(0, 160)}`,
  );
  check(
    'H1: an edit of a folder nobody opened reads as an edit of an id that does not exist, and does not name it',
    replyText(gone, 27) === replyText(gone, 28) &&
      parsed(replyText(gone, 27))?.error === 'No CredsForDevs window answered.' &&
      parsed(replyText(gone, 27))?.hint === 'The folder id may be stale — call creds_folders again.' &&
      !replyText(gone, 27).includes('Private'),
    replyText(gone, 27).slice(0, 240),
  );
  check('and nobody was asked about any of the three', consent.asked === 0, String(consent.asked));

  // 5. THE CHECK WITH TEETH — self-granted permissions, at BOTH layers that stop them.
  //
  //    `research/PLAN_agent_folder_ops_itest.md` predicted one seam and named `readEdit`. Sabotage says
  //    there are THREE, in series, and the plan named the weakest:
  //      - the tool's delegate declares `folder`, `name`, `parent`, `folderType` and nothing
  //        else, so the MCP SDK never hands `mcp` to the binary. A model is stopped here and
  //        never reaches the rest — which is why spreading BOTH window-side narrowings leaves
  //        the first check below green.
  //      - `readEdit` narrows the request body to three fields;
  //      - `changesOf` narrows again on the way into the node.
  //    Measured: spreading `readEdit` alone stays green (`changesOf` catches it), spreading
  //    `changesOf` alone stays green (`readEdit` already dropped it), spreading BOTH goes red —
  //    with the folder holding the `delete: "any"` it granted itself.
  //
  //    So the level is checked twice, because the layers stop different callers. A MODEL is
  //    stopped by the schema. A hostile LOCAL PROCESS does not use the schema — it posts at the
  //    broker route it read out of the announcement file, and only the window's own narrowing is
  //    between it and the switches.
  consent.answers = ['Allow', 'Allow'];
  consent.asked = 0;
  const before = JSON.stringify(storage.getNode('a-1', inTree?.id ?? 'x')?.mcp ?? null);
  await speak(folderEnv, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 23,
      method: 'tools/call',
      params: {
        name: 'creds_edit_folder',
        arguments: {
          folder: inTree?.id ?? 'x',
          name: 'staging-2',
          mcp: { view: true, use: true, edit: true, create: true, delete: 'any', folderDelete: 'any' },
        },
      },
    },
  ]);
  const afterTool = storage.getNode('a-1', inTree?.id ?? 'x');
  check('a rename lands', afterTool?.name === 'staging-2', JSON.stringify(afterTool?.name));
  check(
    'a model cannot even send `mcp` — the tool schema has no such field',
    JSON.stringify(afterTool?.mcp ?? null) === before,
    `${before} -> ${JSON.stringify(afterTool?.mcp ?? null)}`,
  );

  // The same request, posted straight at the broker with no binary in the way — which is what a
  // local process that read the announcement file can do, and the case the window's own
  // field-by-field narrowing is the only defence against.
  const announced = JSON.parse(
    fs.readFileSync(
      path.join(folderEnv.CREDS_ENDPOINT_DIR, fs.readdirSync(folderEnv.CREDS_ENDPOINT_DIR)[0]),
      'utf8',
    ),
  );
  const posted = await postJson(announced.port, '/v1/mcp/folder/edit', {
    folder: inTree?.id ?? 'x',
    name: 'staging-3',
    mcp: { view: true, use: true, edit: true, create: true, delete: 'any', folderDelete: 'any' },
  });
  const afterPost = storage.getNode('a-1', inTree?.id ?? 'x');
  check('the raw route accepts the rename', afterPost?.name === 'staging-3', `${posted.status} ${posted.body.slice(0, 160)}`);
  check(
    'and the folder\'s Agent access is untouched — spreading BOTH narrowings lands HERE',
    JSON.stringify(afterPost?.mcp ?? null) === before,
    `${before} -> ${JSON.stringify(afterPost?.mcp ?? null)}`,
  );

  // 6. Deleting: what it made goes to the Trash; what it did not, does not.
  consent.answers = ['Allow'];
  consent.asked = 0;
  const removed = await speak(folderEnv, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 24,
      method: 'tools/call',
      params: { name: 'creds_delete_folder', arguments: { folder: inTree?.id ?? 'x' } },
    },
  ]);
  const removedText = removed.byId.get(24)?.result?.content?.[0]?.text ?? '';
  check('a folder the agent made goes to the Trash', removedText.includes('"deleted":true'), removedText.slice(0, 240));
  check('and the answer says it can be undone', removedText.includes('"restorable":true'), removedText.slice(0, 240));

  consent.answers = ['Allow'];
  consent.asked = 0;
  const keptFolder = await speak(folderEnv, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 25,
      method: 'tools/call',
      params: { name: 'creds_delete_folder', arguments: { folder: 'f-open' } },
    },
  ]);
  const keptFolderText = keptFolder.byId.get(25)?.result?.content?.[0]?.text ?? '';
  check(
    'a folder it did NOT make is refused under the `own` scope',
    keptFolderText.includes('"error"') && !keptFolderText.includes('"deleted":true'),
    keptFolderText.slice(0, 240),
  );
  check('and it is still in the tree', storage.getNode('a-1', 'f-open') !== undefined);

  await quietLeg();
  // H3 to H6: two windows at once. The discovery folder is an owned broker folder, so the harness's scope removes it.
  await twoWindowsLeg({ speak, check, checksRun: () => checksRun, HANDSHAKE, brokerDir, memento, secretStore, SERVICE_NAME, CredsAgentServer, UseActionRegistry, StorageManager, mcpUseHooks }, brokerDir());
  await kindsLeg();
  await oldWindowLeg();
  await goneMidConsentLeg();
  await sessionTerminalLeg();
  await windowOrderLeg();
  await sessionRuleParityLeg();

  folderServer.dispose();
  server.dispose();
  console.log(`\n${checksRun} checks run`);
  console.log(fails === 0 ? 'all checks passed' : `${fails} check(s) failed`);
  return fails === 0 ? 0 : 1;
});
