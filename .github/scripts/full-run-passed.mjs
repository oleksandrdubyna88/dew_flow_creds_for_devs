#!/usr/bin/env node
// full-run-passed.mjs — did every suite already pass on this commit, and is its preview published? (nightly.yml, #511; as coai's)
//
//   gh api --method GET --paginate --slurp "repos/<owner>/<repo>/commits/<sha>/check-runs" -f filter=all -f per_page=100 > runs.json
//   node .github/scripts/full-run-passed.mjs runs.json
//
// Exit 0  a decision: `passed: true|false` with its reason; under Actions also `passed=true|false` in $GITHUB_OUTPUT.
// Exit 2  the answer is not what it should be, or not all of it. Nothing is written, and the nightly runs the suites.
//
// THE PROOF is one check run: the publishing job of nightly.yml's `image`. It needs all three FULL suites and has no status function, so it
// ran only because they passed, and it is green only when `:sha-<commit>` and `:edge` are published. When it is skipped, GitHub leaves a
// skipped `preview · server image` and nothing of this name, however green the run is; a fast push run has no such job at all. A release's
// own suites are not enough: a release publishes no preview. If one of the names changes, the proof is not found and the suites run. They
// also run when GitHub no longer lists it: the endpoint answers for the commit's 1000 most recent check suites.
import * as fs from 'node:fs';

const PROOF = 'preview · server image / build · smoke · publish';

/** Everything a FULL run leaves on a commit: the nightly's suites and preview, and the suites of a release. */
const OF_A_FULL_RUN = /^(full|suites|preview) · /;

const started = (run) => Date.parse(run.started_at);
const ended = (run) => Date.parse(run.completed_at);

/** The decision over the commit's check runs. The proof that started last decides, a newer failure outweighs it, every doubt is false. */
function decide(checkRuns) {
  const runs = checkRuns.filter((run) => run.app?.slug === 'github-actions' && OF_A_FULL_RUN.test(run.name));
  if (runs.some((run) => !Number.isInteger(run.check_suite?.id))) throw new TypeError('a check run that names no check suite');
  const proofs = runs.filter((run) => run.name === PROOF);
  if (proofs.length === 0) return { passed: false, why: 'no full run published this commit' };
  if (runs.some((run) => run.status !== 'completed' || Number.isNaN(started(run)) || Number.isNaN(ended(run)))) {
    return { passed: false, why: 'a full run on this commit has not finished' };
  }
  const latest = Math.max(...proofs.map(started));
  const proof = proofs.filter((run) => started(run) === latest);
  if (proof.some((run) => run.conclusion !== 'success')) {
    return { passed: false, why: `the last preview of this commit was not published: ${proof[0].html_url}` };
  }
  // Newer than the proof: in its own run (one check suite), a job that started after it (a re-run); in another run, a job that ended after
  // the proof's run began, because that run may have tested the same suite before it.
  const own = new Set(proof.map((run) => run.check_suite.id));
  const began = Math.min(...runs.filter((run) => own.has(run.check_suite.id)).map(started));
  const isNewer = (run) => (own.has(run.check_suite.id) ? started(run) > latest : ended(run) >= began);
  const newer = runs.find((run) => !['success', 'skipped'].includes(run.conclusion) && isNewer(run));
  if (newer !== undefined) return { passed: false, why: `a newer full run did not pass: ${newer.name}, ${newer.conclusion} ${newer.html_url}` };
  return { passed: true, why: `every suite passed on this commit and its preview is published: ${proof[0].html_url}` };
}

/** Every check run of the slurped pages; throws when the answer has another shape or is not complete. */
function checkRunsOf(pages) {
  if (!Array.isArray(pages) || pages.length === 0 || pages.some((page) => !Array.isArray(page?.check_runs))) {
    throw new TypeError('not a list of check-run pages');
  }
  const all = pages.flatMap((page) => page.check_runs);
  if (all.length !== pages[0].total_count) throw new RangeError(`${all.length} check runs of ${pages[0].total_count}`);
  return all;
}

try {
  const { passed, why } = decide(checkRunsOf(JSON.parse(fs.readFileSync(process.argv[2], 'utf8'))));
  console.log(`passed: ${passed} — ${why}`);
  if (process.env.GITHUB_OUTPUT) fs.appendFileSync(process.env.GITHUB_OUTPUT, `passed=${passed}\n`);
} catch (error) {
  console.error(`full-run-passed: could not read the commit's check runs: ${error.message}`);
  process.exitCode = 2;
}
