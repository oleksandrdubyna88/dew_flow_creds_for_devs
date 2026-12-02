# PLAN — Marketplace through trusted publishing, E1: the release path made safe on the PAT (S0)

> Status: **S0 is merged (#413, `de9906e4`, 2026-12-02); the checks on a real run (V0 and the ones after a release) are not done yet. The stories of epic E1 of [PLAN_marketplace_entra_publish.md](PLAN_marketplace_entra_publish.md), which the coai plan round approved on 2026-12-02.**
> Scope: the `extension` job of `.github/workflows/release.yml`, `src_vs_code/scripts/gallery-identity.cjs`, the workflow tests in `src_vs_code/src/test/`, `src_vs_code/docs/PUBLISHING.md` and two `research/` files. No OIDC code, and no `id-token` for the extension jobs: that is S2.

The parent plan holds the goal, the facts F1–F16, the decisions, the owner steps, the build order and
the Definition of Done. This document holds the job text, the tests and the checks of S0, and F17, N7
and N8. A reference such as `§1`, `3.4`, `D3`, `F7`, `O3` or `T1` names the parent. This document has
no change list: a change goes in the parent's `## Plan changes`.

**Pull request.** S0 is one pull request: E1.1, E1.2, E1.3 and the checks of E1.4. It needs the
environment `marketplace`, which exists since 2026-12-02 (O3). It does not need the owner's policy
(O1). A line number of `release.yml` or of `PUBLISHING.md` in this document is a line on `main`
before S0.

**Done when.**

- [ ] The environment `marketplace` exists with its ref rule (tag `extension-v*` + `main`) before the
      first run that names it.
- [ ] S0 merged; T0 watched failing without the tag condition and without `--skip-duplicate`, and
      passing with them; T3 watched failing with a failed download taken as `same`, and passing
      without it; V0 and V9 observed (a green dry run on Node 22, nothing published; the gate answers
      `same` and `different` against the real gallery); V8 observed on the next real tag;
      `PUBLISHING.md`, `architecture.md` and `module_extension.md` describe the three jobs, the dry run
      and the repairs.
- [ ] V5 and V6 observed.

## Before S0 is merged — what happens to a release, and the two repairs

**What happens to a release now, before S0 is merged.**

1. The tag starts `release.yml`. The job `publish extension` goes red at the step
   *Publish to the Marketplace* (`:915-923`).
2. **How to tell that the PAT stopped.** The log of that step shows
   `Publishing 'remsoftdev.creds-for-devs v<version>'...` and then an `##[error]` line. These texts are
   read from the vsce 4.1.0 source (F7); they are expected, not observed:
   - `Unauthorized(401)`. vsce then adds *"Be sure to use a Personal Access Token which has access to
     all accessible accounts"*. Do not follow that hint: it asks for the kind of token that is retired;
   - *"Personal Access Token used has expired"*, or *"Invalid Resource"* with *"You're likely using an
     expired Personal Access Token"*;
   - a 403.

   Two other red results are not this problem: *"VSCE_PAT secret is not set"* (the secret is missing),
   and *"already exists."* (the version is published; see the third defect in the parent's §1).
3. The steps after the publish do not run. So the run holds **no** `extension-vsix` artifact, and
   release-please's draft stays a draft. A red publish does not prove that nothing is published (the
   Marketplace may accept the upload before the client times out): ask the gallery for the exact
   version before any repair.
4. **The first repair to try, when the cause is the PAT:** make an organization-scoped PAT (F14).
   Check it on your own machine with `npx vsce verify-pat remsoftdev`, the token in `VSCE_PAT` read
   by a prompt that does not echo (`PUBLISHING.md`, never on the command line); that publishes
   nothing. Put it in the same secret
   (`gh secret set VSCE_PAT -R oleksandrdubyna88/dew_flow_creds_for_devs`), and select
   *Re-run failed jobs* on the tag's run. The workflow does not change.
5. **The second repair, by hand:** check out the tag. In `src_vs_code` run `npm ci` and
   `npx vsce package --out creds-for-devs.vsix`. Upload the file at
   <https://marketplace.visualstudio.com/manage> (F3). Then finish the GitHub release by hand:
   `gh release upload <tag> creds-for-devs.vsix --clobber` and
   `gh release edit <tag> --draft=false --title "CredsForDevs <version>" --notes-file <notes>`.
6. **Do not dispatch `release.yml` with `target: extension` as a test.** Before S0 it publishes.
   Before S0, CI has no safe test of the stored PAT: the first sign is a red publish step on a
   real tag. This repository made 17 `extension-v*` tags in 2026-11, so that sign comes fast.

**Not confirmed.**

- **N7** — Whether the stored PAT works on a given day. The last proof is 2026-11-27 (F15). A dry run
  (S0) answers it without a publish.
- **N8** — The text of the error for a retired global PAT. Item 2 above lists what the vsce source can
  print.

## E1.1 — the three jobs, the switch and the tag guard (S0) — a cornerstone: the tag guard

| Job | Does | Permissions | Environment |
|---|---|---|---|
| `extension` | `release.yml:852-913` unchanged: checkout, the shared rules, install, typecheck, test, the publisher and version guards, package. Then the upload of `extension-vsix` (`:925-928`). **The publish step and the release steps leave.** It gains `outputs: version: ${{ steps.version.outputs.version }}`, because `:960` reads that step and a different job cannot. It keeps its name: a test finds it by the name (F16). | `contents: read` (it no longer writes the release) | — |
| `extension-marketplace` (new) | `needs: extension`, with the same `if:` as `extension` (`:843`); `defaults.run.working-directory: src_vs_code`. **One** checkout, with `fetch-depth: 0`. A second checkout would `git clean -ffdx` away `node_modules` and the downloaded `.vsix`, because the action's default is `clean: true`. Provenance comes next (below), then `actions/setup-node` with Node 22 and a check of the Node version (below), then `npm ci --ignore-scripts`, so the lock file decides which vsce runs (F7). Then download `extension-vsix` with `path: src_vs_code`, using the pin `actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2` already used at `release.yml:237`. Then the steps below, in this order. | `contents: read`; S2 adds `id-token: write` | `marketplace` |
| `extension-release` (new) | `needs: [extension, extension-marketplace]`, `if:` tag; `defaults.run.working-directory: src_vs_code`. Checkout, for `package.json` and `CHANGELOG.md`, the same `actions/setup-node` step (the notes step runs `node`, `:935`), and the artifact with `path: src_vs_code`. Then `release.yml:932-962`, with its `GH_TOKEN` env (`:948-949`) and **one** change: the title at `:960` reads `needs.extension.outputs.version`. | `contents: write` | — |

`extension-marketplace`, step by step (the rules are in the parent, 3.3):

```yaml
- provenance: git merge-base --is-ancestor "$GITHUB_SHA" origin/main, right after the single fetch-depth: 0
  checkout and before anything is installed (a depth-1 clone cannot prove that a tag behind main's tip
  is an ancestor)
- actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0   with: node-version: 22.x   (no cache: input)
  # the pin and the version of the job `extension` (:862-864). Each job has its own runner, so that job's
  # Node 22 does not carry over. vsce 4.1.0 needs Node 22 or newer (F7).
- node --version   # printed; RED unless it starts with "v22." — on every run, the dry run too
- npm ci --ignore-scripts;  then the download of extension-vsix into src_vs_code
- id: mode   # writes path=pat|oidc|manual and prints it as a notice; never "exit 0 to skip"
  # unset -> pat until S3 (after S3: oidc);  pat -> pat;  oidc -> oidc;  manual -> manual
  # oidc before S2 -> RED ("the path is not built yet");  ANY other value -> RED, naming the three
  # (the step that S0 built names the reserved value `entra`; S2 renames it to `oidc`: the parent, 3.3)

# --- the OIDC path (S2, epic E2): its steps go here. Their text is in the parent, 3.3 and 3.5.

# --- the PAT path (S0); every step: if path == 'pat'; VSCE_PAT in THESE steps' env only; a missing secret is RED
- npx vsce verify-pat remsoftdev --pat "${VSCE_PAT}"       (it proves that the PAT authenticates)
- npx vsce publish --skip-duplicate --packagePath creds-for-devs.vsix --pat "${VSCE_PAT}"   (TAG ONLY)
  # a failure prints: "If this is a 401 or a 403, the stored PAT is retired or expired — docs/PUBLISHING.md"
  # every run of this step prints a warning: "published with the stored PAT, the dated rollback"

# --- the manual path; if path == 'manual': no upload step. The person uploaded this run's artifact by hand.

# --- the gallery gate (S0): the LAST step, on EVERY path, with no `if:` on the path
- node scripts/gallery-identity.cjs --version "$VERSION" --package creds-for-devs.vsix
  # VERSION comes through env: from needs.extension.outputs.version on a tag.
  # On a tag: the gallery must serve the EXACT tagged version, and that package must have the SHA-256 of
  # this run's artifact. It never reads .versions[0].
  # On a dispatch: VERSION is the manifest's version, and the step adds --report-only: it prints the
  # gallery's answer and asserts nothing. The flag has the negation of the publish steps' tag condition.
```

Each `verify-pat` and publish step carries an `if:` on `steps.mode.outputs.path`. Environment-scoped
variables cannot be read in a job-level `if:`, so the switch has to be step-level. The rules that
these steps keep (the tag guard, the refs of the environment, the pins, `npx --no-install`,
`timeout-minutes`) are in the parent, 3.3. Four notes belong to the job text:

- **A dispatch against a tag ref passes the tag guard.** `workflow_dispatch` accepts `extension-v1.2.3`
  as its ref. The tag was made by the release App (D2). For a published version the publish step skips.
  That run built a new `.vsix`, so the gallery gate is red unless the bytes are equal (E1.2, item 6).
  For a tagged version that is not published yet, that run publishes it (the parent's §8).
- **`--skip-duplicate`** lets a re-run pass the publish step. vsce prints *"Version <v> is already
  published. Skipping publish."* and exits 0 (F7). A publish can succeed on the server and time out on
  the client, and a later job can fail after the publish (F15). The version is still guarded by the
  tag/manifest check (`:897-908`), and the tag by the ruleset (D2). **The flag does not show which
  package is published; the gallery gate does.** `PUBLISHING.md:32-33` ("Re-tagging the same version
  fails at `vsce publish`") changes in S0 to say that *Re-run failed jobs* on a published version skips
  the upload, and is green only when the gallery serves this run's package.
- **The vsix is the build's artifact, never a rebuild.** `vsce publish --packagePath` runs no
  `vscode:prepublish`. The artifact keeps the repository's default retention. Nothing here is a
  rollback source; the GitHub release is.
- **Provenance guards against accidents, not against a writer.** The job refuses a commit that is not
  on `main`, which catches a run on the wrong commit. It cannot stop someone who can change the workflow
  at that commit. The real boundaries are outside the workflow:
  - the tag ruleset (D2): only the release App creates `extension-v*` tags;
  - `main`'s pull-request protection;
  - the single collaborator.

  The plan does not claim more than those.

**Tests.** The tests go in `src_vs_code/src/test/`. `releaseSigning.test.ts:32-142` already slices `release.yml`
into jobs and steps, with comment lines dropped and CRLF normalised. S0 moves those helpers into one
shared test module, and both test files use it. A second copy of the slicer is not written.

- **T0 (S0)**:
  - `vsce publish` appears **only** in `extension-marketplace`, and not in the job `extension` or in
    any other workflow;
  - every step that contains `vsce publish` has `startsWith(github.ref, 'refs/tags/extension-v')` in
    its `if:`, and its command has `--skip-duplicate` and `--packagePath creds-for-devs.vsix`;
  - `secrets.VSCE_PAT` appears **only** in the two `pat` steps;
  - the job `extension` uploads `extension-vsix` after `Package`, holds `contents: read`, and keeps its
    name;
  - `extension-marketplace` declares `environment: marketplace`; it has exactly one checkout, with
    `fetch-depth: 0`; the provenance step comes right after it and before `npm ci`; its install is
    `npm ci --ignore-scripts`; every `npx` in it is `npx --no-install`;
  - `extension-marketplace` has an `actions/setup-node` step before `npm ci`, with the commit of
    `release.yml:862` and `node-version: 22.x`, and the Node version check comes directly after it;
  - the gallery gate is the last step of `extension-marketplace`, it has no `if:` on the path, and no
    step of the job reads `.versions[0]`; `--report-only` is given only when the ref is not an
    `extension-v*` tag;
  - `mode` takes unset as `pat`, rejects unknown values, and is red for the reserved value of the next
    path until S2. S0 built that value as `entra`; S2 renames it to `oidc`;
  - the `manual` path has no upload step, and on a tag the gate gets `needs.extension.outputs.version`;
  - `extension-release` `needs` both jobs, so a failed publish never makes the release public, and
    its title reads `needs.extension.outputs.version`, never `steps.version`;
  - both new jobs set `working-directory: src_vs_code` and download the artifact into it.

  **Break-it:** remove the tag condition from the `pat` publish step, and separately remove its
  `--skip-duplicate`. Watch T0 fail each time, then restore and watch it pass. Both outputs go in the
  PR.

## E1.2 — the gallery gate (S0) — a cornerstone

**The gallery gate (`src_vs_code/scripts/gallery-identity.cjs`).** One version is one set of bytes.
`--skip-duplicate` takes "the version exists" as success. It does not show that the published package
is this run's artifact, and `extension-release` would then attach other bytes to the GitHub release.
A hand upload has the same risk. So each path ends at one gate, and `extension-release` needs it green:

1. The gate asks the public gallery for the package of one exact version, with no credential:
   `GET https://remsoftdev.gallery.vsassets.io/_apis/public/gallery/publisher/remsoftdev/extension/creds-for-devs/<version>/assetbyname/Microsoft.VisualStudio.Services.VSIXPackage`.
   The version is in the URL. A newer version in the gallery changes nothing, so an older tag can be
   recovered.
2. **200 with a zip body** (it begins `PK\x03\x04`): it computes the SHA-256 of the decoded body and of `creds-for-devs.vsix`, and prints both.
   Equal: green. Different: red at once, with *"the gallery serves a different package for
   <version>"*. Then see item 5.
3. **Each other result is not an answer:** 404 (the version is not served, F17), 429, a 5xx, a network
   error, a timeout, a body larger than 50 MB (the package is about 1.3 MB), a 200 whose body is not
   a zip. The gate asks again each
   30 s for at most 10 minutes, because a new upload shows after minutes. Each request has its own
   timeout. The gate prints each result. At the deadline it is red: *"the identity is not established"*.
   **A failed download is never a success.**
4. **After a red at the deadline:** select *Re-run failed jobs* later. The job downloads the same
   artifact, the publish step skips, and the gate asks again.
5. **The reconciliation, after "a different package":** nobody re-runs to green. The owner chooses one of
   two. Either the gallery's package is the truth for that version: the owner attaches the gallery's
   package to the draft release and makes the draft public by hand, and the run stays red. Or the next
   patch version is released. Two sets of bytes are never published for one version.
6. ***Re-run all jobs* builds a new `.vsix`.** It is not measured that the new bytes are equal (F17).
   So for a published version that run is red at the gate, and that is correct. Use *Re-run failed jobs*.

The gate reads only what the gallery answers; it changes nothing. F17 shows that the comparison is
sound: the gallery serves the uploaded bytes.

**Measured (F17).**

| # | Fact | Source |
|---|---|---|
| F17 | **The public gallery serves the bytes that were uploaded.** For 1.24.2 the package from the gallery has SHA-256 `467ed3e6…b8f2b2bf`, by both URL shapes (`…/publishers/remsoftdev/vsextensions/creds-for-devs/<version>/vspackage` on `marketplace.visualstudio.com`, and the `assetbyname` shape of the gate above). The asset `creds-for-devs.vsix` of the GitHub release `extension-v1.24.2` has the same digest. For 1.24.1 the gallery (the `vspackage` shape) and the release asset are equal too (`a33323da…352f89a1`). The wire body can be gzip; the hash is of the decoded body. An absent version (`9.99.99`) answers **404** on both shapes. Not measured: how long after an upload the gallery serves a new version; whether `vsce package` gives equal bytes twice. | `curl` to the two URLs, and `gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/releases/tags/<tag>` (`.assets[].digest`), read 2026-12-02 |

**Tests and checks.**

- **T3 (S0) — the gallery gate, proven with no publish and no network.** The decision is one function
  of `gallery-identity.cjs`, with the `fetch` and the clock passed in. Its tests run in `npm test`,
  which the job `extension` runs before each publish. The fixture is a `fetch` that answers from a map
  of version → bytes:
  - 200 with equal bytes → `same`;
  - 200 with different bytes → `different`, with no second request;
  - 404, then 200 with equal bytes → `same` (the poll);
  - 404 until the deadline → `unknown`, and the exit code is not 0;
  - 429, a 5xx, a thrown network error, a request timeout and a body above the limit, each until the
    deadline → `unknown`, never `same`;
  - **a newer version is present:** the fixture holds 1.0.0 and 1.1.0. Asked for 1.0.0 with the bytes
    of 1.0.0, the answer is `same`. Asked for 1.0.0 with the bytes of 1.1.0, it is `different`;
  - the URL comes from one function of publisher, name and version, and a version that is not
    `major.minor.patch` is refused before a request is made;
  - with `--report-only` each answer is printed and the exit code is 0.

  **Break-it:** make a failed download return `same`, and separately make the function read the newest
  version. Watch T3 fail each time, then restore and watch it pass. Both outputs go in the PR.
- **V9 (after S0, no publish)** — the gate against the real gallery. On a developer machine, run
  `gallery-identity.cjs` for a published version with the asset of its GitHub release: the answer is
  `same`. Run it with a different `.vsix`: the answer is `different`. F17 is this check done by hand
  with `curl` on 2026-12-02.

## E1.3 — the documents of S0

In the same pull request as E1.1 and E1.2: `PUBLISHING.md:20-23` and `:116-117` (what the workflow does), `:32-33` (`--skip-duplicate`), `:35-37` (the dispatch is a dry run), `:39-48` and `:84-93` (the PAT is the dated rollback; the two repairs of "Before S0 is merged" above; `:41-42` "on the organisation that owns the publisher" contradicts `:90` "All accessible organizations", and F14 changes both), `:143-152` (a check "the publish credential authenticates": the dry run; and the PAT expiry line). Also `research/architecture.md:376` and `:404-406`, and `research/module_extension.md:8490-8495`, where they describe the publish. NOT the root `POST_DEPLOY.md`, which is the server deploy checklist; its `:51-53` says that extension checks belong with the extension. That also keeps S0 out of `ci-server.yml`'s push `paths` (`:19`), so merging it does not rebuild the server image.

## E1.4 — the checks on the real services (V0, V5 and V8: S0; V6: O3)

- **V0 (after S0)** — a dispatch of `release.yml` with `target: extension` on `main` is green. Its
  `extension-marketplace` log shows a Node version that starts with `v22.`, the path `pat`, a passed
  `verify-pat`, and no `Publishing '…'` line. The gallery gate prints the gallery's answer for the
  manifest's version. `extension-release` is skipped.
- **V8 (the first tag after S0)** — the first real release on the new jobs, still on the PAT: the log
  shows the path `pat` and `Published …`, the gallery gate prints two equal hashes, and the GitHub
  release becomes public after it. A real publish is the only proof of the new publish step itself.
  Record how long the gallery gate waited: its deadline is not measured (the parent's §8).
- **V5 (S0, negative)** — a dispatch of `release.yml` with `target: extension` from a branch other
  than `main` is refused by the environment (F12). That covers branches only. Tags are covered by the
  ruleset (V6). The provenance step only catches accidents (E1.1).
- **V6 (O3, negative)** — the tag guard D2 relies on. Read
  `gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/rulesets/23780086`. It must still list
  `refs/tags/extension-v*` with the rules `creation`, `update` and `deletion`, and only the release App
  as a bypass actor.

  The check is a **read, deliberately not a push.** A probe tag pushed while the guard happens to be
  missing would START `release.yml`, because every `extension-v*` tag triggers it. Its version check
  (`release.yml:897-908`) should stop that run, but a verification step must not depend on another
  guard holding.

The pull request also runs the commands of the parent's §6: `npm run typecheck` and `npm test` in
`src_vs_code`, the server suite, actionlint, `plan-lifecycle.mjs` and `pin-check.mjs`.

## Risks of E1

- **The PAT stops before S0 is merged.** "Before S0 is merged" above gives the two repairs. Nothing is
  half-published.
- **The gallery gate adds a wait to each release, and it depends on the public gallery.** The wait is
  the time until the gallery serves the new version (not measured, F17). If the gallery is slow or
  refuses, the run is red at the deadline. *Re-run failed jobs* repairs it, and the upload is not
  repeated. A deadline of 20 minutes is proposed for the next change (the parent's §8).
- **Splitting the job changes which job writes the release.** T0's assertions on `extension-release`
  and V8's ordering check exist for that reason.
- **S0 changes the release path while it is on the PAT.** V0 proves it without a publish. V8 proves
  the publish step. A revert PR is the rollback.
