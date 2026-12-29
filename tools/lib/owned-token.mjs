// This repository's token for its test leftovers: every temp folder, claim and container a test or a harness
// makes is named `testsToDelete-<owner>-creds-<what>-…`, so a sweep collects only what this repository made.
// `owned.mjs` imports these two; they are written here and nowhere else in `tools/`.

export const REPO_TOKEN = "creds";
export const REPO_ROW = "the developer-credentials server and extension";
