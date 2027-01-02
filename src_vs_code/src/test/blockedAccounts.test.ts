import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { BLOCKED_PREFIX, BlockedAccounts } from '../blockedAccounts';
import { bridgeStanding, evictAndLock, wireDevBinding } from '../corpBindingWiring';
import { LoginKeySession } from '../devLoginKeySession';
import type { LoginKeyOutcome } from '../orgLoginKeyClient';
import { OrgMembersClient } from '../orgMembersClient';
import { HearStanding, tellStanding } from '../serverStanding';
import { ServerTransport } from '../serverTransport';
import type { StoredAccount } from '../types';
import { secretStorage } from './vaultKeysWorld';
import { serverLink } from '../vaultServerFetch';

/**
 * An organisation deactivates an account (#464): the first window that hears it locks every window, once; after that the account is only
 * refused, in every window, until an answer says that it is active again. The real session, wiring and mark, over one storage.
 */
const WORK: StoredAccount = { accountId: 'work', email: 'me@corp.test', provider: 'google' };

function windowOver(stored: Map<string, string>): { lockElsewhere: () => void; transports: { onStanding: HearStanding | undefined }; answer: LoginKeyOutcome; locks: number; blocked: BlockedAccounts; session: LoginKeySession; keys: { standingOf: ((account: StoredAccount) => string) | undefined; loginKeys: never } } {
  const blocked = new BlockedAccounts(secretStorage(stored));
  const lockListeners: (() => void)[] = [];
  const keys = { standingOf: undefined, loginKeys: undefined as never, onDidLock: (listener: () => void) => lockListeners.push(listener) };
  const transports = { onStanding: undefined as HearStanding | undefined };
  const self = { lockElsewhere: () => lockListeners.forEach((listener) => listener()), transports, answer: { kind: 'blocked' } as LoginKeyOutcome, locks: 0, blocked, keys, session: undefined as unknown as LoginKeySession };
  self.session = new LoginKeySession(() => ({ fetchLoginKey: () => Promise.resolve(self.answer) }) as never, evictAndLock({ clearCache: () => undefined, lock: () => {
    self.locks += 1;
    lockListeners.forEach((listener) => listener());
  } }, blocked));
  wireDevBinding({ session: self.session, keys, sync: { resolveBinding: undefined }, blocked, transports, policyOf: () => undefined, storedPin: () => Promise.resolve(undefined), heartbeatOf: () => undefined });
  return self;
}

/** Why this window refuses the account now; empty when it does not. */
const said = (window: ReturnType<typeof windowOver>): string => window.keys.standingOf?.(WORK) ?? 'not wired';

test('a deactivated account locks every window once, is refused in all of them, and comes back when the server says it is active', async () => {
  const stored = new Map<string, string>();
  const [A, B] = [windowOver(stored), windowOver(stored)];

  await A.session.resolve(WORK);
  await A.session.resolve(WORK);
  await B.blocked.changed(BLOCKED_PREFIX + WORK.accountId); // the storage tells B
  await B.session.resolve(WORK);

  assert.deepEqual([A.locks, B.locks], [1, 0], 'one lock; a personal account can be opened again after it');
  for (const window of [A, B]) {
    assert.match(said(window), /deactivated by an administrator/);
  }
  const C = windowOver(stored);
  await C.blocked.load([WORK.accountId]);
  assert.match(said(C), /deactivated/, 'a window started later knows it too');

  B.answer = { kind: 'unavailable', why: 'offline' };
  await B.session.resolve(WORK);
  assert.match(said(B), /deactivated/, 'a server that does not answer changes nothing');

  B.answer = { kind: 'none' };
  await B.session.resolve(WORK);
  assert.equal(said(B), '');
  assert.equal(stored.size, 0, 'and the other windows hear it from the storage');
});

test('a bridge asks the server about its account before it connects', async () => {
  const window = windowOver(new Map());
  const standing = bridgeStanding({ getAccount: (id) => (id === WORK.accountId ? WORK : undefined) }, window.session, window.keys);

  assert.match(await standing(WORK.accountId), /deactivated/);
  window.answer = { kind: 'none' };
  assert.equal(await standing(WORK.accountId), '');
  assert.notEqual(await standing('gone'), '');
});

test('any request to the server may be the first to hear of a deactivation: it locks once, and the next served answer lifts it', async () => {
  const window = windowOver(new Map());
  window.answer = { kind: 'issued', key: Buffer.alloc(32, 7), fingerprint: 'f' } as LoginKeyOutcome;
  await window.session.resolve(WORK);
  const bodies = new Map([[403, { 'X-Creds-Reason': 'account-deactivated' }], [200, undefined]]);
  const answers = [403, 403, 200];
  const realFetch = serverLink.fetch;
  serverLink.fetch = () => {
    const status = answers.shift() as number;
    return Promise.resolve(new Response('{}', { status, headers: bodies.get(status) }));
  };
  try {
    const server = new ServerTransport('https://vault.example.com', () => Promise.resolve('token'), undefined, undefined, window.transports.onStanding);
    await assert.rejects(server.readVault(WORK), /deactivated by an administrator/);
    await assert.rejects(server.readVault(WORK), /deactivated by an administrator/);
    assert.equal(window.locks, 1);
    assert.match(said(window), /deactivated/);
    assert.equal(window.session.current(WORK.accountId), undefined, 'the server half of the key is gone');
    await server.readVault(WORK);
    assert.equal(said(window), '');
  } finally {
    serverLink.fetch = realFetch;
  }
});

test('a lock drops the login keys this window holds, whoever locked', async () => {
  const window = windowOver(new Map());
  window.answer = { kind: 'issued', key: Buffer.alloc(32, 7), fingerprint: 'f' } as LoginKeyOutcome;
  assert.ok(await window.session.resolve(WORK));
  window.lockElsewhere();
  assert.equal(window.session.current(WORK.accountId), undefined);
});

test('the policy read hears a deactivation as well', async () => {
  const window = windowOver(new Map());
  const realFetch = serverLink.fetch;
  serverLink.fetch = () => Promise.resolve(new Response('', { status: 403, headers: { 'X-Creds-Reason': 'account-deactivated' } }));
  try {
    const client = new OrgMembersClient('https://vault.example.com', () => Promise.resolve('token'), undefined, window.transports.onStanding);
    await client.readMe(WORK).catch(() => undefined);
    assert.equal(window.locks, 1);
    assert.match(said(window), /deactivated/);
  } finally {
    serverLink.fetch = realFetch;
  }
});

test('an answer to a request that began before the deactivation was heard brings neither the account nor its key back', async () => {
  const window = windowOver(new Map());
  const before = performance.now();
  let answer: (outcome: LoginKeyOutcome) => void = () => undefined;
  window.answer = new Promise<LoginKeyOutcome>((resolve) => (answer = resolve)) as never;
  const late = window.session.resolve(WORK);
  await new Promise((resolve) => setTimeout(resolve, 5));
  window.transports.onStanding?.(WORK, false, performance.now());
  answer({ kind: 'issued', key: Buffer.alloc(32, 7), fingerprint: 'f' } as LoginKeyOutcome);
  assert.equal(await late, undefined);
  window.transports.onStanding?.(WORK, true, before);
  assert.match(said(window), /deactivated/);
  assert.equal(window.session.current(WORK.accountId), undefined);
});

test('hearing its own mark again does not make it newer than an answer that came after it', async () => {
  const window = windowOver(new Map());
  window.blocked.add(WORK.accountId);
  const askedAt = performance.now() + 1;
  await new Promise((resolve) => setTimeout(resolve, 5));
  await window.blocked.changed(BLOCKED_PREFIX + WORK.accountId);
  window.transports.onStanding?.(WORK, true, askedAt);
  assert.equal(said(window), '');
});

test('a mark that could not be written or removed is written or removed at the next answer', async () => {
  const stored = new Map<string, string>();
  const real = secretStorage(stored);
  let fails = true;
  const failing = (work: () => Thenable<void>) => (): Thenable<void> => (fails ? Promise.reject(new Error('planted')) : work());
  const marks = new BlockedAccounts({ get: real.get, store: (k: string, v: string) => failing(() => real.store(k, v))(), delete: (k: string) => failing(() => real.delete(k))() } as never);
  const settle = (): Promise<void> => new Promise((resolve) => setImmediate(resolve));
  marks.add('work');
  await settle();
  fails = false;
  assert.equal(marks.add('work'), false, 'no second lock');
  await settle();
  assert.equal(stored.size, 1);
  fails = true;
  marks.remove('work');
  await settle();
  fails = false;
  marks.remove('work');
  await settle();
  assert.equal(stored.size, 0);
});

test('a login key asked for before the mark of another window was heard does not lift that mark', async () => {
  const stored = new Map<string, string>();
  const window = windowOver(stored);
  let answer: (outcome: LoginKeyOutcome) => void = () => undefined;
  window.answer = new Promise<LoginKeyOutcome>((resolve) => (answer = resolve)) as never;
  const late = window.session.resolve(WORK);
  await new Promise((resolve) => setTimeout(resolve, 5));
  stored.set(BLOCKED_PREFIX + WORK.accountId, '1');
  await window.blocked.changed(BLOCKED_PREFIX + WORK.accountId);
  answer({ kind: 'issued', key: Buffer.alloc(32, 7), fingerprint: 'f' } as LoginKeyOutcome);

  assert.equal(await late, undefined);
  assert.match(said(window), /deactivated/);
  assert.equal(stored.size, 1);
  assert.equal(window.session.current(WORK.accountId), undefined);
});

test('a deactivation heard while the storage is read stands, and so does the key of another account', async () => {
  const stored = new Map<string, string>();
  const window = windowOver(stored);
  const read = window.blocked.changed(BLOCKED_PREFIX + WORK.accountId); // finds no mark
  window.blocked.add(WORK.accountId);
  await read;
  assert.match(said(window), /deactivated/);

  const HOME: StoredAccount = { accountId: 'home', email: 'me@home.test', provider: 'google' };
  window.answer = { kind: 'issued', key: Buffer.alloc(32, 7), fingerprint: 'f' } as LoginKeyOutcome;
  const asked = window.session.resolve(HOME);
  window.session.forget(WORK.accountId);
  assert.ok(await asked, 'an account that was forgotten took the key of another one');
});

test('a sign-in page a gateway sent the request to does not lift a deactivation', () => {
  const heard: boolean[] = [];
  const page = new Response('sign in', { status: 200 });
  Object.defineProperty(page, 'redirected', { value: true });
  tellStanding((_account, active) => void heard.push(active), WORK, page, 1);
  assert.deepEqual(heard, []);
});
