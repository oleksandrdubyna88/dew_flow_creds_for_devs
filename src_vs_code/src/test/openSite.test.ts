import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { loadWithVscode } from './vscodeStub';
import { EntityMetadata } from '../types';

/**
 * Issue #104 — handing a stored URL to the browser, and the PIN-gated context-menu path to it.
 * `openExternal` is the stub's; what is asserted is WHICH address reaches it, and that every other
 * outcome is said rather than swallowed.
 */

interface World {
  vscode: Record<string, unknown>;
  opened: string[];
  warnings: string[];
}

function world(answer: 'open' | 'decline' | 'throw' = 'open'): World {
  const opened: string[] = [];
  const warnings: string[] = [];
  const vscode = {
    env: {
      openExternal: (uri: { value: string }) => {
        if (answer === 'throw') {
          return Promise.reject(new Error('no browser here'));
        }
        opened.push(uri.value);
        return Promise.resolve(answer === 'open');
      },
    },
    Uri: { parse: (value: string) => ({ value }) },
    window: {
      showWarningMessage: (text: string) => {
        warnings.push(text);
        return Promise.resolve(undefined);
      },
    },
  };
  return { vscode, opened, warnings };
}

type OpenSite = typeof import('../openSite');

/**
 * The PIN layer stands in for `pinAdmission`: `admit` answers what the test says, and `openedText`
 * UNSEALS — a stored value starting `SEALED:` comes back without it. So a path that skipped
 * `openedText` would hand `parseFields` the sealed text, find no URL, and fail the test.
 */
function load(w: World, admission: unknown = { kind: 'in', released: [], conflicts: [] }): OpenSite {
  return loadWithVscode<OpenSite>('../openSite', w.vscode, {
    './pinAdmission': {
      admit: () => Promise.resolve(admission),
      openedText: (stored: string | undefined) => Promise.resolve(stored?.replace(/^SEALED:/, '')),
    },
  });
}

test('a stored https address reaches the browser — in its one serialized form', async () => {
  const w = world();
  assert.equal(await load(w).openSite('godaddy', 'www.godaddy.com'), true);
  assert.deepEqual(w.opened, ['https://www.godaddy.com/']);
  assert.deepEqual(w.warnings, []);
});

test('a refused scheme opens nothing and says why, naming the entry', async () => {
  const w = world();
  assert.equal(await load(w).openSite('odd', 'javascript:alert(1)'), false);
  assert.deepEqual(w.opened, []);
  assert.match(w.warnings[0] ?? '', /^"odd": "javascript:" addresses are not opened/);
});

// ---------- the context-menu path, through the PIN gate ----------

const details: EntityMetadata = { id: 'e1', name: 'godaddy', isSshEnabled: false, kind: 'credential', pinProtected: true };

/**
 * Only `getFieldsRaw` is reached — `admit` is the stub above — and it answers ONLY for the entry
 * asked about, so reading the wrong account or id finds nothing. Cast to the storage type because
 * the real one is a class with a keychain behind it; this fake is the one method the path uses.
 */
function storage(fields: string | undefined): never {
  const only = (accountId: string, entityId: string) =>
    Promise.resolve(accountId === 'acc' && entityId === 'e1' ? fields : undefined);
  return { getFieldsRaw: only } as never;
}

test('the menu opens the CURRENT stored url once the entry is admitted', async () => {
  const w = world();
  const sealed = `SEALED:${JSON.stringify({ url: 'https://www.godaddy.com/login' })}`;
  const opened = await load(w).openEntrySite(storage(sealed), 'acc', details);
  assert.equal(opened, true);
  assert.deepEqual(w.opened, ['https://www.godaddy.com/login']);
});

test('a declined PIN opens nothing and says nothing more — the person chose not to', async () => {
  const w = world();
  const opened = await load(w, { kind: 'declined' }).openEntrySite(storage(JSON.stringify({ url: 'https://x.example' })), 'acc', details);
  assert.equal(opened, false);
  assert.deepEqual(w.opened, []);
  assert.deepEqual(w.warnings, []);
});


/** Relative paths of every `.ts` under `dir`, `test/` excluded — `commands/x.ts` included. */
function sourceFiles(dir: string, prefix = ''): string[] {
  return fs
    .readdirSync(path.join(dir, prefix), { withFileTypes: true })
    .flatMap((entry) => filesOf(dir, prefix === '' ? entry.name : `${prefix}/${entry.name}`, entry.isDirectory()));
}

function filesOf(dir: string, rel: string, isDirectory: boolean): string[] {
  if (isDirectory) {
    return rel === 'test' ? [] : sourceFiles(dir, rel);
  }
  return rel.endsWith('.ts') ? [rel] : [];
}
