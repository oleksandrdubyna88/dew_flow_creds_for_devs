'use strict';
// Check H6 of `research/PLAN_agent_refusal_names_unlisted_entry.md` (section 5.7): TWO windows at the same time, the REAL `creds-mcp`.
//
// What only this can show. `creds-mcp` walks the windows it finds, newest first, and a `denied` stops the walk while a `not_found` goes on
// (`src_mcp/tests/WindowsTests.cs` pins that half). Rule A makes a window answer `not_found` for an entry that the agent may not view. So
// the two halves together mean: a window that HIDES an entry lets the walk reach an older window that holds it. Each window's lookup here
// is the real `mcpUseHooks` over its own real `StorageManager`, wrapped only to count its calls.
//
// The caller gives what it already owns (its `speak`, `check`, the two folder helpers, the loaded modules), so the leg makes no helper of its
// own and no folder: every folder comes from the caller's `brokerDir`, which the harness's scope removes on every way out.
const fs = require('node:fs');
const path = require('node:path');

/** The marker that is in every name of the NEWER window: a name that reaches an answer or a dialog is found by a plain text search. */
const NEWER = 'NEWER-MARK';

/** One database entry, at the root or in a folder. */
const dbEntry = (id, name, parentId) => ({
  id,
  name,
  type: 'entity',
  parentId,
  details: { id, name, kind: 'db', isSshEnabled: false, dbType: 'mysql' },
});

/** A real vault of one account. `nodes` are added in order, so a folder comes before what it holds. */
async function vaultOf(h, nodes) {
  const storage = new h.StorageManager(h.memento(), h.secretStore());
  await storage.upsertAccount({ accountId: 'a-1', email: 'me@corp.com', provider: 'google' });
  for (const node of nodes) {
    await storage.addNode('a-1', node);
  }
  return storage;
}

/** The NEWER window's tree: `e-both` has no switch at all, so this window HIDES it (rule A). */
const newerNodes = () => [dbEntry('e-both', `${NEWER}-both`, null)];

/** The OLDER window's tree: `e-both` under a folder that opens it to use. */
const olderNodes = () => [
  { id: 'f-use', name: 'older-folder', type: 'folder', parentId: null, mcp: { view: true, use: true } },
  dbEntry('e-both', 'older-reports-db', 'f-use'),
];

/** A window over one vault. Its `query` action says which window ran it, and `log` gets a line for each id its lookup is asked about (shared, append-only). */
function windowOver(h, storage, label, log) {
  const actions = new h.UseActionRegistry();
  actions.register({
    kind: 'db',
    action: 'query',
    mutatesSecrets: false,
    verb: 'run a query on',
    validate: () => ({ ok: true }),
    summarize: (body) => String(body.query ?? ''),
    describeOutcome: () => 'done',
    run: () => Promise.resolve({ status: 200, body: { exitCode: 0, rows: 1, stdout: `ran in the ${label} window` } }),
  });
  const hooks = h.mcpUseHooks(storage, h.memento(), () => Date.now());
  return new h.CredsAgentServer(actions, () => {}, {
    storageDir: h.brokerDir(),
    listMcpEntries: () => Promise.resolve([]),
    resolveMcpUse: (entryId, action, server) => {
      log.push({ window: label, entry: entryId });
      return hooks.resolveMcpUse(entryId, action, server);
    },
    rememberMcpConsent: hooks.rememberMcpConsent,
  });
}

/**
 * Announce two windows in one folder, as `oldWindowLeg` does for one: a file per window under its own name, the newer one with the
 * later `startedAt`. Both windows run in this process, so each one's own announcement carries the same pid and the same file name.
 */
function announce(dir, newer, older) {
  const now = Date.now();
  const write = (name, server, startedAt) =>
    fs.writeFileSync(
      path.join(dir, name),
      JSON.stringify({ pid: process.pid, port: server.port, socket: null, startedAt: new Date(startedAt).toISOString() }),
    );
  write('window-new.json', newer, now);
  write('window-old.json', older, now - 60_000);
}

/** The text of the first content part of a tool result, or an empty text. */
const firstText = (content) => content?.[0]?.text ?? '';
const replyText = (said, rpcId) => firstText(said.byId.get(rpcId)?.result?.content);

/** A new record of one call's dialogs: the answers it will be given, how often it was asked, and what each dialog said. Never reused by a second call. */
const freshConsent = (answers) => ({ answers: [...answers], asked: 0, messages: [] });

/**
 * Run `work` with `state` as the record that the fake window's dialog reads (`global.__CREDS_MCP_CONSENT__`), and put the harness's own record
 * back on every way out. The harness's record is never written here, so no call sees what another call left.
 */
async function withConsent(state, work) {
  const harnessOwn = global.__CREDS_MCP_CONSENT__;
  global.__CREDS_MCP_CONSENT__ = state;
  try {
    return await work();
  } finally {
    global.__CREDS_MCP_CONSENT__ = harnessOwn;
  }
}

/**
 * One `creds_query` through the real binary, with a consent record of its own. `log` only ever grows, and every id of this leg is asked ONCE,
 * so a call's lookups are the lines of its own entry.
 */
async function ask(h, env, log, { rpcId, entry, answers = [] }) {
  const consent = freshConsent(answers);
  const request = { jsonrpc: '2.0', id: rpcId, method: 'tools/call', params: { name: 'creds_query', arguments: { entry, query: 'select 1' } } };
  const said = await withConsent(consent, () => h.speak(env, [...h.HANDSHAKE, request]));
  const lookups = (window) => log.filter((line) => line.window === window && line.entry === entry).length;
  return { text: replyText(said, rpcId), consent, newer: lookups('newer'), older: lookups('older') };
}

/** H6: the newer window hides `e-both`; the older window holds it with `use` on. The OLDER window decides, under its own consent policy. */
function checkBoth(h, call) {
  h.check('H6: the walk goes on to the older window, and it answers', call.text.includes('ran in the older window'), call.text.slice(0, 240));
}

/** The walk, with its own consent record and its own rpc id. */
async function walkChecks(h, env, log) {
  checkBoth(h, await ask(h, env, log, { rpcId: 104, entry: 'e-both', answers: ['Allow'] }));
}

/**
 * Level 9 — a hidden entry is a missing one, with two windows (H6).
 *
 * @param {object} h what the harness owns: `speak`, `check`, `HANDSHAKE`, `brokerDir`, `memento`, `secretStore`,
 *   and the loaded `CredsAgentServer`, `UseActionRegistry`, `StorageManager`, `mcpUseHooks`. The consent record is NOT given:
 *   each call makes its own.
 * @param {string} discoveryDir the folder that `creds-mcp` is told to read (`CREDS_ENDPOINT_DIR`); the caller made it, so its sweep owns it.
 */
async function twoWindowsLeg(h, discoveryDir) {
  const log = [];
  const newer = windowOver(h, await vaultOf(h, newerNodes()), 'newer', log);
  const older = windowOver(h, await vaultOf(h, olderNodes()), 'older', log);
  try {
    await newer.ensureStarted();
    await older.ensureStarted();
    announce(discoveryDir, newer, older);
    await walkChecks(h, { CREDS_ENDPOINT_DIR: discoveryDir }, log);
  } finally {
    newer.dispose();
    older.dispose();
  }
}

module.exports = { twoWindowsLeg };
