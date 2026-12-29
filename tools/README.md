# tools/

The scripts the tests, the CI jobs and the post-deploy check of this repository run. They were copied into
the repository on 2026-12-28 from the shared tooling it used to mount as a submodule, and are maintained here.

| file | used by |
|---|---|
| `lib/owned.mjs`, `lib/owned-token.mjs`, `lib/git.mjs` | the extension's test helper `src_vs_code/scripts/lib/leftovers.cjs`, `.github/scripts/lib/owned.sh` (Git Bash) |
| `lib/leftovers-sweep.mjs` | the extension's test runners (`scripts/run-tests.mjs`, `scripts/run-itests.mjs`) |
| `lib/proc.mjs`, `lib/process-job.ps1` | the bounded process launcher of the harnesses, `http-run.mjs`, `post-deploy-check.mjs` |
| `janitor.sh` | collects what a killed test run left (by hand); the shell helper's self-test reads it |
| `low-priority.mjs` | runs a local build or test run below interactive work |
| `http-run.mjs` | the HTTP contract suite (`http/`) |
| `http-coverage.mjs` | route coverage of the suite, by hand |
| `post-deploy-check.mjs` | `POST_DEPLOY.md`, run after a deploy |
