'use strict';
// One window of the product for the road rig (`bridged-db-road-itest.cjs`): the real `runBridgedDbQuery`, the real tunnel, certificate store, rule and vault from `out/`, with the person and the
// journal recorded. The one thing not the product's is the container tool: Docker in the place of wslc, which take the same words.
const path = require('node:path');
const os = require('node:os');

const OUT = path.join(__dirname, '..', '..', 'out');
const load = (file) => require(path.join(OUT, file));
const SERVERS = ['road', 'closed'];
/** Calls of one window at a time: the rig waits for a turn, so the product's own cap (`ExecSlots`) is never the answer of a leg. */
const AT_ONCE = 6;

/** The modules, loaded once: the vault's test world first, since each load under a stubbed `vscode` starts a new graph. */
let loaded;
function product() {
  loaded ??= (() => {
    const world = load(path.join('test', 'pinWorld.js'));
    const [tunnel, query, check, call, client, certs, slots, scope, context, container, clients, plain] = load(path.join('test', 'vscodeStub.js')).loadEachWithVscode([
      '../sshTunnel', '../bridgedDbQuery', '../containerDbQuery', '../bridgedSshCall', '../bridgedSshClient', '../dbCertStore', '../execSlots', '../bridgeScope', '../bridgeContext', '../containerDb', '../containerTunnel', '../dbPlainStore',
    ], world.clickVscode([], world.sinks()));
    return { world, ...tunnel, ...query, ...check, ...call, ...client, ...certs, ...slots, ...scope, ...context, ...container, ...clients, ...plain, engine: load('dbEngine.js'), profile: load('bridgedDbProfile.js') };
  })();
  return loaded;
}

/** Lets `count` in at a time. */
function gate(count) {
  const waiting = [];
  let inside = 0;
  return async (work) => {
    if (inside >= count) {
      await new Promise((resolve) => waiting.push(resolve));
    } else {
      inside += 1;
    }
    try {
      return await work();
    } finally {
      const next = waiting.shift();
      if (next === undefined) {
        inside -= 1;
      } else {
        next();
      }
    }
  };
}

/** The bridge's own SSH entry in the vault: the rig's server, its key pinned. */
const sshEntry = (id, at) => ({ id, name: `the server ${id}`, kind: 'ssh', isSshEnabled: true, user: at.user ?? 'bridge', host: '127.0.0.1', port: at.ports[id], hostKey: at.hostPin });

/** The person of one call: what the checkbox says, and what was asked. */
function personOf(accepts) {
  const told = { setting: [], changed: [], plain: [] };
  return {
    told,
    person: {
      acceptsSelfSigned: () => accepts, settingWouldHelp: (name) => told.setting.push(name), certificateChanged: (notice) => told.changed.push(notice), passwordInPlain: (notice) => told.plain.push(notice),
    },
  };
}

/** The connection text an entry stores. */
const storedOf = (dbType, { user, word, host, port, database = '', query = '' }) => {
  const scheme = { postgres: 'postgresql', mysql: 'mysql', mssql: 'mssql', mongodb: 'mongodb', redis: 'redis', clickhouse: 'clickhouse', elasticsearch: 'http', cassandra: 'cassandra' }[dbType];
  return `${scheme}://${encodeURIComponent(user)}:${encodeURIComponent(word)}@${host}:${port}/${database}${query}`;
};

/**
 * A window. `at` is `{ storageDir, image, tool, ports: { road, closed }, keyText, hostPin }`; without an `image` the window has no container. Its `ask` runs one query as an agent on the server asks it:
 * `{ name, dbType, stored, query, accepts, server, signal }` in; `{ status, body, notes, told, ms }` out, or `threw` for a call that ended by an error.
 */
async function openWindow(at) {
  const parts = product();
  const storage = parts.world.memoryStorage(parts.world.clickVscode([], parts.world.sinks()));
  for (const id of SERVERS) {
    await parts.world.seedEntry(storage, sshEntry(id, at), { 'private key': at.keyText });
  }
  const closing = new AbortController();
  const slots = new parts.ExecSlots(AT_ONCE);
  const inTurn = gate(AT_ONCE);
  const certs = new parts.DbCertStore(path.join(at.storageDir, 'db-certs'));
  const plain = parts.plainStoreIn(at.storageDir);
  const client = parts.bridgedSshClientCheck({ storageDir: at.storageDir });
  const journal = [];
  const seeded = new Map();
  const common = (note) => ({ storage, storageDir: at.storageDir, signal: closing.signal, acquireExecSlot: slots.acquire, note, ...(at.image === undefined ? {} : { container: { runtime: { tool: at.tool, image: at.image } } }) });
  const depsOf = (note, person) => {
    const base = common(note);
    const ssh = {
      ...base, agentSocket: () => undefined, onMutated: () => undefined, log: { write: () => undefined },
      bridgedSshConfig: parts.bridgedSshConfigWriter({ storage, storageDir: at.storageDir, home: os.homedir(), note }), bridgedClient: client,
    };
    return { ...base, onPath: () => false, road: { openTunnel: parts.openTunnelOverSsh(ssh), person, certs, plain } };
  };
  const seed = (id, call) => {
    const entity = { id, name: call.name, kind: 'db', ...parts.engine.engineFields(call.dbType) };
    const done = seeded.get(call.name) ?? parts.world.seedEntry(storage, entity, { 'database connection': call.stored });
    seeded.set(call.name, done);
    return done.then(() => entity);
  };
  const run = async (call) => {
    const id = `db-${call.name}`;
    const entity = await seed(id, call);
    const server = call.server ?? 'road';
    const notes = [];
    const { told, person } = personOf(call.accepts ?? true);
    const bridge = parts.freezeBridgeContext({ bridgeId: 'rig', accountId: parts.world.ACCOUNT, serverEntityId: server, serverName: `the server ${server}`, target: `${at.user ?? 'bridge'}@127.0.0.1:${at.ports[server]}`, remoteOs: 'linux' });
    const ctx = { accountId: parts.world.ACCOUNT, entityId: id, entityName: call.name, signal: call.signal ?? new AbortController().signal, bridge };
    const deps = depsOf((line) => {
      notes.push(line);
      journal.push(line);
    }, person);
    call.onStart?.();
    const began = Date.now();
    const result = await parts.runBridgedDbQuery(deps, ctx, entity, call.dbType, { query: call.query }).catch((error) => ({ status: 0, body: {}, threw: String(error) }));
    return { ...result, notes, told, ms: Date.now() - began };
  };
  return {
    ask: (call) => inTurn(() => run(call)),
    /** The product's own check of a client in the image, against its own table. */
    check: (name) => parts.containerCheck(common((line) => journal.push(line)), { accountId: 'rig', entityId: 'rig', entityName: 'the rig', signal: closing.signal }, name),
    /** The whole of what an agent is told of a refusal. */
    generalOnly: (result, name) => Object.keys(result.body).join() === 'error' && result.body.error.message === parts.BRIDGE_USE_REFUSED(name),
    /** The window goes away. */
    close: () => closing.abort(),
    slotsBack: () => Array.from({ length: AT_ONCE }, () => slots.acquire()).every((release) => release !== undefined),
    journal,
  };
}

module.exports = { load, product, openWindow, storedOf };
