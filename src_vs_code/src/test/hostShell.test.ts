import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { WSL_COMPOSED_SHELL, composedShellFor, entryShell, hasPowerShellSingleQuote, hostShell, isLegacyPowerShell, nativeArgumentMode, pinnedShellRefusal, quoteFor, windowKind } from '../hostShell';

const NASTY = `C:\\Users\\o'brien\\my "vpn" $HOME \`id\` %PATH%.ovpn`;

test('PowerShell quoting: single quotes are literal, an apostrophe is doubled', () => {
  assert.equal(quoteFor('powershell', "a'b $x"), "'a''b $x'");
});

// PowerShell (5.1 and 7) reads all four of these as a single quote (about_Quoting_Rules): a value holding one closes the
// literal early, and what follows runs LOCALLY. One case per character, each with the text a hostile entry would send.
for (const [name, quote] of [['U+2018', '\u2018'], ['U+2019', '\u2019'], ['U+201A', '\u201A'], ['U+201B', '\u201B']] as const) {
  test(`PowerShell quoting: ${name} is a single quote to PowerShell, so it is doubled with the same character`, () => {
    assert.equal(quoteFor('powershell', `x${quote}; calc; ${quote}`), `'x${quote}${quote}; calc; ${quote}${quote}'`);
    assert.equal(quoteFor('powershell', quote), `'${quote}${quote}'`);
  });
}

test('hasPowerShellSingleQuote answers the same on every call (no regex state is kept between calls)', () => {
  for (let round = 0; round < 3; round += 1) {
    for (const quote of ["'", '\u2018', '\u2019', '\u201A', '\u201B']) {
      assert.equal(hasPowerShellSingleQuote(`a${quote}b`), true, JSON.stringify(quote));
    }
    for (const plain of ['', 'ab', 'a"b', 'a\u201Cb\u201D\u201E\u201F\u2033', 'a`b$c']) {
      assert.equal(hasPowerShellSingleQuote(plain), false, JSON.stringify(plain));
    }
  }
});

function has(program: string, args: string[]): boolean {
  try {
    execFileSync(program, args, { stdio: 'ignore', timeout: 20_000 });
    return true;
  } catch {
    return false;
  }
}

/**
 * The line goes to bash on its STDIN, the way a terminal hands it a line — never as a `-c` argument.
 *
 * <p>On Windows an argument never reaches bash verbatim: the command line is one string the callee parses
 * again, and the `bash` on the PATH is often the WSL launcher, which joins its arguments back into one shell
 * line for the distribution — so `$HOME` and the backticks were EXPANDED and the test failed on every Windows
 * machine with WSL, on `main` too. Stdin carries the bytes untouched on every host, so what is measured is
 * bash's own reading of the quoting and nothing in between.</p>
 */
test('POSIX quoting survives a REAL bash unchanged', { skip: !has('bash', ['-c', 'true']) }, () => {
  const echoed = execFileSync('bash', ['-s'], { input: `printf %s ${quoteFor('posix', NASTY)}\n`, encoding: 'utf8' });
  assert.equal(echoed, NASTY);
});

test('a local window and a WSL window may run a composed line; another computer may not', () => {
  assert.equal(pinnedShellRefusal(undefined), undefined);
  assert.equal(pinnedShellRefusal(''), undefined);
  assert.equal(pinnedShellRefusal('wsl'), undefined);
  for (const remote of ['ssh-remote', 'dev-container', 'attached-container', 'codespaces']) {
    assert.match(pinnedShellRefusal(remote) ?? '', new RegExp(`another computer \\(${remote}\\)`));
  }
});

// ---------- entryShell: which shell reads a Terminal entry's OWN line (issue #103) ----------

const local = (platform: NodeJS.Platform, defaultShell?: string) => ({ platform, remoteName: undefined, defaultShell });

test('the #103 case: a Windows entry with a WSL-bash default profile gets the native shell pinned', () => {
  assert.deepEqual(entryShell('e', 'windows', local('win32', 'C:/Windows/System32/wsl.exe')), { kind: 'pinned' });
  assert.deepEqual(entryShell('e', 'windows', local('win32', 'C:/Program Files/Git/bin/bash.exe')), { kind: 'pinned' });
});

// ---- security review 2026-12-06: findings 5 and 6 ----------------------------------------------------------------------------

test('T5 a composed line is pinned to /bin/sh in a WSL window, to the native shell in a local one, and to nothing in another computer\'s', () => {
  const local = hostShell('win32', () => false);
  assert.equal(composedShellFor('local', local), 'powershell.exe');
  assert.equal(composedShellFor('wsl', local), WSL_COMPOSED_SHELL);
  assert.equal(WSL_COMPOSED_SHELL, '/bin/sh');
  assert.equal(composedShellFor('other', local), undefined);
  assert.equal(composedShellFor(windowKind('wsl'), local), '/bin/sh');
  assert.equal(composedShellFor(windowKind(undefined), local), 'powershell.exe');
  assert.equal(composedShellFor(windowKind('ssh-remote+host'), local), undefined);
});

test('T19 every PowerShell reads a native argument as the legacy one: no version is trusted, because a profile can set the old mode back (code gate 2026-12-07)', () => {
  for (const shellPath of ['C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe', 'powershell', 'pwsh.exe', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', 'pwsh']) {
    assert.equal(isLegacyPowerShell({ shellPath }), true, shellPath);
    assert.equal(nativeArgumentMode({ shellPath }), 'legacy', shellPath);
  }
  // Even one that SAYS it is new: the version never decides (it is not an input any more).
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe', pwshVersion: '7.4.6' } as never), true);
  for (const shellPath of ['/bin/bash', 'C:\\Windows\\System32\\cmd.exe', undefined]) {
    assert.equal(isLegacyPowerShell({ shellPath }), false, String(shellPath));
  }
});

