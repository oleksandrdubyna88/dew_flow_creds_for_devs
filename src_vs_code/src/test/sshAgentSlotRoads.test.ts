import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { after, test } from 'node:test';
import * as ts from 'typescript';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';
import { enclosingName } from './funnelScan';

const scope = cleanupScope();
after(() => scope.close());

/**
 * #257, the sweep behind the fix, left as a test (one-road-in): the SSH agent hears about a private key's slot because every
 * write of it ends in `StorageManager.touch`, which tells the subscribers (`profileChanges.ts`). That holds only while no
 * module reaches the slot by another road. This reads EVERY non-test source under `src` (subdirectories too) as a TypeScript
 * syntax tree — so a comment is never a site and a string (an `https://` before a call on the same line) never hides one, and
 * a call broken over lines is one call — for the ways a module can write the slot:
 *
 * - it builds the slot's keychain key (`privateKeySecretKey(`) or every key an entry owns (`entitySecretKeys(`), or declares
 *   one of those builders;
 * - it names the secret kinds (`SECRET_KINDS`), the table the bundle apply stores from;
 * - it calls the storage's own writers (`.setPrivateKey(`, `.deletePrivateKey(`) or defines a member of that name
 *   (`setPrivateKey: …`) — the road itself, listed so that a NEW object that offers the same writers has to be looked at —
 *
 * and fails on any site that is not listed with its reason. A site is listed by its IDENTITY — the function it sits in and the
 * call (or the use) as the printer writes it, never a line number — so a new site, a sanctioned call replaced by another in the
 * same file, and the same call moved to another function are all red; a listed site the scan no longer finds is stale.
 */

const SRC = path.join(__dirname, '..', '..', 'src');

/** The builders of a private-key slot's keychain key. */
const BUILDERS: ReadonlySet<string> = new Set(['privateKeySecretKey', 'entitySecretKeys']);
/** The storage's writers of the slot. */
const WRITERS: ReadonlySet<string> = new Set(['setPrivateKey', 'deletePrivateKey']);
/** The table the bundle apply stores every kind from. */
const TABLE = 'SECRET_KINDS';

/** One way a module reaches a private-key slot: where (for the message) and what (for the list). */
export interface Site {
  readonly file: string;
  readonly line: number;
  /** `<the function it sits in> → <the call or the use, as the printer writes it>`. */
  readonly identity: string;
}

const printer = ts.createPrinter({ removeComments: true });

/** The node as the printer writes it, on one line (the printer keeps a member access's line break: it goes too): comments and layout never change an identity. */
function printed(node: ts.Node, source: ts.SourceFile): string {
  return printer.printNode(ts.EmitHint.Unspecified, node, source).replace(/\s+\./g, '.').replace(/\s+/g, ' ').trim();
}

/** The name a call is made by: `f(` or `x.f(`. */
function calleeName(call: ts.CallExpression): { name: string; member: boolean } | undefined {
  const callee = call.expression;
  if (ts.isIdentifier(callee)) {
    return { name: callee.text, member: false };
  }
  return ts.isPropertyAccessExpression(callee) ? { name: callee.name.text, member: true } : undefined;
}

/** A call of a builder, or of a storage writer as a member. */
function isRoadCall(node: ts.Node): node is ts.CallExpression {
  const callee = ts.isCallExpression(node) ? calleeName(node) : undefined;
  return callee !== undefined && (callee.member ? WRITERS.has(callee.name) : BUILDERS.has(callee.name));
}

/** `function privateKeySecretKey(…)` — a builder declared. */
function builderDeclared(node: ts.Node): string | undefined {
  const name = ts.isFunctionDeclaration(node) ? node.name : undefined;
  return name !== undefined && BUILDERS.has(name.text) ? `function ${name.text}` : undefined;
}

function isMember(node: ts.Node): node is ts.PropertyAssignment | ts.PropertySignature {
  return ts.isPropertyAssignment(node) || ts.isPropertySignature(node);
}

/** `setPrivateKey: …` — a writer offered under its name, by an object or a type. */
function writerOffered(node: ts.Node, source: ts.SourceFile): string | undefined {
  const member = isMember(node) ? node.name : undefined;
  return member !== undefined && WRITERS.has(member.getText(source)) ? printed(node, source) : undefined;
}

/** Whether a node is what the access or call around it is made on: `SECRET_KINDS` in `SECRET_KINDS.map(…)`. */
function extendedBy(node: ts.Node): boolean {
  return (ts.isPropertyAccessExpression(node.parent) || ts.isCallExpression(node.parent)) && node.parent.expression === node;
}

function chainHead(node: ts.Node): ts.Node {
  return extendedBy(node) ? chainHead(node.parent) : node;
}

/** A use of the table: the whole chain it heads (`SECRET_KINDS.map(…)`), or the name with what holds it (`for…of`, an import). */
function tableUse(node: ts.Node, source: ts.SourceFile): string | undefined {
  if (!ts.isIdentifier(node) || node.text !== TABLE) {
    return undefined;
  }
  const head = chainHead(node);
  return head === node ? `${TABLE} in ${ts.SyntaxKind[node.parent.kind]}` : printed(head, source);
}

/** A call of a builder or a writer, as printed. */
function roadCall(node: ts.Node, source: ts.SourceFile): string | undefined {
  return isRoadCall(node) ? printed(node, source) : undefined;
}

const DETECTORS: ReadonlyArray<(node: ts.Node, source: ts.SourceFile) => string | undefined> = [roadCall, tableUse, builderDeclared, writerOffered];

/** What this node is as a road, or nothing. */
function roadText(node: ts.Node, source: ts.SourceFile): string | undefined {
  return DETECTORS.map((detect) => detect(node, source)).find((road) => road !== undefined);
}

/** Every site of one source. */
export function sitesIn(file: string, text: string): Site[] {
  const source = ts.createSourceFile(file, text, ts.ScriptTarget.Latest, true, ts.ScriptKind.TS);
  const sites: Site[] = [];
  const visit = (node: ts.Node): void => {
    const road = roadText(node, source);
    if (road !== undefined) {
      sites.push({ file, line: source.getLineAndCharacterOfPosition(node.getStart()).line + 1, identity: `${enclosingName(node)} → ${road}` });
    }
    ts.forEachChild(node, visit);
  };
  visit(source);
  return sites;
}

/** Every site under `dir` (files relative, `/`-separated) in a source that is not a test. */
export function slotRoads(dir: string, root: string = dir): Site[] {
  return fs
    .readdirSync(dir, { withFileTypes: true })
    .filter((entry) => entry.name !== 'test' && entry.name !== 'node_modules')
    .flatMap((entry) => {
      const full = path.join(dir, entry.name);
      if (entry.isDirectory()) {
        return slotRoads(full, root);
      }
      return entry.name.endsWith('.ts') ? sitesIn(path.relative(root, full).split(path.sep).join('/'), fs.readFileSync(full, 'utf8')) : [];
    });
}

type Known = Readonly<Record<string, { readonly why?: string; readonly sites: readonly string[] }>>;

/**
 * Every module that reaches the slot, why it is safe, and each of its sites — looked at and sanctioned one by one, so a NEW
 * site, or a site replaced by another, turns the guard red as a new file does. Paths are relative to `src`, with `/`.
 */
const KNOWN: Known = {
  'secretKeys.ts': {
    why: 'defines the builders',
    sites: ['(top level) → function privateKeySecretKey', "isPrivateKeySlot → privateKeySecretKey('', '')", '(top level) → function entitySecretKeys'],
  },
  'storageManager.ts': {
    why: 'getPrivateKey reads; setPrivateKey and deletePrivateKey write through putSecret and dropSecret, which touch with the entity id; forgetEntitySecrets deletes an entry being removed, whose tree write was told',
    sites: [
      'forgetEntitySecrets → entitySecretKeys(accountId, entityId)',
      'getPrivateKey → privateKeySecretKey(accountId, entityId)',
      'setPrivateKey → privateKeySecretKey(accountId, entityId)',
      'deletePrivateKey → privateKeySecretKey(accountId, entityId)',
    ],
  },
  'secretMaps.ts': {
    why: 'the apply stores and drops through `storeSecretMaps` and `dropAbsentKinds`, whose callback `applyChecked` points at touch with the entity id; the rest reads or builds empty maps',
    sites: [
      '(top level) → SECRET_KINDS in VariableDeclaration',
      '(top level) → privateKeySecretKey(a, e)',
      'emptySecretMaps → SECRET_KINDS.map((kind) => [kind.bundleKey, {}])',
      'secretMapsOf → SECRET_KINDS in ForOfStatement',
      'readKindsInto → SECRET_KINDS in ForOfStatement',
      'storeSecretMaps → SECRET_KINDS in ForOfStatement',
      'dropAbsentKinds → SECRET_KINDS in ForOfStatement',
    ],
  },
  'sshAgentReconcile.ts': {
    why: 'compares a keychain event with the slot of a served or waiting key; writes nothing',
    sites: ['touchesSlot → privateKeySecretKey(accountId, entityId)', 'isWaitingSlot → privateKeySecretKey(entry.accountId, id)'],
  },
  'slotStamps.ts': {
    why: 'names a slot to count a change against it, and to index the slot a served key was read from; writes nothing',
    sites: ['served → privateKeySecretKey(accountId, entityId)', 'of → privateKeySecretKey(accountId, entityId)', 'ownSlot → privateKeySecretKey(change.accountId, change.entityId)'],
  },
  'orphanSweep.ts': {
    why: 'deletes the secrets of entities already gone from the tree, a change the agent heard when the tree was written',
    sites: ['sweepOrphanSecrets → entitySecretKeys(accountId, entityId)'],
  },
  'secretKinds.ts': {
    why: 'its own SECRET_KINDS lists what the extension can generate; writes nothing',
    sites: [
      '(top level) → SECRET_KINDS in VariableDeclaration',
      '(top level) → SECRET_KINDS in TypeQuery',
      'isSecretKind → SECRET_KINDS in AsExpression',
      "notAKind → SECRET_KINDS.join(', ')",
      'generatableKinds → SECRET_KINDS.filter((kind) => canGenerate(kind))',
    ],
  },
  'entitySlots.ts': {
    why: 'the slot table: its writers call the storage writers, which touch',
    sites: ['(top level) → s.setPrivateKey(a, e, v)', '(top level) → s.setPrivateKey(a, e, v)', '(top level) → s.deletePrivateKey(a, e)'],
  },
  'entryWriter.ts': {
    why: 'the entry write funnel: calls the storage writers, which touch',
    sites: [
      'plainWriter → setPrivateKey: (_a, _e, v) => through(() => storage.setPrivateKey(a, e, stored(v)))',
      'plainWriter → storage.setPrivateKey(a, e, stored(v))',
      'sealingWriter → setPrivateKey: (_a, _e, v) => put(seal(v), commit, (s) => storage.setPrivateKey(a, e, s))',
      'sealingWriter → storage.setPrivateKey(a, e, s)',
    ],
  },
  'applyFormSecrets.ts': {
    why: 'the form save: calls the entry writer and the storage writers, which touch; the recording writer only records',
    sites: [
      'applyAdditions → writer.setPrivateKey(accountId, entityId, v)',
      'applyRemovals → storage.deletePrivateKey(accountId, entityId)',
      'recordingWriter → setPrivateKey: (_a, _e, v) => record(v)',
    ],
  },
  'shareImport.ts': {
    why: 'an accepted share: calls the entry writer, which touches',
    sites: ['writeSecrets → store.setPrivateKey(accountId, id, v)'],
  },
  'importCommands.ts': {
    why: 'an import: calls the entry writer and the storage writers, which touch',
    sites: ['undoImportedSecrets → storage.deletePrivateKey(accountId, entityId)', 'writeImportedSecrets → writer.setPrivateKey(accountId, entityId, v)'],
  },
  'syncPinRule.ts': {
    why: 'decides what a merge may carry; writes nothing',
    sites: [
      '(top level) → SECRET_KINDS in ImportSpecifier',
      "(top level) → SECRET_KINDS.map((kind) => kind.bundleKey).filter((key) => key !== 'attachments' && key !== 'images')",
    ],
  },
};

/** How many times each identity is in a list. */
function counted(identities: readonly string[]): Map<string, number> {
  const counts = new Map<string, number>();
  identities.forEach((identity) => counts.set(identity, (counts.get(identity) ?? 0) + 1));
  return counts;
}

/** The sites nobody sanctioned: an identity not listed for its file, or found more times than listed — `file:line identity`. */
export function unsanctioned(sites: readonly Site[], known: Known): string[] {
  const left = new Map(Object.entries(known).map(([file, row]) => [file, counted(row.sites)]));
  return sites.flatMap((site) => {
    const counts = left.get(site.file) ?? new Map<string, number>();
    const listed = counts.get(site.identity) ?? 0;
    counts.set(site.identity, listed - 1);
    left.set(site.file, counts);
    return listed > 0 ? [] : [`${site.file}:${site.line} ${site.identity}`];
  });
}

/** The listed sites the scan no longer finds — `file: identity`, once per missing occurrence. */
export function stale(sites: readonly Site[], known: Known): string[] {
  return Object.entries(known).flatMap(([file, row]) => {
    const found = counted(sites.filter((site) => site.file === file).map((site) => site.identity));
    return row.sites.filter((identity) => {
      const left = found.get(identity) ?? 0;
      found.set(identity, left - 1);
      return left <= 0;
    }).map((identity) => `${file}: ${identity}`);
  });
}

test('every site that reaches a private-key slot is one the agent\'s event covers, and every listed site is still there', () => {
  const sites = slotRoads(SRC);
  const unknown = unsanctioned(sites, KNOWN);
  assert.deepEqual(unknown, [], `a site nobody sanctioned reaches a private-key slot, and the agent may not hear of its writes — look at it, then list it: ${unknown.join(', ')}`);
  const gone = stale(sites, KNOWN);
  assert.deepEqual(gone, [], `listed, but the scan no longer finds it — remove or correct the row: ${gone.join(', ')}`);
});

test('a site is sanctioned by its identity, not by its file\'s count (companion: a call replaced by another in the same file is red)', () => {
  const listed: Known = { 'shareImport.ts': { sites: ['writeSecrets → store.setPrivateKey(accountId, id, v)'] } };
  const site = (line: number, identity: string): Site => ({ file: 'shareImport.ts', line, identity });
  assert.deepEqual(unsanctioned([site(10, 'writeSecrets → store.setPrivateKey(accountId, id, v)')], listed), [], 'the one site that was looked at');

  const replaced = [site(10, 'writeSecrets → storage.setPrivateKey(accountId, id, v)')]; // the same count, past the writer
  assert.deepEqual(unsanctioned(replaced, listed), ['shareImport.ts:10 writeSecrets → storage.setPrivateKey(accountId, id, v)']);
  assert.deepEqual(stale(replaced, listed), ['shareImport.ts: writeSecrets → store.setPrivateKey(accountId, id, v)']);

  const moved = [site(90, 'acceptShare → store.setPrivateKey(accountId, id, v)')]; // the same call, in another function
  assert.deepEqual(unsanctioned(moved, listed), ['shareImport.ts:90 acceptShare → store.setPrivateKey(accountId, id, v)']);

  const twice = [site(10, 'writeSecrets → store.setPrivateKey(accountId, id, v)'), site(12, 'writeSecrets → store.setPrivateKey(accountId, id, v)')];
  assert.deepEqual(unsanctioned(twice, listed), ['shareImport.ts:12 writeSecrets → store.setPrivateKey(accountId, id, v)'], 'a second identical call is a second site');
  assert.deepEqual(unsanctioned([{ file: 'other.ts', line: 1, identity: 'f → privateKeySecretKey(a, e)' }], listed), ['other.ts:1 f → privateKeySecretKey(a, e)'], 'a file that is not listed');
});

test('against the real list: one listed call swapped for another in its own file turns the guard red', () => {
  const real = slotRoads(SRC);
  const swapped = real.map((site) => (site.identity === 'writeSecrets → store.setPrivateKey(accountId, id, v)' ? { ...site, identity: 'writeSecrets → storage.setPrivateKey(accountId, id, v)' } : site));
  assert.equal(swapped.length, real.length, 'the same number of sites in every file');
  assert.equal(unsanctioned(swapped, KNOWN).length, 1);
  assert.equal(stale(swapped, KNOWN).length, 1);
});

/** A scratch tree, to prove the scan on a shape a version of it missed. */
function scanned(files: Record<string, string>): string[] {
  const dir = ownedDir(scope, 'slot-roads'); // removed with the file's tests, a failing assertion included
  for (const [name, text] of Object.entries(files)) {
    fs.mkdirSync(path.dirname(path.join(dir, name)), { recursive: true });
    fs.writeFileSync(path.join(dir, name), text);
  }
  return slotRoads(dir).map((site) => `${site.file}:${site.line} ${site.identity}`);
}

test('the scan sees a call broken over several lines, as one call that reads as if on one line', () => {
  assert.deepEqual(scanned({ 'a.ts': 'const key = privateKeySecretKey\n  (\n    account,\n    id,\n  );\n' }), ['a.ts:1 (top level) → privateKeySecretKey(account, id)']);
  assert.deepEqual(scanned({ 'a.ts': 'async function put() {\n  await storage\n    .setPrivateKey\n    (account, /* the */ id, value);\n}\n' }), ['a.ts:2 put → storage.setPrivateKey(account, id, value)']);
});

test('the scan sees a call in a subdirectory, and names the directory', () => {
  assert.deepEqual(scanned({ 'commands/deep/x.ts': 'void entitySecretKeys(a, e);\n' }), ['commands/deep/x.ts:1 (top level) → entitySecretKeys(a, e)']);
});

test('the scan ignores a mention in a comment or a string, and a test folder', () => {
  const files = {
    'b.ts': "/**\n * privateKeySecretKey(a, e)\n */\n// entitySecretKeys(a, e)\nconst fine = 'storage.setPrivateKey(a, e, v)';\n",
    'test/c.ts': 'privateKeySecretKey(a, e);\n',
  };
  assert.deepEqual(scanned(files), []);
});

test('a URL in a string before a call on the same line hides nothing (a `//` in a string is not a comment)', () => {
  const files = { 'u.ts': "function k() { const where = 'https://example.com/keys'; return privateKeySecretKey(a, e); }\n" };
  assert.deepEqual(scanned(files), ['u.ts:1 k → privateKeySecretKey(a, e)']);
});
