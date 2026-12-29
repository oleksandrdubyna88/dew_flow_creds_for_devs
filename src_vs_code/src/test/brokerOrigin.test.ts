import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { NOT_ON_THE_NETWORK, admitsRequest } from '../brokerOrigin';

/**
 * The broker's door, decided on headers alone.
 *
 * <p>Two jobs, and which check does which is the thing to keep straight — the review gate caught the
 * plan for this change getting it backwards. `Origin` closes the ordinary cross-origin POST: a page
 * can send one without a preflight (a simple request), and the alias door needs no token, so a page
 * the person merely visits could raise a consent dialog in their VS Code. `Host` closes DNS
 * REBINDING, which `Origin` cannot: a browser omits `Origin` on a same-origin GET, and after a
 * rebind the page IS same-origin — but it still sends the name it was loaded from, which is the
 * attacker's.</p>
 */

const AT = { port: 4123 };
function admitted(headers: Record<string, unknown>): boolean {
  return admitsRequest(headers as never, AT) === undefined;
}

test('a rebound page is refused by its Host, with no Origin anywhere in sight', () => {
  // The case `Origin` cannot catch. The attacker's hostname re-resolves to 127.0.0.1, the page is
  // same-origin with us, the browser sends no Origin on its GET — and sends the name it loaded from.
  assert.ok(!admitted({ host: 'evil.example:4123' }));
  assert.ok(!admitted({ host: 'creds.attacker.test:4123' }));
  assert.ok(!admitted({ host: 'localhost.attacker.test:4123' }), 'a suffix is not a match');
});

test('any Origin at all is refused — presence, not truthiness', () => {
  // `Origin:` with an empty value is a header a browser sent, and '' is falsy. A truthiness check
  // would route it.
  assert.ok(!admitted({ host: '127.0.0.1:4123', origin: 'http://evil.example' }));
  assert.ok(!admitted({ host: '127.0.0.1:4123', origin: 'null' }));
  assert.ok(!admitted({ host: '127.0.0.1:4123', origin: '' }));
  assert.ok(
    !admitted({ host: '127.0.0.1:4123', origin: 'http://127.0.0.1:4123' }),
    'even our own address: nothing of ours is a page',
  );
});

test('Sec-Fetch-Site refuses every value but "none", and its absence admits', () => {
  // Absence has to admit: no command-line client sends fetch metadata at all, so requiring it would
  // refuse every real caller. `none` is a person typing an address, not a page acting on its own.
  for (const site of ['cross-site', 'same-site', 'same-origin']) {
    assert.ok(!admitted({ host: '127.0.0.1:4123', 'sec-fetch-site': site }), site);
  }
  assert.ok(admitted({ host: '127.0.0.1:4123', 'sec-fetch-site': 'none' }));
  assert.ok(admitted({ host: '127.0.0.1:4123' }));
});

/**
 * The second listener — a Unix socket on POSIX, a named pipe on Windows.
 *
 * <p>It shares the handler with the loopback port, so it inherited the `Host` check, and there is
 * no `Host` it can pass: a caller reaching the broker this way was never told a port, so the URL it
 * composes cannot name the one we are listening on. That broke the WSL bridge's whole reason for
 * existing — a Linux `creds` naming an entry by alias, with no endpoint file and no port — and it
 * broke it on main rather than in review, because the case is POSIX-only and lives in the CLI
 * integration suite.</p>
 *
 * <p>Dropping the check here is not a hole. `Host` exists to stop DNS rebinding, which is a browser
 * attack, and no browser can open a Unix socket or a named pipe from a page. What guards this
 * transport is the file mode (0600 on POSIX) and the grant token, exactly as before.</p>
 */

const overSocket = (headers: Record<string, unknown>): boolean =>
  admitsRequest(headers as never, NOT_ON_THE_NETWORK) === undefined;

test('over a socket there is no port to name, and a client is still admitted', () => {
  assert.ok(overSocket({ host: '127.0.0.1:1' }), 'the port a socket client invents means nothing');
  assert.ok(overSocket({ host: 'localhost' }), 'nor does its absence');
  assert.ok(overSocket({}), 'nor does having no Host at all');
});
