import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test, TestContext } from 'node:test';
import * as ts from 'typescript';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import * as hostKeyPin from '../hostKeyPin';
import { Parts, World, click, passwordLogin, ran, settled, world } from './personRoadsWorld';
import { valuesOf } from './pinnedArgv';

/**
 * G1, E1.S3: the three roads of the person hand the pin file of their call to `ssh`, and a host key that `ssh` refused is told to
 * the person. The bridge socket check, *Install creds on host* and *Open Remote Bridge…* are driven as the extension registers
 * them, over the world of `personRoadsWorld.ts`.
 *
 * <p><b>Part 1</b> is the match and the sentence alone (`hostKeyPin.ts`). <b>Part 2</b> is what each of the five runs is SENT: strict
 * checking and ONE file of the call as both known-hosts files, the file on the disk with the line of the entry at the moment of the
 * run. <b>Part 3</b> is sentence C, and the runs that must NOT be told as a refused host key. <b>Part 4</b> is the list of the argv
 * calls.</p>
 *
 * <p>`materializeKnownHosts` and `forgetMaterializedKey` are the real ones, in a real storage folder that this file owns. The runner
 * and the spawner are stand-ins: no `ssh` starts. The texts that the stand-in answers were printed by a real `ssh` (OpenSSH 10.2p1,
 * against a real `sshd` on the loopback, 2026-11-17). That a real `ssh` refuses a host with another key is not shown by any test of
 * this file: the smoke of E1.S4 and E2 show it.</p>
 */

const scope = cleanupScope();
after(() => scope.close());

const HOST_KEY = { algorithm: 'ssh-ed25519', base64: 'AAAAC3NzaC1lZDI1NTE5AAAAIKNOWNKEY' };
const PIN = hostKeyPin.formatHostKey(HOST_KEY);
const PIN_LINE = hostKeyPin.knownHostsLine('box.example', undefined, HOST_KEY);

const PROBE_OK = 'creds=-\narch=x86_64\nos=Linux\nget=/usr/bin/curl\n';
const INSTALLED = 'creds-install: installed /home/dev/.local/bin/creds\n';



const yes = (_message: string, rest: readonly unknown[]): string | undefined => rest.find((one): one is string => typeof one === 'string');

/** A real storage folder of one test: owned, and removed when this file's tests end. */
const storage = (what: string): string => ownedDir(scope, what);

/** Open a bridge and let its socket check run to its end: the check waits 1.5 s on a timer between its two runs. */
async function bridged(t: TestContext, parts: Parts): Promise<World> {
  t.mock.timers.enable({ apis: ['setTimeout'] });
  const w = world(parts);
  await click(w, 'openRemoteBridge');
  await settled();
  t.mock.timers.tick(1500);
  await settled();
  return w;
}

/** A pinned entry with a password login, in a real storage folder: no key file, so every known-hosts file of the folder is a pin file. */
const pinned = (dir: string, parts: Parts = {}): Parts => ({ storageDir: dir, hostKey: PIN, realForget: true, clicks: [passwordLogin(), passwordLogin()], checks: [passwordLogin()], ...parts });

/* --- part 1: the match and the sentence --- */

/* --- part 2: what the five runs are sent --- */

/** The word that a pinned argv gives as its known-hosts file: strict checking, and ONE word in each of the two options, the same word. */
function pinWordOf(argv: readonly string[], what: string): string {
  assert.deepEqual(valuesOf(argv, 'StrictHostKeyChecking'), ['yes'], `${what} does not check the host's key against the saved one`);
  const words = [...valuesOf(argv, 'UserKnownHostsFile'), ...valuesOf(argv, 'GlobalKnownHostsFile')];
  assert.equal(words.length, 2, `${what} does not name one known-hosts file in each of the two options: ${words.join(' | ')}`);
  assert.equal(words[1], words[0], `${what} names two different known-hosts files`);
  return words[0];
}

for (const [label, folder] of [['a plain storage folder', undefined], ['a storage folder whose path holds a space', 'Application Support']] as const) {
  test(`T1: all five runs of a pinned entry, ${label}: strict checking, one pin file as both known-hosts files, and three files for the three calls`, async (t) => {
    const dir = path.join(storage('t1'), folder ?? '.');
    fs.mkdirSync(dir, { recursive: true });
    const answers = ['', '600', PROBE_OK, INSTALLED];
    const w = await bridged(t, pinned(dir, { answer: yes, run: (index) => ran(answers[index]) }));
    await click(w, 'installRemoteCli');

    const argvs = [...w.bridgeArgvs, ...w.runs.map((one) => one.argv)];
    assert.equal(argvs.length, 5, `the five runs did not all start (the bridge, the sweep, the mode check, the probe, the install): ${argvs.length}`);
    const words = argvs.map((argv) => pinWordOf(argv, 'T1: a run of a pinned entry'));
    const files = w.runs.map((one) => one.knownHosts);
    assert.deepEqual(words.slice(1), files.map((one) => (folder === undefined ? one?.file : `"${one?.file}"`)), 'T1: a path with a space is not ONE quoted word, or a path with none is not written as it is');
    assert.deepEqual(files.map((one) => one?.text), [PIN_LINE, PIN_LINE, PIN_LINE, PIN_LINE], 'T1: a run started before its pin file was on the disk with the line of the entry');
    assert.deepEqual([words[1] === words[2], words[3] === words[4], new Set(words).size], [true, true, 3], 'T1: the check and the install do not each keep ONE file, or two calls share a file');
    assert.deepEqual(w.errors, [], `T1: a pinned entry whose host answers was refused: ${w.errors.join(' | ')}`);
  });
}





/* --- part 4: the list of the argv calls --- */

const AGENT_COMMANDS = path.join(__dirname, '..', '..', 'src', 'commands', 'agentCommands.ts');
const BUILDERS = ['buildSshExecArgv', 'buildBridgeArgv', 'buildNoteArgv'];

/** The named function that a node stands in. */
const withinOf = (node: ts.Node): string => ts.findAncestor(node, ts.isFunctionDeclaration)?.name?.text ?? '(no function)';

/** Whether an argument is an object that names `knownHostsFile`. */
const namesPinFile = (argument: ts.Expression): boolean =>
  ts.isObjectLiteralExpression(argument) && argument.properties.some((property) => property.name?.getText() === 'knownHostsFile');

/** Every call in the file, depth first. */
function callsOf(source: ts.SourceFile): ts.CallExpression[] {
  const calls: ts.CallExpression[] = [];
  const visit = (node: ts.Node): void => {
    if (ts.isCallExpression(node)) {
      calls.push(node);
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return calls;
}

/** Each call of an argv builder in `commands/agentCommands.ts`: `<builder> in <function>`, and whether an object among its arguments names `knownHostsFile`. */
function builderCalls(): { site: string; names: boolean }[] {
  // The scoped bridge's open (change 11.1, S1) left the command module for `scopedBridgeOpen.ts`, and the released road, behind the switch of
  // §4.5, for `legacyBridgeOpen.ts`: the three files are the three roads now.
  const files = [AGENT_COMMANDS, ...['legacyBridgeOpen.ts', 'scopedBridgeOpen.ts'].map((name) => path.join(path.dirname(AGENT_COMMANDS), '..', name))];
  return files.flatMap((file) => callsOf(ts.createSourceFile(path.basename(file), fs.readFileSync(file, 'utf8'), ts.ScriptTarget.Latest, true, ts.ScriptKind.TS)))
    .filter((call) => BUILDERS.includes(call.expression.getText()))
    .map((call) => ({ site: `${call.expression.getText()} in ${withinOf(call)}`, names: call.arguments.some(namesPinFile) }))
    .sort((a, b) => a.site.localeCompare(b.site));
}

test('T11: every argv call of the three roads names knownHostsFile, and the scan finds the six calls', () => {
  const calls = builderCalls();

  assert.deepEqual(
    calls.map((call) => call.site),
    ['buildBridgeArgv in startLegacy', 'buildBridgeArgv in startReady', 'buildNoteArgv in startReady', 'buildSshExecArgv in runRemote', 'buildSshExecArgv in sweepDeadSockets', 'buildSshExecArgv in verifyBridgeSocket'],
    'the scan does not find the six argv calls of commands/agentCommands.ts, legacyBridgeOpen.ts and scopedBridgeOpen.ts: one was added, moved or renamed. Give the new call the pin file of its call, then edit this list',
  );
  assert.deepEqual(calls.filter((call) => !call.names).map((call) => call.site), [], 'T11: an argv call of the three roads names no knownHostsFile, so its ssh would not read the pin of the entry');
});
