// Two things every CI job that runs the tests needs, read from the workflows themselves. The C# service-defaults executable starts `node`
// (the Windows handoff test), and the extension's leftovers wrapper loads an ES module with `require()`, which Node 20.19 or 22.12 and later
// do, so a job that runs that executable sets up Node 22 first.
//
// "A check that only runs during a release has never run": the workflows are read here, in the ordinary suite, job by job.
// And a scan that matches nothing passes for ever, so it has a companion: it must find the jobs known to run the tests.
import assert from 'node:assert/strict';
import * as fs from 'node:fs';
import * as path from 'node:path';
import { test } from 'node:test';
import { REPO } from './repoFiles';

const WORKFLOWS = path.join(REPO, '.github', 'workflows');

/** What runs the extension's unit tests: the npm script, the runner, or `node --test` over the compiled folder (SonarCloud, through c8). */
const RUNS_UNIT_TESTS = /\bnpm test\b|scripts\/run-tests\.mjs|\bnode --test\b/;
/** What runs a scenario harness: an `itest:` alias, the runner of all of them, a `*-itest.cjs` script, the bench. */
const RUNS_HARNESS = /\bitest:|run-itests\.mjs|-itest\.cjs|tree-perf-bench/;
/** What runs a C# test executable: the built runner of one of the five xUnit v3 projects (`dotnet test` has no host here). */
const RUNS_CSHARP_TESTS = /tests\/bin\/(?:Debug|Release)\//;
/** What runs the one C# executable that starts `node`: the shared service-defaults tests, where the copied leftovers tests compile. */
const RUNS_NODE_TESTS = /src_service_defaults\/tests\/bin\/(?:Debug|Release)\//;
/** The repository's one way of setting up Node for CI: the pinned action, with the 22.x line (Node 20.19 or 22.12 and later load an ES module with require()). */
const SETS_UP_NODE_22 = /uses:\s*actions\/setup-node@\S+[^\n]*\n\s*with:\s*\n\s*node-version:\s*['"]?22\.x['"]?/;
/** `[job, text]` of each job under `jobs:`: a job starts at a two-space key and runs to the next one. */
function jobsOf(lines: string[]): Array<[string, string]> {
  const found: Array<[string, string[]]> = [];
  for (const line of lines.slice(lines.indexOf('jobs:') + 1)) { // no `jobs:` means index -1 + 1 = 0: the whole file, which has no two-space keys that are jobs
    const key = /^  ([A-Za-z0-9_-]+):\s*$/.exec(line);
    if (key !== null) found.push([key[1], []]);
    else found.at(-1)?.[1].push(line);
  }
  return found.map(([name, text]) => [name, text.join('\n')]);
}

/** `[file, job, text]` of every job of every workflow. */
function jobs(): Array<[string, string, string]> {
  return fs
    .readdirSync(WORKFLOWS)
    .filter((name) => name.endsWith('.yml'))
    .flatMap((file) => jobsOf(fs.readFileSync(path.join(WORKFLOWS, file), 'utf8').split(/\r?\n/)).map(([job, text]): [string, string, string] => [file, job, text]));
}

const withoutComments = (text: string): string => text.split('\n').filter((line) => !/^\s*#/.test(line)).join('\n');

/** Does this job run the service-defaults executable without setting up Node 22 BEFORE the first such command? */
function lacksNodeFirst(text: string): boolean {
  const live = withoutComments(text);
  const tests = live.search(RUNS_NODE_TESTS);
  if (tests < 0) return false;
  const setup = live.search(SETS_UP_NODE_22);
  return setup < 0 || setup > tests;
}

test('every job that runs the service-defaults test executable sets up Node 22 first [E2.3 S1.5 b]', () => {
  const missing = jobs()
    .filter(([, , text]) => lacksNodeFirst(text))
    .map(([file, job]) => `${file}:${job}`);

  assert.deepEqual(missing, [], 'these jobs run CredsForDevs.ServiceDefaults.Tests with no actions/setup-node 22.x before it, so the image\'s own Node decides');
});

test('the scan still finds the jobs known to run a C# test executable, so it cannot pass for matching nothing [E2.3 S1.5]', () => {
  const running = jobs().filter(([, , text]) => RUNS_CSHARP_TESTS.test(withoutComments(text))).map(([file, job]) => `${file}:${job}`);

  for (const known of ['ci-server.yml:build-test', 'sonarcloud.yml:sonar', 'ci-clients.yml:build-test', 'release.yml:cli-binaries', 'release.yml:mcp-binaries']) {
    assert.ok(running.includes(known), `${known} is not recognised as a job that runs a C# test executable (found: ${running.join(', ')})`);
  }
  const node = jobs().filter(([, , text]) => RUNS_NODE_TESTS.test(withoutComments(text))).map(([file, job]) => `${file}:${job}`);
  assert.ok(node.length >= 2, `fewer than two jobs are recognised as running the service-defaults executable (found: ${node.join(', ')})`);
});

test('the service-defaults executable with no Node 22 before it is a job that lacks Node [E2.3 S1.5 b]', () => {
  const run = '      - run: ./src_service_defaults/tests/bin/Release/net10.0/CredsForDevs.ServiceDefaults.Tests';
  const node = ['      - uses: actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0', '        with:', '          node-version: 22.x'].join('\n');
  const node20 = node.replace('22.x', '20.x');

  assert.equal(lacksNodeFirst(run), true, 'no setup at all');
  assert.equal(lacksNodeFirst([run, node].join('\n')), true, 'the setup below the executable');
  assert.equal(lacksNodeFirst([node20, run].join('\n')), true, 'another Node line is no pin');
  assert.equal(lacksNodeFirst([node, run].join('\n')), false, 'the companion: Node 22 before the executable');
  assert.equal(lacksNodeFirst('      - run: ./src_cli/tests/bin/Release/net10.0/CredsCli.Tests'), false, 'the other executables start no node');
});

test('the scan still finds the jobs known to run the unit tests, so it cannot pass for matching nothing', () => {
  const running = jobs().filter(([, , text]) => RUNS_UNIT_TESTS.test(withoutComments(text))).map(([file, job]) => `${file}:${job}`);

  for (const known of ['ci-extension.yml:build-test', 'ci-extension.yml:runner-windows', 'release.yml:extension', 'sonarcloud.yml:sonar']) {
    assert.ok(running.includes(known), `${known} is not recognised as a job that runs the unit tests (found: ${running.join(', ')})`);
  }
});

test('the scan still finds the jobs known to run a harness, so it cannot pass for matching nothing', () => {
  const running = jobs().filter(([, , text]) => RUNS_HARNESS.test(withoutComments(text))).map(([file, job]) => `${file}:${job}`);

  for (const known of ['ci-extension.yml:build-test', 'ci-server.yml:build-test']) {
    assert.ok(running.includes(known), `${known} is not recognised as a job that runs a harness (found: ${running.join(', ')})`);
  }
});
