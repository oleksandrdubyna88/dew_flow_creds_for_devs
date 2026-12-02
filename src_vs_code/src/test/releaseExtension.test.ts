import * as assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { ownedDir } from '../../scripts/lib/leftovers.cjs';
import { envOf, header, job, jobBlock, jobKey, jobsOf, needsOf, readWorkflow, runOf, stepKey, stepNamed, stepsOf, uploadsOf, withKey, workflowFiles } from './workflowShape';
import type { Step } from './workflowShape';

/**
 * T0 of todo/PLAN_marketplace_entra_publish_E1.md (E1.1): the shape of the extension release.
 *
 * <p>The extension's release is three jobs. `extension` builds, tests, packages and uploads the `.vsix`; `extension-marketplace` (in the
 * environment `marketplace`) is the ONLY place that publishes, and it ends at the gallery gate; `extension-release` makes the GitHub release
 * public and needs both. The cornerstone is the tag guard: every `vsce publish` carries the tag condition in its own `if:`, so a
 * `workflow_dispatch` on a BRANCH is a dry run that publishes nothing (D3). The guard reads the ref only: a dispatch on an `extension-v*` tag
 * ref passes it and can publish that tagged version, so nobody dispatches on a tag (an event-aware guard is proposed in the plan, §8). A guard that nobody has seen work is a request, so the steps' scripts are RUN here
 * (with `npx` and `node` replaced by functions, in a cleared environment), and the wiring that only GitHub can evaluate (an expression, a pin,
 * an order) is pinned by reading the text.</p>
 *
 * <p>What this does not prove: that the real runner evaluates the `if:` lines as read here (V0 does: a dispatch on `main` must publish nothing,
 * and V8 is the first real tag), and that the Marketplace accepts the upload (only a real publish shows that).</p>
 */

const TAG = "startsWith(github.ref, 'refs/tags/extension-v')";
const ON_PAT = "steps.mode.outputs.path == 'pat'";
/** A step is pinned when its `uses:` is `owner/repo@<40 hex>` with the release it was resolved from in a comment. */
const PINNED = /^[\w.-]+\/[\w.-]+@[0-9a-f]{40} # v\d+\.\d+\.\d+$/;
const REPORT_ONLY_EXPRESSION = "${{ !startsWith(github.ref, 'refs/tags/extension-v') && '--report-only' || '' }}";

const jobs = jobsOf(readWorkflow());
const upload = job(jobs, 'extension');
const marketplace = job(jobs, 'extension-marketplace');
const release = job(jobs, 'extension-release');
const steps = stepsOf(marketplace);

const stepAt = (name: string): number => steps.findIndex((s) => s.name === name);
const stepsRunning = (pattern: RegExp, from: Step[] = steps): Step[] => from.filter((s) => pattern.test(runOf(s) ?? ''));

/** A step's `run:` joined across `\` continuations, so a command is one line. */
const commandsOf = (step: Step): string => (runOf(step) ?? '').replace(/\\\n\s*/g, ' ');

interface Ran {
  readonly status: number | null;
  readonly out: string;
}

const FAKES = [
  'npx() { printf "npx %s\\n" "$*"; return "${FAKE_NPX_EXIT:-0}"; }',
  'git() { printf "git %s\\n" "$*"; return "${FAKE_GIT_EXIT:-0}"; }',
  'node() { case "$1" in',
  '  --version) echo "${FAKE_NODE_VERSION-v22.11.0}" ;;',
  '  -p) case "$2" in *publisher*) echo remsoftdev ;; *) echo 9.9.9 ;; esac ;;',
  '  *) printf "node %s\\n" "$*" ;; esac; }',
].join('\n');
const PATH_OF_TESTS = process.env['PATH'] ?? '';

/** What a step wrote to its `GITHUB_OUTPUT` file; nothing for the null device. */
const writtenTo = (file: string): string => (fs.existsSync(file) && fs.statSync(file).isFile() ? fs.readFileSync(file, 'utf8') : '');

/**
 * Runs a step's script the way the runner does (`bash -e`), with a cleared environment, a bound, and `npx`, `node` and `git` as functions that say
 * what they were asked and answer from the environment. Nothing here reaches the network. `GITHUB_OUTPUT` is a file when the caller gives one (an
 * owned folder: a pipe of this process cannot be opened by name), and what the step wrote there is appended to `out`.
 */
function runStep(step: Step, env: Record<string, string>, outputFile = '/dev/null'): Ran {
  const done = spawnSync('bash', ['--noprofile', '--norc', '-e', '-c', `${FAKES}\n${runOf(step) ?? ''}`], {
    env: { PATH: PATH_OF_TESTS, GITHUB_OUTPUT: outputFile, GITHUB_SHA: 'abc123', ...env },
    encoding: 'utf8',
    timeout: 20000,
  });
  return { status: done.status, out: `${done.stdout}${done.stderr}${writtenTo(outputFile)}` };
}

test('the parser sees the three jobs of the extension release, and the steps of the Marketplace job in the order the plan gives', () => {
  // A parser that found nothing would let every assertion below pass over an empty list.
  assert.deepEqual(
    steps.map((s) => s.name ?? s.uses?.split('@')[0]),
    [
      'actions/checkout',
      'The commit is on main',
      'actions/setup-node',
      'Node 22 is what runs',
      'Install',
      'actions/download-artifact',
      'Choose the publish path',
      'The stored PAT authenticates',
      'Publish to the Marketplace with the stored PAT',
      "The gallery serves this run's package",
    ],
  );
  assert.ok(stepsOf(upload).length > 8 && stepsOf(release).length >= 4, 'the other two jobs have their steps');
});

test('`vsce publish` appears only in extension-marketplace: not in the build job, the release job, or any other workflow', () => {
  const found: string[] = [];
  for (const file of workflowFiles()) {
    for (const [name, body] of jobsOf(readWorkflow(file))) {
      if (/\bvsce\s+publish\b/.test(body)) {
        found.push(`${file}:${name}`);
      }
    }
  }
  assert.deepEqual(found, ['release.yml:extension-marketplace'], 'the one place that publishes (and the scan still finds it)');
});

/** One publish step holds the tag condition, `--skip-duplicate` and the packaged file. */
function assertPublishGuarded(step: Step): void {
  const condition = stepKey(step.text, 'if') ?? '';
  const command = /vsce publish[^\n]*/.exec(commandsOf(step))?.[0] ?? '';
  assert.ok(condition.includes(TAG), `${step.name}: the \`if:\` must hold ${TAG} (a dispatch is a dry run): ${condition}`);
  assert.match(command, /--skip-duplicate\b/, `${step.name}: a re-run of a published version must pass the publish step`);
  assert.match(command, /--packagePath creds-for-devs\.vsix\b/, `${step.name}: it publishes the build's artifact, never a rebuild`);
}

test('every step that runs `vsce publish` has the tag condition in its own `if:`, `--skip-duplicate` and the packaged file', () => {
  const publishing = stepsRunning(/\bvsce\s+publish\b/);
  assert.equal(publishing.length, 1, 'one publish step until the Entra path (S2) adds its own');
  publishing.forEach(assertPublishGuarded);
});

/** `file:job:step` of every step that reads the stored PAT, in every workflow; a job that reads it outside a step is a failure. */
function patHolders(): string[] {
  return workflowFiles().flatMap((file) =>
    [...jobsOf(readWorkflow(file))].flatMap(([name, body]) => {
      assert.ok(/^ {4}steps:/m.test(body) || !body.includes('secrets.VSCE_PAT'), `${file}:${name} reads the PAT outside a step`);
      const held = /^ {4}steps:/m.test(body) ? stepsOf(body).filter((s) => s.text.includes('secrets.VSCE_PAT')) : [];
      return held.map((s) => `${file}:${name}:${s.name}`);
    }),
  );
}

test('the stored PAT is read by the two `pat` steps only, in no other step, job or workflow', () => {
  assert.deepEqual(patHolders(), [
    'release.yml:extension-marketplace:The stored PAT authenticates',
    'release.yml:extension-marketplace:Publish to the Marketplace with the stored PAT',
  ]);
  for (const name of ['The stored PAT authenticates', 'Publish to the Marketplace with the stored PAT']) {
    const step = stepNamed(steps, name);
    assert.ok((stepKey(step.text, 'if') ?? '').includes(ON_PAT), `${name} runs on the path pat only`);
    assert.deepEqual(envOf(step), { VSCE_PAT: '${{ secrets.VSCE_PAT }}' }, `${name}: the PAT is in THIS step's env only`);
  }
  assert.doesNotMatch(runOf(stepNamed(steps, 'Choose the publish path')) ?? '', /VSCE_PAT/);
});

test('the build job `extension` keeps its name, holds contents: read, uploads extension-vsix after Package, and publishes nothing', () => {
  assert.equal(jobKey(upload, 'name'), 'publish extension', 'workflowMount.test.ts finds the job by this name');
  assert.deepEqual(jobBlock(upload, 'permissions'), { contents: 'read' }, 'it no longer writes the release');
  assert.deepEqual(jobBlock(upload, 'outputs'), { version: '${{ steps.version.outputs.version }}' }, 'the title of the release reads this from another job');
  const built = stepsOf(upload);
  const uploads = uploadsOf(built);
  assert.equal(uploads.length, 1);
  assert.equal(withKey(uploads[0]!, 'name'), 'extension-vsix');
  assert.equal(withKey(uploads[0]!, 'path'), 'src_vs_code/creds-for-devs.vsix');
  assert.ok(built.indexOf(uploads[0]!) > built.indexOf(stepNamed(built, 'Package')), 'the artifact is uploaded after the package step, before anything publishes');
  assert.equal(built.some((s) => /gh release|vsce publish|GH_TOKEN/.test(s.text)), false, 'no publish and no release step is left in the build job');
});

test('extension-marketplace runs in the environment marketplace, with read-only contents, when the build job does, and after it', () => {
  assert.equal(jobKey(marketplace, 'environment'), 'marketplace');
  assert.deepEqual(jobBlock(marketplace, 'permissions'), { contents: 'read' }, 'S2 adds id-token: write here, and only here');
  assert.deepEqual(needsOf(marketplace), ['extension']);
  assert.equal(jobKey(marketplace, 'if'), jobKey(upload, 'if'), 'the same `if:` as the build job');
  assert.ok(Number(jobKey(marketplace, 'timeout-minutes')) >= 15, 'it has a ceiling that holds the gate\'s ten minutes of asking');
  assert.ok(jobKey(release, 'timeout-minutes') !== undefined, 'every new job has timeout-minutes');
});

test('both new jobs work in src_vs_code and download the artifact into it', () => {
  for (const [name, body] of [['extension-marketplace', marketplace], ['extension-release', release]] as const) {
    assert.match(body, /^ {4}defaults:\n {6}run:\n {8}working-directory: src_vs_code$/m, `${name} runs its commands in src_vs_code`);
    const downloads = stepsOf(body).filter((s) => s.uses?.startsWith('actions/download-artifact@'));
    assert.equal(downloads.length, 1, `${name} downloads the artifact once`);
    assert.equal(withKey(downloads[0]!, 'name'), 'extension-vsix');
    assert.equal(withKey(downloads[0]!, 'path'), 'src_vs_code', `${name}: the file lands where the commands look for it`);
  }
});

test('the Marketplace job has exactly one checkout, with the whole history, and the provenance check comes right after it, before anything is installed', () => {
  const checkouts = steps.filter((s) => s.uses?.startsWith('actions/checkout@'));
  assert.equal(checkouts.length, 1, 'a second checkout would clean node_modules and the downloaded .vsix away');
  assert.equal(withKey(checkouts[0]!, 'fetch-depth'), '0', 'a depth-1 clone cannot show that a tag behind the tip of main is an ancestor');
  assert.equal(withKey(checkouts[0]!, 'persist-credentials'), 'false');
  const at = steps.indexOf(checkouts[0]!);
  const provenance = steps[at + 1]!;
  assert.equal(provenance.name, 'The commit is on main', 'right after the checkout');
  assert.ok(commandsOf(provenance).includes('git merge-base --is-ancestor "$GITHUB_SHA" origin/main'));
  assert.ok(steps.indexOf(provenance) < stepAt('Install'), 'before anything is installed');
});

test('provenance is red for a commit that git says is not on main, and green for one that is', () => {
  const step = stepNamed(steps, 'The commit is on main');

  const green = runStep(step, {});
  const red = runStep(step, { FAKE_GIT_EXIT: '1' });

  assert.equal(green.status, 0, green.out);
  assert.ok(green.out.includes('git merge-base --is-ancestor abc123 origin/main'), 'it asks git about the commit of the run and the branch main');
  assert.equal(red.status, 1, 'a commit that is not an ancestor of origin/main stops the job');
  assert.ok(red.out.includes('is not on main'), red.out);
});

test('Node 22 is set up with the pin of the build job, before npm ci, and its version is checked straight after: red unless v22.', () => {
  const pinOf = (list: Step[]): string => list.find((s) => s.uses?.startsWith('actions/setup-node@'))?.uses ?? '';
  const setup = steps.find((s) => s.uses?.startsWith('actions/setup-node@'))!;
  assert.equal(setup.uses, pinOf(stepsOf(upload)), 'the same commit as the build job: each job has its own runner');
  assert.match(setup.uses ?? '', PINNED);
  assert.equal(withKey(setup, 'node-version'), '22.x', 'vsce 4.1.0 needs Node 22 or newer');
  assert.equal(withKey(setup, 'cache'), undefined, 'no cache input: nothing here is restored');
  assert.equal(steps.indexOf(setup) + 1, stepAt('Node 22 is what runs'), 'the check comes directly after the setup');
  assert.ok(stepAt('Node 22 is what runs') < stepAt('Install'));
  const check = stepNamed(steps, 'Node 22 is what runs');
  assert.equal(stepKey(check.text, 'if'), undefined, 'on every run, the dry run too');
  for (const [version, status] of [['v22.11.0', 0], ['v22.0.0', 0], ['v20.19.0', 1], ['v24.1.0', 1], ['v220.1.0', 1], ['', 1]] as const) {
    const ran = runStep(check, { FAKE_NODE_VERSION: version });
    assert.equal(ran.status, status, `node ${JSON.stringify(version)}: ${ran.out}`);
    assert.ok(ran.out.includes(`node ${version}`) || version === '', 'the version is printed');
  }
});

const usesOf = (list: Step[], prefix: string): string | undefined => list.find((s) => s.uses?.startsWith(prefix))?.uses;

test('the install is `npm ci --ignore-scripts`, and every npx of the new jobs refuses to download', () => {
  assert.equal(runOf(stepNamed(steps, 'Install')), 'npm ci --ignore-scripts');
  const loose = [...steps, ...stepsOf(release)].flatMap((s) => (runOf(s) ?? '').split('\n').filter((l) => /\bnpx\b/.test(l) && !/\bnpx --no-install\b/.test(l)));
  assert.deepEqual(loose, [], 'a plain npx would fetch whatever is newest');
  assert.equal(stepsRunning(/\bnpx --no-install vsce\b/).length, 2, 'the scan finds the two vsce steps, so it cannot pass for matching nothing');
});

test('every `uses:` of the new jobs is pinned by the commit of a release, and the download is the pin the file already uses', () => {
  const used = [...steps, ...stepsOf(release)].filter((x) => x.uses !== undefined);
  assert.ok(used.length >= 6, 'the scan finds the actions of both jobs');
  used.forEach((s) => assert.match(s.uses ?? '', PINNED, `${s.uses} must be pinned by the commit of a release`));
  assert.equal(usesOf(steps, 'actions/download-artifact@'), usesOf(stepsOf(job(jobs, 'server-release')), 'actions/download-artifact@'));
});

test('`mode` takes unset as pat, accepts pat and manual, and is red for entra (until S2) and for every other value', (t) => {
  const mode = stepNamed(steps, 'Choose the publish path');
  assert.equal(stepKey(mode.text, 'id'), 'mode');
  assert.deepEqual(envOf(mode), { MARKETPLACE_AUTH: '${{ vars.MARKETPLACE_AUTH }}' }, 'read from the environment\'s variable, never from a secret');
  const dir = ownedDir(t, 'mode-outputs');
  let calls = 0;
  const outputOf = (value: string): Ran => runStep(mode, { MARKETPLACE_AUTH: value }, path.join(dir, `out-${(calls += 1)}`));
  for (const [value, path] of [['', 'pat'], ['pat', 'pat'], ['manual', 'manual']] as const) {
    const ran = outputOf(value);
    assert.equal(ran.status, 0, `${JSON.stringify(value)}: ${ran.out}`);
    assert.match(ran.out, new RegExp(`^path=${path}$`, 'm'), `${JSON.stringify(value)} takes the path ${path}`);
    assert.ok(ran.out.includes(`the publish path is ${path}`), 'the path is printed as a notice');
  }
  const entra = outputOf('entra');
  assert.equal(entra.status, 1);
  assert.ok(entra.out.includes('not built yet'), entra.out);
  for (const value of ['PAT', ' pat', 'pat ', 'token', 'trusted', 'none', 'true']) {
    const ran = outputOf(value);
    assert.equal(ran.status, 1, `${JSON.stringify(value)} must be refused`);
    assert.ok(ran.out.includes('pat, entra, manual'), 'the message lists the accepted values');
    assert.doesNotMatch(ran.out, /^path=/m, 'a refused value sets no path');
  }
});

test('the `pat` steps are red without the secret, run the commands of the plan with it, and say what to do when the publish fails', () => {
  const verify = stepNamed(steps, 'The stored PAT authenticates');
  const publish = stepNamed(steps, 'Publish to the Marketplace with the stored PAT');
  for (const step of [verify, publish]) {
    const bare = runStep(step, { VSCE_PAT: '' });
    assert.equal(bare.status, 1, `${step.name}: a missing secret is red, as today`);
    assert.ok(bare.out.includes('VSCE_PAT secret is not set'), bare.out);
    assert.doesNotMatch(bare.out, /^npx /m, 'nothing was started');
  }
  const verified = runStep(verify, { VSCE_PAT: 'tok' });
  assert.equal(verified.status, 0);
  assert.ok(verified.out.includes('npx --no-install vsce verify-pat remsoftdev --pat tok'), verified.out);

  const published = runStep(publish, { VSCE_PAT: 'tok' });
  assert.equal(published.status, 0);
  assert.ok(published.out.includes('npx --no-install vsce publish --skip-duplicate --packagePath creds-for-devs.vsix --pat tok'), published.out);
  assert.match(published.out, /::warning::.*stored PAT, the dated rollback/, 'every run of this step prints the warning');

  const failed = runStep(publish, { VSCE_PAT: 'tok', FAKE_NPX_EXIT: '1' });
  assert.equal(failed.status, 1, 'a failed publish is red');
  assert.ok(failed.out.includes('If this is a 401 or a 403, the stored PAT is retired or expired'), failed.out);
});

test('the `manual` path has no upload step: every step that runs vsce is on the path pat', () => {
  const vsce = stepsRunning(/\bnpx\b[^\n]*\bvsce\b/);
  assert.equal(vsce.length, 2);
  for (const step of vsce) {
    assert.ok((stepKey(step.text, 'if') ?? '').includes(ON_PAT), `${step.name} must run on the path pat only`);
  }
  assert.equal(steps.some((s) => /manual/.test(stepKey(s.text, 'if') ?? '')), false, 'nothing branches on manual: the person uploaded, the gate checks');
});

test('the gallery gate is the last step, has no `if:` on the path, reads no `.versions[0]`, and gets the version of the build job on a tag', () => {
  const gate = steps[steps.length - 1]!;
  assert.equal(gate.name, "The gallery serves this run's package");
  assert.equal(stepKey(gate.text, 'if'), undefined, 'no `if:` at all: it runs on every path, and `extension-release` needs it green');
  assert.deepEqual(envOf(gate), { VERSION: '${{ needs.extension.outputs.version }}', REPORT_ONLY: REPORT_ONLY_EXPRESSION });
  assert.match(commandsOf(gate), /node scripts\/gallery-identity\.cjs --version "\$\{VERSION\}" --package creds-for-devs\.vsix/);
  assert.equal(/\.versions\s*\[/.test(marketplace), false, 'the newest version of anything is never read');
  assert.equal(marketplace.split('--report-only').length - 1, 1, '--report-only is written once, in the negated tag condition');
  assert.ok(REPORT_ONLY_EXPRESSION.includes(`!${TAG}`), 'the flag has the negation of the publish step\'s tag condition');
  assert.ok(Number(stepKey(gate.text, 'timeout-minutes')) >= 11, 'the step has a ceiling above the gate\'s ten minutes');
});

test('the gate step asks for the tagged version on a tag, for the manifest\'s version with --report-only on a dispatch, and is red with no version on a tag', () => {
  const gate = steps[steps.length - 1]!;
  const onTag = runStep(gate, { VERSION: '1.2.3', REPORT_ONLY: '' });
  assert.equal(onTag.status, 0, onTag.out);
  assert.match(onTag.out, /^node scripts\/gallery-identity\.cjs --version 1\.2\.3 --package creds-for-devs\.vsix$/m);
  assert.doesNotMatch(onTag.out, /report-only/, 'a tag asserts: no --report-only');

  const dry = runStep(gate, { VERSION: '', REPORT_ONLY: '--report-only' });
  assert.equal(dry.status, 0, dry.out);
  assert.match(dry.out, /^node scripts\/gallery-identity\.cjs --version 9\.9\.9 --package creds-for-devs\.vsix --report-only$/m, 'the manifest\'s version (the fake node says 9.9.9)');

  const lost = runStep(gate, { VERSION: '', REPORT_ONLY: '' });
  assert.equal(lost.status, 1, 'on a tag a missing version is red, never the manifest\'s');
  assert.doesNotMatch(lost.out, /^node scripts\/gallery-identity/m, 'no gate was started');
});

test('no `run:` of the three extension jobs holds an expression: a value reaches a script through `env:`, never pasted into its source', () => {
  const scripts = [upload, marketplace, release].flatMap((body) => stepsOf(body).map((s) => runOf(s) ?? ''));
  assert.ok(scripts.filter((r) => r !== '').length >= 15, 'the scan reads the scripts of the three jobs');
  assert.deepEqual(scripts.filter((r) => r.includes('${{')), [], 'an expression in a run: is pasted into the shell source before bash parses it');
});

test('extension-release needs both jobs, runs on a tag only with contents: write, and titles the release from the build job\'s output', () => {
  assert.deepEqual(needsOf(release).sort(), ['extension', 'extension-marketplace'], 'a failed publish never makes the release public');
  assert.equal(jobKey(release, 'if'), TAG);
  assert.deepEqual(jobBlock(release, 'permissions'), { contents: 'write' });
  const releasing = stepsOf(release);
  const title = stepsRunning(/gh release edit/, releasing);
  assert.equal(title.length, 1);
  assert.ok(commandsOf(title[0]!).includes('--title "CredsForDevs ${VERSION}"'), 'the title reads the build job\'s output through the environment');
  assert.equal(releasing.some((s) => s.text.includes('steps.version')), false, 'another job\'s step cannot be read');
  assert.ok(commandsOf(title[0]!).includes('--draft=false') && commandsOf(title[0]!).includes('--notes-file RELEASE_NOTES.md'));
  assert.deepEqual(envOf(title[0]!), { GH_TOKEN: '${{ secrets.GITHUB_TOKEN }}', VERSION: '${{ needs.extension.outputs.version }}' });
  const setup = releasing.find((s) => s.uses?.startsWith('actions/setup-node@'));
  assert.equal(setup?.uses, stepsOf(upload).find((s) => s.uses?.startsWith('actions/setup-node@'))?.uses, 'the notes step runs node');
  assert.equal(withKey(setup!, 'node-version'), '22.x');
  assert.ok(releasing.findIndex((s) => s.uses?.startsWith('actions/download-artifact@')) < releasing.indexOf(title[0]!), 'the artifact is there before the upload');
  assert.ok(header(readWorkflow()).includes('workflow_dispatch'), 'the dispatch input `target: extension` still exists');
});
