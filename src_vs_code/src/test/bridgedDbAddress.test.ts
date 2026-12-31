import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { ContainerDeps } from '../containerDbQuery';
import type { UseAction } from '../useActions';
import { type Ask, send, viaBridge, wallWorld } from './bridgeWallWorld';
import { queryWorld } from './bridgedDbQueryWorld';

/**
 * The address in the dialog of a query that goes through the bridge's server is read from the stored connection BEFORE anybody allowed the
 * call. So the read must tell the agent nothing, and a read that fails or never ends must neither skip the question nor hold it back.
 */

const CONNECTION = 'Server=db.example.test,1444;Database=orders;User Id=app-user;Password=pw-three';
const PARTS = ['db.example.test', '1444', 'app-user', 'pw-three'];
const QUERY: Ask = { path: '/v1/mcp/use/query', body: { entry: 'e1', alias: 'one', query: 'select 1' } };
const UNREAD = 'The address of the database stored in "prod" could not be read.';

type Read = NonNullable<UseAction['bridgedTarget']>;

interface Seen {
  readonly answer: { readonly status: number; readonly body: string };
  readonly dialogs: readonly string[];
  readonly journals: string;
  readonly started: number;
}

/** One bridged query whose dialog nobody allows, with the action's own read of the address or the one given. */
async function refusedQuery(read?: Read): Promise<Seen> {
  let started = 0;
  const run: ContainerDeps['run'] = () => {
    started += 1;
    return Promise.reject(new Error('nothing may start'));
  };
  const qw = await queryWorld('mssql', CONNECTION, undefined, { container: { runtime: { tool: '/fake/wslc', image: 'creds-db:address' }, run } });
  const action = read === undefined ? qw.action : { ...(qw.action as UseAction), bridgedTarget: read };
  const ww = await wallWorld({ query: action, allows: 0 });
  try {
    const { status, body } = await send(viaBridge(ww.bridge), QUERY);
    return { answer: { status, body }, dialogs: ww.w.dialogs, journals: [...qw.journal, ...ww.w.audit].join('\n'), started };
  } finally {
    ww.dispose();
  }
}

test('the person reads the address, and the agent and the journals read nothing of the stored connection', async () => {
  const seen = await refusedQuery();
  assert.equal(seen.dialogs.length, 1);
  assert.ok(seen.dialogs[0].includes('Database "db.example.test:1444", as seen from "prod server".'), seen.dialogs[0]);
  for (const part of ['app-user', 'pw-three']) {
    assert.ok(!seen.dialogs[0].includes(part), `the dialog holds ${part}`);
  }
  for (const part of PARTS) {
    assert.ok(!`${seen.answer.body}\n${seen.journals}`.includes(part), `the agent or a journal reads ${part}`);
  }
});

test('a read that fails or never ends still asks the person first, and the agent gets the same answer as for one that works', async () => {
  const works = await refusedQuery();
  const reads: readonly Read[] = [() => Promise.reject(new Error(CONNECTION)), () => new Promise(() => undefined)];
  for (const seen of await Promise.all(reads.map(refusedQuery))) {
    assert.equal(seen.dialogs.length, 1, 'the question was asked');
    assert.ok(seen.dialogs[0].includes(UNREAD), seen.dialogs[0]);
    assert.equal(seen.started, 0, 'nothing ran');
    assert.deepEqual(seen.answer, works.answer);
    for (const part of PARTS) {
      assert.ok(!`${seen.dialogs[0]}\n${seen.journals}`.includes(part), `${part} came out of the failed read`);
    }
  }
});

test('the run is handed the address the dialog named, not the one the entry has by then', async () => {
  const qw = await queryWorld('mssql', CONNECTION);
  const addresses = ['named:1', 'edited:2'];
  let handed: string | undefined;
  const action: UseAction = {
    ...(qw.action as UseAction),
    bridgedTarget: () => Promise.resolve(addresses.shift()),
    namesTarget: () => true,
    run: (ctx) => {
      handed = ctx.address;
      return Promise.resolve({ status: 200, body: {} });
    },
  };
  const ww = await wallWorld({ query: action });
  try {
    await send(viaBridge(ww.bridge), QUERY);
    assert.ok(ww.w.dialogs[0].includes('"named:1"'), ww.w.dialogs[0]);
    assert.equal(handed, 'named:1');
  } finally {
    ww.dispose();
  }
});
