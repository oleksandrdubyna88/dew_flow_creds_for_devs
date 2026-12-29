import assert from 'node:assert/strict';
import { test } from 'node:test';
import {
  generateRecoveryCode,
  isRecoveryCodeError,
  parseRecoveryCode,
} from '../recoveryCode';

/**
 * The printed recovery code's own guarantees, before any wrap crypto touches it:
 * the shape a person reads from paper, the tolerance for how humans type, and the
 * checksum that turns "wrong" into "look at character 12 again".
 */

test('a generated code has the printed shape and exactly 150 bits', () => {
  const code = generateRecoveryCode();
  assert.match(
    code.formatted,
    /^RC1(-[0-9A-HJKMNP-TV-Z]{5}){6}-[0-9A-HJKMNP-TV-Z]{4}$/,
    'RC1 + six groups of five + four checksum symbols, Crockford alphabet only',
  );
  assert.equal(code.entropyBits, 150, 'reported exactly, never rounded up to flatter');
  assert.equal(code.secret.length, 30, 'the HKDF input is the bare core, no dashes');
});

test('generate → parse round-trips to the same secret', () => {
  const code = generateRecoveryCode();
  const parsed = parseRecoveryCode(code.formatted);
  assert.ok(!isRecoveryCodeError(parsed));
  assert.deepEqual(parsed.secret, code.secret);
});

test('two generations differ — the code is drawn, not derived', () => {
  assert.notEqual(generateRecoveryCode().formatted, generateRecoveryCode().formatted);
});

test('case, spaces and dashes do not matter — paper is read back loosely', () => {
  const code = generateRecoveryCode();
  const sloppy = code.formatted.toLowerCase().replace(/-/g, ' ');
  const parsed = parseRecoveryCode(`  ${sloppy}  `);
  assert.ok(!isRecoveryCodeError(parsed));
  assert.deepEqual(parsed.secret, code.secret);
});

/**
 * The shared vectors — the same file the C# suite reads.
 *
 * <p>`RC1` lives here and `BK1` lives in the server, and they are one construction: the same alphabet,
 * the same grouping, the same checksum shape with its own domain string. Two implementations of one
 * construction drift, and the drift would be a code that will not type a year from now — so
 * `contract/printable-key-v1.json` holds the cases and BOTH suites assert them. A vector this file
 * copied into itself would defeat the point: it would go green while the other side went red.</p>
 */
test('every RC1 vector in the shared contract parses to its own core', () => {
  const vectors = sharedVectors().filter((vector) => vector.prefix === 'RC1');
  assert.ok(vectors.length > 0, 'the contract file carries RC1 vectors');
  for (const vector of vectors) {
    const parsed = parseRecoveryCode(vector.formatted);
    assert.ok(typeof parsed === 'object' && 'secret' in parsed, `${vector.formatted} parses`);
    assert.equal((parsed as { secret: Buffer }).secret.toString('utf8'), vector.core);
  }
});

interface SharedVector {
  prefix: string;
  core: string;
  checksum: string;
  formatted: string;
  derivedKeyHex?: string;
}

function sharedContract(): {
  alphabet: string;
  confusables: Record<string, string>;
  forms: Record<string, { checksumInfo: string }>;
  vectors: SharedVector[];
} {
  const path = require('node:path').join(__dirname, '..', '..', '..', 'contract', 'printable-key-v1.json');
  return JSON.parse(require('node:fs').readFileSync(path, 'utf8'));
}

function sharedVectors(): SharedVector[] {
  return sharedContract().vectors;
}
