import assert from 'node:assert/strict';
import { after, test } from 'node:test';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { planRefs, posixReferenceRefusal, rewritePosixRefs } from '../runPlan';
import { scanPosixRefs } from '../posixRefScan';
import { cleanupScope, ownedDir } from '../../scripts/lib/leftovers.cjs';

/**
 * The fourth round of review of PR #467 on the POSIX scan (CodeRabbit threads Czb8y, Czb83, Czb9A, Czb9I): each case is run in a real bash, so the
 * scan is held to what the shell does, not to what the scan believes.
 */

const scope = cleanupScope();
after(() => scope.close());

const REF = 'creds://work@corp.com/prod-db/password';
const ON_LINUX = process.platform === 'linux' && fs.existsSync('/bin/bash');
const SHOW = "printf '<%s>\\0'";

/** A whole script, rewritten and run in a real bash with the value in the environment: its standard output, one argument per NUL. */
function runScript(script: string, value: string, dir: string): string[] {
  const plan = planRefs([script]);
  const ran = spawnSync('/bin/bash', ['-c', rewritePosixRefs(script, plan)], { cwd: dir, env: { PATH: process.env.PATH ?? '/usr/bin:/bin', CREDS_REF_1: value }, encoding: 'utf8', timeout: 20_000 });
  assert.equal(ran.status, 0, `${script}: ${ran.stderr}`);
  return ran.stdout.split('\0').filter((part) => part.length > 0).map((part) => part.slice(1, -1));
}

test('T48 posix a_hash_right_after_a_closing_parenthesis_starts_a_comment_only_where_bash_starts_one (CodeRabbit thread Czb8y)', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refHashParen');
  const value = 'v 1';
  const comment: readonly string[] = [`(:)# it's\n${SHOW} ${REF}`, `(:) # it's\n${SHOW} ${REF}`, `case x in x)# it's\n:;; esac\n${SHOW} ${REF}`, `{ (:)# it's\n:; }\n${SHOW} ${REF}`];
  for (const script of comment) {
    assert.deepEqual(runScript(script, value, dir), [value], JSON.stringify(script));
    assert.equal(posixReferenceRefusal('deploy', [script], planRefs([script])), undefined, JSON.stringify(script));
  }
  // A `)` that ends a word's own construct keeps the word going: `#` after it is a character, not a comment, so the quote it opens is a quote.
  assert.deepEqual(runScript(`${SHOW} $(:)#a ${REF}`, value, dir), ['#a', value], 'the word `$(:)#a` is one word');
  for (const script of [`${SHOW} $(:)#it's\n${REF}`, `a=(x)#it's\n${REF}`]) {
    assert.match(String(posixReferenceRefusal('deploy', [script], planRefs([script]))), /Nothing was run/, JSON.stringify(script));
  }
});

test('T49 posix a_here_document_declared_before_a_command_substitution_reads_its_body_after_the_line_not_inside_the_substitution (CodeRabbit thread Czb9A)', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refPendingLevel');
  const script = `: <<OUT "$(\nprintf %s ${REF} > inner.txt\n)"\nbody it's here\nOUT\n${SHOW} ${REF}`;
  const plan = planRefs([script]);
  assert.equal(posixReferenceRefusal('deploy', [script], plan), undefined, 'a reference in the substitution is not in the document');
  assert.deepEqual(runScript(script, 'v 1', dir), ['v 1']);
  assert.equal(fs.readFileSync(path.join(dir, 'inner.txt'), 'utf8'), 'v 1', 'the substitution read its reference');
  // A document that really contains the reference is still refused, also with a substitution on its line.
  const inBody = `: <<OUT "$(:)"\n${REF}\nOUT`;
  assert.match(String(posixReferenceRefusal('deploy', [inBody], planRefs([inBody]))), /here-document/);
  // A document declared INSIDE a substitution ends inside it.
  const inside = `echo "$(cat <<IN\nx\nIN\n)" ${REF}`;
  assert.equal(posixReferenceRefusal('deploy', [inside], planRefs([inside])), undefined);
  assert.match(String(posixReferenceRefusal('deploy', [`echo "$(cat <<IN\n${REF}\nIN\n)"`], planRefs([REF]))), /here-document/, 'and a reference in its body is refused');
});

test('T50 posix a_line_continuation_inside_a_here_document_delimiter_is_removed_as_bash_removes_it (CodeRabbit thread Czb9I)', { skip: ON_LINUX ? false : 'skipped: needs bash on Linux' }, () => {
  const dir = ownedDir(scope, 'refDelimiterContinued');
  for (const delimiter of ['E\\\nOF', '"E\\\nOF"', 'EO\\\nF', '\\EO\\\nF']) {
    assert.deepEqual(runScript(`cat <<${delimiter} >/dev/null\nit's here\nEOF\n${SHOW} ${REF}`, 'v 1', dir), ['v 1'], JSON.stringify(delimiter));
  }
  const plan = planRefs([REF]);
  assert.match(String(posixReferenceRefusal('deploy', [`cat <<E\\\nOF\n${REF}\nEOF`], plan)), /here-document/, 'a body of a continued delimiter still refuses a reference');
});

test('T51 the scan of a text with thousands of references looks for one only where a reference can start (CodeRabbit thread Czb83)', () => {
  const refs = Array.from({ length: 3000 }, (_, index) => `creds://me@x.test/entry-${index}/password`);
  const plan = planRefs(refs);
  assert.equal(plan.refs.length, 3000);
  const text = `echo ${'a'.repeat(300_000)} ${refs[7]} ${refs[2999]}`;
  const started = Date.now();
  const scanned = scanPosixRefs(text, plan);
  const took = Date.now() - started;
  assert.equal(scanned.refused, undefined);
  assert.equal(scanned.text.includes('${CREDS_REF_8}') && scanned.text.includes('${CREDS_REF_3000}'), true, 'the references were still found, the longest of any that share a start');
  assert.ok(took < 2500, `${text.length} characters and ${plan.refs.length} references took ${took} ms: every position tries every reference`);
});
