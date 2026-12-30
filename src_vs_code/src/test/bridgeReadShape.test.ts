import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRIDGE_BYTE_EQUAL_READS, BRIDGE_READ_SHAPES, BRIDGE_ROUTES } from '../bridgeAllowList';
import type { ReadRouteSources } from '../brokerReadRoutes';
import { visibleMcpEntries } from '../mcpEntries';
import { loadBridgeModules } from './bridgeModules';
import { ACCOUNT, CONTEXT_1, PLANTED, PLANTED_IDS, WallWorld, send, viaBridge, viaMain, wallWorld } from './bridgeWallWorld';

/**
 * What a bridge may SAY about the entries in its scope (Amendment 6, F.3; the parent's §4.2, D12): every served read, walked
 * from the route to the JSON a client parses, and the one function every bridged listing row passes.
 *
 * <p>The bodies are read as served TEXT, never as the in-process object: an optional field set to `undefined` is a key of the
 * object and absent on the wire, and the wire is what an agent sees.</p>
 */

const SERVED_READS = BRIDGE_ROUTES.filter((route) => route.method === 'GET' && route.decision.served).map((route) => route.path);

/** What each served read is asked with: a walk that has to name every served GET, so a new read cannot be served unwalked. */
const WALK: Readonly<Record<string, readonly string[]>> = {
  '/v1/health': [''],
  '/v1/mcp/kinds': [''],
  '/v1/mcp/kind-help': ['?kind=ssh', '?kind=db', '?kind=nonsense'],
  '/v1/aliases': [''],
  '/v1/mcp/entries': [''],
  '/v1/mcp/config-snippet': ['?id=e1', '?id=e1&language=shell'],
  '/v1/mcp/folders': [''],
};

const ALL_IN_SCOPE = ['e1', 'e2', 'e-out', ...PLANTED_IDS];

const asks = (path: string): string[] => {
  const queries = WALK[path];
  assert.ok(queries !== undefined, `${path} is served and the walk does not ask it: add it to WALK`);
  return queries.map((query) => `${path}${query}`);
};

const bodyOf = async (ww: WallWorld, door: 'bridge' | 'main', pathAndQuery: string): Promise<string> => {
  const reply = await send(door === 'bridge' ? viaBridge(ww.bridge) : viaMain(ww), { method: 'GET', path: pathAndQuery });
  assert.equal(reply.status, 200, `${door} ${pathAndQuery}: ${reply.body}`);
  return reply.body;
};

/** Every key of every object at every depth of a parsed body. */
function keysAt(value: unknown): string[] {
  if (Array.isArray(value)) {
    return value.flatMap(keysAt);
  }
  return typeof value === 'object' && value !== null ? Object.entries(value).flatMap(([key, inner]) => [key, ...keysAt(inner)]) : [];
}

/** The field list of a served read, or the failure that is default deny. */
function fieldsFor(path: string): readonly string[] {
  const fields = BRIDGE_READ_SHAPES[path];
  if (fields === undefined) {
    assert.fail(`${path} is a served read with no field list: default deny (add a row to BRIDGE_READ_SHAPES, or pin it byte-equal)`);
  }
  return fields;
}

/** The row of an entry, as the bridge served it (parsed from text). */
async function servedRow(ww: WallWorld, id: string): Promise<Record<string, unknown>> {
  const listed = JSON.parse(await bodyOf(ww, 'bridge', '/v1/mcp/entries')) as { entries: Record<string, unknown>[] };
  const row = listed.entries.find((entry) => entry.id === id);
  assert.ok(row !== undefined, `${id} is in the served listing`);
  return row;
}

/** The routes that serve a list, and the field it is in. */
const LIST_FIELDS: Readonly<Record<string, string>> = { '/v1/aliases': 'aliases', '/v1/mcp/entries': 'entries' };

/** A list route must carry its list field, as a non-empty array: a response with no field, or an empty one, has no stray key to find. */
function assertListNotEmpty(path: string, ask: string, body: Record<string, unknown>): void {
  const field = LIST_FIELDS[path];
  if (field !== undefined) {
    const rows = body[field];
    assert.ok(Array.isArray(rows) && rows.length > 0, `${ask} has no non-empty "${field}" array`);
  }
}

/** The keys a served body carries, after asserting each is in its route's field list (a byte-equal route has none to check). */
function keysWithinList(path: string, ask: string, text: string): string[] {
  if (BRIDGE_BYTE_EQUAL_READS.includes(path)) {
    return [];
  }
  const allowed = new Set(fieldsFor(path));
  const body = JSON.parse(text) as Record<string, unknown>;
  assertListNotEmpty(path, ask, body);
  const keys = keysAt(body);
  assert.deepEqual([...new Set(keys.filter((key) => !allowed.has(key)))], [], `${ask} served keys its field list does not name`);
  return keys;
}

test('RS1: every key at every depth of every served read is in that route\'s field list, or the route is pinned byte-equal', async () => {
  const ww = await wallWorld({ fullVault: true, scope: ALL_IN_SCOPE });
  try {
    const seen = new Set<string>();
    for (const path of SERVED_READS) {
      for (const ask of asks(path)) {
        keysWithinList(path, ask, await bodyOf(ww, 'bridge', ask)).forEach((key) => seen.add(key));
      }
    }
    // Teeth: the walk saw what it is meant to check. A snippet that was never served, or an empty alias list, would pass for ever.
    for (const key of ['snippet', 'code', 'where', 'name', 'kind', 'hasPassword', 'variants']) {
      assert.ok(seen.has(key), `the walk never saw "${key}" in a served body`);
    }
  } finally {
    ww.dispose();
  }
});

/** Every served read, asked through the bridge: the text of each body. */
async function walkedThroughBridge(ww: WallWorld): Promise<Array<{ ask: string; text: string }>> {
  const walked: Array<{ ask: string; text: string }> = [];
  for (const ask of SERVED_READS.flatMap(asks)) {
    walked.push({ ask, text: await bodyOf(ww, 'bridge', ask) });
  }
  return walked;
}

const FORBIDDEN = [PLANTED.S1, PLANTED.S2, PLANTED.S3a, PLANTED.S3b, PLANTED.S4a, PLANTED.S4b, PLANTED.FOLDER, 'creds://', 'Password=', '?password'];

/** What the main port still serves, whole: the control that shows the test can see what it looks for. */
const SERVED_WHOLE_LOCALLY = [
  `deploy ${PLANTED.REFERENCE}`,
  `"folder":"${PLANTED.FOLDER}"`,
];

/** The passwords of the stored connection strings: the main port does not serve them either. */
const PASSWORDS = [PLANTED.S1, PLANTED.S2, PLANTED.S3a, PLANTED.S3b, PLANTED.S4a, PLANTED.S4b];

test('RS3: five strings through the wall — none crosses a bridge, and the main port is the control that shows the test can see them, without a password', async () => {
  const ww = await wallWorld({ fullVault: true, scope: ALL_IN_SCOPE });
  try {
    for (const { ask, text } of await walkedThroughBridge(ww)) {
      assert.deepEqual(FORBIDDEN.filter((word) => text.includes(word)), [], `${ask} carries these through the bridge`);
    }
    for (const id of ['db-kv', 'db-qs', 'db-slash', 'db-at']) {
      assert.equal((await servedRow(ww, id)).hasConnectionString, true, `${id} says it has a connection string`);
    }
    assert.equal((await servedRow(ww, 'tm-ref')).hasCommand, true);
    assert.equal((await servedRow(ww, 'in-folder')).folder, '');

    const main = await bodyOf(ww, 'main', '/v1/mcp/entries');
    assert.equal(main, JSON.stringify({ entries: await visibleMcpEntries(ww.vault) }), 'the main port serves visibleMcpEntries, untouched');
    assert.deepEqual(SERVED_WHOLE_LOCALLY.filter((whole) => !main.includes(whole)), [], 'the main port still serves these whole');
    assert.deepEqual(PASSWORDS.filter((word) => main.includes(word)), [], 'the main port serves a password');
  } finally {
    ww.dispose();
  }
});

test('RS5: the listing a bridge builds is the wall\'s, field by field — a key planted on the stored row is not served', async () => {
  const modules = loadBridgeModules();
  const real: ReadRouteSources = { aliases: () => [], mcpEntries: () => Promise.resolve([]), visibleConfig: () => undefined, folders: () => [] };
  assert.equal(modules.scope.OPEN_VIEW.sources(real, undefined), real, 'the local door\'s view is the identity: its listing is untouched');
  const ww = await wallWorld();
  try {
    const rows = await ww.wall.listEntriesOf(ACCOUNT);
    const planted = rows.map((row) => Object.assign(row, { leak: 'zq-planted-s5' }));
    const view = modules.scope.doorView(CONTEXT_1, { ...ww.wall, listEntriesOf: () => Promise.resolve(planted) });
    const served = JSON.stringify(await view.sources(real, undefined).mcpEntries?.());
    assert.ok(served.includes('"id":"e1"'), 'the row was listed');
    assert.equal(served.includes('leak'), false);
    assert.equal(served.includes('zq-planted-s5'), false);
  } finally {
    ww.dispose();
  }
});
