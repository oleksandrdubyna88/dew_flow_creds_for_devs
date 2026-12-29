// node --test .github/scripts/release-gate.test.mjs — nothing a release makes visible is published before every suite passed at the tag (#501).
//
// The gate in release.yml runs only while a release is cut, so this is where it is checked before one is: the jobs that make something
// visible need all three `suites-*` jobs, none of them carries a status function that would run it after a suite failed or was cancelled,
// each `suites-*` job is its CI file itself with nothing that could skip it or make it fast, and each CI file runs FULL when it is called.
// A line read, not a YAML parse: the workflow files are written in one shape (two spaces per level), and the cases below prove the reader
// sees a gate removed. It also checks the two required verdicts: each needs every job of its file, and lets a skip pass only for the jobs
// that run in FULL alone. Reads files only: no folder is made, nothing is left behind.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
// Line endings normalized: a Windows checkout with core.autocrlf reads CRLF, and every pattern below is written with LF.
const read = (name) => readFileSync(join(REPO, '.github', 'workflows', name), 'utf8').replace(/\r\n/g, '\n');

/** The jobs that publish: the ghcr :version/:latest tags, the three GitHub releases, the Marketplace, the extension's GitHub release. */
const PUBLISHERS = ['server-manifest', 'server-release', 'cli-release', 'mcp-release', 'extension-marketplace', 'extension-release'];

/** Each gate and the CI file it must call. */
const GATES = { 'suites-extension': 'ci-extension.yml', 'suites-server': 'ci-server.yml', 'suites-clients': 'ci-clients.yml' };

/** Each job under `jobs:` with its own lines (job keys at two spaces). */
function jobBlocks(text) {
  const lines = text.split(/\r?\n/);
  const jobs = new Map();
  let current = null;
  for (const line of lines.slice(lines.indexOf('jobs:') + 1)) {
    const key = /^ {2}([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key) {
      current = key[1];
      jobs.set(current, []);
    } else if (/^\S/.test(line)) {
      break;
    } else if (current !== null) {
      jobs.get(current).push(line);
    }
  }
  return jobs;
}

/** A job's own key (four spaces), a folded `>-` value joined into one line; null when the job has none. */
function jobKey(lines, key) {
  const at = lines.findIndex((line) => line.startsWith(`    ${key}:`));
  if (at < 0) return null;
  const value = lines[at].slice(`    ${key}:`.length).trim();
  if (!['>-', '>', '|', '|-'].includes(value)) return value;
  const folded = [];
  for (const line of lines.slice(at + 1)) {
    if (!line.startsWith('      ')) break;
    folded.push(line.trim());
  }
  return folded.join(' ');
}

/** What is wrong with the release gate in this text of release.yml: an empty list when every publisher waits for every suite. */
export function gateFindings(text) {
  const jobs = jobBlocks(text);
  const findings = [];
  for (const [gate, file] of Object.entries(GATES)) {
    const lines = jobs.get(gate);
    if (lines === undefined) {
      findings.push(`there is no \`${gate}\` job`);
      continue;
    }
    if (jobKey(lines, 'uses') !== `./.github/workflows/${file}`) findings.push(`\`${gate}\` does not call ./.github/workflows/${file}`);
    if (jobKey(lines, 'if') !== null) findings.push(`\`${gate}\` has an if: a skipped gate skips every publisher behind it, and the release says nothing`);
    if (jobKey(lines, 'with') !== null) findings.push(`\`${gate}\` passes inputs: the call must stay FULL`);
  }
  for (const name of PUBLISHERS) {
    const lines = jobs.get(name);
    if (lines === undefined) {
      findings.push(`no job \`${name}\``);
      continue;
    }
    const needs = (jobKey(lines, 'needs') ?? '').replace(/[[\]\s]/g, '').split(',');
    for (const gate of Object.keys(GATES)) {
      if (!needs.includes(gate)) findings.push(`\`${name}\` does not need \`${gate}\``);
    }
    // No status function at all: with none, GitHub's implicit success() holds the job when a suite failed or was cancelled.
    // Allowing one beside a result check is how `always() || needs.suites-server.result == 'success'` would get through.
    // Case-insensitive, as GitHub reads function names: `ALWAYS()` is `always()`.
    if (/\b(always|failure|cancelled|success)\s*\(/i.test(jobKey(lines, 'if') ?? '')) {
      findings.push(`\`${name}\` has a status function in its if: it could run after a suite failed or was cancelled`);
    }
  }
  return findings;
}

/** The one FULL expression every CI file carries, whitespace folded: a variant that keeps every piece but restricts one is still a change. */
const FULL_EXPRESSION = "${{ inputs.full == true || github.event_name == 'workflow_dispatch' || startsWith(github.ref, 'refs/tags/') || (github.event_name == 'pull_request' && github.event.pull_request.user.login == 'dew-flow-release-please[bot]' && github.event.pull_request.head.repo.full_name == github.repository && startsWith(github.head_ref, 'release-please--branches--main--components--')) }}";

/** What is wrong with how this CI file chooses FULL: an empty list when a call is FULL and a release-please pull request is told by its author. */
export function modeFindings(text) {
  const findings = [];
  if (!/\n {2}workflow_call:\n {4}inputs:\n(?: {6}#.*\n)* {6}full:\n(?: {8}.*\n)*? {8}default: true\n/.test(text)) {
    findings.push('no workflow_call input `full` defaulting to true');
  }
  const expression = /\n {2}FULL: &full >-\n((?: {4}.*\n)+)/.exec(text)?.[1].replace(/\s+/g, ' ').trim() ?? '';
  if (!expression.startsWith('${{ inputs.full == true ')) findings.push('the FULL expression does not start from `inputs.full == true`');
  // A called workflow sees the caller's event name: a test for `workflow_call` is never true, and would hide a missing `inputs.full`.
  if (/event_name == 'workflow_call'/.test(expression)) findings.push('the FULL expression asks for event_name workflow_call, which a called workflow never sees');
  // The release pull request is told by its AUTHOR: `github.actor` is whoever pushed last, so a person's push would make it fast.
  if (/github\.actor/.test(expression)) findings.push('the FULL expression reads github.actor');
  if (!expression.includes("github.event.pull_request.user.login == 'dew-flow-release-please[bot]'")) findings.push('the FULL expression does not ask for the release app as the pull request author');
  if (!expression.includes("startsWith(github.head_ref, 'release-please--branches--main--components--')")) findings.push('the FULL expression does not ask for the release branch');
  if (!expression.includes('github.event.pull_request.head.repo.full_name == github.repository')) findings.push('the FULL expression does not refuse a fork');
  // Last, and whatever the reasons above: any other difference (`inputs.full == true && github.event_name == 'push'` keeps every piece).
  if (expression !== FULL_EXPRESSION) findings.push('the FULL expression is not the one every CI file carries');
  return findings;
}

test('release.yml: every publishing job waits for every suite at the tag', () => {
  assert.deepEqual(gateFindings(read('release.yml')), []);
});

for (const file of Object.values(GATES)) {
  test(`${file} can be called, a call is FULL unless the caller asks otherwise, and a release pull request is told by its author`, () => {
    assert.deepEqual(modeFindings(read(file)), []);
  });
}

test('the reader sees a gate removed, a status function added, a gate that can be skipped or made fast', () => {
  const text = read('release.yml');
  const S = 'suites-extension, suites-server, suites-clients';
  const without = text.replace(`    needs: [server-image, ${S}]\n`, '    needs: [server-image, suites-extension, suites-clients]\n');
  const always = text.replace(
    `    needs: [mcp-binaries, mcp-sign, ${S}]\n    if: startsWith(github.ref, 'refs/tags/mcp-v')\n`,
    `    needs: [mcp-binaries, mcp-sign, ${S}]\n    if: always() && startsWith(github.ref, 'refs/tags/mcp-v')\n`,
  );
  const upper = text.replace(
    `    needs: [cli-binaries, cli-sign, ${S}]\n    if: startsWith(github.ref, 'refs/tags/cli-v')\n`,
    `    needs: [cli-binaries, cli-sign, ${S}]\n    if: ALWAYS() || needs.suites-server.result == 'success'\n`,
  );
  const skippable = text.replace('  suites-server:\n    name: suites · server\n', "  suites-server:\n    name: suites · server\n    if: github.event_name == 'push'\n");
  const fast = text.replace('    uses: ./.github/workflows/ci-clients.yml\n', '    uses: ./.github/workflows/ci-clients.yml\n    with:\n      full: false\n');
  for (const [mutated, why] of [[without, 'needs removed'], [always, 'always() added'], [upper, 'ALWAYS() or the result'], [skippable, 'if added'], [fast, 'with added']]) {
    assert.notEqual(mutated, text, `the mutation "${why}" did not apply: the test reads a release.yml it no longer matches`);
  }
  assert.deepEqual(gateFindings(without), ['`server-manifest` does not need `suites-server`']);
  assert.deepEqual(gateFindings(always), ['`mcp-release` has a status function in its if: it could run after a suite failed or was cancelled']);
  assert.deepEqual(gateFindings(upper), ['`cli-release` has a status function in its if: it could run after a suite failed or was cancelled']);
  assert.deepEqual(gateFindings(skippable), ['`suites-server` has an if: a skipped gate skips every publisher behind it, and the release says nothing']);
  assert.deepEqual(gateFindings(fast), ['`suites-clients` passes inputs: the call must stay FULL']);
});

test('the reader sees a call made fast, a dead workflow_call test, and the release pull request told by the actor', () => {
  const text = read('ci-server.yml');
  const noDefault = text.replace('        required: false\n        default: true\n', '        required: false\n        default: false\n');
  const dead = text.replace('    ${{ inputs.full == true\n', "    ${{ (github.event_name == 'workflow_call' && inputs.full == true)\n");
  const actor = text.replace("github.event.pull_request.user.login == 'dew-flow-release-please[bot]'", "github.actor == 'dew-flow-release-please[bot]'");
  for (const [mutated, why] of [[noDefault, 'default false'], [dead, 'workflow_call test'], [actor, 'github.actor']]) {
    assert.notEqual(mutated, text, `the mutation "${why}" did not apply: the test reads a ci-server.yml it no longer matches`);
  }
  assert.deepEqual(modeFindings(noDefault), ['no workflow_call input `full` defaulting to true']);
  assert.deepEqual(modeFindings(dead), [
    'the FULL expression does not start from `inputs.full == true`',
    'the FULL expression asks for event_name workflow_call, which a called workflow never sees',
    'the FULL expression is not the one every CI file carries',
  ]);
  assert.deepEqual(modeFindings(actor), [
    'the FULL expression reads github.actor',
    'the FULL expression does not ask for the release app as the pull request author',
    'the FULL expression is not the one every CI file carries',
  ]);
  // Every piece kept, one restricted: a nightly call (event `schedule`) would run fast.
  const onlyPush = text.replace('    ${{ inputs.full == true\n', "    ${{ inputs.full == true && github.event_name == 'push'\n");
  assert.notEqual(onlyPush, text, 'the mutation "push only" did not apply');
  assert.deepEqual(modeFindings(onlyPush), ['the FULL expression is not the one every CI file carries']);
});

/**
 * What is wrong with the verdict of this CI file: it must run always, need EVERY other job of the file (a job missing from `needs` is a
 * job whose failure the required check never sees), and let a skip pass only for the jobs that run in FULL alone (`if: *full`).
 */
export function verdictFindings(text) {
  const jobs = jobBlocks(text);
  const verdict = jobs.get('verdict');
  if (verdict === undefined) return ['there is no `verdict` job'];
  const findings = [];
  if (jobKey(verdict, 'if') !== 'always()') findings.push('`verdict` does not run always()');
  const others = [...jobs.keys()].filter((name) => name !== 'verdict').sort();
  const needs = (jobKey(verdict, 'needs') ?? '').replace(/[[\]\s]/g, '').split(',').filter(Boolean).sort();
  for (const name of others.filter((one) => !needs.includes(one))) findings.push(`\`verdict\` does not need \`${name}\``);
  const fullOnly = others.filter((name) => jobKey(jobs.get(name), 'if') === '*full');
  const listed = JSON.parse(/\n {10}FULL_ONLY: '(\[.*\])'\n/.exec(verdict.join('\n') + '\n')?.[1] ?? 'null');
  if (!Array.isArray(listed)) {
    findings.push('`verdict` has no FULL_ONLY list');
  } else if (JSON.stringify([...listed].sort()) !== JSON.stringify(fullOnly)) {
    findings.push(`\`verdict\` FULL_ONLY is ${JSON.stringify([...listed].sort())}, the jobs with if: *full are ${JSON.stringify(fullOnly)}`);
  }
  return findings;
}

for (const file of ['ci-extension.yml', 'ci-clients.yml']) {
  test(`${file}: the required verdict sees every job, and lets only a FULL-only job be skipped`, () => {
    assert.deepEqual(verdictFindings(read(file)), []);
  });
}

test('the reader sees a job missing from the verdict, and a FULL_ONLY list out of step', () => {
  const text = read('ci-clients.yml');
  const missing = text.replace('    needs: [linux, macos, windows]\n', '    needs: [linux, macos]\n');
  const stale = text.replace("          FULL_ONLY: '[\"macos\", \"windows\"]'\n", "          FULL_ONLY: '[\"macos\", \"windows\", \"linux\"]'\n");
  const sometimes = text.replace('  verdict:\n    name: clients · build · test (ubuntu-latest)\n    if: always()\n', "  verdict:\n    name: clients · build · test (ubuntu-latest)\n    if: '!cancelled()'\n");
  for (const [mutated, why] of [[missing, 'needs shortened'], [stale, 'FULL_ONLY widened'], [sometimes, 'if changed']]) {
    assert.notEqual(mutated, text, `the mutation "${why}" did not apply: the test reads a ci-clients.yml it no longer matches`);
  }
  assert.deepEqual(verdictFindings(missing), ['`verdict` does not need `windows`']);
  assert.deepEqual(verdictFindings(stale), ['`verdict` FULL_ONLY is ["linux","macos","windows"], the jobs with if: *full are ["macos","windows"]']);
  assert.deepEqual(verdictFindings(sometimes), ['`verdict` does not run always()']);
});
