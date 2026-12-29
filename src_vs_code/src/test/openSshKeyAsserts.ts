import assert from 'node:assert/strict';
import { KeyParseResult, ParsedSshKey, parseSshPrivateKey } from '../sshKeyParse';
import { bodyOf } from './openSshKeyRig';

/**
 * What the tests of the agent's OpenSSH-format reader ask of every answer (#440): it is a value, never a throw; a
 * refusal is a sentence of a known family; and nothing of the file is in what the person is told. Every row goes
 * through `parseSshPrivateKey`, the one road every caller takes.
 */

export const DAMAGED = /damaged or incomplete/;
export const ARMOUR = /not one whole OpenSSH private key/;
export const PASSPHRASE = /protected by its own passphrase/;
export const COUNT = /holds \d+ keys/;
export const MISMATCH = /does not belong to the private key/;
export const UNSUPPORTED = /not supported by this agent/;
export const LARGE = /larger than any SSH key/;
export const RSA_SIZE = /the RSA key is \d+ bits long/;
export const NUMBER_TOO_LONG = /a number too large for any key this agent serves/;
/** The RSA bounds of `sshRsaBounds.ts` (#443), the same sentences in every format. */
export const RSA_EXPONENT = /^the public exponent of the RSA key is not one this agent serves/;
export const RSA_PRIMES = /^the two primes of the RSA key are not each about half of its length/;
export const RSA_NUMBERS = /^the numbers of the RSA key do not belong together/;

export function parsed(text: string): KeyParseResult {
  let result: KeyParseResult | undefined;
  assert.doesNotThrow(() => {
    result = parseSshPrivateKey(text, 'entry name');
  }, 'the reader answers with a value; it never throws');
  return result as KeyParseResult;
}

export function accepted(text: string, why: string): ParsedSshKey {
  const result = parsed(text);
  assert.equal(result.ok, true, `${why}: ${result.ok ? '' : result.reason}`);
  return (result as { ok: true; key: ParsedSshKey }).key;
}

const runs = (whole: string, length: number): string[] =>
  Array.from({ length: Math.max(0, whole.length - length + 1) }, (_unused, at) => whole.slice(at, at + length));

/** A run of the file's bytes as base64 (16 characters, as the file spells them), as hex (8 bytes) or as text (8 bytes). */
export const LEAK_RUNS = { base64: 16, hex: 16, text: 8 } as const;

/**
 * Whether `reason` holds a piece of the file: a run of its base64 body, of its bytes written as hex (either case), or
 * of its bytes as they stand (latin1) — the type name, the comment and every number are among them.
 */
export function leaks(reason: string, text: string): boolean {
  const body = bodyOf(text);
  const raw = Buffer.from(body, 'base64');
  const lower = reason.toLowerCase();
  return (
    runs(body, LEAK_RUNS.base64).some((run) => reason.includes(run)) ||
    runs(raw.toString('hex'), LEAK_RUNS.hex).some((run) => lower.includes(run)) ||
    runs(raw.toString('latin1'), LEAK_RUNS.text).some((run) => reason.includes(run))
  );
}

export function refused(text: string, family: RegExp, why: string): string {
  const result = parsed(text);
  assert.equal(result.ok, false, `${why}: it was read`);
  const reason = result.ok ? '' : result.reason;
  assert.match(reason, family, why);
  assert.equal(leaks(reason, text), false, `${why}: the reason holds bytes of the file`);
  return reason;
}
