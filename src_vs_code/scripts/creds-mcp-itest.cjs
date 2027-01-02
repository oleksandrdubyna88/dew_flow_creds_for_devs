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
         return Promise.resolve(c.answers.shift());
       },
       showInformationMessage: () => Promise.resolve(undefined),
       showErrorMessage: () => Promise.resolve(undefined),
       createOutputChannel: () => ({ appendLine(){}, dispose(){} }),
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
let folderFieldsFor;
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
  ({ mcpCreateHooks, mcpUseHooks } = require(path.join(OUT, 'mcpHooks.js')));
  // The kinds leg's expectation, read off the window's own table rather than retyped here.
  ({ folderFieldsFor } = require(path.join(OUT, 'agentKindFields.js')));
  ({ SERVICE_NAME } = require(path.join(OUT, 'brokerProtocol.js')));
}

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

/** An in-memory Memento and SecretStorage — the two things a StorageManager needs. */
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
/** How many checks have RUN: "the suite is green" and "the suite ran" are different claims. */
let checksRun = 0;
/** One line per check: a CR or LF inside a value the run read must not forge another check line. */
const oneLine = (value) => String(value).replace(/[\r\n]+/g, ' ');
const check = (what, ok, extra) => {
  const detail = ok || extra === undefined ? '' : '  (' + oneLine(extra) + ')';
  console.log(`${ok ? '  ok' : 'FAIL'}  ${oneLine(what)}${detail}`);
  checksRun += 1;
  if (!ok) fails += 1;
};

/** The binary, shared with `emit-mcp-tools.mjs`. */
const { EXE } = require('./mcpBinary.cjs');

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
 * Level 7 — an agent learns what a folder holds, and creates exactly that kind.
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
}

/** The folder answer, read through the binary: its fields crossed the relay's records. */
async function catalogueChecks(env) {
  const said = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 83, method: 'tools/call', params: { name: 'creds_folders', arguments: {} } },
  ]);
  const folder = (parsed(replyText(said, 83)) ?? []).find?.((f) => f.id === 'f-cmd') ?? {};
  check(
    'and names the fields an entry there may carry — the window\'s, through the relay\'s records',
    JSON.stringify(folder.fields) === JSON.stringify(folderFieldsFor('terminal')),
    JSON.stringify(folder.fields),
  );
}

/** The owner's case made right, read back from the tree: `fields` arrives at the window as the OBJECT it is. */
async function createChecks(env, storage) {
  const entities = () => storage.getNodes('a-1').filter((n) => n.type === 'entity');
  consent.answers = ['Allow'];
  const fields = {
    command: 'pwsh',
    args: [{ value: '-File' }, { value: 'check-quota.ps1', note: 'the vendor\'s quota script' }],
    commandNote: 'How much of the token plan is left.',
    terminalOs: 'windows',
  };
  await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 85, method: 'tools/call', params: { name: 'creds_create', arguments: { name: 'qwen token plan: quota left', kind: 'terminal', fields } } },
  ]);
  const details = entities()[0]?.details ?? {};
  check('the tree holds the command and every argument row', details.command === 'pwsh' && details.commandArgs?.length === 2, JSON.stringify(details));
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
    await speak({ CREDS_ENDPOINT_DIR: dir }, [
      ...HANDSHAKE,
      { jsonrpc: '2.0', id: 91, method: 'tools/call', params: { name: 'creds_create', arguments: { name: 'quota', kind: 'terminal', fields: { command: 'pwsh' } } } },
    ]);
    check('and the old window was sent nothing to create', posts.length === 0, JSON.stringify(posts));
  } finally {
    fake.close();
  }
}

/**
 * A fresh window for the session-terminal level: its own broker and storage folder, a stub `terminal` action and a stub `endSession`
 * that record every body they run with.
 */
function sessionWindow() {
  const { parseSessionRequest } = require(path.join(OUT, 'sshSessionCommand.js'));
  const storageDir = brokerDir();
  const seen = [];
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
      const echoed = body.session !== undefined ? { session: body.session, sessionMode: body.sessionMode ?? 'create-or-attach', reused: false, terminal: `vm-1 [${body.session}]`, window: { pid: process.pid, remote: '' } } : {};
      return Promise.resolve({ status: 200, body: { opened: true, ...echoed } });
    },
  });
  actions.register(endStub(seen));
  actions.register(imageStub(seen));
  const server = new CredsAgentServer(actions, () => {}, {
    storageDir,
    listMcpEntries: () => Promise.resolve(ENTRIES),
    resolveMcpUse: (id) => (id === 'e-1' ? { kind: 'usable', target: { accountId: 'a-1', entityId: 'e-1', entityName: 'vm-1', kind: 'ssh' } } : undefined),
  });
  const env = { CREDS_ENDPOINT_DIR: path.join(storageDir, 'endpoints') };
  const call = (id, args) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'creds_open_terminal', arguments: args } });
  const end = (id, session) => ({ jsonrpc: '2.0', id, method: 'tools/call', params: { name: 'creds_end_session', arguments: { entry: 'e-1', session } } });
  return { seen, server, env, call, end };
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

/** The window's `putImage`, stood in: the real check of the request, no ssh (`put-image-itest.cjs` has the real one). */
function imageStub(seen) {
  const { putImageOf, putImageSummary } = require(path.join(OUT, 'putImageRequest.js'));
  return {
    kind: 'ssh',
    action: 'putImage',
    mutatesSecrets: false,
    verb: 'store an image on',
    validate: (body) => (putImageOf(body).ok ? { ok: true } : { ok: false, message: putImageOf(body).error }),
    summarize: (body) => putImageSummary(putImageOf(body).request),
    describeOutcome: () => 'stored',
    run: (_ctx, body) => {
      seen.push(body);
      const { session, destination, port, data } = body;
      return Promise.resolve({ status: 200, body: { stored: true, session, destination, port, path: '/home/you/.coai-images/a.png', bytes: Buffer.from(data, 'base64').length } });
    },
  };
}

/** `creds_put_image` through the real binary and broker: the largest image there is, from the client's stdin to the window, byte for byte. */
async function putImageChecks({ seen, env }) {
  consent.answers = ['Allow'];
  const bytes = Buffer.concat([Buffer.from('\x89PNG\r\n\x1a\n', 'latin1'), Buffer.alloc(3 * 1024 * 1024 - 8, 0xfb)]); // 0xfb: base64 full of "+"
  const args = { entry: 'e-1', session: 'work', destination: 'deploy@vm-1', port: 22, format: 'png', data: bytes.toString('base64') };
  const said = await speak(env, [...HANDSHAKE, { jsonrpc: '2.0', id: 107, method: 'tools/call', params: { name: 'creds_put_image', arguments: args } }]);
  const { caller, ...sent } = seen.at(-1) ?? {};
  check(
    'creds_put_image carries an image of 3 MiB to the window as it is, with the caller, and the answer reaches the agent whole',
    caller !== undefined && JSON.stringify(sent) === JSON.stringify(args) && replyText(said, 107) === '{"stored":true,"session":"work","destination":"deploy@vm-1","port":22,"path":"/home/you/.coai-images/a.png","bytes":3145728}',
    replyText(said, 107).slice(0, 300),
  );

  // Through a Remote Bridge (here: a forwarded socket, named by the variable): the answer is the bridge's sentence, so the socket was not even tried.
  const posted = seen.length;
  const bridged = await speak({ ...env, CREDS_BROKER_SOCKET: path.join(plainDir('nosock'), 'broker.sock') }, [
    ...HANDSHAKE, { jsonrpc: '2.0', id: 108, method: 'tools/call', params: { name: 'creds_put_image', arguments: args } },
  ]);
  check('creds_put_image through a Remote Bridge sends nothing and says why', /does not work through a Remote Bridge/.test(replyText(bridged, 108)) && seen.length === posted, replyText(bridged, 108).slice(0, 300));
}

/** `creds_end_session` through the real binary and broker: the wire, the dialog, and the outcome. */
async function endSessionChecks({ seen, env, end }) {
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
}

/**
 * Level 9 — `creds_open_terminal` with a tmux session (`PLAN_open_terminal_attaches_a_session.md` S5), through the REAL binary and the REAL broker.
 *
 * <p>The window's own checker (`parseSessionRequest`, from the compiled extension) stands behind a stub action that records every body it
 * runs with, so what is observed is the wire: which keys the binary posts. The terminal itself (`createTerminal`) is not in this process;
 * the unit tests of the extension cover it, and the owner's hand checks.</p>
 *
 * <p>Its own window: an unauthenticated caller may make a window prompt five times a minute, and the levels above have spent that budget.</p>
 */
async function sessionTerminalLeg() {
  const window = sessionWindow();
  const { seen, server, env, call } = window;
  try {
    await server.share('a-1', 'e-1', 'vm-1', 'ssh');
    consent.answers = ['Allow'];
    await speak(env, [...HANDSHAKE, call(101, { entry: 'e-1', session: 'work', sessionMode: 'attach-only' })]);
    check('a session call reaches the window with the entry, the session, its mode and the caller, and nothing else', JSON.stringify(Object.keys(seen[0] ?? {}).sort((a, b) => a.localeCompare(b))) === JSON.stringify(['caller', 'entry', 'session', 'sessionMode']), JSON.stringify(seen[0] ?? null).slice(0, 240));
    await endSessionChecks(window);
    await putImageChecks(window);
  } finally {
    server.dispose();
  }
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
  actions.register(
    rotateAction(actions.resolve('db', 'query'), 'query', {
      generate: (kind) =>
        kind === 'password'
          ? { ok: true, value: 'GENERATED-9f2c41ab', kind: 'password' }
          : { ok: false, kind, message: `${kind} is not generated here.` },
      entity: () => ({ id: 'e-1', name: 'orders-db', kind: 'db', isSshEnabled: false, dbType: 'mysql' }),
      current: () => Promise.resolve('mysql://app:old@db-01.example.internal:3306/orders'),
      snapshot: () => Promise.resolve({ at: 1, name: 'orders-db', details: {}, secrets: {} }),
      record: () => Promise.resolve(),
      store: () => {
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
        return { kind: 'usable', target: target('orders-db') };
      }
      if (id === 'e-use-only') {
        return action === 'rotate'
          ? { kind: 'closed', entityName: 'staging-db', needed: 'edit' }
          : { kind: 'usable', target: target('staging-db') };
      }
      return undefined;
    },
    // One folder open to creation, so the agent names none — and could not choose another.
    mcpCreate: {
      choose: (body) => ({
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
  const env = { CREDS_ENDPOINT_DIR: endpointDir };

  // ---- the handshake and the catalog --------------------------------------
  const listed = await speak(env, [
    ...HANDSHAKE,
    { jsonrpc: '2.0', id: 2, method: 'tools/list', params: {} },
  ]);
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
  const text = called.byId.get(3)?.result?.content?.[0]?.text ?? '';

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
  // A rename on either side of the hand-written TypeScript interface and C# record arrives here as undefined, not as an error.
  check('the connection string survives', typeof entry.connectionString === 'string' && entry.connectionString.includes('db-01'));

  consent.answers = ['Allow'];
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
  }

  // ---- level 3: rotation ---------------------------------------------------
  // What the far side receives is what proves it: the agent wrote a placeholder and the window
  // must have substituted a real value into the statement before running it.

  consent.answers = ['Allow'];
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

  consent.answers = ['Allow'];
  ranQueries.length = 0;
  await speak(env, [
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
  check('and nothing ran for it', ranQueries.length === 0, JSON.stringify(ranQueries));

  consent.answers = ['Allow'];
  await speak(env, [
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
  check('the window received the secret it supplied', created.length === 1 && created[0].secret === 'AGENT-SUPPLIED-4f21', JSON.stringify(created.map((c) => c.name)));

  // ---- level 5: folders ----------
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

  // 3. Creating — it must reach the TREE, not a recording stub.
  consent.answers = ['Allow'];
  await speak(folderEnv, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 21,
      method: 'tools/call',
      params: { name: 'creds_create_folder', arguments: { name: 'staging', parent: 'f-open' } },
    },
  ]);
  const inTree = storage.getNodes('a-1').find((n) => n.name === 'staging');

  // 5. THE CHECK WITH TEETH — self-granted permissions, at the layer a hostile LOCAL PROCESS meets.
  //
  //    There are THREE narrowings in series: the tool's delegate declares `folder`, `name`, `parent`, `folderType` and nothing
  //    else (so a MODEL never hands `mcp` to the binary); `readEdit` narrows the request body to three fields; `changesOf` narrows
  //    again on the way into the node. Measured: spreading `readEdit` alone stays green (`changesOf` catches it), spreading
  //    `changesOf` alone stays green (`readEdit` already dropped it), spreading BOTH goes red — with the folder holding the
  //    `delete: "any"` it granted itself. A hostile local process does not use the schema — it posts at the broker route it read
  //    out of the announcement file, and only the window's own narrowing is between it and the switches.
  const before = JSON.stringify(storage.getNode('a-1', inTree?.id ?? 'x')?.mcp ?? null);

  // The request posted straight at the broker with no binary in the way.
  const announced = JSON.parse(
    fs.readFileSync(
      path.join(folderEnv.CREDS_ENDPOINT_DIR, fs.readdirSync(folderEnv.CREDS_ENDPOINT_DIR)[0]),
      'utf8',
    ),
  );
  // The raw route still asks the human, like every folder verb.
  consent.answers = ['Allow'];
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

  consent.answers = ['Allow'];
  await speak(folderEnv, [
    ...HANDSHAKE,
    {
      jsonrpc: '2.0',
      id: 25,
      method: 'tools/call',
      params: { name: 'creds_delete_folder', arguments: { folder: 'f-open' } },
    },
  ]);
  check('and it is still in the tree', storage.getNode('a-1', 'f-open') !== undefined);

  // H3 to H6: two windows at once. The discovery folder is an owned broker folder, so the harness's scope removes it.
  await twoWindowsLeg({ speak, check, HANDSHAKE, brokerDir, memento, secretStore, CredsAgentServer, UseActionRegistry, StorageManager, mcpUseHooks }, brokerDir());
  await kindsLeg();
  await oldWindowLeg();
  await sessionTerminalLeg();

  folderServer.dispose();
  server.dispose();
  console.log(`\n${checksRun} checks run`);
  console.log(fails === 0 ? 'all checks passed' : `${fails} check(s) failed`);
  return fails === 0 ? 0 : 1;
});
