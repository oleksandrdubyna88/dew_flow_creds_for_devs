import * as assert from 'node:assert/strict';
import { Duplex } from 'node:stream';
import { test } from 'node:test';
import { type HttpAnswer, type HttpRequest, askHttp } from '../dbHttp';
import { DbLink } from '../dbLink';

/** The answers of a cloud storage that a database never gives, and the lines a request goes out with (issue #519, step 4). */

/** A connection that stays open after `answer`, so a reader that waits for more never ends. */
async function ask(answer: string, request: Partial<HttpRequest> = {}): Promise<{ readonly sent: string; readonly got: HttpAnswer | string }> {
  const sent: Buffer[] = [];
  const stream = new Duplex({ read: () => undefined, write: (chunk: Buffer, _encoding, done) => { sent.push(chunk); done(); } });
  stream.push(answer);
  let timer: NodeJS.Timeout | undefined;
  const late = new Promise<string>((resolve) => { timer = setTimeout(() => resolve('still waiting'), 500); });
  const got = await Promise.race([askHttp(new DbLink(stream), { method: 'GET', target: '/', ...request }).catch((error: Error) => error.message), late]);
  clearTimeout(timer);
  return { sent: Buffer.concat(sent).toString('latin1'), got };
}

const seen = ({ got }: { readonly got: HttpAnswer | string }): unknown => (typeof got === 'string' ? got : [got.status, got.body.toString('latin1')]);

test('an_answer_without_a_body_is_whole_at_once_whatever_length_it_names', async () => {
  const head = await ask('HTTP/1.1 200 OK\r\nContent-Length: 99999999999\r\nETag: "e"\r\n\r\n', { method: 'HEAD' });
  assert.deepEqual(seen(head), [200, '']);
  assert.equal(typeof head.got === 'string' ? undefined : head.got.headers.get('content-length'), '99999999999');
  assert.deepEqual(seen(await ask('HTTP/1.1 404 Not Found\r\nTransfer-Encoding: chunked\r\n\r\n', { method: 'HEAD' })), [404, '']);
  assert.deepEqual(seen(await ask('HTTP/1.1 204 No Content\r\nContent-Length: 5\r\n\r\n')), [204, '']);
  assert.deepEqual(seen(await ask('HTTP/1.1 304 Not Modified\r\nContent-Length: 5\r\n\r\n')), [304, '']);
  assert.equal(seen(await ask('HTTP/1.1 200 OK\r\nContent-Length: 5\r\n\r\n')), 'still waiting', 'the control: a body that must come is waited for');
});

test('a_word_before_the_answer_is_passed_over_but_not_without_end', async () => {
  const interim = 'HTTP/1.1 100 Continue\r\nX-Early: 1\r\n\r\n';
  const answer = 'HTTP/1.1 200 OK\r\nContent-Length: 2\r\n\r\nok';
  const good = await ask(interim.repeat(5) + answer);
  assert.deepEqual(seen(good), [200, 'ok']);
  assert.equal(typeof good.got === 'string' ? undefined : good.got.headers.has('x-early'), false);
  const refused = 'The database did not answer in the protocol of its type.';
  assert.equal(seen(await ask(interim.repeat(6) + answer)), refused);
  assert.equal(seen(await ask(`HTTP/1.1 101 Switching Protocols\r\n\r\n${answer}`)), refused);
});

test('a_request_names_one_host_and_one_length_whatever_the_case_of_the_given_names', async () => {
  const { sent } = await ask('HTTP/1.1 204 No Content\r\n\r\n', { headers: { host: 'a.example.test', 'content-length': '7' } });
  assert.deepEqual(sent.match(/^(?:host|content-length):.*$/gim), ['host: a.example.test', 'Content-Length: 0']);
  assert.match((await ask('HTTP/1.1 204 No Content\r\n\r\n')).sent, /\r\nHost: localhost\r\n/);
});
