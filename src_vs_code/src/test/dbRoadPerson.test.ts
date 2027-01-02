import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import type { DbCertKey } from '../bridgedDbRoad';
import { NOTICE_QUIET_MS } from '../dbRoadNotices';
import { loadWithVscode } from './vscodeStub';

/**
 * The person's side of a database query through a Remote Bridge: who may turn the checkbox on, which certificate a click trusts, and that an
 * agent which calls again and again cannot put notice after notice in front of the person until one is clicked away.
 */

type Module = typeof import('../dbRoadPerson');

interface Notice {
  readonly text: string;
  answer(choice: string | undefined): void;
}

const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));

/** The person's side over a settings value as `inspect` answers it, with every notice kept open until the test answers it. */
function personWith(inspected: Record<string, unknown> = {}): { person: ReturnType<Module['dbRoadPerson']>; notices: Notice[]; clock: { now: number } } {
  const notices: Notice[] = [];
  const clock = { now: 0 };
  // What `get` would answer: VS Code lets the narrower scope win.
  const merged = ['workspaceFolderValue', 'workspaceValue', 'globalValue'].map((scope) => inspected[scope]).find((value) => value !== undefined);
  const stub = {
    window: { showWarningMessage: (text: string) => new Promise((resolve) => notices.push({ text, answer: resolve })) },
    workspace: { getConfiguration: () => ({ inspect: () => inspected, get: () => merged }) },
    commands: { executeCommand: () => Promise.resolve() },
  };
  const { dbRoadPerson } = loadWithVscode<Module>('../dbRoadPerson', stub);
  return { person: dbRoadPerson({ log: () => undefined, now: () => clock.now }), notices, clock };
}

const KEY: DbCertKey = { accountId: 'a1', entityId: 'e1', serverAccountId: 'a1', serverEntityId: 's1', address: { host: 'localhost', port: 1433 } };
const changed = (shown: string, trust: () => void) => ({ dbType: 'clickhouse' as const, key: KEY, entryName: 'orders', serverName: 'build', remembered: 'a'.repeat(64), shown: shown.repeat(64), trust });

test('a repository cannot turn the checkbox on: a workspace or folder value is not read, only the User value is', () => {
  assert.equal(personWith({ defaultValue: false, workspaceValue: true, workspaceFolderValue: true }).person.acceptsSelfSigned(), false);
  assert.equal(personWith({ defaultValue: false, globalValue: false, workspaceValue: true }).person.acceptsSelfSigned(), false);
  assert.equal(personWith({ defaultValue: false, globalValue: true }).person.acceptsSelfSigned(), true);
});

test('a click on an old notice trusts the certificate that notice showed, never one that came later', async () => {
  const { person, notices } = personWith();
  const trusted: string[] = [];
  person.certificateChanged(changed('b', () => trusted.push('b')));
  person.certificateChanged(changed('c', () => trusted.push('c')));
  assert.equal(notices.length, 1, 'one open notice of a key');
  assert.ok(notices[0].text.includes('b'.repeat(16)));

  notices[0].answer('Trust the new one');
  await settle();
  assert.deepEqual(trusted, ['b']);

  person.certificateChanged({ ...changed('d', () => trusted.push('d')), remembered: '' });
  assert.match(notices[1].text, /ClickHouse is sent its password as it is/);
  notices[1].answer('Allow for this database');
  await settle();
  assert.deepEqual(trusted, ['b', 'd'], 'the first certificate of a database that is sent its password as it is');
});

test('only a click on the button that says so allows a password without TLS', async () => {
  for (const [answer, allowed] of [['Not now', 0], [undefined, 0], ['Allow for this database', 1]] as const) {
    const { person, notices } = personWith();
    let times = 0;
    person.passwordInPlain({ dbType: 'redis', key: KEY, entryName: 'cache', serverName: 'build', allow: () => { times += 1; } });
    notices[0].answer(answer);
    await settle();
    assert.equal(times, allowed, String(answer));
  }
});

test('an agent that calls again and again cannot flood the person: one open notice, and after a close without a click a pause', async () => {
  const raises: readonly ((person: ReturnType<Module['dbRoadPerson']>) => void)[] = [
    (person) => person.settingWouldHelp('orders'),
    (person) => person.certificateChanged(changed('b', () => assert.fail('nobody clicked'))),
  ];
  for (const raise of raises) {
    const { person, notices, clock } = personWith();
    const loop = (): void => Array.from({ length: 50 }).forEach(() => raise(person));
    loop();
    assert.equal(notices.length, 1, 'one while it is open');

    notices[0].answer(undefined);
    await settle();
    clock.now = NOTICE_QUIET_MS - 1;
    loop();
    assert.equal(notices.length, 1, 'none during the pause');

    clock.now = NOTICE_QUIET_MS;
    loop();
    assert.equal(notices.length, 2, 'one again after it');
  }
});
