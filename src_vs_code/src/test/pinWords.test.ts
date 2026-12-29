import assert from 'node:assert/strict';
import { test } from 'node:test';
import * as hostKeyPin from '../hostKeyPin';
import { buildBridgeArgv } from '../sshBridge';
import { SshExecAuth, buildSshExecArgv } from '../sshExecCommand';
import type { EntityMetadata } from '../types';
import { fakePath } from './fakePaths';
import { hostKeyWordsOf, sourceWordsOf, testPin, valuesOf } from './pinnedArgv';

/**
 * G1, E2.S2: the complete words of one pinned call, and the rule of the path that stands before them (the plan's §3.10, §3.11, §3.12
 * part 1; its tests 17, 18, 20, 21 and 23). The three file options of E1 are `hostKeyWords.test.ts`.
 *
 * <p>Part 1 says what is SENT. Part 2 asks the PATH's `ssh -G` what a client resolves from it: `-G` connects to nothing, and that a
 * host with another key is then refused is not shown by any test here (the plan's E3). Part 3 is the rule of the path. Part 4 is the
 * scan that stays.</p>
 *
 * <p>The new exports are read through the module object, and a pin goes through `testPin`, so this file compiles before they exist:
 * a missing export is a failed assertion.</p>
 *
 * <p><b>Two parsers (test 34; E3.S9).</b> The real client reads a bare value of a config line with the parser of its version: a client before 8.7 keeps a pair of apostrophes and splits a bare value at an
 * equals sign; a client from 8.7 on takes the apostrophes out and reads the value whole. The `-G` tests (G1 to G6) take their expectation from the ONE parser that the local client's own `-V` names
 * (`PARSER`, boundary `TOKENISER_SINCE` of `pinnedArgv.ts`): a version that cannot be read is a failed test, never a choice by outcome (decision 19). `scripts/itestOffRig.cjs unit-older` runs this file
 * with the older client first on the PATH; CI runs it on the newer one.</p>
 */

const PIN = fakePath('keys/4242/known_hosts-e1-0b6f3c1e');
const KEY = fakePath('k.key');
const HOST: EntityMetadata = { id: 'e1', name: 'build box', host: 'build.example.com', user: 'dev', isSshEnabled: true };
const JUMP = ['hop', 'jump.example.com'].join('@');
const BUSY: EntityMetadata = { ...HOST, port: 2222, agentForward: true, portForwards: [{ kind: 'local', bindPort: 8080, host: 'localhost', hostPort: 80 }] };

type Client = 'knows' | 'older';
type Argv = string[];

const exec = (pin: string | undefined, client: Client, auth: SshExecAuth, entity: EntityMetadata, options: Record<string, unknown>): Argv =>
  buildSshExecArgv(entity, KEY, 'id', auth, { ...options, knownHostsFile: testPin(pin, client) }) ?? [];

const run = (pin: string | undefined, client: Client): Argv => exec(pin, client, 'key', HOST, {});

const tunnel = (pin: string | undefined, client: Client, auth: SshExecAuth = 'key', extra: readonly string[] = []): Argv =>
  buildBridgeArgv(HOST, { port: 51234, remote: { path: '/tmp/creds-dev-abc.sock' }, auth, extra, keyPath: KEY, knownHostsFile: testPin(pin, client) }, () => true) ?? [];

/** Every kind of argv that carries the words of a pinned call off a bridge. */
const everyKind = (pin: string | undefined, client: Client): readonly (readonly [string, Argv])[] => [
  ['the tunnel of a bridge, a key', tunnel(pin, client)],
  ['the tunnel of a bridge, a password', tunnel(pin, client, 'askpass')],
  ['a run off a bridge, a key', run(pin, client)],
  ['a run off a bridge, a password', exec(pin, client, 'askpass', HOST, {})],
  ['a run off a bridge: a jump host, no pty, the agent taken away, a forward, a port', exec(pin, client, 'key', BUSY, { jump: JUMP, noTty: true, ownAgent: false })],
];

const FILES = (word: string): string[] => ['-o', 'StrictHostKeyChecking=yes', '-o', `UserKnownHostsFile=${word}`, '-o', `GlobalKnownHostsFile=${word}`];
const KNOWS_WORDS = (word: string): string[] => [...FILES(word), '-o', 'VerifyHostKeyDNS=no', '-o', 'KnownHostsCommand=none', '-o', 'LogLevel=ERROR'];
const OLDER_WORDS = (word: string): string[] => [...FILES(word), '-o', 'VerifyHostKeyDNS=no', '-o', 'LogLevel=ERROR'];

/** An export of `hostKeyPin.ts`, read through the module object: its absence is a failed assertion, not a compile error. */
function exported<T>(name: string): T {
  const found = (hostKeyPin as Record<string, unknown>)[name];
  assert.notEqual(found, undefined, `hostKeyPin.ts exports no ${name}`);
  return found as T;
}

/* --- part 1: what is sent (test 17) --- */

test('W1: for a client that knows the option, a pinned argv says the six pairs side by side, in this order, and no other word names one of the six options', () => {
  for (const [name, argv] of everyKind(PIN, 'knows')) {
    const at = argv.indexOf('StrictHostKeyChecking=yes') - 1;
    assert.deepEqual(argv.slice(at, at + 12), KNOWS_WORDS(PIN), `${name}: the six pairs do not stand side by side`);
    assert.deepEqual([...hostKeyWordsOf(argv), ...sourceWordsOf(argv)], KNOWS_WORDS(PIN), name);
  }
});

test('W2: for a client below 8.5 the same without the KnownHostsCommand pair: no word of the argv names that option', () => {
  for (const [name, argv] of everyKind(PIN, 'older')) {
    const at = argv.indexOf('StrictHostKeyChecking=yes') - 1;
    assert.deepEqual(argv.slice(at, at + 10), OLDER_WORDS(PIN), `${name}: the five pairs do not stand side by side`);
    assert.deepEqual(valuesOf(argv, 'KnownHostsCommand'), [], `${name}: an older client ends at this word`);
    assert.deepEqual(valuesOf(argv, 'VerifyHostKeyDNS'), ['no'], name);
    assert.deepEqual(valuesOf(argv, 'LogLevel'), ['ERROR'], name);
  }
});


/* --- part 2: what the real client resolves (tests 18 and 21) --- */







/* --- part 3: the rule of the path (tests 20 and 21) --- */

type Kind = string;
/** One row of the rule: a path, and what the rule answers for it: the word, or the refused kind. */
type Row = readonly [what: string, file: string, answer: { word: string } | { kind: Kind }];

const bare = (file: string): { word: string } => ({ word: file });
const quoted = (file: string): { word: string } => ({ word: `"${file}"` });
const refused = (kind: Kind): { kind: Kind } => ({ kind });

const ROWS: readonly Row[] = [
  ['a plain POSIX path', '/home/me/.config/Code/keys/42/known_hosts-e1-0b6f', bare('/home/me/.config/Code/keys/42/known_hosts-e1-0b6f')],
  ['a plain Windows path: single backslashes, a drive letter', 'C:\\Users\\me\\AppData\\keys\\42\\known_hosts-e1', bare('C:\\Users\\me\\AppData\\keys\\42\\known_hosts-e1')],
  ['characters that ssh keeps in a bare word', '/tmp/a#b,c;d&e(f)[g]{h}~i$j/kh', bare('/tmp/a#b,c;d&e(f)[g]{h}~i$j/kh')],
  // A space is followed by a `~` in the rows that hold only a space: `ssh -G` joins the files with spaces, so a word that was split in two
  // shows (`ssh` expands a `~` only at the start of a file name), as in hostKeyWords.test.ts (SPACE_THEN_TILDE).
  ['a space (macOS: Application Support)', '/Users/me/Library/Application ~/Support/Code/keys/42/kh', quoted('/Users/me/Library/Application ~/Support/Code/keys/42/kh')],
  ['a space on Windows', 'C:\\Users\\me\\App ~/Data\\keys\\42\\kh', quoted('C:\\Users\\me\\App ~/Data\\keys\\42\\kh')],
  ['a pair of apostrophes (row a: bare, ssh reads ANOTHER path)', "/tmp/creds-a'b'/kh", quoted("/tmp/creds-a'b'/kh")],
  ['one apostrophe (row c: bare, invalid quotes)', "/tmp/creds-a'b/kh", quoted("/tmp/creds-a'b/kh")],
  ['a space and an apostrophe together (row k)', "/tmp/it's here/kh", quoted("/tmp/it's here/kh")],
  // OpenSSH 8.4 reads a known-hosts value with `strdelim`, which splits an unquoted value at `=`: two file names, not one. 10.2 reads it whole either way.
  ['an equals sign (OpenSSH 8.4 splits a bare value at it)', '/tmp/data=prod/keys/known_hosts-e1', quoted('/tmp/data=prod/keys/known_hosts-e1')],
  ['a space and then a hash', '/tmp/q #r/kh', quoted('/tmp/q #r/kh')],
  ['a no-break space', '/tmp/nb\u00a0sp/kh', quoted('/tmp/nb\u00a0sp/kh')],
  ['a double quote (row e)', '/tmp/a"b/kh', refused('quote')],
  ['two double quotes around a space', '/tmp/a"b c"d/kh', refused('quote')],
  ['two backslashes in a row: a network path (row f)', '\\\\srv\\share\\keys\\kh', refused('doubleBackslash')],
  ['two backslashes inside a path', 'C:\\keys\\\\42\\kh', refused('doubleBackslash')],
  ['a backslash before an apostrophe', "/tmp/a\\'b/kh", refused('backslashApostrophe')],
  ['a backslash at the end', 'C:\\keys\\', refused('lastBackslash')],
  ['a percent sign: %h (row g)', '/tmp/creds-%h-x/kh', refused('percent')],
  ['a percent sign: %% (row h)', '/tmp/creds-%%h-x/kh', refused('percent')],
  ['a percent sign: %Z (row j)', '/tmp/creds-%Z-x/kh', refused('percent')],
  ['the characters ${ (row i)', '/tmp/creds-${HOME}-x/kh', refused('variable')],
  ['a tilde at the start', '~/keys/kh', refused('tilde')],
  ['a tab', '/tmp/a\tb/kh', refused('control')],
  ['a line feed', '/tmp/a\nb/kh', refused('control')],
  ['a carriage return', '/tmp/a\rb/kh', refused('control')],
  ['DEL', '/tmp/a\u007fb/kh', refused('control')],
  ['a NUL', '/tmp/a\u0000b/kh', refused('control')],
  ['a control character wins over a double quote: the first kind in the order of the rule', '/tmp/a\t"b/kh', refused('control')],
];

type Check = { ok: true; pin: { file: string; word: string; knowsKnownHostsCommand: boolean } } | { ok: false; kind: Kind };
const READ = { knows: { kind: 'knows', token: 'OpenSSH_10.2' }, older: { kind: 'older', token: 'OpenSSH_8.4' } } as const;

test('P1: the rule of the path, row by row: as it is, in double quotes, or refused with its kind; the refusing half answers the same kind', () => {
  const checkedPin = exported<(file: string, client: unknown) => Check>('checkedPin');
  const pinPathRefusal = exported<(file: string) => Kind | undefined>('pinPathRefusal');
  for (const [what, file, answer] of ROWS) {
    const checked = checkedPin(file, READ.knows);
    if ('word' in answer) {
      assert.deepEqual(checked, { ok: true, pin: { file, word: answer.word, knowsKnownHostsCommand: true } }, what);
      assert.equal(pinPathRefusal(file), undefined, what);
    } else {
      assert.deepEqual(checked, { ok: false, kind: answer.kind }, what);
      assert.equal(pinPathRefusal(file), answer.kind, what);
    }
  }
});


/* --- part 4: the scan that stays (test 23) --- */

