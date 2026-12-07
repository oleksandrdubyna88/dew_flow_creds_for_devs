import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';

/**
 * One road from a Windows path to the path WSL sees: the distribution's own `wslpath` (O4, F5 — E2.7 of
 * `PLAN_creds_cli_reachable_from_every_caller_E2.md`). A drive mounted elsewhere (`/etc/wsl.conf`'s `root`) makes a
 * composed `/mnt/<drive>/…` a path that exists nowhere, and the failure then reads as "creds.exe could not be started".
 *
 * <p>The scan reads every shipped source file whole and fails on a template literal that composes a value with `/mnt`.
 * A help text that NAMES `/mnt/c` as an example is a plain string and is not matched. The companion proves the pattern
 * still finds a planted composition (`common/testing.md`, "A structural test that matches nothing").</p>
 */

const SRC = path.join(__dirname, '..', '..', 'src');

/**
 * A path being composed: a template literal that holds `/mnt` and a substitution ANYWHERE in it — before, after, or
 * with `/mnt` inside the substitution itself (PR #465 review) — or a quoted `/mnt` joined with `+`.
 */
const COMPOSED_MNT = /`(?=[^`]*\$\{)[^`]*\/mnt\b[^`]*`|['"]\/mnt\/?['"]\s*\+/g;

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'test' ? [] : sourceFiles(full);
    }
    return entry.name.endsWith('.ts') ? [full] : [];
  });
}

function compositionsIn(file: string, text: string): string[] {
  return [...text.matchAll(COMPOSED_MNT)].map((match) => `${file}:${text.slice(0, match.index).split('\n').length}: ${match[0]}`);
}

test('no shipped source composes a /mnt/ path — the distribution translates it with wslpath', () => {
  const found = sourceFiles(SRC).flatMap((full) => compositionsIn(path.relative(SRC, full), fs.readFileSync(full, 'utf8')));
  assert.deepEqual(found, []);
});

test('companion: the scan finds a planted composition, and passes a help text that names /mnt/c', () => {
  const planted = 'const p = `/mnt/${drive.toLowerCase()}/${rest}`;';
  assert.equal(compositionsIn('planted.ts', planted).length, 1);
  // Composed INSIDE a substitution, or with no slash before it (PR #465 review), and by plain concatenation.
  for (const hidden of ["const p = `/mnt${'/' + drive + '/' + rest}`;", "const p = `${'/mnt/' + drive}/x`;", "const p = '/mnt/' + drive;"]) {
    assert.equal(compositionsIn('planted.ts', hidden).length, 1, hidden);
  }
  const named = "setup: 'CREDS_MCP_WINDOWS_BINARY=/mnt/... -- ~/.local/bin/creds-mcp',";
  assert.deepEqual(compositionsIn('help.ts', named), []);
  assert.ok(sourceFiles(SRC).length > 100, 'the scan reads the source tree, not an empty folder');
});
