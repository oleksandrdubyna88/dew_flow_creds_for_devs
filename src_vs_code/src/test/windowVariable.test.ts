import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { WINDOW_VARIABLE, markWindowInTerminals } from '../windowVariable';

/**
 * The window number in the terminals of its own window (PLAN_open_terminal_attaches_a_session.md S6). The variable is the hint
 * `creds-mcp` reads to ask the window that asked first for a call that opens a session terminal; it is not a secret and not a
 * permission, and a wrong or missing one changes nothing.
 */

function recorder(): { writes: [string, string][]; deletes: string[]; collection: { replace(name: string, value: string): void; delete(name: string): void } } {
  const writes: [string, string][] = [];
  const deletes: string[] = [];
  return {
    writes,
    deletes,
    collection: {
      replace: (name, value) => void writes.push([name, value]),
      delete: (name) => void deletes.push(name),
    },
  };
}

test('the window number is written as CREDS_WINDOW, as the digits of the pid and nothing else', () => {
  const { writes, deletes, collection } = recorder();

  markWindowInTerminals(collection as never, 4242);

  assert.deepEqual(writes, [['CREDS_WINDOW', '4242']]);
  assert.deepEqual(deletes, []);
});

test('the name is the one creds-mcp reads: Endpoints.WindowVariable in src_broker_client', () => {
  const source = fs.readFileSync(path.join(__dirname, '..', '..', '..', 'src_broker_client', 'src', 'Endpoints.cs'), 'utf8');

  assert.equal(WINDOW_VARIABLE, 'CREDS_WINDOW');
  assert.match(source, /WindowVariable\s*=\s*"CREDS_WINDOW"/, 'the two sides name one variable');
});

test('the number is the number of the announcement: the same process.pid that credsAgentServer writes', () => {
  const server = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'credsAgentServer.ts'), 'utf8');
  const wiring = fs.readFileSync(path.join(__dirname, '..', '..', 'src', 'sshAgentWiring.ts'), 'utf8');

  assert.match(server, /pid:\s*process\.pid/, 'the announcement is named by process.pid');
  assert.match(wiring, /markWindowInTerminals\(envCollection,\s*process\.pid\)/, 'the wiring writes the same number');
});

test('a pid that is not a positive whole number is not written: a wrong value must change nothing', () => {
  for (const wrong of [0, -1, 1.5, Number.NaN, Number.POSITIVE_INFINITY]) {
    const { writes, collection } = recorder();

    markWindowInTerminals(collection as never, wrong);

    assert.deepEqual(writes, [], `pid ${String(wrong)}`);
  }
});

test('the variable holds no secret: only the pid, which is already the name of a file in the endpoints folder', () => {
  const { writes, collection } = recorder();

  markWindowInTerminals(collection as never, 77);

  assert.equal(writes.length, 1);
  assert.match(writes[0][1], /^[0-9]+$/);
});
