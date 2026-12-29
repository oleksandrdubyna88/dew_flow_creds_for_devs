// node --test .github/scripts/release-gate.test.mjs — nothing a release makes visible is published before every suite passed at the tag (#501).
//
// The gate in release.yml runs only while a release is cut, so this is where it is checked before one is: the jobs that make something
// visible need all three `suites-*` jobs, none of them carries a status function that would run it after a suite failed or was cancelled,
// each `suites-*` job is its CI file itself with nothing that could skip it or make it fast, and each CI file runs FULL when it is called.
// A line read, not a YAML parse: the workflow files are written in one shape (two spaces per level), and the cases below prove the reader
// sees a gate removed. It also checks the two required verdicts: each needs every job of its file, and lets a skip pass only for the jobs
// that run in FULL alone. And what a run may publish (#507): a manual run that would publish the server, the cli or the mcp from the wrong ref is
// refused before anything is built, and the preview images come from the nightly alone, behind every suite. The scripts of those two are taken out of the files and
// run with bash, `docker` and `gh` being shell functions of the case. No folder is made, nothing is left behind, nothing is published.
import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { readdirSync, readFileSync } from 'node:fs';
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

/** The `run: |` script of the step `name` in this text, as bash gets it. */
function stepScript(text, name) {
  const lines = text.split('\n');
  const step = lines.findIndex((line) => line === `      - name: ${name}`);
  const end = lines.findIndex((line, at) => at > step && /^ {0,6}\S/.test(line) && !/^ *#/.test(line));
  const run = lines.findIndex((line, at) => at > step && (end < 0 || at < end) && line === '        run: |');
  assert.ok(step >= 0 && run > step, `no step "${name}" with a script`);
  const script = [];
  for (const line of lines.slice(run + 1)) {
    if (line !== '' && !line.startsWith('          ')) break;
    script.push(line.slice(10));
  }
  return script.join('\n');
}

/** Runs a step's script as the runner does (`bash -e`), with `fakes` (shell functions) in place of the programs that reach outside. */
function runStep(script, env, fakes = '') {
  // Through a pipe: node gives a child sockets, and /dev/stdout (where the case reads the step's outputs) cannot be opened on one.
  const done = spawnSync('bash', ['-c', 'set -o pipefail; bash --noprofile --norc -e -o pipefail -c "$STEP" 2>&1 | cat'], {
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: '/dev/stdout', GITHUB_STEP_SUMMARY: '/dev/null', ...env, STEP: `${fakes}\n${script}` }, encoding: 'utf8', timeout: 30_000,
  });
  assert.ifError(done.error); // no bash on this machine, or it ran out of time
  return { code: done.status, said: done.stdout };
}

const STATUS_FUNCTION = /\b(always|failure|cancelled|success)\s*\(/i;
const needsOf = (lines) => (jobKey(lines, 'needs') ?? '').replace(/[[\]\s]/g, '').split(',').filter(Boolean);

/**
 * What is wrong with the refusal of a manual run in this text of release.yml. Every job is behind `manual-ref` through its needs, and with no
 * status function in any `if:` a refusal skips them all.
 * The extension's three jobs are left out: their guards are their own (#500).
 */
export function refFindings(text) {
  const jobs = jobBlocks(text);
  const guard = jobs.get('manual-ref');
  if (guard === undefined) return ['there is no `manual-ref` job'];
  const findings = [];
  for (const key of ['if', 'needs', 'continue-on-error']) {
    if (jobKey(guard, key) !== null) findings.push(`\`manual-ref\` has ${key}: it must run on every run, and its refusal must count`);
  }
  if (guard.some((line) => /^ {8}(if|continue-on-error):/.test(line))) findings.push('a step of `manual-ref` can be skipped or ignored');
  // `github.ref_name` would read `main` for a branch AND for a tag of that name: the full ref tells them apart.
  if (!guard.includes('          EVENT: ${{ github.event_name }}') || !guard.includes('          REF: ${{ github.ref }}') || !guard.includes('          TARGET: ${{ inputs.target }}')) {
    findings.push('`manual-ref` does not read github.event_name, github.ref and inputs.target');
  }
  const behind = (name) => name === 'manual-ref' || needsOf(jobs.get(name) ?? []).some(behind);
  for (const [name, lines] of jobs) {
    if (name === 'manual-ref' || name === 'extension' || name.startsWith('extension-')) continue;
    if (!behind(name)) findings.push(`\`${name}\` does not wait for \`manual-ref\``);
    if (STATUS_FUNCTION.test(jobKey(lines, 'if') ?? '')) findings.push(`\`${name}\` has a status function in its if: it could run after a refusal`);
  }
  return findings;
}

test('release.yml: a manual run that would publish the server, the cli or the mcp from the wrong ref stops before anything is built', () => {
  const text = read('release.yml');
  assert.deepEqual(refFindings(text), []);
  const script = stepScript(text, 'Refuse a manual run that would publish from the wrong ref');
  const cases = [
    ['push', 'refs/tags/server-v1.2.3', '', 0],
    ['push', 'refs/tags/extension-v1.2.3', '', 0],
    ['workflow_dispatch', 'refs/heads/main', 'server', 0],
    ['workflow_dispatch', 'refs/heads/feat/x', 'server', 1],
    ['workflow_dispatch', 'refs/heads/main2', 'server', 1],
    ['workflow_dispatch', 'refs/tags/main', 'server', 1],
    ['workflow_dispatch', 'refs/heads/feat/x', 'SERVER', 1],
    ['workflow_dispatch', 'refs/heads/MAIN', 'server', 1],
    ['workflow_dispatch', 'refs/tags/server-v1.2.3', 'server', 1],
    // The jobs of a tag follow the TAG, whatever target was chosen.
    ['workflow_dispatch', 'refs/tags/server-v1.2.3', 'extension', 1],
    ['workflow_dispatch', 'refs/tags/cli-v1.2.3', 'cli', 1],
    ['workflow_dispatch', 'refs/tags/mcp-v1.2.3', 'mcp', 1],
    ['workflow_dispatch', 'refs/tags/CLI-v1.2.3', 'cli', 1],
    // A trial build: artifacts of the run, nothing published.
    ['workflow_dispatch', 'refs/heads/feat/x', 'cli', 0],
    // The extension's own guards decide (#500).
    ['workflow_dispatch', 'refs/heads/feat/x', 'extension', 0],
    ['workflow_dispatch', 'refs/tags/extension-v1.2.3', 'extension', 0],
    ['workflow_dispatch', 'refs/tags/extension-v1.2.3', 'server', 1],
    ['schedule', 'refs/heads/main', '', 1],
  ];
  for (const [EVENT, REF, TARGET, code] of cases) {
    const ran = runStep(script, { EVENT, REF, TARGET });
    assert.equal(ran.code, code, `${EVENT} of ${TARGET} on ${REF}: ${ran.said}`);
    if (code === 1) assert.match(ran.said, /::error title=release refused::.+ Nothing was published\. Run it from main;/);
  }
});

test('the reader sees a job that does not wait for the refusal, a refusal that can be skipped, and the wrong ref read', () => {
  const text = read('release.yml');
  const mutations = [
    [text.replace('    name: server image (${{ matrix.arch }})\n    needs: manual-ref\n', '    name: server image (${{ matrix.arch }})\n    needs: extension\n'), ['`server-image` does not wait for `manual-ref`']],
    [text.replace("    if: startsWith(github.ref, 'refs/tags/cli-v') || inputs.target == 'cli'\n    permissions:", "    if: always() && inputs.target == 'cli'\n    permissions:"), ['`cli-sign` has a status function in its if: it could run after a refusal']],
    [text.replace('    name: a manual run may publish from here\n', "    name: a manual run may publish from here\n    if: github.event_name == 'workflow_dispatch'\n"), ['`manual-ref` has if: it must run on every run, and its refusal must count']],
    [text.replace('          REF: ${{ github.ref }}\n          TARGET', '          REF: ${{ github.ref_name }}\n          TARGET'), ['`manual-ref` does not read github.event_name, github.ref and inputs.target']],
  ];
  for (const [mutated, findings] of mutations) {
    assert.notEqual(mutated, text, `a mutation did not apply: ${findings[0]}`);
    assert.deepEqual(refFindings(mutated), findings);
  }
});

/** What is wrong with where the preview images (`:edge`, `:sha-*`) come from: only the nightly's `image`, on main, behind every suite. */
export function previewFindings(docker, nightly, others = {}) {
  const findings = [];
  for (const [file, text] of Object.entries(others)) {
    if (text.includes('uses: ./.github/workflows/docker.yml')) findings.push(`${file} calls docker.yml: the nightly is the only publisher of the previews`);
  }
  if (!docker.includes("\n      PUBLISH: ${{ inputs.publish && github.ref == 'refs/heads/main' }}\n")) findings.push('docker.yml: PUBLISH is not `publish` on main');
  if (!/\n {6}publish:\n(?: {8}.*\n)*? {8}default: false\n/.test(docker)) findings.push('docker.yml: `publish` does not default to false');
  // One group for every publish, so two never race for a tag, and no build-only run shares it: the INCOMING run's setting cancels.
  if (!docker.includes("\n    concurrency:\n      group: docker-${{ inputs.publish && 'publish' || github.event.workflow_run.head_sha || github.ref }}\n      cancel-in-progress: ${{ !inputs.publish }}\n")) {
    findings.push('docker.yml: a publishing run does not have a concurrency group of its own that is never cancelled');
  }
  if (!docker.includes('          ref: ${{ github.event.workflow_run.head_sha || github.sha }}\n')) findings.push('docker.yml: the checkout does not name the commit');
  for (const step of docker.split(/\n(?= {6}- )/).slice(1)) {
    const publishes = /login-action|push: true|imagetools|secrets\./.test(step.replace(/^\s*#.*$/gm, ''));
    if (publishes && !/\n {8}if: env\.PUBLISH == 'true'( && [^|\n]+)?\n/.test(step)) findings.push(`docker.yml: ${step.split('\n')[0].trim()} can run without PUBLISH`);
  }
  const image = jobBlocks(nightly).get('image');
  if (image === undefined) return [...findings, 'nightly.yml: there is no `image` job'];
  if (jobKey(image, 'uses') !== './.github/workflows/docker.yml' || !image.includes('      publish: true')) findings.push('nightly.yml: `image` does not call docker.yml with publish');
  const jobs = jobBlocks(nightly);
  for (const name of [...jobs.keys()].filter((one) => !['image', 'report'].includes(one) && !needsOf(image).includes(one))) findings.push(`nightly.yml: \`image\` does not need \`${name}\``);
  // A call is FULL by its default: an input here could make a night fast, and publish what it did not test.
  for (const file of Object.values(GATES)) {
    const suite = jobs.get(file.slice('ci-'.length, -'.yml'.length)) ?? [];
    if (jobKey(suite, 'uses') !== `./.github/workflows/${file}` || jobKey(suite, 'with') !== null) findings.push(`nightly.yml: ${file} is not called FULL`);
  }
  if (jobKey(image, 'if') !== "needs.waiting.outputs.any == 'true' && github.ref == 'refs/heads/main'") findings.push('nightly.yml: `image` is not held to main and to a night that ran the suites');
  const report = jobBlocks(nightly).get('report') ?? [];
  // always(): without it a failed `image` skips `report`, and nobody is told.
  if (!needsOf(report).includes('image') || !(jobKey(report, 'if') ?? '').startsWith('always() && ') || !report.includes('          IMAGE: ${{ needs.image.result }}')) {
    findings.push('nightly.yml: `report` does not hear of a failed `image`');
  }
  return findings;
}

test('the preview images are published by the nightly alone, on main, behind every suite', () => {
  const [docker, nightly] = [read('docker.yml'), read('nightly.yml')];
  const others = Object.fromEntries(readdirSync(join(REPO, '.github', 'workflows')).filter((name) => /\.ya?ml$/.test(name) && name !== 'nightly.yml').map((name) => [name, read(name)]));
  assert.deepEqual(previewFindings(docker, nightly, others), []);
  assert.deepEqual(previewFindings(docker, nightly, { 'x.yml': 'jobs:\n  p:\n    uses: ./.github/workflows/docker.yml\n' }), ['x.yml calls docker.yml: the nightly is the only publisher of the previews']);
  const mutations = [
    [docker.replace("        if: env.PUBLISH == 'true' && steps.preview.outputs.exists == 'false'\n", "        if: github.ref == 'refs/heads/main'\n"), nightly, ["docker.yml: - name: Publish the commit's preview can run without PUBLISH"]],
    [docker.replace("publish && github.ref == 'refs/heads/main'", 'publish'), nightly, ['docker.yml: PUBLISH is not `publish` on main']],
    [docker.replace("group: docker-${{ inputs.publish && 'publish' || ", 'group: docker-${{ '), nightly, ['docker.yml: a publishing run does not have a concurrency group of its own that is never cancelled']],
    [docker, nightly.replace('    needs: [waiting, extension, server, clients]\n', '    needs: [waiting, extension, clients]\n'), ['nightly.yml: `image` does not need `server`']],
    [docker.replace('github.event.workflow_run.head_sha || github.sha }}\n', 'github.event.workflow_run.head_sha || github.ref }}\n'), nightly, ['docker.yml: the checkout does not name the commit']],
    [docker, nightly.replace("    if: needs.waiting.outputs.any == 'true' && github.ref", "    if: always() && needs.waiting.outputs.any == 'true' && github.ref"), ['nightly.yml: `image` is not held to main and to a night that ran the suites']],
    [docker, nightly.replace('    uses: ./.github/workflows/ci-server.yml\n', '    uses: ./.github/workflows/ci-server.yml\n    with:\n      full: false\n'), ['nightly.yml: ci-server.yml is not called FULL']],
    [docker, nightly.replace('clients, image]\n', 'clients]\n'), ['nightly.yml: `report` does not hear of a failed `image`']],
    [docker, nightly.replace(" && github.ref == 'refs/heads/main'\n", '\n'), ['nightly.yml: `image` is not held to main and to a night that ran the suites']],
  ];
  for (const [one, other, findings] of mutations) {
    assert.ok(one !== docker || other !== nightly, `a mutation did not apply: ${findings[0]}`);
    assert.deepEqual(previewFindings(one, other), findings);
  }
});

test('a preview that exists is not pushed again, and only the registry\'s "not found" means it is absent', () => {
  const script = stepScript(read('docker.yml'), "Is this commit's preview already there");
  const PREVIEW = 'ghcr.io/o/cred-vault-server:sha-a';
  assert.match(runStep(script, { PREVIEW }, 'docker() { echo "Name: x"; }').said, /^exists=true$/m);
  assert.match(runStep(script, { PREVIEW }, `docker() { echo "ERROR: ${PREVIEW}: not found" >&2; return 1; }`).said, /^exists=false$/m);
  for (const why of ['denied: denied', 'unexpected status from HEAD request: 503 Service Unavailable', 'ghcr.io/o/cred-vault-server@sha256:abc: not found']) {
    const ran = runStep(script, { PREVIEW }, `docker() { echo "ERROR: ${why}" >&2; return 1; }`);
    assert.equal(ran.code, 1, why);
    assert.doesNotMatch(ran.said, /exists=/, why);
  }
});

test(':edge is moved only while the tested commit is main\'s head', () => {
  const script = stepScript(read('docker.yml'), "Point :edge at it, while it is still main's head");
  const env = { IMAGE: 'img', GITHUB_SHA: 'aaa', GITHUB_REPOSITORY: 'o/r' };
  const docker = 'docker() { echo "docker $*"; }';
  assert.match(runStep(script, env, `${docker}; gh() { echo aaa; }`).said, /^docker buildx imagetools create -t img:edge img:sha-aaa$/m);
  const behind = runStep(script, env, `${docker}; gh() { echo bbb; }`);
  assert.equal(behind.code, 0);
  assert.doesNotMatch(behind.said, /^docker /m);
  assert.equal(runStep(script, env, `${docker}; gh() { return 1; }`).code, 1, 'an unanswered head is not a match');
});

test('a nightly whose suites passed and whose preview failed opens the issue; one where all passed closes it', () => {
  const script = stepScript(read('nightly.yml'), 'Open, update or close the issue');
  const env = { GH_REPO: 'o/r', DEFAULT_BRANCH: 'main', GITHUB_SHA: 'aaa', RUN_URL: 'url', WAITING: 'success', ANY: 'true', PASSED: '', EXTENSION: 'success', SERVER: 'success', CLIENTS: 'success' };
  // Answers main's head and the number of the open issue; says every other call.
  const gh = (open) => `gh() { case "$*" in *git/ref/heads/main*) echo aaa ;; *issues?state=open*) echo "${open}" ;; *) echo "gh $1 $2 $3" ;; esac; }`;
  assert.match(runStep(script, { ...env, IMAGE: 'failure' }, gh('')).said, /^gh issue create /m);
  assert.match(runStep(script, { ...env, IMAGE: 'success' }, gh('7')).said, /^gh issue close 7$/m);
  const skipped = { PASSED: 'true', EXTENSION: 'skipped', SERVER: 'skipped', CLIENTS: 'skipped', IMAGE: 'skipped' };
  assert.doesNotMatch(runStep(script, { ...env, ...skipped }, gh('7')).said, /^gh issue /m, 'a skipped night leaves the issue as it is');
});

const NIGHT = { extension: 'full · extension', server: 'full · server', clients: 'full · clients', image: 'preview · server image' };

/** The answer of full-run-passed.mjs for these check runs of one commit, each `[name, conclusion, minute, run]` (null: still running). */
function alreadyPassed(runs, { slug = 'github-actions', total = runs.length } = {}) {
  const checkRuns = runs.map(([name, conclusion, minute = 0, run = 1]) => ({
    name, conclusion, status: conclusion === null ? 'in_progress' : 'completed', app: { slug }, html_url: 'url', check_suite: { id: run },
    started_at: new Date(minute * 60_000).toISOString(), completed_at: conclusion === null ? null : new Date((minute + 1) * 60_000).toISOString(),
  }));
  const done = spawnSync('bash', ['-c', 'set -o pipefail; node "$SCRIPT" <(printf %s "$PAGES") | cat'], {
    env: { PATH: process.env.PATH, GITHUB_OUTPUT: '/dev/stdout', SCRIPT: join(REPO, '.github', 'scripts', 'full-run-passed.mjs'), PAGES: JSON.stringify([{ total_count: total, check_runs: checkRuns }]) },
    encoding: 'utf8', timeout: 30_000,
  });
  assert.ifError(done.error);
  return { code: done.status, passed: /^passed=(.*)$/m.exec(done.stdout)?.[1] };
}

test('a night is skipped only when every suite really ran, passed and published on this commit', () => {
  const suites = [[`${NIGHT.extension} / typecheck · test · package`, 'success', 1], [`${NIGHT.server} / build · test`, 'success', 1], [`${NIGHT.clients} / clients · build · test (ubuntu-latest)`, 'success', 1]];
  const published = [`${NIGHT.image} / build · smoke · publish`, 'success', 9];
  const skippedNight = Object.values(NIGHT).map((name) => [name, 'skipped', 20, 2]);
  assert.equal(alreadyPassed(skippedNight).passed, 'false', 'suites that were skipped are not a pass');
  assert.equal(alreadyPassed([...suites, published]).passed, 'true');
  assert.equal(alreadyPassed([...suites, published, ...skippedNight]).passed, 'true', 'a skipped night after the pass changes nothing');
  assert.equal(alreadyPassed([['build · test', 'success'], ['typecheck · test · package', 'success']]).passed, 'false', 'a fast push run');
  assert.equal(alreadyPassed([...suites, [NIGHT.image, 'skipped', 9]]).passed, 'false', 'suites passed, no preview');
  assert.equal(alreadyPassed([...suites, [published[0], 'failure', 9]]).passed, 'false', 'suites passed, the preview failed');
  assert.equal(alreadyPassed([...suites, published, [`${NIGHT.server} / build · test`, 'failure', 30, 2]]).passed, 'false', 'a later full run failed');
  assert.equal(alreadyPassed([...suites, published, ['suites · server / build · test', 'failure', 5, 2]]).passed, 'false', 'a release failed between the suites and the preview');
  assert.equal(alreadyPassed([[`${NIGHT.server} / build · test`, 'failure', -30, 2], ...suites, published]).passed, 'true', 'an older failure is outweighed');
  assert.equal(alreadyPassed([[`${NIGHT.server} / build · test`, 'failure', 0], ...suites, published]).passed, 'true', 'a failed attempt that was re-run');
  assert.equal(alreadyPassed([published, ['suites · server / build · test', null, 30, 2]]).passed, 'false', 'a later full run is still going');
  assert.equal(alreadyPassed([published], { slug: 'somebody-else' }).passed, 'false', 'another app may use any name');
  assert.deepEqual(alreadyPassed([published], { total: 2 }), { code: 2, passed: undefined }, 'half an answer is no answer');
  assert.deepEqual(alreadyPassed([[...published, null]]), { code: 2, passed: undefined }, 'a check run of no known run');
});

test('nightly.yml: the skip is for a scheduled night with an answer, and its names are the ones the proof is looked up by', () => {
  const nightly = read('nightly.yml');
  const jobs = jobBlocks(nightly);
  for (const [job, name] of Object.entries(NIGHT)) assert.equal(jobKey(jobs.get(job), 'name'), name);
  assert.match(read('docker.yml'), /\n {4}name: \$\{\{ inputs\.publish && 'build · smoke · publish' \|\| 'build · smoke' \}\}\n/);
  for (const job of ['extension', 'server', 'clients']) {
    assert.equal(jobKey(jobs.get(job), 'if'), "needs.waiting.outputs.any == 'true' && needs.waiting.outputs.passed != 'true'");
  }
  // A manual run never asks, and a step that failed says nothing: both leave `passed` empty, and the suites run.
  assert.match(nightly, /\n {8}id: passed\n {8}if: github\.event_name == 'schedule' && steps\.count\.outputs\.any == 'true'\n {8}continue-on-error: true\n/);
});
