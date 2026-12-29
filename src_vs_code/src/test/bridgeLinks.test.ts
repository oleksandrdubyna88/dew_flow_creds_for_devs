import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { SECOND_ENTRY_REFUSED } from '../agentNaming';
import { statusForErrorCode } from '../brokerProtocol';
import { pinRefusalFor } from '../pinGate';
import { code, message } from './bridgeDoorHarness';
import { HOP_KEY_NAME, JUMP_NAME, KEY_BODY, KEY_NAME, LinksOptions, LinksWorld } from './bridgeLinksWorld';
import { materializedKeysDir } from '../materializedKeys';
import { loadBridgeModules } from './bridgeModules';
import { send, until, viaBridge, viaMain } from './bridgeWallWorld';
import { BUSY_PLACE } from '../aliasThrottle';
import { allowListedNames, body, both, entryNamesIn } from './bridgeLinksRun';

/**
 * What a Remote Bridge may be told about the entries an in-scope entry LINKS to (E1.3 epoch 3, L1-L5, A.3.6).
 *
 * <p>The REAL `sshExecAction`, over a vault whose `e1` uses a stored key `k1` and may go through a jump host `j1`, behind
 * the real broker and a real bridge listener. A linked key and a jump chain are part of using the entry, so they are not
 * scope targets and they work; but what the action SAYS when one of them fails names something the agent may not see, so
 * on a bridge the body is the generic sentence and the real one goes to the journal.</p>
 */

const { scope } = loadBridgeModules();
const { AGENT_FORWARD_REFUSED, BRIDGE_USE_REFUSED } = scope;

test('L1: a linked key out of scope is part of using e1 — it works through the bridge, the file is gone after, and nothing about the key is told', async () => {
  await both({}, {}, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);
    assert.equal(reply.status, 200, reply.body);
    assert.equal(lw.runs.length, 1);
    const argv = lw.runs[0].argv;
    assert.ok(argv.includes('-i'), `the key is handed to ssh: ${argv.join(' ')}`);
    assert.ok(argv[argv.indexOf('-i') + 1].startsWith(lw.storageDir), 'as a file under the storage folder');
    for (const secret of [KEY_BODY, 'k1', KEY_NAME]) {
      assert.ok(!reply.body.includes(secret), `"${secret}" is not in the body: ${reply.body}`);
    }
    assert.equal(lw.materialised.length, 1);
    assert.ok(!fs.existsSync(lw.materialised[0]), 'and the materialised file is gone');
    assert.deepEqual(ww.w.dialogs.length, 1, 'asked once, for e1');
    assert.equal(lw.configWrites, 1, 'the writer of the per-call ssh_config was called, once');
    const run = lw.runs[0];
    const at = argv.indexOf('-F');
    assert.deepEqual(argv.slice(at, at + 2), ['-F', 'c.conf'], `the file is named by a relative -F: ${argv.join(' ')}`);
    assert.equal(path.dirname(run.cwd ?? ''), materializedKeysDir(lw.storageDir), 'the cwd is a folder of this window in keys/<pid>/');
    assert.deepEqual(run.cwdFiles, ['c.conf'], 'which held the file and nothing else while ssh ran');
    assert.equal(run.conf, expectedConf(lw), 'and the file is the text of the spec for a call with no jump host');
    assert.equal(fs.existsSync(run.cwd ?? ''), false, 'the folder is gone after the call');
    assert.deepEqual(fs.readdirSync(materializedKeysDir(lw.storageDir)), [], 'and so is every file of it');
  });
});

/** The text the spec gives a bridged call with no jump host to an unpinned destination: `Host *` alone, with this world's own paths. */
function expectedConf(lw: LinksWorld, hopBlocks: readonly string[] = []): string {
  const keys = materializedKeysDir(lw.storageDir);
  const firstContact = path.join(lw.storageDir, 'bridges', 'known_hosts');
  const person = path.join(lw.home, '.ssh', 'known_hosts');
  return [
    ...hopBlocks,
    'Host *', '  BatchMode yes', '  PasswordAuthentication no', '  KbdInteractiveAuthentication no', '  IdentityAgent none', '  IdentitiesOnly yes',
    `  IdentityFile "${path.join(keys, 'no-default-identity')}"`,
    '  PubkeyAcceptedAlgorithms -sk-*', '  ForwardAgent no', '  ControlMaster no', '  ControlPath none', '  ClearAllForwardings yes', '  ForwardX11 no', '  Tunnel no', '  PermitLocalCommand no', '  ProxyCommand none',
    '  ConnectTimeout 10', '  StrictHostKeyChecking yes', `  UserKnownHostsFile "${firstContact}" "${person}"`, '  GlobalKnownHostsFile none', '',
  ].join('\n');
}

test('L2: a key sealed with its own PIN refuses generically on a bridge — the body names no key, the journal has the real sentence; the main port reads the fixed sentence of rule B', async () => {
  const sentence = pinRefusalFor(KEY_NAME);
  await both({ key: 'sealed' }, {}, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);
    assert.deepEqual([reply.status, code(reply), message(reply)], [statusForErrorCode('no_credential'), 'no_credential', BRIDGE_USE_REFUSED('prod')]);
    for (const named of ['k1', KEY_NAME, 'PIN']) {
      assert.ok(!reply.body.includes(named), `"${named}" is not in the body`);
    }
    assert.ok(lw.notes.some((note) => note.includes(sentence)), `the journal got the real sentence: ${JSON.stringify(lw.notes)}`);
    assert.ok(lw.notes.includes(`prod: ${sentence} (a Remote Bridge was told only that it could not be used)`), 'and it is the exact line of today');
    assert.deepEqual(lw.runs, [], 'and nothing was run');
  });
  await both({ key: 'sealed' }, {}, async ({ ww }) => {
    const control = await body(viaMain(ww), ww);
    assert.deepEqual([code(control), message(control)], ['no_credential', SECOND_ENTRY_REFUSED('prod')], 'control: the fixed sentence of rule B on the main port, the key entry is not visible to agents');
    for (const named of ['k1', KEY_NAME]) {
      assert.ok(!control.body.includes(named), `"${named}" is not in the body`);
    }
  });
});

test('L3: a jump host out of scope works through the bridge and its name is not told', async () => {
  await both({ jump: 'valid' }, {}, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);
    assert.equal(reply.status, 200, reply.body);
    const argv = lw.runs[0].argv;
    assert.equal(argv[argv.indexOf('-J') + 1], 'hop@jump.example.com', `the chain is used: ${argv.join(' ')}`);
    assert.doesNotMatch(reply.body, new RegExp(JUMP_NAME, 'i'), 'and the body carries nothing of it: neither the entry\'s name nor its host (both read jump)');
    const conf = lw.runs[0].conf ?? '';
    const block = /^Host jump\.example\.com\n  IdentityFile "([^"]+)"\n  StrictHostKeyChecking accept-new\n  UserKnownHostsFile "[^"]+" "[^"]+"\n/m.exec(conf);
    assert.ok(block !== null, `the hop block has its three keywords: ${conf}`);
    assert.match(path.basename(block[1]), /^call-[0-9a-f-]{36}\.key$/, 'with a key file of a random name');
    // Not `conf.includes('j1')`: the paths in the text hold the random names of two owned folders, which read `j1` about once in four hundred worlds.
    assert.deepEqual(entryNamesIn(conf, lw, ['hk1', HOP_KEY_NAME, 'j1']), [], 'and no id or name of the entries');
  });
});

test('L4: an entry that forwards the agent is refused before anybody is asked, and ssh is never started', async () => {
  await both({ agentForward: true }, { agentForward: true }, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);
    assert.equal(reply.status, 403, `the entry was used with the laptop's agent forwarded: ${reply.body}`);
    assert.deepEqual([reply.status, code(reply), message(reply)], [403, 'denied', AGENT_FORWARD_REFUSED('prod')]);
    assert.deepEqual(ww.w.dialogs, [], 'the wall refused first: no dialog');
    assert.deepEqual(lw.runs, [], 'ssh was never started');
  });
});

test('L4: the action refuses on its own when the wall does not — a dialog, then the same sentence, and ssh is never started', async () => {
  await both({ agentForward: true }, { agentForward: true, entryRefusal: 'none' }, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);
    assert.equal(reply.status, 403, `the action went ahead with the laptop's agent forwarded: ${reply.body}`);
    assert.deepEqual([reply.status, code(reply), message(reply)], [403, 'denied', AGENT_FORWARD_REFUSED('prod')]);
    assert.equal(ww.w.dialogs.length, 1, 'the wall said nothing, so a person was asked');
    assert.deepEqual(lw.runs, [], 'and then the action itself would not');
    assert.equal(lw.materialised.length, 0, 'before a key was written to disk');
  });
});

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 3, C.1-C.2 / F1 — a bridged call is one fresh connection that forwards nothing
 * ------------------------------------------------------------------------------------------------------------- */

/** Where `-o ForwardAgent=no` stands in an argv, or -1. */
const forwardAgentNoAt = (argv: readonly string[]): number => argv.findIndex((arg, i) => arg === '-o' && argv[i + 1] === 'ForwardAgent=no');

/** The other five of the six, in order. The first two are in EVERY argv since G2 (no connection sharing); the last three are sent on a bridge only. */
const OTHER_FIVE = ['ControlPath=none', 'ControlMaster=no', 'ClearAllForwardings=yes', 'ForwardX11=no', 'Tunnel=no'];

test('F1: through a bridge the argv has the jump, no -A -L -R, then the six options in order; off a bridge it has the forwards, the two no-sharing options and none of the other four', async () => {
  await both({ jump: 'valid', agentForward: true, forwards: true }, { agentForward: true }, async ({ lw, ww }) => {
    // The wall refuses an entry that forwards the agent on a bridge, so the bridged call here is the world's own: only
    // the port forwards remain, and the action is also reached once with the agent off.
    assert.equal((await body(viaMain(ww), ww)).status, 200);
    const local = lw.runs[0].argv;
    assert.ok(local.includes('-A') && local.includes('-L') && local.includes('-R'), `off a bridge today's argv: ${local.join(' ')}`);
    const sent = ['ForwardAgent=no', ...OTHER_FIVE].filter((word) => local.includes(word));
    assert.deepEqual(sent, OTHER_FIVE.slice(0, 2), `off a bridge, of the six: the two no-sharing options and no other (G2): ${local.join(' ')}`);
  });
  await both({ jump: 'valid', forwards: true }, {}, async ({ lw, ww }) => {
    assert.equal((await body(viaBridge(ww.bridge), ww)).status, 200);
    const bridged = lw.runs[0].argv;
    for (const forbidden of ['-A', '-L', '-R']) {
      assert.ok(!bridged.includes(forbidden), `${forbidden} is not sent on a bridge: ${bridged.join(' ')}`);
    }
    const at = forwardAgentNoAt(bridged);
    assert.notEqual(at, -1, `a bridged call forwards nothing, whatever ~/.ssh/config says: ${bridged.join(' ')}`);
    const options = bridged.slice(at, at + 12).filter((arg) => arg !== '-o');
    assert.deepEqual(options, ['ForwardAgent=no', ...OTHER_FIVE], `the six, in order: ${bridged.join(' ')}`);
    assert.ok(bridged.indexOf('-J') !== -1 && bridged.indexOf('-J') < at, `after the jump the composer made: ${bridged.join(' ')}`);
    assert.ok(at < bridged.indexOf('-i') && bridged.indexOf('-i') < bridged.indexOf('--'), 'before the key and the destination');
  });
});

/* ---------------------------------------------------------------------------------------------------------------
 * Amendment 6, F.4 — the lock between partial E1 and E2: a bridged exec with no writer of the per-call ssh_config is refused
 * ------------------------------------------------------------------------------------------------------------- */

test('G1: with no writer of the per-call ssh_config a bridged exec is refused generically before any key or spawn; the journal says why; the main port runs', async () => {
  await both({ noConfigWriter: true }, {}, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);
    assert.deepEqual([reply.status, code(reply), message(reply)], [403, 'denied', BRIDGE_USE_REFUSED('prod')]);
    for (const word of ['ssh_config', 'E1.6']) {
      assert.ok(!reply.body.includes(word), `"${word}" is the journal's, not the agent's: ${reply.body}`);
    }
    assert.equal(lw.runs.length, 0, 'ssh was never started');
    assert.equal(lw.materialised.length, 0, 'and no key was written for a call that was refused');
    assert.equal(lw.notes.filter((note) => note.includes('no per-call ssh_config for this call')).length, 1, `one journal line: ${JSON.stringify(lw.notes)}`);
    assert.equal(ww.w.dialogs.length, 1, 'the guard is in the action, so it answered after the Allow');
  });
  await both({ noConfigWriter: true }, {}, async ({ lw, ww }) => {
    const control = await body(viaMain(ww), ww);
    assert.equal(control.status, 200, control.body);
    assert.ok(lw.runs[0].argv.includes('-i'), 'off a bridge nothing changed: the key is handed to ssh');
  });
});

/* ---------------------------------------------------------------------------------------------------------------
 * E1.6 (L6-L14): what a bridged call refuses before any spawn, and what environment its ssh gets
 * ------------------------------------------------------------------------------------------------------------- */

const KEEP = ['BRIDGE_TEST_SECRET', 'SSH_AUTH_SOCK', 'SSH_ASKPASS', 'DISPLAY'] as const;

test('L9: the environment of a bridged key call is the allow-list, with no askpass name either; through the main port the names the process holds are there', async () => {
  const before = KEEP.map((name) => process.env[name]);
  process.env.BRIDGE_TEST_SECRET = 'a-secret-of-the-test-process';
  process.env.SSH_AUTH_SOCK = '/run/some-agent.sock';
  process.env.SSH_ASKPASS = '/some/askpass';
  process.env.DISPLAY = ':99';
  try {
    await both({}, {}, async ({ lw, ww }) => {
      assert.equal((await body(viaBridge(ww.bridge), ww)).status, 200);
      const allowed = allowListedNames();
      assert.deepEqual(Object.keys(lw.runs[0].env).sort(), allowed.sort());
      assert.equal((await body(viaMain(ww), ww)).status, 200);
      assert.equal(lw.runs[1].env.BRIDGE_TEST_SECRET, 'a-secret-of-the-test-process');
      assert.equal(lw.runs[1].env.SSH_AUTH_SOCK, '/run/some-agent.sock');
    });
  } finally {
    KEEP.forEach((name, at) => {
      if (before[at] === undefined) {
        delete process.env[name];
      } else {
        process.env[name] = before[at];
      }
    });
  }
});

const KEY_LINE = 'AAAAC3NzaC1lZDI1NTE5AAAAIH87I+9WwO/5xAFxGCubfsyPx4wDNKN+ark5SZ/fA6J7';

/* ---------------------------------------------------------------------------------------------------------------
 * §S6.14 Y5: a hop named none, a host key that does not parse, a doubled backslash, and a typed path of the argv alone
 * ------------------------------------------------------------------------------------------------------------- */

test('L13: a first-contact call whose ssh adds a line and then cannot start still has J1 in the journal, and its files are gone; a run that adds no line has J2', async () => {
  const addLine = (_run: unknown, at: { storageDir: string }): void => fs.appendFileSync(path.join(at.storageDir, 'bridges', 'known_hosts'), `prod.corp.com ssh-ed25519 ${KEY_LINE}\n`);
  await both({ runFails: true, onRun: addLine }, {}, async ({ lw, ww }) => {
    const reply = await body(viaBridge(ww.bridge), ww);
    assert.equal(reply.status, 500, reply.body);
    assert.ok(lw.notes.includes('prod: first contact through a Remote Bridge: prod.corp.com ssh-ed25519 SHA256:jbZfs+18yOG6diYihdAteOvV4Efzpz0C+3WJVdNSDOU was added to bridges/known_hosts'), JSON.stringify(lw.notes));
    assert.deepEqual(fs.readdirSync(materializedKeysDir(lw.storageDir)), [], 'the files of the call are gone');
  });
  await both({}, {}, async ({ lw, ww }) => {
    assert.equal((await body(viaBridge(ww.bridge), ww)).status, 200);
    assert.ok(lw.notes.some((note) => note.startsWith('prod: after this call no host key line for prod.corp.com is in bridges/known_hosts')), JSON.stringify(lw.notes));
  });
});

/* ---------------------------------------------------------------------------------------------------------------
 * The follow-up contract (parent §4.10): an `exec` on a forwarding entry keeps the place while its signing prompt may stand.
 * There is no real agent socket in CI: the pretended `ssh` holds (`lw.hold`) where the socket's signing modal would be open.
 * ------------------------------------------------------------------------------------------------------------- */

const BUSY_SENTENCE = BUSY_PLACE;
const ALIAS_EXEC = { path: '/v1/alias/exec', body: { alias: 'one', command: 'id' } };

/** An exec held inside the pretended `ssh` (a signing prompt open), a second local call, and what became of it. */
async function secondCallDuringHeldExec(links: LinksOptions): Promise<{ busy: boolean; ran: number }> {
  let busy = false;
  let ran = 0;
  await both(links, { agentForward: links.agentForward === true }, async ({ lw, ww }) => {
    let release = (): void => undefined;
    const gate = new Promise<void>((resolve) => {
      release = resolve;
    });
    lw.hold = () => gate;
    const first = send(viaMain(ww), ALIAS_EXEC);
    await until(() => lw.runs.length === 1, 'the first exec to be inside ssh (its signing prompt open)');
    const second = send(viaMain(ww), ALIAS_EXEC);
    const raced = await Promise.race([second, new Promise<string>((resolve) => setTimeout(resolve, 600, 'waiting'))]);
    busy = typeof raced !== 'string' && raced.status === 429 && message(raced) === BUSY_SENTENCE;
    ran = lw.runs.length;
    release();
    await Promise.all([first, second]);
  });
  return { busy, ran };
}

test('exec on a forwarding entry with the agent socket up keeps the place while its signing prompt may stand — a second local call is told busy (prompt mocked: no real socket here)', async () => {
  const held = await secondCallDuringHeldExec({ agentForward: true, agentSocket: '/run/agent.sock' });
  assert.deepEqual(held, { busy: true, ran: 1 });
});
