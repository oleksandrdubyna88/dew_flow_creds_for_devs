# PLAN — the extension reaches the Marketplace through trusted publishing (OIDC), not a global PAT

> Status: **approved 2026-12-02 by the coai plan round (session ba0c0ef4, `proceed`, 1 of 2 reviewers; 3 findings accepted); change 1.1 the same day: the road is trusted publishing. S0 (E1) is merged (#413, `de9906e4`, 2026-12-02); its dry run V0 waits for the owner. Next: the owner's policy (O1) and S2 (E2), not built.**
> Scope: the `extension` jobs of `.github/workflows/release.yml`, the GitHub `marketplace` environment, `src_vs_code/docs/PUBLISHING.md`, the workflow tests, and the owner's one-time setup on the Marketplace publisher page; this repository only (§9). No Azure. No product code, no server, no contract change.

## Plan changes

> Epoch 1 · approved 2026-12-02 · by reviewers · state: open

- 1.1 · 2026-12-02 · owner · approach, epics — D0 is decided: trusted publishing (`vsce publish --oidc`), not Entra; E2 and §4 are rewritten for it

## 1. The symptom and the goal

**What runs today, on `main` before S0.** In this plan a line number of `release.yml` or of
`PUBLISHING.md` is a line on `main` before S0, unless the text says "on the S0 branch". An
`extension-v*` tag, or a `workflow_dispatch` with `target: extension`
(`release.yml:19-37`, `:843`), runs one job, `extension` (`release.yml:841-962`):

1. `npm ci`, typecheck and tests (`:868-882`);
2. it refuses a placeholder publisher (`:884-892`) and a tag that disagrees with `package.json` (`:897-908`);
3. it packages once (`:912-913`);
4. it publishes with a stored token, **failing closed** when the token is absent (`:915-923`): the
   step has `VSCE_PAT: ${{ secrets.VSCE_PAT }}` in its `env:`, exits 1 with *"VSCE_PAT secret is not
   set"* when that is empty, and then runs
   `npx vsce publish --packagePath creds-for-devs.vsix --pat "${VSCE_PAT}"`;
5. Only after the publish does it upload the build artifact (`:925-928`). For a tag, it then writes the
   notes and makes release-please's draft public with the `.vsix` attached (`:932-962`).

`VSCE_PAT` is a repository secret, set 2026-08-24 (`gh secret list`, read 2026-12-01). The handover doc
says it must be created for **"Organization: All accessible organizations"**, scope *Marketplace →
Manage* (`src_vs_code/docs/PUBLISHING.md:84-93`, and `:39-48` for the secret). That is a **global** PAT.
The last publish, 1.24.2 on 2026-11-27, worked with it (F15).

**Three defects of this job. Each one is measured (F15) or read from the code.**

- **The publish stops when the PAT stops.** Azure DevOps ends global PATs. The announcement says
  2027-01-27, and the VS Code guide still says 2026-12-01 (F1, F2). This plan takes the careful
  reading: the stored PAT can stop on any day from 2026-12-01. From that day step 4 fails on every tag.
- **A dispatch publishes from any branch.** Step 4 has no tag condition. A `workflow_dispatch` from a
  branch that was not `main` reached `vsce publish` on 2026-11-10. Only the error *"already exists"*
  stopped it, because that branch held a version that was already published.
- **A re-run after a late failure cannot pass.** The publish has no `--skip-duplicate`, and it comes
  before `actions/upload-artifact`. On 2026-11-11 the publish of 1.21.3 succeeded and the upload step
  failed. A re-run of that job runs `vsce publish` again, and vsce refuses a version that exists.

**What happens to a release before S0 is merged.** A stopped PAT shows as a red step *Publish to the
Marketplace* on the tag's run, with a 401, a 403 or an "expired" error (read from the vsce source,
not observed). Nothing is half-published. The repairs: an organization-scoped PAT in the same secret
(F14) and *Re-run failed jobs*; or a hand upload (F3). **Do not dispatch `release.yml` with
`target: extension` as a test: before S0 it publishes.** The error texts and the steps of both
repairs are in the stories document of E1, "Before S0 is merged".

**Goal.** An `extension-v*` tag publishes to the Marketplace with **no stored long-lived credential**:

- a Marketplace credential that lives 15 minutes does the publishing. vsce gets it in exchange for
  the GitHub Actions OIDC token of the job (trusted publishing, F13);
- only a job of `release.yml` in the protected `marketplace` environment can get that credential;
- the PAT path stays behind a switch as a **dated rollback**. It is deleted after one real release
  has gone out through trusted publishing (§3.4);
- the switch goes to `oidc` only after the owner's setup **and** a check that does not publish (§3.4);
- a real upload happens only on an `extension-v*` tag ref. A dispatch on a branch is a dry run (D3);
  a dispatch on an `extension-v*` tag ref passes the ref-only guard and can publish (§8);
- a re-run of a release is idempotent (`--skip-duplicate`), and it is green only when the gallery
  serves the package that this run built (the gallery gate, 3.3).

The fail-closed behaviour (step 4) and the order "Marketplace first, GitHub release second" are kept.

## 2. What was checked, with sources

Each fact shows the date it was last read. Facts with no date were read on 2026-10-09 and were not
read again. Each fact that this plan uses has its source in this table; F17 is in the stories
document of E1.

| # | Fact | Source |
|---|---|---|
| F1 | **The end of global PATs moved from 2026-12-01 to 2027-01-27.** The page shows *December 1, 2026* struck out with the edit time 2026-10-23, then *"January 27, 2027 – All existing global PATs will be fully decommissioned. Tokens will stop working after this date. (Update 10/23: This retirement has been postponed to avoid disruption during the December holiday season.)"* New global PATs can be created until then (*"Update 03/05"*). | <https://devblogs.microsoft.com/devops/retirement-of-global-personal-access-tokens-in-azure-devops/> (2025-12-12; the raw HTML read 2026-12-01) |
| F2 | The VS Code guide (DateApproved 12/2/2026) **still says** *"On December 1, 2026, global Personal Access Tokens (PATs) in Azure DevOps are retired."* For GitHub Actions it names one secure method: *"Publish with GitHub Actions and Trusted Publishing"* (F13). It names the Microsoft Entra method for Azure Pipelines only. | <https://code.visualstudio.com/api/working-with-extensions/publishing-extension#secure-automated-publishing-to-visual-studio-marketplace> (source file in `microsoft/vscode-docs`, read 2026-12-02) |
| F3 | Uploading a `.vsix` by hand on the management page is a documented way to publish, and needs no PAT. | same page, *"Publish an extension"* (read 2026-12-01); <https://marketplace.visualstudio.com/manage> |
| F5 | **With `--oidc` a stored PAT cannot win.** `--pat` defaults to `process.env.VSCE_PAT` on `publish` and on `verify-pat`. But the `publish` action passes `pat: oidc ? undefined : pat`, and `getPAT` returns the OIDC credential before it looks at a PAT. The README says of `--oidc`: *"It does not fall back to a PAT when token acquisition or exchange fails."* | the npm package `@vscode/vsce@4.1.0`: `out/main.js`, `out/publish.js` (`getPAT`), `README.md` (read 2026-12-02; the package's hash equals the lock file's `integrity`) |
| F6 | **vsce has no dry command for `--oidc`.** `verify-pat` takes `--pat` and `--azure-credential` only, in 4.1.0 and on the `main` branch of `microsoft/vscode-vsce`. `verify-pat` with a PAT passes for **any** publisher role, so it proves that the token authenticates, not the right to upload. `vsce show` takes no credential. | `@vscode/vsce@4.1.0`, `out/main.js`, `out/store.js` (`verifyPat`); `src/main.ts` on `main` (read 2026-12-02) |
| F7 | This repository runs vsce **4.1.0** (`src_vs_code/package.json:97` `^4.1.0`, `src_vs_code/package-lock.json:1529-1530`). `--oidc` and `--skip-duplicate` are in 4.1.0 (`out/main.js:172`, `:207` of the package). **This plan needs no vsce bump.** The newest stable release is 4.1.1 (2026-11-12); its notes name a `vsce-sign` bump and one dev dependency. vsce 4.1.0 needs Node 22 or newer, and the job uses `22.x` (`release.yml:862-866`). | this repository and `gh api repos/microsoft/vscode-vsce/releases`, read 2026-12-01 |
| F9 | A job needs `permissions: id-token: write` to request its GitHub OIDC token. vsce requests the token for the audience `marketplace.visualstudio.com`, and it says so when the permission is missing. | <https://docs.github.com/en/actions/reference/security/oidc>; `@vscode/vsce@4.1.0`, `out/oidc.js` (read 2026-12-02) |
| F10 | The `sub` claim of this repository's OIDC token has the **immutable** form: `gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/actions/oidc/customization/sub` → `use_immutable_subject: true`, prefix `repo:oleksandrdubyna88@71817001/dew_flow_creds_for_devs@1343621986`. No source says which claims a Marketplace policy compares (N2). | API read 2026-12-01 |
| F12 | Environment variables and secrets reach only jobs that reference the environment. "Selected branches and tags" limits the refs that may deploy. Required reviewers work on public repositories, and this one is public. **A run that names an environment that does not exist creates it, with no rule:** *"Running a workflow that references an environment that does not exist will create an environment with the referenced name."* The environment `marketplace` exists since 2026-12-02, with branch `main` and tag `extension-v*`, no secret, no variable and no reviewer (`gh api …/environments/marketplace`, read 2026-12-02). | <https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments>; the quote: <https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments> (source file in `github/docs`, read 2026-12-01) |
| F13 | **Trusted publishing (`vsce publish --oidc`), as the VS Code guide gives it.** The policy is made on the publisher's page at marketplace.visualstudio.com/manage: *Trusted Publishing*, then *Create*, with five fields. **Policy name**. **Repository owner**: *"The exact GitHub organization or user login that owns the repository"*. **Repository**: *"The repository name without the owner"*. **Workflow**: *"The workflow filename under `.github/workflows`"*. **Environment**: *"If the workflow uses a GitHub environment, enter its exact name … Otherwise, leave this field empty."* The job needs `id-token: write` and runs `vsce publish --oidc`. *"The Marketplace credential expires after 15 minutes. Each GitHub OIDC token can be exchanged only once."* The note about 48 hours is for a private repository; this one is public. The guide has an open TODO for the minimum vsce version. vsce 4.1.0 (2026-10-28) shows `--oidc` in `--help` (PR #1348) and exchanges the token at `POST /_apis/gallery/token?api-version=7.2-preview.1`. Microsoft Learn (page date 2026-10-28) gives the same steps and says: *"To further limit access, optionally restrict the policy to a specific GitHub environment."* One user reports that a policy is set on the publisher, and that the form has no field for one extension (2026-11-05). Two public reports of a real publish with vsce 4.1.0 (2026-10-28, 2026-10-30), one of them with an environment and `--packagePath`. Not checked here: the page of `remsoftdev` (N1). | the guide of F2, *"Publish with GitHub Actions and Trusted Publishing"* (read 2026-12-02); <https://learn.microsoft.com/en-us/azure/devops/extend/publish/overview#publish-with-oidc-trusted-publishing> (read 2026-12-01); `@vscode/vsce@4.1.0` `README.md`, `out/oidc.js`, `out/main.js` (read 2026-12-02); `microsoft/vscode-vsce` release v4.1.0 and issue #1275 |
| F14 | **An organization-scoped PAT publishes, as a temporary workaround.** A collaborator of `microsoft/vscode-docs` keeps a pinned issue with the steps: a PAT for one Azure DevOps organization (any organization of the publisher's Microsoft account), scope *Marketplace → Manage*. A Marketplace team member wrote on 2026-10-21: *"An organization-scoped PAT can serve as a temporary workaround"*. One publisher reported a real publish with it on 2026-10-20. This contradicts `PUBLISHING.md:90-91` and the vsce 401 hint. Not checked here. | <https://github.com/microsoft/vscode-docs/issues/10526>; <https://github.com/microsoft/vscode-docs/pull/10519>; <https://github.com/microsoft/vsmarketplace/issues/2121> (read 2026-12-01) |
| F15 | Three runs of `release.yml` in this repository. **46068886151** (tag `extension-v1.24.2`, 2026-11-27): green, *"Published remsoftdev.creds-for-devs v1.24.2."* with the PAT. **43094879535** (tag `extension-v1.21.3`, 2026-11-11): the publish passed, then `actions/upload-artifact` failed. **42792112748** (`workflow_dispatch` from a branch that was not `main`, 2026-11-10): it reached the publish step and stopped at *"remsoftdev.creds-for-devs v1.18.0 already exists."* | `gh run view <id>`, read 2026-12-01 |
| F16 | Two jobs of `release.yml` hold `id-token: write` today: `cli-sign` (`:521-523`) and `mcp-sign` (`:771-773`). A test allows only these two: `src_vs_code/src/test/releaseSigning.test.ts:176-184` on the S0 branch (T4 of `todo/PLAN_windows_code_signing.md`). Both call the signing workflow of another repository, whose job runs in the environment `release-signing` (`:188` of that test file). Another test finds the job `extension` by its name: `src_vs_code/src/test/workflowMount.test.ts:125`, `:207`. | this repository, read 2026-12-02 |

**Not confirmed — each one is checked by a step below:**

- **N1** — What the *Trusted Publishing* page of `remsoftdev` shows, and whether its form has the five
  fields of F13. Nobody opened it for this plan. Checked at O1.
- **N2** — Which claims the policy compares, and whether it accepts this repository's token, whose
  `sub` has the immutable form (F10). The owner's login and the repository's name are separate claims
  of the token, so a match is probable. The first token exchange shows it (V7).
- **N3** — Whether the Marketplace accepts a token exchange that no upload follows, and whether vsce's
  own module can be called for that (3.5). V7 shows it. If not, R1 is the first proof.
- **N5** — The stored PAT's **expiry date**. Secrets are write-only from here. The owner records it
  (O7).
- **N7, N8** — the state of the stored PAT on a given day, and the error text of a retired PAT: in
  the stories document of E1, "Before S0 is merged".

## 3. Design

### 3.1 The road

`vsce publish --oidc`: trusted publishing (F13). The owner makes one policy on the publisher's page.
The publish job has `id-token: write`. vsce exchanges the job's GitHub OIDC token for a Marketplace
credential that lives 15 minutes. Nothing is stored: no secret, no id in a variable, no Azure. The
owner chose this road on 2026-12-02 (D0).

Entra (`vsce publish --azure-credential` with a managed identity) was the earlier road of this plan.
It was dropped because trusted publishing needs no Azure subscription and no identity, and it is the
method that Microsoft names for GitHub Actions (F2).

Manual upload (F3) is the break-glass path, not the plan. An organization-scoped PAT (F14) is a
repair for the rollback, not the plan.

### 3.2 The stored PAT cannot win on the OIDC path (F5)

With `--oidc`, vsce does not read the PAT, and it does not fall back to one (F5). The plan still
keeps the two credentials apart, so that a release on the path `oidc` proves that path:

- no OIDC step has `VSCE_PAT` or a `secrets.` value in its `env:`, and neither has the job or the
  workflow;
- `secrets.VSCE_PAT` is only in the two `pat` steps (T0 pins that since S0);
- T1 (§6) fails on either.

### 3.3 Three jobs instead of one

The job splits along the line it already has, and the order of effects stays the same. The split has
two reasons. First, the `.vsix` becomes an artifact **before** the publish, so a late failure no
longer loses it (F15). Second, when S2 grants `id-token: write`, the OIDC token never meets `npm ci`
with lifecycle scripts, nor the tests.

The three jobs: `extension` builds, tests, packages and uploads `extension-vsix`, with `contents: read`;
it keeps its name (F16). `extension-marketplace` (new) `needs` it, runs in the environment `marketplace`
with `contents: read` (S2 adds `id-token: write`), and holds the `mode` step, the steps of one path
(3.4) and the gallery gate. `extension-release` (new) `needs` both, runs on a tag only with
`contents: write`, and holds today's release steps (`release.yml:932-962`).

The job table and the step list are in the stories document of E1
([PLAN_marketplace_entra_publish_E1.md](PLAN_marketplace_entra_publish_E1.md), E1.1 and E1.2). The
rules that the steps keep:

- **The tag guard is on the publish step.** Each step that runs `vsce publish` has
  `startsWith(github.ref, 'refs/tags/extension-v')` in its own `if:`, together with its path. No other
  step uploads. So a `workflow_dispatch` on a branch is a **dry run**: it builds, tests, packages and
  authenticates (`verify-pat`), and it publishes nothing (D3). T0 pins the condition on every
  `vsce publish`.
- **The environment guards the refs.** `marketplace` admits tag `extension-v*` and branch `main`.
  Branch `main` is there for the dry run. A dispatch from any other branch is refused
  by the environment. Today that dispatch reaches the publish step (F15).
- **`--skip-duplicate`** lets a re-run pass the publish step: vsce exits 0 when the version exists (F7).
  **The flag does not show which package is published; the gallery gate does.**
- **The gallery gate: one version is one set of bytes.** Each path (`pat`, `oidc`, `manual`) ends at
  one step. On a tag it compares the SHA-256 of the package that the public gallery serves for the
  exact tagged version with this run's artifact. Equal: green. Different: red, and the owner reconciles
  by hand. A failed download is never a success: the step is red after 10 minutes of tries.
  `extension-release` needs it green. The URL, the cases and the measurement (F17) are in E1.2.
- **The OIDC steps (S2)**, each with `if:` on the path `oidc`:
  - on a dispatch only, the dry check of 3.5;
  - on a tag only, `npx --no-install vsce publish --oidc --skip-duplicate --packagePath creds-for-devs.vsix`,
    with no `VSCE_PAT` in its `env:`. A failure prints a hint: *"If the token exchange failed, compare
    the policy on the publisher's Trusted Publishing page with: the owner, the repository,
    `release.yml`, `marketplace` — docs/PUBLISHING.md"*.

  S2 gives `extension-marketplace` the permission `id-token: write`, and no other extension job gets
  it. vsce 4.1.0 has `--oidc`, so nothing is bumped (F7, F13). S2 also renames the reserved value of
  the `mode` step. S0 built it as `entra`; it becomes `oidc` in the step, in its test, in
  `PUBLISHING.md:67` and `:78` (on the S0 branch), and in the comment at `gallery-identity.cjs:6`.
- **What the policy reaches.** It names `release.yml` and the environment `marketplace`. `cli-sign`
  and `mcp-sign` are jobs of `release.yml` with `id-token: write` (F16), but they run in the
  environment `release-signing` of the signing workflow. So the Environment field of the policy is
  what keeps them out, and it is never left empty (O1). T1 pins that `extension-marketplace` is the
  only job of `release.yml` that names `marketplace`.
- **Provenance guards against accidents, not against a writer** (E1.1). The real boundaries are outside
  the workflow: the tag ruleset (D2), `main`'s pull-request protection, and the single collaborator.
- **No new action.** The OIDC path adds no `uses:` line: vsce requests the token itself (F9).
- **Every `npx vsce` in this plan means `npx --no-install vsce`**, which refuses to download.
- **Each new job has `timeout-minutes`**, as every job of this workflow has.

### 3.4 The switch, and the date of the rollback

An environment variable `MARKETPLACE_AUTH` in `marketplace` chooses the path:

| `MARKETPLACE_AUTH` | Path |
|---|---|
| unset | **`pat` until S3.** After S3: `oidc`. The `mode` step prints the path that it took. |
| `pat` | The stored PAT, with today's command plus `--skip-duplicate` and the tag guard. It reads the repository secret, which stays until S3. |
| `oidc` | The OIDC path of 3.3. Before S2 it is red: the step that S0 built knows this value as `entra`. |
| `manual` | **Break-glass.** The person has uploaded the `.vsix` by hand (F3). The job uploads nothing. The gallery gate (3.3) checks that the gallery serves the exact tagged version with the bytes of this run's artifact. Then the job succeeds, so `extension-release` runs and the GitHub release does not stay a draft. Without this value a hand upload would leave the release stuck: `extension-release` needs this job green. |
| anything else | red, listing the accepted values |

**Why unset means `pat`.** The owner's policy (O1) is not made yet, and the owner's word (2026-12-01)
is that the PAT publishes until the setup is complete. So the switch starts on the PAT, and going to
`oidc` is one deliberate act.

**The flip.** It needs all of these first: the policy exists (O1); S0 and S2 are merged; a dry run on
the path `pat` is green (V3); the PAT's expiry is recorded (O7). Then:

1. `gh variable set MARKETPLACE_AUTH --env marketplace --body oidc -R oleksandrdubyna88/dew_flow_creds_for_devs`;
2. at once, dispatch `release.yml` with `target: extension` on `main`. It is a dry run. It must be
   green: the token exchange of 3.5 passes, and nothing is published (V7);
3. if it is red, set the variable back to `pat`.

**What no dry check proves.** The dry check proves the policy and the permission. It does not prove an
upload. The right to upload shows only in a real publish. That proof is R1, the next real release
after the flip. If R1 fails, nothing is published, and the rollback below repairs it in the same run.

**Rolling back.** Set `MARKETPLACE_AUTH=pat`, then *Re-run failed jobs*. That re-runs
`extension-marketplace` and the `extension-release` it held back, on the same artifact.

**The date of the rollback.** The PAT path ends at the first of these:

- the day Azure DevOps stops the stored PAT: possible from 2026-12-01, announced for 2027-01-27 (F1,
  F2). An organization-scoped PAT in the same secret keeps the path alive after that (F14);
- the PAT's own expiry (N5, O7);
- **S3**, which deletes the `pat` path. S3 is due 14 days after R1. `manual` stays.

**The `pat` step has no date refusal.** The OIDC path does not exist yet, so a date refusal would
stop the only path that publishes. Microsoft moved the date once (F1), so a date in the workflow
would be wrong again. The publish step's own error and its hint show the end (§1), and each `pat` run
prints a warning.

### 3.5 The dry check of the OIDC path

vsce has no dry command for `--oidc` (F6). The dry check is one step of `extension-marketplace` (S2),
on the path `oidc` and on a dispatch only. In it, `node` calls `getOIDCCredential(publisher)` of
vsce's own module `@vscode/vsce/out/oidc`. That is the token request and the exchange that
`vsce publish --oidc` makes first (F13). The step prints that the exchange passed, or vsce's error
text. It does not print the credential, and it does not keep it.

- A pass proves the policy (owner, repository, workflow, environment) and `id-token: write`. It does
  not prove an upload.
- It is not a documented command (N3). The module is not in vsce's public API. So a unit test in
  `npm test` asserts that the module resolves and exports `getOIDCCredential`: a vsce bump that moves
  it is red at the bump, not at the flip.
- A release does not use it. On a tag only the documented `vsce publish --oidc` runs.
- The stored PAT has its dry check since S0: the `verify-pat` step of the path `pat` (V3).

### 3.6 Owner decisions

- **D0 — the road: trusted publishing (`vsce publish --oidc`).** Decided by the owner on 2026-12-02.
  Not Entra: 3.1.
- **D2 — a required reviewer on `marketplace`.** Recommended: no. The tag is the human decision, and
  the tag is already guarded:
  - ruleset **23780086 "release tags"** (`gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/rulesets/23780086`,
    read 2026-12-01: active) blocks **creation, update and deletion** of `refs/tags/extension-v*`, and
    of the other three release prefixes, for everyone except one bypass actor: the GitHub App
    integration 5018284, which cuts the release tags. The body and the reasoning are in
    `.github/tag-ruleset.json` ("the GitHub App and NOBODY ELSE"; it was verified on 2026-09-21 by a
    refused probe creation);
  - `main` accepts changes only through a pull request;
  - the only collaborator is the owner.

  So the people who can reach the environment are the people who can release today with `VSCE_PAT`,
  and this plan does not widen that set. V6 reads the ruleset again (V6 is in E1.4). If the ruleset
  is ever relaxed, D2 becomes **yes**. The owner may choose yes now; no code changes either way.
- **D3 — the untagged dispatch does not publish.**
  - Only an `extension-v*` tag ref uploads (3.3). A dispatch on a branch is the dry run; a dispatch
    on a tag ref is not one (§8). Today the dispatch
    publishes from `main` without a tag, and `PUBLISHING.md:35-37` documents that ("for a re-run after
    a transient failure").
  - **Why:** a dispatch reached the publish step from a branch that was not `main` (F15). The flip
    needs a check of the release workflow that does not publish (3.4). And the re-run case is covered
    better by *Re-run failed jobs* on the tag's run, which `--skip-duplicate` makes safe.

## 4. Owner steps, once (no code)

**Nothing goes into a GitHub secret, and no id goes into a GitHub variable.** There is no Azure step.
The one value that is set in GitHub is the switch `MARKETPLACE_AUTH`, at the flip.

1. **O3 — GitHub: the environment `marketplace`. Done on 2026-12-02.** It admits branch `main` and
   tag `extension-v*`, and it holds no secret and no variable (F12). D2 decides whether it gets a
   reviewer.
2. **O1 — Marketplace: make the Trusted Publishing policy.** You can make it at any time: no job can
   use it before S2 is merged.
   - Sign in at <https://marketplace.visualstudio.com/manage> and open the publisher `remsoftdev`.
   - Select *Trusted Publishing*, then *Create* (F13).
   - **Policy name:** `creds-for-devs release` (a free text).
   - **Repository owner:** `oleksandrdubyna88`
   - **Repository:** `dew_flow_creds_for_devs`
   - **Workflow:** `release.yml` (the file name only, with no folder).
   - **Environment:** `marketplace`. Do not leave this field empty (3.3).
   - Select *Create*.
   - Record in §11 what the page and the form showed (N1). If the form has a field that is not in
     this list, stop and say so before you fill it.
3. **O7 — record the stored PAT's expiry** in §11. Read it at dev.azure.com → *User settings →
   Personal access tokens*. Note there also whether the token is global ("All accessible
   organizations"). **The rollback is only as long as the PAT.** If the PAT is global, or if it
   expires before the flip, choose one of two things and record the choice in §11:
   - **replace it now** with an organization-scoped PAT in the same secret (F14), then ask for a dry
     run (V3);
   - **declare the rollback to be manual upload only** (F3). The `pat` path then only waits for S3.
4. **O8 — the flip, after S2 is merged.** The three steps of 3.4. The owner does it, or says the word
   and the agent does it.
5. **O9 — after R1 and S3: retire the PAT.**
   - `gh secret delete VSCE_PAT -R oleksandrdubyna88/dew_flow_creds_for_devs`.
   - Revoke the token on dev.azure.com **once no repository still needs it**. On 2026-10-09 it was
     possibly shared with the twins: `dew_flow_connect_other_ais` held a `VSCE_PAT` repository secret,
     and `wsl_care` held one as an environment secret (§9).
   - The policy of O1 stays. From then on it is the only publish credential.

## 5. Build order

| Step | What | Who | When |
|---|---|---|---|
| O3 | the environment `marketplace` | owner | done 2026-12-02 |
| **S0** | PR: the PAT path made safe (E1). Built on the branch `ci/marketplace-entra-publish`: `1d851cc8` (the gallery gate), `10e3b0cf` (the three jobs, the switch, the tag guard), `857c5630` (the documents). | agent | built; not merged |
| V0 | After S0 merges: dispatch `release.yml` with `target: extension` on `main`. It is a dry run. It must be green and must publish nothing. | agent | after S0 |
| O1, O7 | the policy; the PAT's expiry | owner | the owner's time |
| **S2** | PR: the OIDC path (3.3, 3.5). `id-token: write` on `extension-marketplace`; the two OIDC steps; the value `oidc` in place of `entra`. Tests T1, and T4 of `releaseSigning.test.ts` (`:176-184` on the S0 branch) now allows three holders (F16). `PUBLISHING.md`: trusted publishing first, the PAT section marked as the dated rollback. S2 does not wait for O1; the flip waits for both. | agent | after S0 |
| O8 | the flip, with its dry run (V7) | owner | after O1 and S2 |
| R1 | The next `extension-v*` tag publishes through OIDC, observed (V4). It is the proof of the publish right. This repository made 17 `extension-v*` tags in 2026-11, so R1 comes with the normal work. If none is due within 14 days after the flip, the owner decides whether to cut a patch release. | owner + agent | after O8 |
| **S3** | PR: delete the `pat` path; unset now means `oidc`; `PUBLISHING.md` loses the PAT section; `src_vs_code/package.json:82` `"publish": "vsce publish"` is the local PAT route, and it is removed, or `PUBLISHING.md` says that it is break-glass only. Then O9. | agent, owner | 14 days after R1 |
| — | **the announced end of global PATs (F1)** | | **2027-01-27** |

S1, the probe workflow of the earlier road, is not built and is not in this plan: the dry run of S0
checks the stored PAT, and the step of 3.5 checks the policy.

**Rollback:**

- after the flip, while the PAT works: `MARKETPLACE_AUTH=pat` + *Re-run failed jobs*;
- when the PAT is dead, or after S3: download `creds-for-devs.vsix` from the run's artifact, upload it
  at the management page (F3), then set `MARKETPLACE_AUTH=manual` and *Re-run failed jobs*. The gallery
  gate passes, because the uploaded file is the run's artifact, and `extension-release` makes the draft
  public;
- before S0 is merged: the two repairs of §1;
- a broken S0 or S2 is reverted by a revert PR.

A tag is never moved.

## 6. Test and verification plan

The tests and checks of S0 are in the stories document of E1
([PLAN_marketplace_entra_publish_E1.md](PLAN_marketplace_entra_publish_E1.md)): T0 and T3, and V0,
V5, V6, V8 and V9. The tests go in `src_vs_code/src/test/`.

- **T1 (S2)**:
  - the jobs with `id-token: write` are exactly `cli-sign`, `mcp-sign` and `extension-marketplace`
    (F16);
  - `extension-marketplace` is the only job of `release.yml` that declares `environment: marketplace`;
  - `--oidc` appears only in `extension-marketplace`, and the step with `vsce publish --oidc` has the
    tag condition, `--skip-duplicate` and `--packagePath creds-for-devs.vsix` (T0's rule covers it);
  - no OIDC step has `VSCE_PAT` or a `secrets.` value in its `env:`, and neither has the job or the
    workflow;
  - the dry check step runs only on the path `oidc` and only when the ref is not an `extension-v*`
    tag, and its command does not print what `getOIDCCredential` returns;
  - `mode` accepts `oidc`, and `entra` is an unknown value: red;
  - `release.yml` has no `azure/login` and no `AZURE_`;
  - a unit test: `@vscode/vsce/out/oidc` resolves from `src_vs_code` and exports the function
    `getOIDCCredential` (3.5).

  **Break-it:** remove the tag condition from the OIDC publish step, and separately put
  `VSCE_PAT: ${{ secrets.VSCE_PAT }}` into its `env:`. Watch T1 fail each time, then restore and watch
  it pass. Both outputs go in the PR.
- `npm run typecheck` and `npm test` in `src_vs_code`, the server suite (untouched, as a guard), and
  `ci-server.yml`'s actionlint job (`ci-server.yml:425-426`) over `release.yml`.
- `plan-lifecycle.mjs` and `pin-check.mjs` of `.agents/conventions/tools/`.

On the real services:

- **V3 (before the flip)** — a dry run on the path `pat` passes its `verify-pat` step, so the rollback
  is alive. It is the run of V0, done again before the flip.
- **V7 (O8)** — the dry run of the flip: the same dispatch, on the path `oidc`. The log shows that the
  token exchange passed, and no `Publishing '…'` line. It answers N2 and N3.
- **V4 (R1)** — the tag's `extension-marketplace` log shows the path `oidc` and `Published
  remsoftdev.creds-for-devs v<version>.`, with no `VSCE_PAT` in the step's environment. The gallery
  gate prints two equal hashes. The GitHub release became public only after that. **V4 is the only
  proof of the publish right** (3.4). One public report says that the policy's page shows the run
  that used it (F13); record that if it does.

## 7. Growth surfaces

None that grows without a bound in our hands:

- the `extension-vsix` artifact already exists (`release.yml:925-928`) and its retention is unchanged;
- the publisher's page holds one policy for this repository, and the Marketplace credential lives 15
  minutes and is not stored (F13);
- each run of a job in `marketplace` leaves one deployment record at GitHub: about 20 a month at the
  rate of 2026-11 (17 extension tags, plus dry runs). GitHub holds them; they are a
  few hundred bytes each, and nothing here reads them;
- the rollback path has an end (3.4), and S3 deletes it.

## 8. Risks and follow-ups

- **The PAT stops after S0 and before the flip.** The publish step goes red and prints the hint. The
  repairs: a new PAT in the same secret (F14) and *Re-run failed jobs*; or the manual path of §5.
- **The policy does not match (N1, N2).** The dry run of the flip is red at the token exchange, the
  switch goes back to `pat`, and nothing was at stake. If the form of O1 is not the form of F13, the
  owner stops at O1.
- **A policy is set on the publisher (F13).** So the credential of this job can publish each extension
  of `remsoftdev`. The boundary is who can change `release.yml` on `main` and who can make an
  `extension-v*` tag (D2). The job itself uploads only this run's `.vsix`.
- **The dry check calls a module that is not vsce's public API (N3).** T1 has a test for it, and a
  release does not use it.
- **A dispatch on an `extension-v*` tag ref** (found by the code review of S0). The tag guard reads
  the ref only. So a `workflow_dispatch` on a tag ref passes it, and it can publish a tagged version
  that is not published yet. A dispatch with `target: server` on such a ref also runs the extension
  jobs, because their `if:` is true for the ref. S0 keeps D3 as approved: the release App made the
  tag (D2), and the gallery gate compares the bytes. **Proposed for the next change, with E2:** a guard
  that reads the event too, `github.event_name == 'push'`, on the publish steps.
- **The deadline of the gallery gate is not measured.** Nobody compared its 10 minutes with the time
  that the Marketplace takes to validate and serve a new version. V8 records how long the gate
  waited. **Proposed for the next change:** a deadline of 20 minutes.
- **The risks of S0** (the wait at the gallery gate, the job split, the change of the release path on
  the PAT) are in the stories document of E1.
- **S2 widens a test of the signing plan** (F16; T4 of `todo/PLAN_windows_code_signing.md`, `:431`
  there). S2 adds `extension-marketplace` as the third holder, in the same PR, and says why in the test.
  That plan's line is not edited from here; the boundary is named there when S2 is built.
- **The twins can lose their publish on the same day.** Each of them held a `VSCE_PAT` on 2026-10-09
  (§9). If it is the same kind of PAT, it stops on the same day. This plan does not repair them.

## 9. Across repositories

**This plan is for this repository only** (the owner, 2026-12-01). The twin plans
`dew_flow_connect_other_ais · todo/PLAN_marketplace_entra_publish.md` and
`wsl_care · todo/PLAN_marketplace_entra_publish.md` are not started. Their text is from 2026-10-09 and
describes the Entra road; it was not changed. No step of this plan waits for a twin, and no fact of
this plan is held only in a twin (§2).

| Item | This plan | The twins (not started) |
|---|---|---|
| Trusted Publishing policy | made here at O1, for this repository, its `release.yml` and its environment | each twin needs its own policy on the same publisher page, by its own plan |
| Workflow, environment, tests, docs | here | theirs. On 2026-10-09 the coai publish **skipped** with a warning when unconfigured, where this one **fails**; each keeps its own contract. |
| `VSCE_PAT` | deleted here at O9 | their secrets are not touched. The token itself is revoked only when no repository needs it. |
| D0, F1, F13, F14 | recorded here | not in the twins' text. They apply to the twins in the same way. |

**Disjoint:** no file is shared.

Inside this repository there is one more boundary: `todo/PLAN_windows_code_signing.md`. That plan
names three things of this plan that are gone with the Entra road: the shared Azure subscription
(`:367` there), a Marketplace identity (`:312-313` there) and the `azure/login` pin of this plan's old
F11 (`:121` there). That plan keeps its own Azure road. Its three lines are corrected at its next
change, not from here. S2 still widens its test T4 (§8).

## 10. Definition of Done

- [ ] E1 is done: the "Done when" list of its stories document (the environment and S0).
- [ ] O1 done and recorded (§11): the policy with its five fields. O7 recorded.
- [ ] S2 merged; `id-token: write` on `cli-sign`, `mcp-sign` and `extension-marketplace` and on no
      other job; T1 watched failing without the tag condition and with `VSCE_PAT` in the OIDC step, and
      passing after the restore; `PUBLISHING.md` says trusted publishing first.
- [ ] The flip done: V3 before it, and its dry run V7.
- [ ] One real `extension-v*` release published through OIDC and observed (V4), before the stored PAT
      stops (announced: 2027-01-27).
- [ ] S3 merged within 14 days after R1; `VSCE_PAT` deleted here; the token revoked once no
      repository needs it.
- [ ] Deviations recorded, the N items as observed, and the plan promoted to `research/` with
      `IMPLEMENTED <date>`.

## 11. Recorded by the owner

Identifiers and dates only, never a secret.

| Item | Value | Date |
|---|---|---|
| D0 — the road | trusted publishing (`vsce publish --oidc`) | 2026-12-02 |
| O3 — the environment `marketplace` | exists: branch `main` and tag `extension-v*`; no secret, no variable | 2026-12-02 |
| O1 — the policy's name, and what the page and the form showed (N1) | | |
| O7 — `VSCE_PAT` expiry; global or organization-scoped; the choice of O7 | | |
| O8 — the date of the flip | | |
| R1 — the first release through OIDC (tag, run id) | | |

## 12. Open questions for the owner

- D0 is decided: trusted publishing (2026-12-02).
- **Open, for the next change (§8):** a guard that reads the event on the publish steps, and a
  deadline of 20 minutes for the gallery gate. Each one changes the approved design, so each one gets
  its own line in `## Plan changes`.
- D2, a reviewer on `marketplace`: the recommended answer is no, until the owner says yes.

## Epics

Three epics, in this order. Each epic's stories are one document,
`todo/PLAN_marketplace_entra_publish_E<n>.md`, written when that epic starts.

### E1 — the release path made safe on the PAT (S0)

- **Goal.** The defects of §1 that need no new credential are repaired, and the dry run exists.
- **Scope.** S0 of §5. Built on the branch, not merged.
- **Depends on.** The environment `marketplace` (O3, done).
- **Done when.** The "Done when" list of its stories document.
- **Cornerstones.** The publish guard: the tag condition on each `vsce publish`, and the gallery gate.
- **Stories.** [PLAN_marketplace_entra_publish_E1.md](PLAN_marketplace_entra_publish_E1.md).

### E2 — the OIDC path and the flip (O1, S2, O8, R1)

- **Goal.** An `extension-v*` tag publishes with no stored credential.
- **Scope.** The owner's O1 and O7, S2 with T1, the flip O8 with V7, and R1 with V4.
- **Depends on.** E1 merged. The flip also needs O1.
- **Done when.** The lines of §10 for O1, S2, the flip and R1.
- **Cornerstones.** The credential boundary: which jobs hold `id-token: write` and name `marketplace`
  (T1), and what the policy names (O1).

### E3 — the PAT retired (S3, O9)

- **Goal.** No stored publish credential remains.
- **Scope.** S3 and O9.
- **Depends on.** R1 observed (E2).
- **Done when.** The line of §10 for S3.
- **Cornerstones.** None.
