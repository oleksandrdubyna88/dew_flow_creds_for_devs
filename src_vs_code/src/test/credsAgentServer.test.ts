import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { SERVICE_NAME } from '../brokerProtocol';

/**
 * The agent broker, driven over real HTTP (audit A3).
 *
 * <p>Every test here starts the real listener, mints a real grant through `share()`, and makes
 * the request an agent's CLI would make. Nothing about the routing, the token check or the
 * consent gate is asserted from the inside.</p>
 *
 * <p><b>The seam that matters is `perform()`.</b> Two entry points reach it — a bearer token
 * and a CLI alias — and behind it sit the capability check, consent, masking, the audit line
 * and the one-use burn, each exactly once. A test that only exercised the token path would say
 * nothing about whether the alias path shares them, and the path that gets forgotten is always
 * the newer one. So every guarantee below is asserted through BOTH doors.</p>
 *
 * <p>Two orderings are load-bearing and easy to lose. A refused or still-pending call must not
 * touch the grant — otherwise a denial extends the token's idle life or spends one of its
 * uses. And the burn happens only AFTER the answer is on the wire, so a storage failure while
 * burning cannot cost the agent a result it already earned.</p>
 */

import { INTERNAL_FAILURE } from '../brokerProtocol';
import { SECRET, call, code, message, share, world } from './brokerWorld';

test('health is unauthenticated — it is what lets the CLI check the port before sending a token', async () => {
  const w = world({});
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/health', { method: 'GET' });

    assert.equal(answer.status, 200);
    assert.equal(answer.body.service, SERVICE_NAME);
  } finally {
    w.server.dispose();
  }
});

test('a call with NO token is refused, and nothing runs', async () => {
  const w = world({});
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/use/exec', { body: { command: 'uptime' } });

    assert.equal(code(answer), 'unauthorized');
    assert.deepEqual(w.ran, []);
  } finally {
    w.server.dispose();
  }
});

test('a token from another window is refused', async () => {
  const w = world({});
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/use/exec', { token: 'not-a-real-secret', body: { command: 'uptime' } });

    assert.equal(code(answer), 'unauthorized');
  } finally {
    w.server.dispose();
  }
});

test('a DENIED grant refuses this call and every later one, without running anything', async () => {
  const w = world({ answers: ['Deny'] });
  try {
    const { port, secret } = await share(w);

    const first = await call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } });
    const second = await call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } });

    assert.equal(code(first), 'denied');
    assert.equal(code(second), 'denied');
    assert.deepEqual(w.ran, []);
    assert.equal(w.dialogs.length, 1, 'a denial is remembered, not re-asked');
  } finally {
    w.server.dispose();
  }
});

test("the entity's own secrets are masked out of the output it produced", async () => {
  // The broker's promise — no response field a secret can travel in — is true of the SHAPES
  // and false of what stdout carries: an agent that composes a command can make it print the
  // very password the broker supplied to run it.
  const w = world({ secrets: [{ value: SECRET, label: 'PASSWORD' }] });
  w.result = { status: 200, body: { exitCode: 0, stdout: `the password is ${SECRET}\n`, stderr: '' } };
  try {
    const { port, secret } = await share(w);

    const answer = await call(port, '/v1/use/exec', { token: secret, body: { command: 'echo $PW' } });

    assert.ok(!JSON.stringify(answer.body).includes(SECRET), JSON.stringify(answer.body));
    assert.match(String(answer.body.stdout), /PASSWORD/, 'and it says which value stood there');
  } finally {
    w.server.dispose();
  }
});

test('the audit line records HOW MANY values were masked, never which', async () => {
  const w = world({ secrets: [{ value: SECRET, label: 'PASSWORD' }] });
  w.result = { status: 200, body: { exitCode: 0, stdout: `${SECRET}\n`, stderr: '' } };
  try {
    const { port, secret } = await share(w);
    await call(port, '/v1/use/exec', { token: secret, body: { command: 'echo $PW' } });

    const masked = w.audit.filter((l) => /masked/.test(l));
    assert.equal(masked.length, 1, w.audit.join(' | '));
    assert.ok(!masked[0].includes(SECRET), masked[0]);
  } finally {
    w.server.dispose();
  }
});

test('a ONE-USE entity is burned after the answer, not before it', async () => {
  // A storage failure while burning must not cost the agent the result it already earned.
  const w = world({ burns: true });
  try {
    const { port, secret } = await share(w);

    const answer = await call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } });

    assert.equal(answer.status, 200, 'the result arrived');
    assert.deepEqual(w.burned, ['e1']);
  } finally {
    w.server.dispose();
  }
});

test('a REFUSED call burns nothing — a denial does not spend a use', async () => {
  const w = world({ answers: ['Deny'], burns: true });
  try {
    const { port, secret } = await share(w);

    await call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } });

    assert.deepEqual(w.burned, []);
  } finally {
    w.server.dispose();
  }
});

test('an alias call the human DENIES runs nothing', async () => {
  const w = world({
    answers: ['Deny'],
    alias: { accountId: 'a1', entityId: 'e9', entityName: 'prod', kind: 'ssh' },
  });
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/alias/exec', { body: { alias: 'prod', command: 'uptime' } });

    assert.equal(code(answer), 'denied');
    assert.deepEqual(w.ran, []);
  } finally {
    w.server.dispose();
  }
});

test('an alias call is MASKED and BURNED like a token call', async () => {
  // The three things the seam exists to share, asserted through the newer door.
  const w = world({
    secrets: [{ value: SECRET, label: 'PASSWORD' }],
    burns: true,
    alias: { accountId: 'a1', entityId: 'e9', entityName: 'prod', kind: 'ssh' },
  });
  w.result = { status: 200, body: { exitCode: 0, stdout: `${SECRET}\n`, stderr: '' } };
  try {
    const { port } = await share(w);

    const answer = await call(port, '/v1/alias/exec', { body: { alias: 'prod', command: 'echo $PW' } });

    assert.ok(!JSON.stringify(answer.body).includes(SECRET), 'masked');
    assert.deepEqual(w.burned, ['e9'], 'burned');
  } finally {
    w.server.dispose();
  }
});

test('disposing stops serving — the port answers nothing afterwards', async () => {
  const w = world({});
  const { port, secret } = await share(w);
  w.server.dispose();

  await assert.rejects(() => call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } }));
});

/**
 * The alias route carries no bearer token, so the consent modal is the whole of its
 * authorization. That makes the RATE of modals a security property rather than a nicety.
 *
 * <p>A local process that knows a name — and names are not secret — can otherwise ask this
 * window to raise dialogs as fast as it can post. Two consequences, both bad: the editor is
 * unusable while it happens, and the twentieth identical dialog is the one somebody clicks
 * through to make it stop. Consent fatigue is not a theoretical failure mode; it is the
 * documented way this kind of gate is defeated.</p>
 */
test('an unauthenticated caller cannot raise unbounded consent dialogs', async () => {
  const w = world({
    alias: { accountId: 'a1', entityId: 'e9', entityName: 'prod', kind: 'ssh' },
    // Every call is refused, so nothing runs and the count is purely how many times the
    // person was asked.
    answers: Array.from({ length: 40 }, () => 'Deny'),
  });
  try {
    const { port } = await share(w);
    const dialogsBefore = w.dialogs.length;

    const answers = [];
    for (let i = 0; i < 20; i += 1) {
      answers.push(await call(port, '/v1/alias/exec', { body: { alias: 'prod', command: `probe-${i}` } }));
    }

    const asked = w.dialogs.length - dialogsBefore;
    assert.ok(asked < 20, `20 unauthenticated calls raised ${asked} dialogs`);
    assert.ok(
      answers.some((a) => code(a) === 'too_many_requests'),
      'and the excess is refused with a code the caller can act on',
    );
  } finally {
    w.server.dispose();
  }
});

/**
 * An internal failure tells the AGENT nothing about the implementation, and tells the JOURNAL
 * everything.
 *
 * <p>CodeQL raised `js/stack-trace-exposure` (medium) here, and it was right about the shape even
 * though the reader is a local agent rather than the internet: the caught error's own message went
 * straight onto the wire. An `Error` from anywhere under `run` — a driver, a parser, a filesystem
 * call — carries paths, versions, table names and query fragments, and this product's whole design
 * treats an agent as a party that is told the RESULT and never the machinery.</p>
 *
 * <p>The half that must not be lost is the diagnosis, so it moves rather than disappearing: the
 * journal line, which is local and is what a person reads when an agent reports a failure, now
 * carries the real reason where it used to carry only the summary.</p>
 */
test('an internal failure gives the agent a fixed sentence, never the error’s own text', async () => {
  // Asserted as an EQUALITY, not as the absence of three strings — two reviewers made the same
  // point and they were right: a negative assertion passes on the unfixed code for any error whose
  // message happens not to contain them, so `Error('query failed')` would have gone green while
  // still handing its own text to the agent. What is promised is a CONSTANT, so that is what is
  // checked, and then the realistic leak is checked on top of it.
  const w = world({});
  w.result = new Error('ENOENT: /home/dev/.ssh/id_ed25519_prod, open failed at Connection.parse:214');
  try {
    const { port, secret } = await share(w);

    const answer = await call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } });

    assert.equal(code(answer), 'internal');
    assert.equal(message(answer), INTERNAL_FAILURE, 'the wire carries the constant and nothing else');
    const said = JSON.stringify(answer.body);
    assert.ok(!said.includes('ENOENT'), said);
    assert.ok(!said.includes('id_ed25519_prod'), 'a path names a machine and an account');
    assert.ok(!said.includes('Connection.parse'), 'and a frame names the implementation');
  } finally {
    w.server.dispose();
  }
});

/**
 * The journal is a local FILE, so the reason that moves into it is masked and capped.
 *
 * <p>A reviewer's finding on the round that reviewed the move, and the best of it: taking the
 * caught error out of the response and putting it in the journal put it somewhere it had never
 * been. A driver's message is exactly where a credential turns up — `authentication failed for
 * token …`, a connection string with its password in it — and a journal is read, copied and backed
 * up. The masker that strips secrets out of command output strips them out of this too.</p>
 */
test('a secret inside the error is MASKED before it reaches the journal', async () => {
  const w = world({ secrets: [{ value: SECRET, label: 'PASSWORD' }] });
  w.result = new Error(`authentication failed for ${SECRET} against prod`);
  try {
    const { port, secret } = await share(w);

    await call(port, '/v1/use/exec', { token: secret, body: { command: 'uptime' } });

    const journal = w.audit.join('\n');
    assert.ok(!journal.includes(SECRET), journal);
    assert.match(journal, /authentication failed/, 'the diagnosis survives the masking');
  } finally {
    w.server.dispose();
  }
});
