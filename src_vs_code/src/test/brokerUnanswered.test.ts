import * as assert from 'node:assert/strict';
import * as http from 'node:http';
import * as net from 'node:net';
import { test } from 'node:test';
import type { BridgeContext } from '../bridgeContext';
import { loadBridgeModules } from './bridgeModules';

/**
 * `unanswered` (Amendment 6, D.8 and its review): a handler threw, so the caller is answered FIRST and the journal line is written
 * after, in a `try` — a journal that will not take the line costs the caller nothing.
 */

const { requests: { unanswered } } = loadBridgeModules();

/** A real response object whose headers have (or have not) gone out; nothing is listening on it. */
function response(sent: boolean): http.ServerResponse {
  const res = new http.ServerResponse(new http.IncomingMessage(new net.Socket()));
  if (sent) {
    res.writeHead(200);
  }
  return res;
}

const SENTINEL = 'zq-sentinel-message';
const SENTINEL_JSON = 'zq-sentinel-json';

/** What `unanswered` was given to write, and what it answered, for one thrown value. */
function unanswer(error: unknown, route: string, sent = false): { answers: string[]; lines: string[] } {
  const { answers, lines } = unanswerFor(undefined, error, route, sent);
  return { answers, lines };
}

/** The same, through a door: which bridge's context the request came in by, and the grant field the line was written with. */
function unanswerFor(bridge: BridgeContext | undefined, error: unknown, route: string, sent = false): { answers: string[]; lines: string[]; grants: string[] } {
  const answers: string[] = [];
  const lines: string[] = [];
  const grants: string[] = [];
  unanswered(response(sent), error, route, bridge, (code, text) => void answers.push(`${code} ${text}`), (line) => void (lines.push(line.detail), grants.push(line.grant)));
  return { answers, lines, grants };
}

/** The SyntaxError a `JSON.parse` of text holding a sentinel really throws (its message quotes the input on some Nodes). */
function jsonSyntaxError(): unknown {
  try {
    JSON.parse(`{"x": "${SENTINEL_JSON}" broken`);
  } catch (error) {
    return error;
  }
  return undefined;
}

test('unanswered: a `code` is named only when it is a system errno of this platform, and only an Error carries it — no ERR_ word, no planted all-caps word', () => {
  const PLANTED = 'ZQPLANTEDSECRETVALUE';
  const line = (error: unknown): string => unanswer(error, 'other').lines[0];
  assert.equal(line(Object.assign(new Error('x'), { code: 'ENOENT' })), 'a handler failed: Error ENOENT on other; headers not sent');
  assert.equal(line(Object.assign(new Error('x'), { code: 'ECONNRESET' })), 'a handler failed: Error ECONNRESET on other; headers not sent');
  for (const [what, error] of [
    ['an ERR_ word with a planted value', Object.assign(new Error('x'), { code: `ERR_${PLANTED}` })],
    ['one of Node\'s own ERR_ codes (left out: only errno names are named)', Object.assign(new Error('x'), { code: 'ERR_INVALID_ARG_TYPE' })],
    ['an all-caps word on an Error', Object.assign(new Error('x'), { code: PLANTED })],
    ['an E-prefixed word that is no errno', Object.assign(new Error('x'), { code: `E${PLANTED}` })],
    ['an all-caps word on a thrown plain object', { code: PLANTED }],
    ['a real errno name on a thrown plain object', { code: 'ECONNRESET' }],
    ['a real errno name on a thrown string', 'ECONNRESET'],
  ] as const) {
    assert.equal(line(error), 'a handler failed: Error on other; headers not sent', what);
    assert.equal(line(error).includes(PLANTED), false, what);
  }
});

test('the sentinel: neither a thrown message nor the fragment a JSON.parse SyntaxError quotes reaches the body or the journal line', () => {
  for (const [what, error, word] of [['a handler\'s message', new Error(SENTINEL), SENTINEL], ['a JSON.parse SyntaxError', jsonSyntaxError(), SENTINEL_JSON]] as const) {
    assert.ok(error instanceof Error, `${what}: the injected throw is a real error`);
    const { answers, lines } = unanswer(error, 'POST /v1/use/exec');
    assert.equal([...answers, ...lines].some((text) => text.includes(word)), false, `${what}: "${word}" reached the body or the journal`);
    assert.equal([...answers, ...lines].some((text) => text.includes(String(error.message))), false, `${what}: the message reached the body or the journal`);
  }
});

