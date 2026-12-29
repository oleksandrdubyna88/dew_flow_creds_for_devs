// node --test .github/scripts/release-gate.test.mjs — nothing a release makes visible is published before every suite passed at the tag (#501).
//
// The gate in release.yml runs only while a release is cut, so this is where it is checked before one is: the jobs that make something
// visible need all three `suites-*` jobs, none of them carries a status function that would run it after a suite failed or was cancelled,
// each `suites-*` job is its CI file itself with nothing that could skip it or make it fast, and each CI file runs FULL when it is called.
// A line read, not a YAML parse: the workflow files are written in one shape (two spaces per level), and the cases below prove the reader
// sees a gate removed. Reads files only: no folder is made, nothing is left behind.
import assert from 'node:assert/strict';
import { readFileSync } from 'node:fs';
import { dirname, join, resolve } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const REPO = resolve(dirname(fileURLToPath(import.meta.url)), '..', '..');
const read = (name) => readFileSync(join(REPO, '.github', 'workflows', name), 'utf8');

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
  ]);
  assert.deepEqual(modeFindings(actor), [
    'the FULL expression reads github.actor',
    'the FULL expression does not ask for the release app as the pull request author',
  ]);
});
