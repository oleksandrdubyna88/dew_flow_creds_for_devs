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
  'sshKeyParse.ts': { calls: 1, because: 'the PEM branch of the one road (`readPrivateKey`)' },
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
