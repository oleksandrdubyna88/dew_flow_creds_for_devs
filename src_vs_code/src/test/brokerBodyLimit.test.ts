import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { MAX_REQUEST_BODY_BYTES, requestTooLong } from '../brokerProtocol';
import { MAX_PUT_IMAGE_BODY_BYTES } from '../putImageRequest';
import { call, share, world } from './brokerWorld';

/**
 * A body over the limit of its route gets an ANSWER (#486). The reader used to destroy the socket before the doors wrote their
 * 413, so every caller saw a connection reset, and an MCP client turned that into "An error occurred invoking 'creds_exec'".
 */
test('a body over the limit is answered with the sentence on every door: nothing runs, nobody is asked, no byte of it comes back', async () => {
  const marker = 'zq-secret-marker';
  const big = `${marker}-`.repeat(6000);
  const w = world({ mcpUse: 'usable', alias: { accountId: 'a1', entityId: 'e1', entityName: 'prod', kind: 'ssh' } });
  try {
    const { port, secret } = await share(w);
    const posts: readonly [string, Record<string, unknown>, string | undefined, number][] = [
      ['/v1/use/exec', { command: big }, secret, MAX_REQUEST_BODY_BYTES],
      ['/v1/alias/exec', { alias: 'prod', command: big }, undefined, MAX_REQUEST_BODY_BYTES],
      ['/v1/mcp/use/exec', { entry: 'e1', command: big }, undefined, MAX_REQUEST_BODY_BYTES],
      ['/v1/mcp/create', { name: 'n', kind: 'ssh', secret: big }, undefined, MAX_REQUEST_BODY_BYTES],
      // Far more than one socket buffer: the caller is still writing when the limit is passed.
      ['/v1/mcp/folder/create', { name: big.repeat(40) }, undefined, MAX_REQUEST_BODY_BYTES],
      ['/v1/mcp/use/putImage', { entry: 'e1', data: 'A'.repeat(MAX_PUT_IMAGE_BODY_BYTES) }, undefined, MAX_PUT_IMAGE_BODY_BYTES],
    ];

    for (const [route, body, token, limit] of posts) {
      const answer = await call(port, route, { token, body });

      assert.deepEqual([answer.status, answer.body], [413, { error: { code: 'payload_too_large', message: requestTooLong(limit) } }], route);
    }
    assert.deepEqual([w.ran, w.dialogs], [[], []]);
    assert.equal(w.audit.join('\n').includes(marker), false, 'no part of a body reaches the journal');
    // Past what is read and thrown away, the connection is cut: a sender that never stops does not hold the reader.
    await assert.rejects(call(port, '/v1/mcp/create', { raw: 'x'.repeat(17 * 1024 * 1024) }));
  } finally {
    w.server.dispose();
  }
});
