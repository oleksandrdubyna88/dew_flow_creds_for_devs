import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { ProbeAnswer, classifyHealth, healthUrl, probeVaultServer, VAULT_SERVICE } from '../vaultServerProbe';

/** The words of a refusal or a warning; empty for an accepted server. */
const textOf = (answer: ProbeAnswer): string => ('text' in answer ? answer.text : '');

/**
 * A sync location URL is saved only when it is a Cred Vault Server (the owner, 2026-12-01: `https://vault.example.com`
 * had no DNS record and was saved without a word). The bodies below are the real ones of that day.
 */

const VAULT_OK = '{"status":"ok","service":"cred-vault-server","storage":"writable"}';
const COAI_HUB = '{"ok":true,"version":"0.16.3"}';
const URL = 'https://vault-server.example.com';

test('VP1 the health URL is the base with its trailing slashes trimmed, plus /api/health', () => {
  assert.equal(healthUrl(URL), `${URL}/api/health`);
  assert.equal(healthUrl(`${URL}/`), `${URL}/api/health`);
  assert.equal(healthUrl(`  ${URL}///  `), `${URL}/api/health`);
});

test('VP2 the real vault server body with 200 is accepted', () => {
  assert.equal(VAULT_SERVICE, 'cred-vault-server');
  assert.deepEqual(classifyHealth(URL, 200, VAULT_OK), { kind: 'ok' });
});

test('VP3 a site that answers 200 but is not a vault server (the coai hub) is refused, and nothing is saved', () => {
  const answer = classifyHealth('https://hub.example.com', 200, COAI_HUB);
  assert.equal(answer.kind, 'refused');
  assert.match(textOf(answer), /not a Cred Vault Server/);
  assert.match(textOf(answer), /HTTP 200/);
  assert.match(textOf(answer), /not saved/);
});

test('VP4 a body that is not JSON is refused', () => {
  const answer = classifyHealth(URL, 200, '<html>hello</html>');
  assert.equal(answer.kind, 'refused');
  assert.equal(classifyHealth(URL, 404, '').kind, 'refused');
});

test('VP5 a vault server that reports a problem (503, unhealthy) is unhealthy, and the person is asked', () => {
  const answer = classifyHealth(URL, 503, '{"status":"unhealthy","service":"cred-vault-server","storage":"unwritable"}');
  assert.equal(answer.kind, 'unhealthy');
  assert.match(textOf(answer), /HTTP 503/);
  assert.match(textOf(answer), /Use it anyway\?$/);
});

test('VP6 the probe asks the /api/health URL and accepts the real answer', async () => {
  const asked: string[] = [];
  const answer = await probeVaultServer(`${URL}/`, (url, init) => {
    asked.push(url);
    assert.ok(init.signal instanceof AbortSignal);
    return Promise.resolve({ status: 200, text: () => Promise.resolve(VAULT_OK) });
  });
  assert.deepEqual(asked, [`${URL}/api/health`]);
  assert.deepEqual(answer, { kind: 'ok' });
});

test('VP7 a name with no DNS record (ENOTFOUND in the cause) is refused in words: no DNS record, not saved', async () => {
  const answer = await probeVaultServer('https://vault.example.com', () => {
    const cause = new Error('getaddrinfo ENOTFOUND vault.example.com');
    return Promise.reject(new Error('fetch failed', { cause }));
  });
  assert.equal(answer.kind, 'refused');
  const text = textOf(answer);
  assert.match(text, /no DNS record/);
  assert.match(text, /not saved/);
  assert.match(text, /^https:\/\/vault\.example\.com /);
});

test('VP8 no answer in time is refused: did not answer', async () => {
  const answer = await probeVaultServer(URL, () => {
    const error = new Error('The operation was aborted due to timeout');
    error.name = 'TimeoutError';
    return Promise.reject(error);
  });
  assert.equal(answer.kind, 'refused');
  assert.match(textOf(answer), /did not answer within 10 s/);
});

test('VP9 another network failure names its words, and nothing is saved', async () => {
  const answer = await probeVaultServer(URL, () =>
    Promise.reject(new Error('fetch failed', { cause: new Error('connect ECONNREFUSED 1.2.3.4:443') })),
  );
  const text = textOf(answer);
  assert.equal(answer.kind, 'refused');
  assert.match(text, /cannot be reached: fetch failed \(connect ECONNREFUSED 1\.2\.3\.4:443\)/);
  assert.match(text, /not saved/);
});

test('VP10 a body that cannot be read is a broken connection, not another server: refused, not thrown', async () => {
  // CodeRabbit, #400: an empty body stood in for the failed read, and the sentence said "not a Cred Vault Server".
  const answer = await probeVaultServer(URL, () =>
    Promise.resolve({ status: 200, text: () => Promise.reject(new Error('stream broke')) }),
  );
  assert.equal(answer.kind, 'refused');
  const text = textOf(answer);
  assert.match(text, /cannot be reached: stream broke/);
  assert.doesNotMatch(text, /not a Cred Vault Server/);
  assert.match(text, /not saved/);
});
