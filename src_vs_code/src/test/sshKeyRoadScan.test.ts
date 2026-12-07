import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * One road from stored SSH key text to a key that signs (#440, plan `PLAN_agent_reads_openssh_keys.md` §6.1).
 * `readPrivateKey` in `sshKeyParse.ts` is that road, and `sshKeyOpenSsh.ts` is its reader of the OpenSSH format. This
 * scan pins who else builds a private key, who imports the reader and who reads the container, so a second parser
 * shows up as a red line with its `file:line` and not as a review comment.
 *
 * <p>#443 adds S4 and S5: every key that road yields is held to the RSA bounds of `sshRsaBounds.ts`, and the sites
 * that sign, generate an RSA key or build a served key are pinned, so a key that skips the bounds is a red line too.</p>
 *
 * <p>Machinery of `launchRoadScan.test.ts`: the whole text of every shipped source file, never line by line, each match
 * counted against a list keyed by file, a list entry nobody matches fails, and a self-check finds a planted case.</p>
 */

const SRC = path.join(__dirname, '..', '..', 'src');

const CREATE_PRIVATE_KEY = /\bcreatePrivateKey\s*\(/g;
const READER_IMPORT = /from\s+['"]\.\/sshKeyOpenSsh['"]/g;
const CONTAINER_LITERAL = /['"`]openssh-key-v1/g;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'test' ? [] : sourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

/** `file:line` of every match of `pattern` in `text`. */
function sitesIn(file: string, text: string, pattern: RegExp): string[] {
  return [...text.matchAll(new RegExp(pattern.source, pattern.flags))].map(
    (match) => `${file}:${text.slice(0, match.index).split('\n').length}`,
  );
}

function sites(pattern: RegExp): string[] {
  return sourceFiles(SRC).flatMap((full) =>
    sitesIn(path.relative(SRC, full).split(path.sep).join('/'), fs.readFileSync(full, 'utf8'), pattern),
  );
}

/** How many matches each file holds: `{ 'a.ts': 2 }`. */
function perFile(found: readonly string[]): Record<string, number> {
  const counts: Record<string, number> = {};
  for (const site of found) {
    const file = site.slice(0, site.lastIndexOf(':'));
    counts[file] = (counts[file] ?? 0) + 1;
  }
  return counts;
}

// ---- S1: who builds a private key ---------------------------------------------------------------------------------------

/** Each allowed file, how many calls it holds, and why it is not a second road for SSH key text. */
const PRIVATE_KEY_BUILDERS: Record<string, { calls: number; because: string }> = {
  'sshKeyParse.ts': { calls: 1, because: 'the PEM branch of the one road (`keyOfText`, reached only through `readPrivateKey`: S4)' },
  'sshKeyOpenSsh.ts': { calls: 1, because: 'the reader of the one road: one import, of DER it built out of checked numbers' },
  'shareSignature.ts': { calls: 1, because: "the extension's own share-signing key, from DER; not an SSH key" },
  'orgEscrowCrypto.ts': { calls: 1, because: "the organisation's escrow key, from DER; not an SSH key" },
};

test('S1 a private key is built only on the one road and in the two files that hold keys of the extension itself', () => {
  const found = sites(CREATE_PRIVATE_KEY);
  const expected = Object.fromEntries(Object.entries(PRIVATE_KEY_BUILDERS).map(([file, row]) => [file, row.calls]));
  assert.deepEqual(perFile(found), expected, `a file builds a private key off the one road, or a listed call is gone. Found: ${found.join(', ')}`);
});

// ---- S2: who imports the reader -----------------------------------------------------------------------------------------

test('S2 the reader of the OpenSSH format is imported by sshKeyParse.ts only', () => {
  const found = sites(READER_IMPORT);
  assert.deepEqual(Object.keys(perFile(found)), ['sshKeyParse.ts'], `the reader has one caller, readPrivateKey; a second importer is a second road. Found: ${found.join(', ')}`);
});

// ---- S3: who reads the container ----------------------------------------------------------------------------------------

/** `hygiene.ts` reads the cipher name of files in `~/.ssh` for the health report: a report, never a key (plan Q5). */
const CONTAINER_READERS = ['hygiene.ts', 'sshKeyOpenSsh.ts'];

test('S3 the openssh-key-v1 container is read by the reader and by the health report, and by nothing else', () => {
  const found = sites(CONTAINER_LITERAL);
  assert.deepEqual(Object.keys(perFile(found)).sort(), CONTAINER_READERS, `a third reader of the container appeared, or one is gone. Found: ${found.join(', ')}`);
});

// ---- S4: every key the one road yields is held to the RSA bounds (#443) ---------------------------------------------------

const RAW_READER = /\bkeyOfText\s*\(/g;
const BOUNDS_CHECK = /\brsaKeyRefusal\s*\(/g;
const NUMBERS_CHECK = /\brsaNumbersRefusal\s*\(/g;

/** The text of `function <name>(` up to the first line that is a lone closing brace: one top-level function's own body. */
function bodyOf(text: string, name: string): string {
  const start = text.indexOf(`function ${name}(`);
  const end = text.indexOf('\n}\n', start);
  return start < 0 || end < 0 ? '' : text.slice(start, end);
}

const sourceOf = (file: string): string => fs.readFileSync(path.join(SRC, file), 'utf8');

test('S4 the raw readers are reached only through readPrivateKey, and readPrivateKey holds every key it returns to the RSA bounds', () => {
  const raw = sites(RAW_READER);
  assert.deepEqual(perFile(raw), { 'sshKeyParse.ts': 2 }, `keyOfText is defined once and called once; a second caller skips the bounds. Found: ${raw.join(', ')}`);
  const road = bodyOf(sourceOf('sshKeyParse.ts'), 'readPrivateKey');
  assert.match(road, RAW_READER, 'readPrivateKey reads through keyOfText');
  assert.match(road, BOUNDS_CHECK, 'and holds what it read to rsaKeyRefusal');
  const checks = sites(BOUNDS_CHECK);
  assert.deepEqual(perFile(checks), { 'sshKeyParse.ts': 1, 'sshRsaBounds.ts': 1 }, `the check is defined once and called on the one road. Found: ${checks.join(', ')}`);
  // The OpenSSH reader checks the numbers before it builds a key, with the same function — never with a copy of it.
  const numbers = sites(NUMBERS_CHECK);
  assert.deepEqual(perFile(numbers), { 'sshKeyOpenSsh.ts': 1, 'sshRsaBounds.ts': 2 }, `the numbers check: defined, called by rsaKeyRefusal and by the reader. Found: ${numbers.join(', ')}`);
});

// ---- S5: who signs, who makes an RSA key, who builds what the agent serves ----------------------------------------------

/**
 * A private-key operation — the library's sign, a signer object, a raw private-key encryption — on ANY receiver, so a
 * crypto module imported under another name (`nodeCrypto.sign(`) is found too; `Math.sign(` is the one receiver left out.
 */
const PRIVATE_OPERATION = /(?<!\bMath\s*)\.\s*(?:sign|createSign|privateEncrypt)\s*\(|\b(?:createSign|privateEncrypt)\s*\(/g;
/** `sign` taken out of a module by name — an import or a destructuring — would hide from the pattern above. */
const SIGN_IMPORTED_BY_NAME =
  /import\s*\{[^}]*\b(?:sign|createSign|privateEncrypt)\b[^}]*\}\s*from|\{[^}]*\b(?:sign|createSign|privateEncrypt)\b[^}]*\}\s*=[^=>]/g;
const RSA_GENERATED = /\bgenerateKeyPair(?:Sync)?\s*\(\s*['"]rsa/g;
/** `publicKeyOnly` is a required field of `ParsedSshKey`, so every literal that builds one names it. */
const SERVED_KEY_LITERAL = /\bpublicKeyOnly\s*:/g;

const SIGNERS: Record<string, { calls: number; because: string }> = {
  'sshAgentSign.ts': { calls: 3, because: 'the agent signs with a ParsedSshKey only, and only parseSshPrivateKey makes one (S5 below)' },
  'sshKeyOpenSsh.ts': { calls: 1, because: "the reader's self-test, after the bounds, on a key it built" },
  'shareSignature.ts': { calls: 1, because: "the extension's own Ed25519 share-signing key; not an SSH key" },
  'sshAgentServer.ts': { calls: 1, because: "the served key's own sign, which signingFor in sshAgentKeys.ts makes from a ParsedSshKey" },
};

test('S5 a private key signs in the listed files only, and the agent signs only with a key parseSshPrivateKey made', () => {
  const found = sites(PRIVATE_OPERATION);
  const expected = Object.fromEntries(Object.entries(SIGNERS).map(([file, row]) => [file, row.calls]));
  assert.deepEqual(perFile(found), expected, `a private-key operation off the listed sites. Found: ${found.join(', ')}`);
  assert.deepEqual(sites(SIGN_IMPORTED_BY_NAME), [], 'sign, createSign or privateEncrypt imported or destructured by name hides from the scan');
  // The interface's own field and the one literal in publishedKey, which only parseSshPrivateKey reaches.
  assert.deepEqual(perFile(sites(SERVED_KEY_LITERAL)), { 'sshKeyParse.ts': 2 }, 'a ParsedSshKey built outside sshKeyParse.ts skips the bounds');
});

test('S5 an RSA key is generated in one place, and its PEM text goes through the one road like any stored key', () => {
  const found = sites(RSA_GENERATED);
  assert.deepEqual(perFile(found), { 'secretGenerator.ts': 1 }, `a new RSA generator: does its key reach the agent without parseSshPrivateKey? Found: ${found.join(', ')}`);
  assert.match(sourceOf('formGenerate.ts'), /parseSshPrivateKey\s*\(\s*pair\.privateKey/, 'Generate reads the new key back through the one road');
});

// ---- the scan finds what it looks for -----------------------------------------------------------------------------------

test('S4 and S5 find a planted case of each shape, across a line break too', () => {
  const planted = [
    'const read = keyOfText(',
    '  text);',
    'const why = rsaKeyRefusal(key);',
    'const sig = crypto',
    '  .sign(digest, data, key);',
    "import { sign } from 'node:crypto';",
    'const back = nodeCrypto.sign(null, data, key); const turn = Math.sign(-1);',
    'const { createSign } = nodeCrypto;',
    'const fine = rsaNumbersRefusal(numbers);',
    "crypto.generateKeyPairSync(\n  'rsa', {});",
    '  publicKeyOnly: line,',
  ].join('\n');
  assert.deepEqual(sitesIn('planted.ts', planted, RAW_READER), ['planted.ts:1']);
  assert.deepEqual(sitesIn('planted.ts', planted, BOUNDS_CHECK), ['planted.ts:3']);
  assert.deepEqual(sitesIn('planted.ts', planted, PRIVATE_OPERATION), ['planted.ts:5', 'planted.ts:7'], 'any receiver, also across a line break (found where the dot is); Math.sign is not one');
  assert.deepEqual(sitesIn('planted.ts', planted, SIGN_IMPORTED_BY_NAME), ['planted.ts:6', 'planted.ts:8']);
  assert.deepEqual(sitesIn('planted.ts', planted, NUMBERS_CHECK), ['planted.ts:9']);
  assert.deepEqual(sitesIn('planted.ts', planted, RSA_GENERATED), ['planted.ts:10']);
  assert.deepEqual(sitesIn('planted.ts', planted, SERVED_KEY_LITERAL), ['planted.ts:12']);
  assert.equal(bodyOf('function readPrivateKey(t) {\n  return 1;\n}\n', 'readPrivateKey'), 'function readPrivateKey(t) {\n  return 1;');
});

// ---- the scan finds what it looks for -----------------------------------------------------------------------------------

test('the scan finds a planted case of each shape, across a line break too', () => {
  const planted = [
    'const key = crypto.createPrivateKey(',
    '  text,',
    ');',
    "import { readOpenSshPrivateKey } from './sshKeyOpenSsh';",
    "const magic = 'openssh-key-v1\\0';",
  ].join('\n');
  assert.deepEqual(sitesIn('planted.ts', planted, CREATE_PRIVATE_KEY), ['planted.ts:1']);
  assert.deepEqual(sitesIn('planted.ts', planted, READER_IMPORT), ['planted.ts:4']);
  assert.deepEqual(sitesIn('planted.ts', planted, CONTAINER_LITERAL), ['planted.ts:5']);
  assert.deepEqual(sitesIn('planted.ts', 'const createPrivateKey\n  (text);', CREATE_PRIVATE_KEY), ['planted.ts:1'], 'a call wrapped before its bracket is still a call');
});

test('the scan reads the files it is about: each listed file exists and holds its shape today', () => {
  const builders = perFile(sites(CREATE_PRIVATE_KEY));
  for (const file of Object.keys(PRIVATE_KEY_BUILDERS)) {
    assert.ok(fs.existsSync(path.join(SRC, file)), `${file} is listed and does not exist`);
    assert.ok((builders[file] ?? 0) > 0, `${file} is listed and builds no private key: remove the row`);
  }
});
