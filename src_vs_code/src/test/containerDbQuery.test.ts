import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BRIDGE_USE_REFUSED } from '../bridgeScope';
import { BRIDGED_DB_PROFILES } from '../bridgedDbProfile';
import type { ContainerDeps } from '../containerDbQuery';
import { message } from './bridgeDoorHarness';
import { send, viaBridge, wallWorld } from './bridgeWallWorld';
import { OUTPUT, queryWorld } from './bridgedDbQueryWorld';

/** Through the real bridge door and the real `dbQueryAction`: an image whose client is another build than the recorded one runs no query. */

const OTHER_BUILD = ['== sqlcmd', 'Microsoft (R) SQL Server Command Line Tool', 'Version 18.6.0001.1 Linux', '== files', '/opt/microsoft/msodbcsql18/lib64/libmsodbcsql-18.6.so.1.1', 'missing 0', ''].join('\n');

test('an_image_whose_client_is_another_build_runs_no_query', async () => {
  const runs: string[][] = [];
  const container: ContainerDeps = {
    runtime: { tool: '/fake/wslc', image: 'creds-db-clients:other' },
    run: (_program, argv) => {
      runs.push(argv);
      return Promise.resolve({ ...OUTPUT, exitCode: 0, stdout: OTHER_BUILD, stderr: '' });
    },
  };
  const qw = await queryWorld('mssql', 'Server=db.example.test,1444;Database=orders;User Id=app;Password=pw three=x y', BRIDGED_DB_PROFILES, { container });
  const ww = await wallWorld({ query: qw.action });
  try {
    const reply = await send(viaBridge(ww.bridge), { path: '/v1/mcp/use/query', body: { entry: 'e1', alias: 'one', query: 'select 1' } });
    assert.equal(message(reply), BRIDGE_USE_REFUSED('prod'));
    assert.equal(runs.length, 1, 'the probe alone');
    assert.ok(qw.journal.some((line) => line.includes('18.6.0001.1')), qw.journal.join('\n'));
  } finally {
    ww.dispose();
  }
});
