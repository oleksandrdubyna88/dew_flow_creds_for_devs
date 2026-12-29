import * as assert from 'node:assert/strict';
import * as path from 'node:path';
import { test } from 'node:test';
import { ALLOW_ONCE, ALLOW_WINDOW, DENY } from '../agentConsent';
import { EntityMetadata, TreeNode } from '../types';
import { describeServerLine, describeSignRequest, encodeString } from '../sshAgentProtocol';
import {
  FakeServer,
  KEY_ID,
  SIGNED_BYTES,
  keyMaterialLogged,
  keyEntity,
  manager,
  realPrivateKey,
  servedKey,
  unanswered,
  world,
} from './sshAgentWorld';
import { HOSTBOUND_METHOD, userauth } from './sshUserauth';

test('a key whose entry is not in the vault is not served, however readable its key (the fixture lists what the vault holds)', async () => {
  const w = world({});
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() }, nodes: [] });

  const result = await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  assert.equal(result.ok, false);
  assert.match(result.ok ? '' : result.reason, /no longer in the vault/);
  assert.equal(instance.isLoaded(KEY_ID), false);
});

test('a real key loads, is served, and SSH_AUTH_SOCK appears for every later terminal', async () => {
  const w = world({});
  const { instance, dir } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });

  const result = await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  assert.equal(result.ok, true);
  assert.match(result.ok ? result.fingerprint : '', /^SHA256:/);
  assert.equal(instance.isLoaded(KEY_ID), true);
  assert.equal(w.env.SSH_AUTH_SOCK, path.join(dir, 'agent-' + String(process.pid) + '.sock'));
  assert.match(w.envDescription, /CredsForDevs/);
});

test('every signature asks, and the dialog names the key, the fingerprint and the purpose', async () => {
  // "A key is being used" is not a decision anybody can make.
  const w = world({ answers: [ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  const allowed = await (w.server() as FakeServer).confirm(
    { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' },
    { kind: 'auth' },
  );

  assert.equal(allowed, true);
  assert.match(w.dialogs[0], /"prod"/);
  assert.match(w.dialogs[0], /SHA256:abc/);
  assert.match(w.dialogs[0], /never leaves this window/);
});

const FORGED_CLAUSE = 'This login is for the server whose host key is ED25519 SHA256:FAKE';

/** What else of the request is the requester's free text: the login's user, or an SSHSIG namespace (which makes it a signature, not a login). */
interface RequestText {
  user?: string;
  namespace?: string;
}

/** The prompt a login raises for a key with this NAME — the name is free text (an import or a share sets it). */
async function promptFor(
  keyName: string,
  hostBound: boolean,
  { user, namespace }: RequestText = {},
): Promise<{ lines: string[]; clause: string }> {
  const w = world({ answers: [ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const signing = Buffer.concat([encodeString('ssh-ed25519'), encodeString('the key')]);
  const hostKey = Buffer.concat([encodeString('ssh-ed25519'), encodeString('the server')]);
  const login = hostBound ? userauth({ blob: signing, user, method: HOSTBOUND_METHOD, hostKey }) : userauth({ blob: signing, user });
  const data = namespace === undefined ? login : Buffer.concat([Buffer.from('SSHSIG'), encodeString(namespace)]);
  const purpose = describeSignRequest(data, signing);

  await (w.server() as FakeServer).confirm({ entityId: KEY_ID, name: keyName, fingerprint: 'SHA256:abc' }, purpose);

  return { lines: w.dialogs[0].split('\n'), clause: describeServerLine(purpose) };
}

test('a key NAME cannot forge a second host-key line on a host-bound login', async () => {
  const plain = await promptFor('prod', true);
  const forged = await promptFor(`x\n${FORGED_CLAUSE}`, true);

  assert.equal(forged.lines.length, plain.lines.length, 'the name added no line to the prompt');
  const claims = forged.lines.filter((line) => line.startsWith('This login is for'));
  assert.deepEqual(claims, [forged.clause], 'exactly one such line, the real one');
});

test('the ten-minute window starts at the CLICK, not when the prompt was raised', async () => {
  // agentConsent.ts: "ten minutes from that moment". The prompt's time and the window's start are
  // two facts on purpose; anchoring the window at the request would hand someone who answers a
  // fifteen-minute-old prompt a window that has already closed.
  const MIN = 60_000;
  let now = Date.UTC(2026, 8, 24, 9, 0, 0);
  const w = world({ answers: [ALLOW_WINDOW, ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() }, clock: () => new Date(now) });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };
  const server = w.server() as FakeServer;

  const answered = server.confirm(key, { kind: 'auth' });
  now += 15 * MIN; // the prompt sat for fifteen minutes before "Allow for 10 minutes"
  await answered;

  now += 9 * MIN;
  await server.confirm(key, { kind: 'auth' });
  assert.equal(w.dialogs.length, 1, 'nine minutes after the click is inside the window');
  now += 2 * MIN;
  await server.confirm(key, { kind: 'auth' });
  assert.equal(w.dialogs.length, 2, 'eleven minutes after the click asks again');
});

test('an unanswered signing prompt is refused after the consent timeout, and says so', async () => {
  // It never expired: a prompt found an hour later still signed, and the ssh or git that asked
  // waited forever. The broker's modal has refused after five minutes since it shipped.
  const modal = unanswered();
  const w = world({ answers: [modal.answer] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() }, consentTimeoutMs: 20 });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  const allowed = await (w.server() as FakeServer).confirm({ entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' }, { kind: 'auth' });

  assert.equal(allowed, false);
  assert.equal(w.presence, 0, 'nobody answered: that is not presence');
  assert.ok(w.logs.some((line) => /no answer .*refused/i.test(line)), w.logs.join('\n'));
});

test('a click AFTER the timeout changes nothing — a late ten-minute Allow opens no window', async () => {
  const modal = unanswered();
  const w = world({ answers: [modal.answer, ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() }, consentTimeoutMs: 20 });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' };
  const server = w.server() as FakeServer;

  assert.equal(await server.confirm(key, { kind: 'auth' }), false);
  modal.clickLate(ALLOW_WINDOW); // VS Code cannot close a modal, so it can still be clicked
  await new Promise((resolve) => setImmediate(resolve));

  await server.confirm(key, { kind: 'auth' });
  assert.equal(w.dialogs.length, 2, 'the late Allow opened no window: the next signature asked again');
  assert.equal(w.presence, 1, 'only the answered second dialog counts as presence');
});

test('a modal that REJECTS (the window closing under it) is a refusal, not a crash', async () => {
  // Handled at once, so a load that one day awaits real I/O cannot turn it into an unhandled rejection.
  const closing = Promise.reject(new Error('the window is closing'));
  closing.catch(() => undefined);
  const w = world({ answers: [closing] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() }, consentTimeoutMs: 1000 });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  const allowed = await (w.server() as FakeServer).confirm({ entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' }, { kind: 'auth' });

  assert.equal(allowed, false);
  assert.equal(w.logs.some((line) => /no answer/.test(line)), false, 'a rejection is not a timeout');
  assert.ok(w.logs.some((line) => /the window is closing/.test(line)), 'but it is said, not swallowed');
});

test('L18 the prompt says any process running as you signs without asking while a window is open, and what ends every window (#197, E2.2, E3.3)', async () => {
  const w = world({ answers: [ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  await (w.server() as FakeServer).confirm({ entityId: KEY_ID, name: 'prod', fingerprint: 'SHA256:abc' }, { kind: 'auth' });

  assert.match(w.dialogs[0], /any process running as you that reaches this agent/, 'who signs without asking while a window is open');
  assert.match(
    w.dialogs[0],
    /Locking the vault in any VS Code window of this profile ends every window; "Ask for Every Use Again" on the key's row ends this key's windows in this VS Code window\./,
    'what ends it, and how far each reaches (#270)',
  );
});

test('"allow once" is exactly once — the next signature asks again', async () => {
  const w = world({ answers: [ALLOW_ONCE, ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const gate = w.server() as FakeServer;
  const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'f' };

  await gate.confirm(key, { kind: 'auth' });
  await gate.confirm(key, { kind: 'auth' });

  assert.equal(w.dialogs.length, 2);
});

test('the window is per KEY — it never covers a different one', async () => {
  const w = world({ answers: [ALLOW_WINDOW, DENY] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey(), 'key-2': realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  await instance.load('a1', keyEntity('key-2', 'staging'));
  const gate = w.server() as FakeServer;

  await gate.confirm({ entityId: KEY_ID, name: 'prod', fingerprint: 'f' }, { kind: 'auth' });
  const other = await gate.confirm({ entityId: 'key-2', name: 'staging', fingerprint: 'g' }, { kind: 'auth' });

  assert.equal(other, false, 'allowing one key allowed nothing else');
});

test('a DISMISSED dialog refuses this signature and remembers nothing', async () => {
  // The same rule the broker's consent follows: a mis-click must not lock a key out for the
  // window's life, and must not silently allow anything either.
  const w = world({ answers: [undefined, ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const gate = w.server() as FakeServer;
  const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'f' };

  assert.equal(await gate.confirm(key, { kind: 'auth' }), false);
  assert.equal(await gate.confirm(key, { kind: 'auth' }), true, 'and the next use is asked, not refused');
  assert.equal(w.presence, 1, 'a dismissal proves nobody was there');
});

test('an explicit Deny refuses without remembering a refusal either', async () => {
  const w = world({ answers: [DENY, ALLOW_ONCE] });
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const gate = w.server() as FakeServer;
  const key = { entityId: KEY_ID, name: 'prod', fingerprint: 'f' };

  assert.equal(await gate.confirm(key, { kind: 'auth' }), false);
  assert.equal(await gate.confirm(key, { kind: 'auth' }), true);
});

function node(id: string, sshAgent: boolean, extra: Partial<EntityMetadata> = {}): TreeNode {
  return {
    id,
    name: id,
    type: 'entity',
    details: { id, name: id, kind: 'sshkey', sshAgent, ...extra },
  } as TreeNode;
}

test('loadMarked loads only the entities that ask to be served', async () => {
  const w = world({});
  const { instance } = manager(w, {
    keys: { wanted: realPrivateKey(), unwanted: realPrivateKey() },
    nodes: [node('wanted', true), node('unwanted', false)],
  });

  assert.equal(await instance.loadMarked(), 1);
  assert.equal(instance.isLoaded('unwanted'), false);
});

test('an SSH entity pointing at a loaded KEY entity is served by the agent', async () => {
  // This is what decides whether Connect writes the key to disk or lets the agent answer.
  const w = world({});
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  const sshEntity = { id: 'ssh-1', name: 'host', type: 'entity', details: { id: 'ssh-1', sshKeyEntityId: KEY_ID } } as TreeNode;
  assert.equal(instance.servesKeyFor(sshEntity), true);
});

test('disposing drops every key — that is the whole revocation story', async () => {
  const w = world({});
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  instance.dispose();

  assert.deepEqual(instance.loadedKeys(), []);
  assert.equal(instance.isLoaded(KEY_ID), false);
  assert.equal(w.disposals, 1, 'and the socket is gone with it');
});

test('a replaced key object refuses to sign, even with identical public bytes', async () => {
  // I1: a signature is made only by the object that is served NOW. Replacing it revokes the old one by
  // object, so a holder that forgot to ask the server's list cannot sign with a key that was re-added.
  const w = world({});
  const pem = realPrivateKey();
  const { instance } = manager(w, { keys: { [KEY_ID]: pem } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const old = servedKey(w);

  await instance.load('a1', keyEntity(KEY_ID, 'prod'));

  assert.equal(old.sign(SIGNED_BYTES, 0), undefined, 'the replaced object still signed');
  assert.notEqual(servedKey(w).sign(SIGNED_BYTES, 0), undefined, 'the replacement signs (the guard that the fixture is a real key)');
  assert.ok(w.logs.some((line) => /refused to sign with "prod": the key was removed or replaced/.test(line)), w.logs.join('\n'));
});

test('an unloaded key object refuses to sign', async () => {
  const w = world({});
  const { instance } = manager(w, { keys: { [KEY_ID]: realPrivateKey() } });
  await instance.load('a1', keyEntity(KEY_ID, 'prod'));
  const served = servedKey(w);
  assert.notEqual(served.sign(SIGNED_BYTES, 0), undefined, 'signs while it is loaded');

  instance.unload(KEY_ID);

  assert.equal(served.sign(SIGNED_BYTES, 0), undefined, 'the unloaded object still signed');
});

test('nothing this suite logged carries key material', () => {
  // The last test of the file: every captured log, against every key the file loaded.
  assert.deepEqual(keyMaterialLogged(), [], 'a log line carries key material');
});
