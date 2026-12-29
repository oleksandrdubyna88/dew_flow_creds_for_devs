import assert from 'node:assert/strict';
import { test } from 'node:test';
import { askpassScript } from '../sshAskpass';

/**
 * Password login without retyping: ssh will not read a password from stdin — it asks
 * the TTY, or, told via SSH_ASKPASS, it asks a program. The program echoes an env
 * variable, so the password itself is never in a file, never on a command line, and
 * never in terminal scrollback.
 */

test('the script echoes the VARIABLE, never a password', () => {
  for (const platform of ['win32', 'linux'] as const) {
    const s = askpassScript(platform);
    assert.equal(s.content.includes('CREDS_SSH_PASSWORD'), true);
    // No placeholder to substitute: the same static script serves every entity, so a
    // brace anywhere would mean somebody started templating a value into it.
    assert.equal(s.content.includes('{'), false);
  }
});

// ---- the password is DATA to the batch file, never text it parses (E1.S2 review, F1-sweep) -----------------------------------
//
// cmd expands `%VAR%` in a batch line BEFORE it parses the line, so `echo %CREDS_SSH_PASSWORD%` with a password of `a&calc`
// runs `calc` on this machine; a vault entry arriving by sync or share can carry such a password. Delayed expansion (`!VAR!`)
// substitutes the value AFTER the line is parsed, and `echo(` prints whatever follows, an empty value included.

test('the windows script reads the password by delayed expansion, never by percent expansion', () => {
  const content = askpassScript('win32').content;

  assert.equal(content.includes('%CREDS_SSH_PASSWORD%'), false, 'percent expansion puts the password into the parsed line');
  assert.match(content, /setlocal EnableDelayedExpansion/);
  assert.match(content, /^echo\(!CREDS_SSH_PASSWORD!\r$/m);
});

// The password through a REAL cmd.exe (the `.bat` run by the parser it is written for) is `windowsParsers.test.ts`: it runs on
// Windows only, in the `runner-windows` job of `ci-extension.yml`.
