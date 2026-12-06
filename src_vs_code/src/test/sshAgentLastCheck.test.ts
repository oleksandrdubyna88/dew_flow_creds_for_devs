import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import * as ts from 'typescript';

/**
 * The road from the gate's LAST CHECK to `crypto.sign` (#270; the security review, 2026-12-06), scanned.
 *
 * <p>What the last check promises — "a request that has not passed the last check when the lock is published is
 * refused" — rests on one fact about THIS process: nothing of it runs between the check and the signature. An `await`
 * put anywhere on that road, a `.then`, a timer, the callback form of `crypto.sign`, would open a gap in which this
 * window's own lock, or a look that finds another window's, lands AFTER the check and BEFORE the signature, and the
 * signature would still be made. No test of behaviour would notice a gap that is one promise job wide; this scan does.</p>
 *
 * <p>The road is named here step by step, and each step is checked to CALL the next — so a step that is renamed, or a
 * signature that takes another road, is a red test and not a scan of nothing. `sshAgentServer.test.ts` (V2) shows the
 * first two steps at run time: no promise job and no tick between the check and `key.sign`.</p>
 */

const SRC = path.resolve(__dirname, '..', '..', 'src');
const source = (file: string): string => fs.readFileSync(path.join(SRC, file), 'utf8');

/** One step of the road: a function, and what it must call — in this order — for the road to be this road. */
interface Step {
  readonly file: string;
  readonly fn: string;
  readonly calls: readonly string[];
}

const ROAD: readonly Step[] = [
  { file: 'sshAgentServer.ts', fn: 'signUnlessLocked', calls: ['this.options.stillAllowed', 'this.signed'] },
  { file: 'sshAgentServer.ts', fn: 'signed', calls: ['key.sign'] },
  { file: 'sshAgentKeys.ts', fn: 'signingFor', calls: ['signForAgent'] },
  { file: 'sshAgentSign.ts', fn: 'signForAgent', calls: ['crypto.sign', 'signEcdsa'] },
  { file: 'sshAgentSign.ts', fn: 'signEcdsa', calls: ['crypto.sign'] },
  // The check itself, as the manager wires it: what it reads, it reads now.
  { file: 'sshAgentWindows.ts', fn: 'uncrossed', calls: ['this.looked'] },
  { file: 'sshAgentWindows.ts', fn: 'looked', calls: ['this.elsewhere.look'] },
];

type Fn = ts.FunctionDeclaration | ts.MethodDeclaration;
const isFn = (node: ts.Node): node is Fn => ts.isFunctionDeclaration(node) || ts.isMethodDeclaration(node);
const named = (node: ts.Node, name: string): node is Fn => isFn(node) && node.name !== undefined && node.name.getText() === name;

/** Every node under `root`, itself included, in the order of the text. */
function nodesOf(root: ts.Node): ts.Node[] {
  const all: ts.Node[] = [];
  const visit = (node: ts.Node): void => {
    all.push(node);
    ts.forEachChild(node, visit);
  };
  visit(root);
  return all;
}

function fnNamed(text: string, name: string): Fn {
  const found = nodesOf(ts.createSourceFile('road.ts', text, ts.ScriptTarget.ES2022, true)).filter((node) => named(node, name));
  assert.equal(found.length, 1, `the road: ${name} must be there exactly once — renamed, removed or doubled`);
  return found[0] as Fn;
}

const calleeOf = (node: ts.Node): string | undefined => (ts.isCallExpression(node) ? node.expression.getText().replace(/\s+/g, '') : undefined);
const isAsync = (node: ts.Node): boolean => ts.canHaveModifiers(node) && (ts.getModifiers(node) ?? []).some((modifier) => modifier.kind === ts.SyntaxKind.AsyncKeyword);
const LATER_CALLS = /(^|\.)(setTimeout|setImmediate|setInterval|queueMicrotask|nextTick|then|catch|finally)$/;

/** What would let something else of this process run: each is named with the text that does it. */
const GAPS: ReadonlyArray<readonly [what: string, is: (node: ts.Node) => boolean]> = [
  ['await', ts.isAwaitExpression],
  ['yield', ts.isYieldExpression],
  ['async', isAsync],
  ['a call that runs later', (node) => LATER_CALLS.test(calleeOf(node) ?? '')],
  ['a new Promise', (node) => ts.isNewExpression(node) && node.expression.getText() === 'Promise'],
  ['crypto.sign with a callback', (node) => calleeOf(node) === 'crypto.sign' && (node as ts.CallExpression).arguments.length !== 3],
];

/** Every gap in a function, its nested functions included. */
function gapsIn(fn: ts.Node): string[] {
  return nodesOf(fn).flatMap((node) => GAPS.filter(([, is]) => is(node)).map(([what]) => what));
}

/** The calls a function makes, in the order of the text. */
function callsIn(fn: ts.Node): string[] {
  return nodesOf(fn).flatMap((node) => calleeOf(node) ?? []);
}

/** Each of `wanted` is called, and their FIRST calls stand in this order (other calls may stand between). */
function inOrder(calls: readonly string[], wanted: readonly string[]): boolean {
  const first = wanted.map((want) => calls.indexOf(want));
  return first.every((at, i) => at > (i === 0 ? -1 : first[i - 1]));
}

for (const step of ROAD) {
  test(`S1 ${step.file} › ${step.fn}: nothing between the last check and the signature can let this process run something else`, () => {
    const fn = fnNamed(source(step.file), step.fn);

    assert.deepEqual(gapsIn(fn), []);
    assert.ok(inOrder(callsIn(fn), step.calls), `the road changed: ${step.fn} no longer calls ${step.calls.join(', then ')} — it calls ${callsIn(fn).join(', ')}`);
  });
}

test('S2 the server goes from its last await straight into the last check: the call is the last statement, with no await in it', () => {
  const fn = fnNamed(source('sshAgentServer.ts'), 'confirmAndSign');
  const last = fn.body?.statements.at(-1);

  assert.ok(last !== undefined && ts.isReturnStatement(last), 'confirmAndSign no longer ends in a return');
  assert.deepEqual(callsIn(last), ['this.signUnlessLocked']);
  assert.deepEqual(gapsIn(last), [], 'an await in the statement that makes the signature');
});

/** What each `crypto.sign` call in a source text signs: its second argument, as written. */
function signedDataIn(text: string): string[] {
  return nodesOf(ts.createSourceFile('signs.ts', text, ts.ScriptTarget.ES2022, true))
    .filter((node) => calleeOf(node) === 'crypto.sign')
    .map((node) => (node as ts.CallExpression).arguments[1]?.getText() ?? '(nothing)');
}

/**
 * The one `crypto.sign` of the SSH sources that is off the road (#440): a key read from the OpenSSH format signs its own
 * constant once, when it is read, to show that its two halves belong together. It signs nothing a requester sent.
 */
const OFF_THE_ROAD = ['sshKeyOpenSsh.ts: SELF_TEST'];

test('S3 every signature a requester gets is made on this road: no other SSH source calls crypto.sign on anything but its own constant', () => {
  const others = fs
    .readdirSync(SRC)
    .filter((file) => /^ssh.*\.ts$/.test(file) && file !== 'sshAgentSign.ts')
    .flatMap((file) => signedDataIn(source(file)).map((data) => `${file}: ${data}`));

  assert.deepEqual(others, OFF_THE_ROAD);
});

// ---- the scan has teeth ----------------------------------------------------------------------------------------------------

/** A step's source with its function's first line changed, or with a statement put at the top of its body. */
function changed(step: Step, from: RegExp, to: string): ts.Node {
  const text = source(step.file);
  const planted = text.replace(from, to);
  assert.notEqual(planted, text, `the fixture: ${from} was not found in ${step.file}`);
  return fnNamed(planted, step.fn);
}

test('S4 the scan has teeth: an await, an async, a .then, a timer and a callback on the road are each reported', () => {
  const [check, , , sign] = ROAD;
  const top = /(private signUnlessLocked\([^)]*\): Buffer \{)/;

  assert.deepEqual(gapsIn(changed(check, top, '$1\n    await null;')), ['await']);
  assert.deepEqual(gapsIn(changed(check, /private signUnlessLocked\(/, 'private async signUnlessLocked(')), ['async']);
  assert.deepEqual(gapsIn(changed(check, top, '$1\n    void Promise.resolve().then(() => undefined);')), ['a call that runs later']);
  assert.deepEqual(gapsIn(changed(check, top, '$1\n    setImmediate(() => undefined);')), ['a call that runs later']);
  assert.deepEqual(gapsIn(changed(check, top, '$1\n    process.nextTick(() => undefined);')), ['a call that runs later']);
  assert.deepEqual(gapsIn(changed(check, top, '$1\n    void new Promise(() => undefined);')), ['a new Promise']);
  assert.deepEqual(gapsIn(changed(sign, /crypto\.sign\(null, data, parsed\.key\)/, 'crypto.sign(null, data, parsed.key, () => undefined)')), ['crypto.sign with a callback']);
  // A signature made BEFORE the check is a road that no longer runs in order — also when the old one still follows it.
  const swapped = changed(check, top, '$1\n    this.signed(key, request.data, request.flags);');
  assert.equal(inOrder(callsIn(swapped), check.calls), false);
  // S3 reads what a second signing site would sign, also when the call is broken over lines.
  assert.deepEqual(signedDataIn('const made = crypto\n  .sign(null, request.data, key);'), ['request.data']);
});
