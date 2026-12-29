import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as ts from 'typescript';

/**
 * The review of 2026-12-06 (F2), left as a test (one-road-in). A terminal that is created with an `env` is saved by VS Code when the
 * window closes: it writes the launch config and the environment into the workspace storage (`terminal.integrated.bufferState`) and
 * runs the same program again at the next start. For a terminal whose environment carries a password (`CREDS_SSH_PASSWORD`), that is a
 * password in plain text on disk and a second ssh run that nobody asked for. `isTransient: true` is what stops it.
 *
 * <p>This reads EVERY non-test source under \`src\` as a syntax tree and finds every \`createTerminal({...})\` call. A call whose object
 * carries an \`env\` (a property, a shorthand or a spread that names one) must carry \`isTransient: true\` in the same object; a call whose
 * argument is not an object written in place is a site the scan cannot read, and fails too, so a new road is looked at.</p>
 */

const SRC = path.join(__dirname, '..', '..', 'src');

const isSource = (name: string): boolean => name.endsWith('.ts') && !name.endsWith('.d.ts');

function sourcesUnder(dir: string): string[] {
  return fs.readdirSync(dir, { withFileTypes: true }).flatMap((entry) => {
    const full = path.join(dir, entry.name);
    if (entry.isDirectory()) {
      return entry.name === 'test' ? [] : sourcesUnder(full);
    }
    return isSource(entry.name) ? [full] : [];
  });
}

interface Site {
  readonly file: string;
  readonly line: number;
  readonly hasEnv: boolean;
  readonly transient: boolean;
  readonly readable: boolean;
}

/** A property name written as a word or a string. */
function plainName(name: ts.PropertyName): string | undefined {
  return ts.isIdentifier(name) || ts.isStringLiteral(name) ? name.text : undefined;
}

/** The name of a property, else nothing (a spread has none). */
function nameOf(property: ts.ObjectLiteralElementLike): string | undefined {
  return ts.isSpreadAssignment(property) || property.name === undefined ? undefined : plainName(property.name);
}

/** True when the property is `isTransient: true`. */
function isTransientTrue(property: ts.ObjectLiteralElementLike): boolean {
  return ts.isPropertyAssignment(property) && nameOf(property) === 'isTransient' && property.initializer.kind === ts.SyntaxKind.TrueKeyword;
}

function siteOf(call: ts.CallExpression, file: string, source: ts.SourceFile): Site {
  const line = source.getLineAndCharacterOfPosition(call.getStart(source)).line + 1;
  const argument = call.arguments[0];
  if (argument === undefined || !ts.isObjectLiteralExpression(argument)) {
    return { file, line, hasEnv: false, transient: false, readable: false };
  }
  const spreadsEnv = argument.properties.some((p) => ts.isSpreadAssignment(p) && /env/iu.test(p.expression.getText(source)));
  return {
    file,
    line,
    hasEnv: spreadsEnv || argument.properties.some((p) => nameOf(p) === 'env'),
    transient: argument.properties.some(isTransientTrue),
    readable: true,
  };
}

function createTerminalSites(): Site[] {
  const sites: Site[] = [];
  for (const full of sourcesUnder(SRC)) {
    const source = ts.createSourceFile(full, fs.readFileSync(full, 'utf8'), ts.ScriptTarget.Latest, true);
    const file = path.relative(SRC, full).replaceAll('\\', '/');
    const visit = (node: ts.Node): void => {
      if (ts.isCallExpression(node) && ts.isPropertyAccessExpression(node.expression) && node.expression.name.text === 'createTerminal') {
        sites.push(siteOf(node, file, source));
      }
      ts.forEachChild(node, visit);
    };
    visit(source);
  }
  return sites;
}

test('F2 every createTerminal with an environment is transient, so no secret of it reaches the workspace storage', () => {
  const sites = createTerminalSites();
  assert.ok(sites.length >= 8, `the scan found the createTerminal calls: ${sites.length}`);

  const withEnv = sites.filter((site) => site.hasEnv);
  assert.ok(withEnv.length >= 4, `and the ones that carry an environment: ${withEnv.map((s) => `${s.file}:${s.line}`).join(', ')}`);
  const loose = withEnv.filter((site) => !site.transient).map((site) => `${site.file}:${site.line}`);
  assert.deepEqual(loose, [], 'a createTerminal that carries env must carry isTransient: true in the same object');
});

test('F2 every createTerminal argument is an object written in place, so the scan reads all of them', () => {
  const unreadable = createTerminalSites().filter((site) => !site.readable).map((site) => `${site.file}:${site.line}`);
  assert.deepEqual(unreadable, [], 'a createTerminal whose argument is not an object literal cannot be checked: write it in place');
});
