import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import { type TestContext, test } from 'node:test';
import { ownedFile } from '../../scripts/lib/leftovers.cjs';
import { bridgedConfigText } from '../bridgedSshConfig';
import { buildBridgeArgv } from '../sshBridge';
import { type SshExecAuth, type SshExecOptions, buildSshExecArgv } from '../sshExecCommand';
import { EntityMetadata } from '../types';
import { fakePath } from './fakePaths';
import { hostKeyWordsOf, sshKnowsKnownHostsCommand, testPin } from './pinnedArgv';

/**
 * G1, E1.S1 (`PLAN_person_roads_pin_host_key.md` §3.9 and §5, tests 13 and 14): the words of a pinned call come from one function.
 *
 * <p><b>Part 1 is what is SENT.</b> The tunnel of a bridge (`buildBridgeArgv`) and an exec call OFF a bridge (`buildSshExecArgv`) say
 * `StrictHostKeyChecking=yes` and the pin file as `UserKnownHostsFile` AND as `GlobalKnownHostsFile`; a path with white space is one
 * quoted word; a path with a double quote is not named at all. A BRIDGED exec call (E1.6, `bridgedSshConfig.ts`) is the other design: its
 * argv names no known-hosts file, and the pin is the destination block of its `-F` file, whose `Host *` block says `GlobalKnownHostsFile
 * none`. That closes P1 on that road already; the last tests of part 2 hold it, with the real client.</p>
 *
 * <p><b>Part 2 asks the real client.</b> The PATH's `ssh -G` resolves each argv under a config that names other known-hosts files and
 * prints what is IN EFFECT. `-G` connects to nothing. It shows what one client resolves. That a host with another key is then
 * refused was measured by hand against a real `sshd` (the docblock of `hostKeyWords`); no test of this file shows it.</p>
 *
 * <p><b>Part 3 is the list of places</b> that write these words.</p>
 */

const PIN = fakePath('keys/4242/known_hosts-e1-0b6f3c1e');
const KEY = fakePath('k.key');
const CONFIG_FILE = fakePath('bridges/call-1.ssh_config');

const HOST: EntityMetadata = { id: 'e1', name: 'build box', host: 'build.example.com', user: 'dev', isSshEnabled: true };
/** An entry that adds every word the shared composer can add: `-A`, a forward, a port. */
const BUSY: EntityMetadata = { ...HOST, port: 2222, agentForward: true, portForwards: [{ kind: 'local', bindPort: 8080, host: 'localhost', hostPort: 80 }] };

/** What a caller could put into `extra` to switch the check off. `ssh` takes the FIRST value of an option, and the builder's stand first. */
const HOSTILE_EXTRA = ['-o', 'StrictHostKeyChecking=no', '-o', 'UserKnownHostsFile=/dev/null', '-o', 'GlobalKnownHostsFile=/dev/null'];

type Argv = string[] | undefined;

const run = (pin: string | undefined, auth: SshExecAuth, options: SshExecOptions = {}, entity: EntityMetadata = HOST): Argv =>
  buildSshExecArgv(entity, KEY, 'id', auth, { ...options, knownHostsFile: testPin(pin) });

const tunnel = (pin: string | undefined, auth: SshExecAuth, extra: readonly string[] = []): Argv =>
  buildBridgeArgv(HOST, { port: 51234, remote: { path: '/tmp/creds-dev-abc.sock' }, auth, extra, keyPath: KEY, knownHostsFile: testPin(pin) }, () => true);

/** Every kind of argv that carries G1's words, for one pin file (or none): the tunnel and the exec calls OFF a bridge. No kind has a caller's `extra`. */
const everyKind = (pin: string | undefined): readonly (readonly [string, Argv])[] => [
  ['the tunnel of a bridge, a key', tunnel(pin, 'key')],
  ['the tunnel of a bridge, a password', tunnel(pin, 'askpass')],
  ['a run off a bridge, a key', run(pin, 'key')],
  ['a run off a bridge, a password', run(pin, 'askpass')],
  ['a run off a bridge: a jump host, no pty, the agent taken away, a forward, a port', run(pin, 'key', { jump: 'hop@jump.example.com', noTty: true, ownAgent: false }, BUSY)],
];

/** A bridged exec call: its trust is in its `-F` file, not on the command line. `pinned` says the file holds the entry's pin. */
const bridgedRun = (isPinned: boolean, auth: SshExecAuth, entity: EntityMetadata = HOST): string[] => {
  const argv = buildSshExecArgv(entity, KEY, 'id', auth, { bridged: true, configFile: CONFIG_FILE, pinned: isPinned });
  assert.ok(argv !== undefined, 'expected a bridged argv');
  return argv;
};

/** The argv of each kind; a kind whose builder answered none fails here, by its name. */
function argvs(pin: string | undefined): (readonly [string, string[]])[] {
  return everyKind(pin).map(([name, argv]) => {
    assert.ok(argv !== undefined, `${name}: expected an argv`);
    return [name, argv] as const;
  });
}

/** The six words of a pinned call, for the word that names the file. */
const pinned = (file: string): string[] => ['-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${file}`, '-o', `GlobalKnownHostsFile=${file}`];

const UNPINNED = ['-o', 'StrictHostKeyChecking=accept-new'];


/* --- part 1: what is sent --- */

test('G1: a pinned argv of the tunnel and of an exec call off a bridge names the pin file as BOTH known-hosts files, side by side, and no other host-key word', () => {
  for (const [name, argv] of argvs(PIN)) {
    const at = argv.indexOf('StrictHostKeyChecking=yes') - 1;
    assert.deepEqual(argv.slice(at, at + 6), pinned(PIN), `${name}: the three options do not stand side by side`);
    assert.deepEqual(hostKeyWordsOf(argv), pinned(PIN), name);
  }
});


test('an unpinned argv says accept-new and names no known-hosts file', () => {
  for (const [name, argv] of argvs(undefined)) {
    assert.deepEqual(hostKeyWordsOf(argv), UNPINNED, name);
  }
});



/* --- part 2: the real client --- */

const OTHER_USER_FILE = fakePath('other/user_known_hosts');
const OTHER_SYSTEM_FILE = fakePath('other/system_known_hosts');

/** A config that trusts other files and checks nothing: what the words of a pinned call have to win against. */
const OTHER_FILES_CONFIG = `Host *\n  StrictHostKeyChecking no\n  UserKnownHostsFile ${OTHER_USER_FILE}\n  GlobalKnownHostsFile ${OTHER_SYSTEM_FILE}\n`;

/** With a `~` after the space: `ssh` expands a `~` only at the start of a file name, so a path that was split in two shows it. */
const SPACE_THEN_TILDE = fakePath('a ~/known_hosts-e1');

// The PATH lookup is on purpose: the PATH's ssh is the client the extension starts, and it is the thing asked here.
const ssh = (args: readonly string[]) => spawnSync('ssh', [...args], { encoding: 'utf8', timeout: 15_000 }); // NOSONAR: the PATH's ssh is the subject

const VERSION_ANSWER = ssh(['-V']);
const HAS_SSH = VERSION_ANSWER.error === undefined;

/** Locally a machine with no ssh skips, with the reason; where CI=true nothing skips, so a missing ssh fails. */
const NEEDS_SSH = { skip: HAS_SSH || process.env.CI === 'true' ? false : 'no ssh on the PATH' };

/** A pinned argv of a client that knows `KnownHostsCommand` carries that word: a real `ssh` older than 8.5 ends at it, so these tests skip there (as `NEEDS_SSH`, otherwise). */
const NEEDS_SSH_85 = { skip: NEEDS_SSH.skip === false && !sshKnowsKnownHostsCommand(VERSION_ANSWER.stderr) ? 'the local ssh is older than 8.5: it has no KnownHostsCommand' : NEEDS_SSH.skip };

/** What `ssh -G` answers for `argv` under a config file of this test that holds `config`. */
function asked(t: TestContext, config: string, argv: readonly string[]): ReturnType<typeof ssh> {
  const file = ownedFile(t, 'hkw', 'ssh_config');
  fs.writeFileSync(file, config);
  return ssh(['-G', '-F', file, ...argv]);
}

/** The three lines `ssh -G` prints about the host-key check for `argv`, under the config that names other files. */
function resolved(t: TestContext, argv: readonly string[]): string[] {
  const answer = asked(t, OTHER_FILES_CONFIG, argv);
  assert.equal(answer.status, 0, `ssh -G did not resolve the argv: ${answer.error ?? answer.stderr}`);
  return answer.stdout.split(/\r?\n/).filter((line) => /^(stricthostkeychecking|userknownhostsfile|globalknownhostsfile) /.test(line)).sort();
}

/** What `ssh -G` prints when the check is strict and `file` is the only known-hosts file of both lists. */
const onlyFile = (file: string): string[] => [`globalknownhostsfile ${file}`, 'stricthostkeychecking true', `userknownhostsfile ${file}`];

test('G1: under a config that names other known-hosts files, the real ssh resolves every pinned argv to the pin file alone', NEEDS_SSH_85, (t) => {
  for (const [name, argv] of [...argvs(PIN), ['the tunnel with a caller\'s hostile extra', tunnel(PIN, 'key', HOSTILE_EXTRA) ?? []] as const]) {
    assert.deepEqual(resolved(t, argv), onlyFile(PIN), name);
  }
});

test('G1: the real ssh reads a pin file whose path holds white space as ONE file', NEEDS_SSH_85, (t) => {
  for (const [name, argv] of argvs(SPACE_THEN_TILDE)) {
    assert.deepEqual(resolved(t, argv), onlyFile(SPACE_THEN_TILDE), name);
  }
});

test('the control: the same path as a bare word is read as two files, so the test above can show the fault', NEEDS_SSH, (t) => {
  const bare = ['-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${SPACE_THEN_TILDE}`, '--', 'dev@build.example.com'];
  const answer = asked(t, '', bare);
  const user = answer.stdout.split(/\r?\n/).filter((line) => line.startsWith('userknownhostsfile '));
  // POSIX: two names, the second with its `~` expanded. Win32-OpenSSH 9.5: no line at all, `tilde_expand: No such user`.
  assert.notDeepEqual(user, [`userknownhostsfile ${SPACE_THEN_TILDE}`], `the bare word was read as one file: ${answer.stderr}`);
});

/* --- the bridged road, with the real client (E1.6's file) --- */

/** The file of a bridged call that is pinned (the destination block) or not (first contact): what the real writer makes, for the host of `HOST`. */
function bridgedFileText(pinnedFile: string | undefined): string {
  const made = bridgedConfigText({
    hops: [],
    destination: { host: HOST.host as string, ...(pinnedFile === undefined ? {} : { pinnedFile }) },
    noDefaultIdentity: fakePath('keys/no-default-identity'),
    firstContactFile: fakePath('bridges/known_hosts'),
    personKnownHosts: fakePath('home/.ssh/known_hosts'),
  });
  assert.ok(made.ok, 'the writer refused the input');
  return made.text;
}

/** What `ssh -G` prints about the check for a bridged argv: its own `-F` file is the one written by `bridgedConfigText`, under `text`. */
function resolvedBridged(t: TestContext, argv: readonly string[], text: string): string[] {
  const file = ownedFile(t, 'hkw', 'bridged_config');
  fs.writeFileSync(file, text);
  const own = argv.map((word) => (word === CONFIG_FILE ? file : word));
  const answer = ssh(['-G', ...own]);
  assert.equal(answer.status, 0, `ssh -G did not resolve the bridged argv: ${answer.error ?? answer.stderr}`);
  return answer.stdout.split(/\r?\n/).filter((line) => /^(stricthostkeychecking|userknownhostsfile|globalknownhostsfile) /.test(line)).sort();
}

test('E1.6 closes G1\'s P1 on the bridged road: a pinned bridged call resolves to the pin file alone and NO system-wide file', NEEDS_SSH, (t) => {
  const resolvedPinned = resolvedBridged(t, bridgedRun(true, 'key'), bridgedFileText(PIN));
  assert.deepEqual(resolvedPinned, ['globalknownhostsfile none', 'stricthostkeychecking true', `userknownhostsfile ${PIN}`]);
});

test('E1.6: a bridged call with no pin trusts first contact in its own file and the person\'s, and no system-wide file', NEEDS_SSH, (t) => {
  const resolvedFirst = resolvedBridged(t, bridgedRun(false, 'key'), bridgedFileText(undefined));
  assert.ok(resolvedFirst.includes('globalknownhostsfile none'), resolvedFirst.join(' | '));
  assert.ok(resolvedFirst.some((line) => line.startsWith('userknownhostsfile ') && line.includes('bridges/known_hosts') && line.includes('.ssh/known_hosts')), resolvedFirst.join(' | '));
  assert.ok(resolvedFirst.includes('stricthostkeychecking accept-new'), resolvedFirst.join(' | ')); // the argv's word (first contact) is taken before the file's
});

/* --- part 3: the places --- */







