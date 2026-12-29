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


// ---- S3: who reads the container ----------------------------------------------------------------------------------------


// ---- S4: every key the one road yields is held to the RSA bounds (#443) ---------------------------------------------------




// ---- S5: who signs, who makes an RSA key, who builds what the agent serves ----------------------------------------------

/**
 * A private-key operation — the library's sign, a signer object, a raw private-key encryption — on ANY receiver, so a
 * crypto module imported under another name (`nodeCrypto.sign(`) is found too; `Math.sign(` is the one receiver left out.
 */
const PRIVATE_OPERATION = /(?<!\bMath\s*)\.\s*(?:sign|createSign|privateEncrypt)\s*\(|\b(?:createSign|privateEncrypt)\s*\(/g;
/** `sign` taken out of a module by name — an import or a destructuring — would hide from the pattern above. */
const SIGN_IMPORTED_BY_NAME =
  /import\s*\{[^}]*\b(?:sign|createSign|privateEncrypt)\b[^}]*\}\s*from|\{[^}]*\b(?:sign|createSign|privateEncrypt)\b[^}]*\}\s*=[^=>]/g;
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
