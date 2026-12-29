import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { after, test } from 'node:test';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import * as hostKeyPin from '../hostKeyPin';
import { Parts, click, knownHostsOf, passwordLogin, ran, world } from './personRoadsWorld';

/**
 * G1, E2.S3: what a person is told when a PINNED call ended with `ssh`'s line `Host key verification failed.`. Sentence C names the
 * entry's host as the cause, so it is shown only on evidence: `ssh`'s own line `Offending <type> key in <file>:<n>` that names the
 * pin file of THIS call. The verification line without that evidence gets sentence D, which names no host as the cause.
 *
 * <p><b>Part 1</b> is the one function alone (`hostKeyTold` of `hostKeyPin.ts`), on the texts that a real `ssh` printed. <b>Part
 * 2</b> is the two roads that show its answer, driven as the extension registers them, over the world of `personRoadsWorld.ts`.</p>
 *
 * <p>The texts are those of OpenSSH 10.2p1 with the words of a pinned call and `LogLevel=ERROR`, measured by hand on 2026-11-18
 * against public `sshd`s (the pin file held another key; no login was attempted). The file that a text names is always handed in:
 * a road test reads it back from the argv of the run, it is never guessed. No test of this file starts a process: that a real `ssh`
 * prints the line with the pin file of a call through these roads is shown by leg 2 of the smoke (section 10 of `scripts/ssh-agent-itest.cjs`),
 * which E2.S4 ran on 2026-11-19: 48 ok, locally, on OpenSSH 10.2p1 (CI is its second run). One text is that of `ssh.exe`
 * (OpenSSH_for_Windows 9.5p2, the same day, measured by hand): 13 lines, with every backslash of the path as two. No login was made on Windows.</p>
 *
 * <p><b>E3.S1 (C19): the exit code of the run is asked first.</b> A run that ended with 0 is told nothing about a host key, whatever its
 * text holds: its `ssh` accepted the host's key, logged in and ran the remote command to its end, so the line in its text is the remote
 * side's. S7 to S11 hold that on the function, X9 to X14 on the two roads (each text is answered twice with the same stdout, with 0 and
 * with 255, so the exit code alone decides), and <b>part 3</b> holds the callers: exactly two, each handing the exit code of the run
 * whose text it hands. That a call without the exit code does not compile is the fixture
 * `fixtures/typed/host_key_told_needs_the_exit_code.ts` (`typedFixtures.test.ts`). No real `ssh` ends with 0 here: E3's M5 (h) runs one.</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const SENTENCE_C =
  '"box" did not present its saved host key, so CredsForDevs did not connect. Nothing was sent to that host. Do not replace the saved key because of this message. If this server was rebuilt, get its key fingerprint from the server\'s owner. If it was not, do not connect.';

/** The lines of a real `ssh` as it prints them: it ends its own lines with CR LF, also on Linux. */
const printed = (...lines: string[]): string => lines.map((line) => `${line}\r\n`).join('');

/**
 * A file name as `ssh` prints it: a backslash as two, and each byte outside printable ASCII as a backslash and three octal digits
 * (measured; S0 holds this helper to the two names that were printed). A road test passes the pin file of its run through it, so
 * that its text is the one a real `ssh` would print on every platform: on Windows every path has backslashes.
 */
const asSshPrints = (name: string): string =>
  [...Buffer.from(name, 'utf8')].map((byte) => (byte === 0x5c ? '\\\\' : byte >= 0x20 && byte < 0x7f ? String.fromCharCode(byte) : `\\${byte.toString(8).padStart(3, '0')}`)).join('');

/**
 * What `ssh` prints when the key that `host` presents is not the one in the file it names: 15 lines, exit code 255. `named` is the
 * file AS `ssh` PRINTS IT. The line `Add correct host key in` is cut at 100 characters; the `Offending` line holds the whole name.
 */
const refusedKey = (named: string, host = 'box.example'): string =>
  printed(
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    '@    WARNING: REMOTE HOST IDENTIFICATION HAS CHANGED!     @',
    '@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@@',
    'IT IS POSSIBLE THAT SOMEONE IS DOING SOMETHING NASTY!',
    'Someone could be eavesdropping on you right now (man-in-the-middle attack)!',
    'It is also possible that a host key has just been changed.',
    'The fingerprint for the ED25519 key sent by the remote host is\nSHA256:LffarYzG0qeh+MC4Rg4fmMufJMJIjrjBIuqoQgUO2YE.',
    'Please contact your system administrator.',
    `Add correct host key in ${named.slice(0, 100)} to get rid of this message.`,
    `Offending ED25519 key in ${named}:1`,
    '  remove with:',
    `  ssh-keygen -f '${named}' -R '${host}'`,
    `Host key for ${host} has changed and you have requested strict checking.`,
    'Host key verification failed.',
  );







/* --- part 1, E3.S1 (C19): the exit code of the run is asked first --- */


/* --- part 2: the two roads --- */

const HOST_KEY = { algorithm: 'ssh-ed25519', base64: 'AAAAC3NzaC1lZDI1NTE5AAAAIKNOWNKEY' };
const PIN = hostKeyPin.formatHostKey(HOST_KEY);

const yes = (_message: string, rest: readonly unknown[]): string | undefined => rest.find((one): one is string => typeof one === 'string');

/** A real storage folder of one test: owned, and removed when this file's tests end. */
const storage = (what: string): string => ownedDir(scope, what);

/** A pinned entry with a password login, in a real storage folder: no key file, so every known-hosts file of the folder is a pin file. */
const pinned = (dir: string, parts: Parts = {}): Parts => ({ storageDir: dir, hostKey: PIN, realForget: true, clicks: [passwordLogin(), passwordLogin()], checks: [passwordLogin()], ...parts });

/** The pin file that the argv of a run names, read back from the argv: the file of THIS call. */
function pinFileOf(argv: readonly string[]): string {
  const named = knownHostsOf(argv);
  assert.ok(named !== undefined && named.text !== undefined, 'the run of a pinned entry names no pin file that is on the disk');
  return named.file;
}


for (const folder of ['Application Support', "it's here"]) {
  test(`X1: the install shows sentence C when ssh names the pin file of the probe, in a storage folder named "${folder}"`, async () => {
    const dir = `${storage('x1')}/${folder}`;
    fs.mkdirSync(dir, { recursive: true });
    const w = world(pinned(dir, { answer: yes, run: (_index, argv) => ran('', 255, refusedKey(asSshPrints(pinFileOf(argv)))) }));
    await click(w, 'installRemoteCli');

    assert.deepEqual(w.errors, [SENTENCE_C], 'X1: a refused host key with the evidence of the call was not told with sentence C');
    assert.deepEqual(w.warnings, []);
    assert.equal(w.runs.length, 1, 'X1: the install went on after a refused host key');
  });
}



/* --- part 2, E3.S1 (C19): a run that ended with 0 goes on --- */


/* --- part 3, E3.S1: the callers --- */

