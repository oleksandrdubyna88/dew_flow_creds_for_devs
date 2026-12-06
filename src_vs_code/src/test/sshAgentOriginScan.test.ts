import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { SIGN_ORIGINS } from '../sshAgentProtocol';

/**
 * One road in for a request's origin (#271): the server reads it off the connection and hands it to the gate, the gate
 * turns it into a claim in ONE call, and nothing on the way writes an origin of its own. A second caller of
 * `longWindowClaim`, or a literal `'unmarked'` at a call site, is a road on which a forwarded request is covered by a
 * long window again — and every behaviour test would stay green, because none of them walks that road.
 *
 * <p>A scan over every `.ts` file under `src` except `src/test`; comment lines are blanked. Each check is an equality
 * with the one known instance, so a scan that matches nothing fails too.</p>
 */

const SRC = path.join(__dirname, '..', '..', 'src');

const isComment = (line: string): boolean => /^(\/\/|\*|\/\*)/.test(line.trim());

/** Every production source, its comment lines blanked. */
function sources(dir = SRC): { file: string; code: string }[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'test' ? [] : sources(full);
    }
    if (!entry.name.endsWith('.ts')) {
      return [];
    }
    const code = fs.readFileSync(full, 'utf8').split('\n').map((line) => (isComment(line) ? '' : line)).join('\n');
    return [{ file: path.relative(SRC, full).split(path.sep).join('/'), code }];
  });
}

/** Every call of `name(` in the production sources, from the name to its balanced closing parenthesis. */
function calls(name: string): { file: string; text: string }[] {
  const found: { file: string; text: string }[] = [];
  for (const { file, code } of sources()) {
    for (let at = code.indexOf(`${name}(`); at !== -1; at = code.indexOf(`${name}(`, at + 1)) {
      if (!/function\s+$/.test(code.slice(Math.max(0, at - 12), at))) {
        found.push({ file, text: balanced(code, at + name.length) });
      }
    }
  }
  return found;
}

/** What each parenthesis does to the depth; every other character does nothing. */
const DEPTH_STEP: ReadonlyMap<string, number> = new Map([
  ['(', 1],
  [')', -1],
]);

/** The text from the opening parenthesis at `open` to the one that closes it. */
function balanced(code: string, open: number): string {
  let depth = 0;
  for (let at = open; at < code.length; at += 1) {
    depth += DEPTH_STEP.get(code[at]) ?? 0;
    if (depth === 0) {
      return code.slice(open, at + 1);
    }
  }
  return code.slice(open);
}

const ORIGIN_LITERAL = new RegExp(SIGN_ORIGINS.map((origin) => `['"\`]${origin}['"\`]`).join('|'));

test('the scan reads the sources: it finds the server, the manager and the consent rules', () => {
  const files = sources().map((source) => source.file);

  for (const known of ['sshAgentServer.ts', 'sshAgentManager.ts', 'agentConsent.ts']) {
    assert.ok(files.includes(known), `${known} was not read — every check below would pass on nothing`);
  }
  assert.match(ORIGIN_LITERAL.source, /unmarked/, 'the literals looked for come from the list of origins');
  assert.equal(ORIGIN_LITERAL.test("confirm(key, purpose, data, signal, flags, 'unmarked')"), true, 'the guard matches the seam\'s own literal');
});

test('the claim a long window rests on is made in exactly one place, from the origin the request arrived with', () => {
  const made = calls('longWindowClaim');

  assert.deepEqual(made.map((call) => call.file), ['sshAgentManager.ts'], 'one caller: the manager, when the request arrives');
  assert.equal(made[0].text, '(purpose, sha1, origin)');
});

test('the server asks its gate in exactly one place, with the connection\'s origin and never a written-out one', () => {
  const asked = calls('this.options.confirm');

  assert.deepEqual(asked.map((call) => call.file), ['sshAgentServer.ts']);
  assert.match(asked[0].text, /, origin\)$/, asked[0].text);
  assert.equal(ORIGIN_LITERAL.test(asked[0].text), false, `a literal origin at the call site:\n${asked[0].text}`);
});

test('the manager hands on the origin it was given: no origin is written out between the socket and the claim', () => {
  const manager = sources().find((source) => source.file === 'sshAgentManager.ts');

  assert.ok(manager, 'sshAgentManager.ts was read');
  assert.equal(ORIGIN_LITERAL.test(manager.code), false, 'sshAgentManager.ts names an origin itself');
  assert.match(manager.code, /this\.confirm\(key, purpose, data, signal, flags, origin\)/, 'the wiring passes the server\'s origin through');
});
