import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRIDGE_USE_REFUSED } from '../bridgeScope';
import { statusForErrorCode } from '../brokerProtocol';
import { type DbClient, type DbProfileRow } from '../bridgedDbProfile';
import type { DbType } from '../types';
import { code, message } from './bridgeDoorHarness';
import { Ask, send, viaBridge, wallWorld } from './bridgeWallWorld';
import { QueryOptions, QueryWorld, RECORDED, SERVED_BUILDS, foundPath, queryWorld } from './bridgedDbQueryWorld';

/**
 * The bridged road of a database `query` through the real doors, with the client check (E1.7 spec §S7.6 and §S7.11, DG7-DG11, DC13): what is spawned, in which order, from
 * which path and which folder, and what the agent and the journal are told. Every case sits beside an observation of what was started, never beside words alone.
 */

const QUERY_SENTENCE = 'The database client runs on this computer, using the connection stored in "prod". Its output goes back to the agent on that server.';
const GENERIC = [statusForErrorCode('not_supported'), 'not_supported', BRIDGE_USE_REFUSED('prod')] as const;
const ENTRIES: readonly { readonly dbType: DbType; readonly client: DbClient; readonly connection: string }[] = [
  { dbType: 'postgres', client: 'psql', connection: 'postgresql://app:pw-one@db.example.test:5433/orders' },
  { dbType: 'mysql', client: 'mysql', connection: 'mysql://app:pw-two@db.example.test:3307/orders' },
  { dbType: 'mssql', client: 'sqlcmd', connection: 'Server=db.example.test,1444;Database=orders;User Id=app;Password=pw-three' },
];
const REFUSED_JOURNAL = ' (a Remote Bridge was told only that it could not be used)';
const query = (body: Record<string, unknown> = { entry: 'e1', alias: 'one', query: 'select 1' }): Ask => ({ path: '/v1/mcp/use/query', body });

/** Runs `use` against a world of the entry and a wall around its action; both are disposed. */
async function through(entry: (typeof ENTRIES)[number], profiles: readonly DbProfileRow[], options: QueryOptions, use: (qw: QueryWorld, ww: Awaited<ReturnType<typeof wallWorld>>) => Promise<void>): Promise<void> {
  const qw = await queryWorld(entry.dbType, entry.connection, profiles, options);
  const ww = await wallWorld({ query: qw.action });
  try {
    await use(qw, ww);
  } finally {
    ww.dispose();
  }
}

const kinds = (qw: QueryWorld): string[] => qw.runs.map((run) => run.kind);

test('DG7 (V4, T64, T74): a table that serves the pair and a good verdict: one dialog with today\'s words, the version spawn and then the query spawn, both of the same path; a second call records the query spawn alone', async () => {
  for (const entry of ENTRIES) {
    await through(entry, SERVED_BUILDS, { check: 'real' }, async (qw, ww) => {
      const first = await send(viaBridge(ww.bridge), query());

      assert.equal(first.status, 200, `${entry.client}: ${first.body}`);
      assert.equal(ww.w.dialogs.length, 1, `${entry.client}: one dialog`);
      assert.equal(ww.w.dialogs[0].split('\n')[2], `Through the Remote Bridge of "prod server". ${QUERY_SENTENCE}`, `${entry.client}: the words are today's`);
      assert.deepEqual(kinds(qw), ['version', 'query'], `${entry.client}: the version, then the query`);
      assert.deepEqual([qw.runs[0].command, qw.runs[1].command], [foundPath(entry.client), foundPath(entry.client)], `${entry.client}: the same path, not the bare word`);
      assert.deepEqual(qw.runs[0].args, entry.client === 'sqlcmd' ? ['-?'] : ['--version'], `${entry.client}: the version flag alone`);
      assert.equal(qw.runs[0].shell || qw.runs[1].shell, false, `${entry.client}: no shell`);

      assert.equal((await send(viaBridge(ww.bridge), query())).status, 200);
      assert.deepEqual(kinds(qw), ['version', 'query', 'query'], `${entry.client}: a second call records the query spawn alone`);
    });
  }
});

/** The line of a build no row lists, per client. */
const WRONG_BUILD: Readonly<Record<DbClient, { readonly line: string; readonly token: string }>> = {
  psql: { line: 'psql (PostgreSQL) 14.24 (Ubuntu 14.24-1.pgdg22.04+2)\n', token: 'psql (PostgreSQL) 14.24 (Ubuntu 14.24-1.pgdg22.04+2)' },
  mysql: { line: '/usr/bin/mysql  Ver 8.0.46-0ubuntu0.22.04.5 for Linux on x86_64 ((Ubuntu))\n', token: 'mysql  Ver 8.0.46-0ubuntu0.22.04.5 for Linux on x86_64 ((Ubuntu))' },
  sqlcmd: { line: 'Microsoft (R) SQL Server Command Line Tool\nVersion 17.11.0001.1 Linux\n', token: 'Version 17.11.0001.1 Linux with the driver 18.6.1.1' },
};
const SYSTEM_WORD: Partial<Record<NodeJS.Platform, string>> = { linux: 'Linux', win32: 'Windows', darwin: 'macOS' };
const BUILD_WORDS: Readonly<Record<DbClient, string>> = {
  psql: `psql ${RECORDED.psql.version} ${RECORDED.psql.tag}`,
  mysql: `Oracle's mysql ${RECORDED.mysql.version} ${RECORDED.mysql.tag}`,
  sqlcmd: `the ODBC sqlcmd ${RECORDED.sqlcmd.version} ${RECORDED.sqlcmd.tag} with the driver 18.6.1.1`,
};

test('DG8 (V4, T65, T67): a table that serves the pair and a bad verdict: one dialog, the generic body, DR8 in the journal, one version spawn and no query spawn; a second call asks again', async () => {
  for (const entry of ENTRIES) {
    const wrong = WRONG_BUILD[entry.client];
    await through(entry, SERVED_BUILDS, { check: 'real', versionLine: wrong.line }, async (qw, ww) => {
      const reply = await send(viaBridge(ww.bridge), query());

      assert.deepEqual([reply.status, code(reply), message(reply)], [...GENERIC], `${entry.client}: the generic body`);
      assert.equal(ww.w.dialogs.length, 1, `${entry.client}: one dialog`);
      assert.deepEqual(kinds(qw), ['version'], `${entry.client}: one version spawn and no query spawn`);
      const dr8 = `The ${entry.client} on this computer answered ${wrong.token}. A Remote Bridge runs a query with ${entry.client} on ${SYSTEM_WORD[process.platform] ?? process.platform} only for the builds that were measured: ${BUILD_WORDS[entry.client]}.`;
      assert.deepEqual(qw.journal, [`prod: ${dr8}${REFUSED_JOURNAL}`], `${entry.client}: DR8 in the journal`);
      assert.equal(reply.body.includes(wrong.token), false, `${entry.client}: the agent is told none of it`);

      await send(viaBridge(ww.bridge), query());
      assert.deepEqual(kinds(qw), ['version', 'version'], `${entry.client}: a bad verdict is asked again`);
    });
  }
});



/* ---------------------------------------------------------------------------------------------------------------
 * E1.7 V5 (§S7.8): the gate's refusal before the consent dialog, through the broker's own road
 * ------------------------------------------------------------------------------------------------------------- */








