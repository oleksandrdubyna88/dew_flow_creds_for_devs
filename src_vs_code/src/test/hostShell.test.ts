import assert from 'node:assert/strict';
import { execFileSync } from 'node:child_process';
import { test } from 'node:test';
import { WSL_COMPOSED_SHELL, asOsName, composedShellFor, entryShell, hasPowerShellSingleQuote, hostShell, isLegacyPowerShell, nativeArgumentMode, unknownPowerShellSentence, newEntryOs, osLabel, osOf, pinnedShellRefusal, quoteFor, readerFamily, shellFamily, windowKind } from '../hostShell';

/**
 * Which shell parses a composed line (issue #103). The defect was a line for one shell typed into
 * another, so every answer here is about the pairing — platform to shell, shell to quoting — and
 * the quoting is also proved against the REAL shells where this machine has them.
 */

test('the OS of a platform: Windows, macOS, and everything else is Linux', () => {
  assert.equal(osOf('win32'), 'windows');
  assert.equal(osOf('darwin'), 'macos');
  assert.equal(osOf('linux'), 'linux');
  assert.equal(osOf('freebsd'), 'linux');
});

test('an OS read from vault data is one of the three, or nothing — never a guess', () => {
  assert.equal(asOsName('macos'), 'macos');
  assert.equal(asOsName('solaris'), undefined, 'a value a newer build wrote is not an OS this one knows');
  assert.equal(asOsName(3), undefined);
  assert.equal(osLabel('windows'), 'Windows');
  assert.equal(osLabel('solaris'), 'solaris', 'an unknown value is shown as stored, not hidden');
});

test('the pinned shell is the platform NATIVE one, never the default profile', () => {
  assert.deepEqual(hostShell('win32', () => false), { shellPath: 'powershell.exe', family: 'powershell' });
  assert.deepEqual(hostShell('linux', (p) => p === '/bin/bash'), { shellPath: '/bin/bash', family: 'posix' });
  assert.deepEqual(hostShell('darwin', () => false), { shellPath: '/bin/sh', family: 'posix' });
});

test('the one shell-family detector still answers what both old copies answered', () => {
  assert.equal(shellFamily('win32', undefined), 'powershell');
  assert.equal(shellFamily('win32', 'C:\\Windows\\System32\\cmd.exe'), 'cmd');
  assert.equal(shellFamily('win32', 'C:\\Program Files\\PowerShell\\7\\pwsh.exe'), 'powershell');
  // The #103 default profile: a Windows host whose terminal is WSL — a POSIX shell.
  assert.equal(shellFamily('win32', 'C:\\Windows\\System32\\wsl.exe'), 'posix');
  assert.equal(shellFamily('linux', '/usr/bin/zsh'), 'posix');
});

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

test('PowerShell quoting: the double-quote look-alikes need no doubling inside a single-quoted word', () => {
  assert.equal(quoteFor('powershell', 'a\u201Cb\u201D\u201E "c" $d `e`'), `'a\u201Cb\u201D\u201E "c" $d \`e\`'`);
});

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

test('POSIX quoting: single quotes are literal, an apostrophe closes, escapes and reopens', () => {
  assert.equal(quoteFor('posix', "a'b $x"), `'a'"'"'b $x'`);
});

test('cmd quoting is a plain double-quoted word — only ever used for a Windows path', () => {
  assert.equal(quoteFor('cmd', 'C:\\a b\\c.ovpn'), '"C:\\a b\\c.ovpn"');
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

test(
  'PowerShell quoting survives a REAL Windows PowerShell unchanged',
  { skip: process.platform !== 'win32' || !has('powershell.exe', ['-NoProfile', '-Command', 'exit 0']) },
  () => {
    const echoed = execFileSync(
      'powershell.exe',
      ['-NoProfile', '-Command', `[Console]::Out.Write(${quoteFor('powershell', NASTY)})`],
      { encoding: 'utf8' },
    );
    assert.equal(echoed, NASTY);
  },
);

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

test('no OS recorded: the default profile, exactly as before — whatever the window', () => {
  assert.deepEqual(entryShell('e', undefined, local('win32', 'C:/Windows/System32/wsl.exe')), { kind: 'default' });
  assert.deepEqual(entryShell('e', '', { platform: 'win32', remoteName: 'ssh-remote', defaultShell: '/bin/bash' }), { kind: 'default' });
});

test('the #103 case: a Windows entry with a WSL-bash default profile gets the native shell pinned', () => {
  assert.deepEqual(entryShell('e', 'windows', local('win32', 'C:/Windows/System32/wsl.exe')), { kind: 'pinned' });
  assert.deepEqual(entryShell('e', 'windows', local('win32', 'C:/Program Files/Git/bin/bash.exe')), { kind: 'pinned' });
});

test('a default profile of the RIGHT system is kept — pwsh 7, cmd, zsh with its aliases', () => {
  assert.deepEqual(entryShell('e', 'windows', local('win32', 'C:/Program Files/PowerShell/7/pwsh.exe')), { kind: 'default' });
  assert.deepEqual(entryShell('e', 'windows', local('win32', 'C:/Windows/System32/cmd.exe')), { kind: 'default' });
  assert.deepEqual(entryShell('e', 'macos', local('darwin', '/bin/zsh')), { kind: 'default' });
  assert.deepEqual(entryShell('e', 'linux', local('linux', '/usr/bin/fish')), { kind: 'default' });
});

test('a WSL window: its terminal is Linux, and Windows lines still reach Windows through interop', () => {
  const wsl = { platform: 'win32' as NodeJS.Platform, remoteName: 'wsl', defaultShell: '/bin/bash' };
  assert.deepEqual(entryShell('e', 'linux', wsl), { kind: 'default' });
  assert.deepEqual(entryShell('e', 'windows', wsl), { kind: 'pinned' });
  const mac = entryShell('mac thing', 'macos', wsl);
  assert.equal(mac.kind, 'refused');
  assert.match(mac.kind === 'refused' ? mac.reason : '', /written for macOS, and this terminal runs Linux/);
});

test('another computer\'s window: the default profile — that OS is not ours to know', () => {
  const remote = { platform: 'win32' as NodeJS.Platform, remoteName: 'ssh-remote', defaultShell: '/bin/bash' };
  assert.deepEqual(entryShell('e', 'windows', remote), { kind: 'default' });
  assert.deepEqual(entryShell('e', 'linux', remote), { kind: 'default' });
});

test('an entry for another system is refused locally, naming both and the way back to "not set"', () => {
  const choice = entryShell('deploy', 'macos', local('win32'));
  assert.equal(choice.kind, 'refused');
  assert.match(choice.kind === 'refused' ? choice.reason : '', /"deploy" is written for macOS, and this terminal runs Windows.*"not set"/);
});

test('{config} is quoted for the shell that READS the line: pinned or the default profile', () => {
  const pinned = hostShell('win32', () => false);
  const wslDefault = local('win32', 'C:/Windows/System32/wsl.exe');
  assert.equal(readerFamily({ kind: 'pinned' }, pinned, wslDefault), 'powershell');
  assert.equal(readerFamily({ kind: 'default' }, pinned, wslDefault), 'posix');
  assert.equal(readerFamily({ kind: 'default' }, pinned, local('win32', 'cmd.exe')), 'cmd');
});

test('a NEW entry starts on the OS of the window\'s terminal — none in another computer\'s window', () => {
  assert.equal(newEntryOs(undefined, 'win32'), 'windows');
  assert.equal(newEntryOs('wsl', 'win32'), 'linux');
  assert.equal(newEntryOs('ssh-remote', 'win32'), undefined);
});

test('pwsh 7 is pinned when this Windows has it — a person\'s && works there, not in 5.1', () => {
  assert.equal(hostShell('win32', () => false, true).shellPath, 'pwsh.exe');
  assert.equal(hostShell('win32', () => false).shellPath, 'powershell.exe');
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

test('T6 Windows PowerShell 5.1 and a pwsh older than 7.3 read a native argument the legacy way; a newer or unknown pwsh does not', () => {
  assert.equal(isLegacyPowerShell({ shellPath: 'C:\\WINDOWS\\System32\\WindowsPowerShell\\v1.0\\powershell.exe' }), true);
  assert.equal(isLegacyPowerShell({ shellPath: 'powershell' }), true);
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe', pwshVersion: '7.2.24' }), true);
  assert.equal(isLegacyPowerShell({ shellPath: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe', pwshVersion: '7.0.0' }), true);
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe', pwshVersion: '6.2.4' }), true);
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe', pwshVersion: '7.3.0' }), false);
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe', pwshVersion: '7.4.6' }), false);
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe', pwshVersion: '8.0.1' }), false);
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe' }), false, 'a version nobody read is not guessed');
  assert.equal(isLegacyPowerShell({ shellPath: 'pwsh.exe', pwshVersion: 'garbage' }), false);
  assert.equal(isLegacyPowerShell({ shellPath: '/bin/bash', pwshVersion: '7.0.0' }), false, 'only a pwsh has a pwsh version');
  assert.equal(isLegacyPowerShell({ shellPath: undefined }), false);
});

test('T6 hostShell carries the version of the pwsh it names, and only of a pwsh', () => {
  assert.deepEqual(hostShell('win32', () => false, true, '7.4.6'), { shellPath: 'pwsh.exe', family: 'powershell', pwshVersion: '7.4.6' });
  assert.deepEqual(hostShell('win32', () => false, true), { shellPath: 'pwsh.exe', family: 'powershell' });
  assert.deepEqual(hostShell('win32', () => false, false, '7.4.6'), { shellPath: 'powershell.exe', family: 'powershell' });
});

test('T11 a pwsh whose version was not read is UNKNOWN, not new: the mode says so and the sentence names the program', () => {
  assert.equal(nativeArgumentMode({ shellPath: 'C:\\Program Files\\PowerShell\\7\\pwsh.exe' }), 'unknown');
  assert.equal(nativeArgumentMode({ shellPath: 'pwsh.exe', pwshVersion: 'garbage' }), 'unknown');
  assert.equal(nativeArgumentMode({ shellPath: 'pwsh.exe', pwshVersion: '7.2.1' }), 'legacy');
  assert.equal(nativeArgumentMode({ shellPath: 'pwsh.exe', pwshVersion: '7.3.0' }), 'current');
  assert.equal(nativeArgumentMode({ shellPath: 'powershell.exe' }), 'legacy');
  assert.equal(nativeArgumentMode({ shellPath: '/bin/bash' }), 'current');
  assert.equal(nativeArgumentMode({ shellPath: undefined }), 'current');
  assert.match(unknownPowerShellSentence('C:\\Program Files\\PowerShell\\7\\pwsh.exe'), /Could not read the PowerShell version of C:\\Program Files\\PowerShell\\7\\pwsh\.exe.*Nothing was run.*update pwsh/s);
});
