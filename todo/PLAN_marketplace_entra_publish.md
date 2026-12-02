# PLAN — the extension reaches the Marketplace through Microsoft Entra ID, not a global PAT

> Status: **approved 2026-12-02 by the coai plan round (session ba0c0ef4, `proceed`, 1 of 2 reviewers; 3 findings accepted); nothing implemented yet. Next: E1 (S0 and S1), not built. Owner decision D0 (§3.6) is open.**
> Scope: the `extension` job of `.github/workflows/release.yml`, one new dispatch-only workflow, the GitHub `marketplace` environment, `src_vs_code/docs/PUBLISHING.md`, the workflow tests, and the owner's one-time Azure and Marketplace setup; this repository only (§9). No product code, no server, no contract change.

## Plan changes

> Epoch 1 · approved 2026-12-02 · by reviewers · state: open

- 1.1 · 2026-12-02 · owner · approach, epics — D0 is decided: trusted publishing (`vsce publish --oidc`), not Entra; E2 and §4 are rewritten for it

## 1. The symptom and the goal

**What runs today.** An `extension-v*` tag, or a `workflow_dispatch` with `target: extension`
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

- a short-lived Microsoft Entra ID token, obtained through GitHub Actions OIDC, does the publishing;
- only a job in a protected `marketplace` environment can obtain that token;
- the PAT path stays behind a switch as a **dated rollback**. It is deleted after one real release
  has gone out through Entra (§3.4);
- the switch goes to Entra only after the owner's setup **and** a check that does not publish (§3.4);
- a real upload happens only on an `extension-v*` tag. A dispatch is a dry run (D3);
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
| F2 | The VS Code guide (DateApproved 11/25/2026) **still says** *"On December 1, 2026, global Personal Access Tokens (PATs) in Azure DevOps are retired."* It names two secure methods: for GitHub Actions *"Publish with GitHub Actions and Trusted Publishing"* (F13), and for Azure Pipelines *"Publish from Azure Pipelines with Microsoft Entra ID"*. The Entra steps are: a **user-assigned managed identity** with role Reader; a federated credential; the identity's id read with `az rest -u https://app.vssps.visualstudio.com/_apis/profile/profiles/me --resource 499b84ac-1321-427f-aa17-267ca6975798` (*"the `id` field"*); that id *"as a member of your publisher"* with role **Contributor**; then `vsce publish --azure-credential` (vsce ≥ 2.26.1). The Entra recipe is written for Azure Pipelines. There is no GitHub Actions example for it. | <https://code.visualstudio.com/api/working-with-extensions/publishing-extension#secure-automated-publishing-to-visual-studio-marketplace> (source file in `microsoft/vscode-docs`, read 2026-12-01) |
| F3 | Uploading a `.vsix` by hand on the management page is a documented way to publish, and needs no PAT. | same page, *"Publish an extension"* (read 2026-12-01); <https://marketplace.visualstudio.com/manage> |
| F4 | `--azure-credential` asks for scope `499b84ac-…/.default` through a chain: `EnvironmentCredential`, `AzureCliCredential`, `ManagedIdentityCredential`, and two more. So an `azure/login` session is enough when no `AZURE_*` variable is in the step's environment. | the npm package `@vscode/vsce@4.1.0`, `out/auth.js` (read 2026-12-01; its hash equals the lock file's `integrity`) |
| F5 | **A PAT beats `--azure-credential`.** `getPAT` returns `options.pat` before it looks at `azureCredential`, and `--pat` **defaults to `process.env.VSCE_PAT`** on `publish` and on `verify-pat`. With `VSCE_PAT` in the step's environment, `--azure-credential` is silently ignored. Only `--oidc` drops the default. | `@vscode/vsce@4.1.0`, `out/publish.js` (`getPAT`), `out/main.js` (`publish` and `verify-pat` options), read 2026-12-01 |
| F6 | `vsce verify-pat [publisher] --azure-credential` succeeds for **any** publisher role, Reader included. A green result proves membership, not publish rights. `vsce show` takes no credential. `verify-pat` has no `--oidc` option. | `@vscode/vsce@4.1.0`, `out/store.js` (`verifyPat`), `out/main.js` (`show`, `verify-pat`), read 2026-12-01 |
| F7 | This repository runs vsce **4.1.0** (`src_vs_code/package.json:97` `^4.1.0`, `src_vs_code/package-lock.json:1529-1530`) and `@azure/identity` 4.14.1 (`package-lock.json:129-130`). `--azure-credential` and `--skip-duplicate` are in 4.1.0. **This plan needs no vsce bump.** The newest stable release is 4.1.1 (2026-11-12); its notes name a `vsce-sign` bump and one dev dependency. vsce 4.1.0 needs Node 22 or newer, and the job uses `22.x` (`release.yml:862-866`). | this repository and `gh api repos/microsoft/vscode-vsce/releases`, read 2026-12-01 |
| F8 | Federated credential: issuer `https://token.actions.githubusercontent.com`, audience `api://AzureADTokenExchange`. A subject must match exactly; a wrong one is accepted at creation and fails silently at exchange. At most 20 credentials per identity; no wildcards. | <https://learn.microsoft.com/en-us/entra/workload-id/workload-identity-federation-create-trust-user-assigned-managed-identity> |
| F9 | A job that references an environment presents a subject ending in `:environment:<NAME>`, and needs `id-token: write`. | <https://docs.github.com/en/actions/reference/security/oidc> |
| F10 | **This repository emits the IMMUTABLE subject:** `gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/actions/oidc/customization/sub` → `use_immutable_subject: true`, prefix `repo:oleksandrdubyna88@71817001/dew_flow_creds_for_devs@1343621986`. So the subject to trust is `repo:oleksandrdubyna88@71817001/dew_flow_creds_for_devs@1343621986:environment:marketplace`. | API read 2026-12-01, the same answer as on 2026-10-09; <https://learn.microsoft.com/en-us/entra/workload-id/workload-identities-github-immutable-subjects> |
| F11 | `azure/login` v3.1.0 (2026-09-10) is commit `a641126d1b8aa4d1fa005f4f92df94a3a4c4c906`, and it is still the newest release. Its inputs are `client-id`, `tenant-id` and `allow-no-subscriptions`. | `gh api repos/Azure/login/releases` and `…/commits/v3.1.0`, read 2026-12-01; `Azure/login · action.yml` |
| F12 | Environment variables and secrets reach only jobs that reference the environment. "Selected branches and tags" limits the refs that may deploy. Required reviewers work on public repositories, and this one is public. **A run that names an environment that does not exist creates it, with no rule:** *"Running a workflow that references an environment that does not exist will create an environment with the referenced name."* This repository has no `marketplace` environment (`gh api …/environments`, read 2026-12-01). | <https://docs.github.com/en/actions/reference/workflows-and-actions/deployments-and-environments>; the quote: <https://docs.github.com/en/actions/how-tos/deploy/configure-and-manage-deployments/manage-environments> (source file in `github/docs`, read 2026-12-01) |
| F13 | **Trusted publishing (`vsce publish --oidc`, no Azure) is public.** vsce 4.1.0 (2026-10-28) shows it in `--help` (PR #1348) and its README has a *"Trusted publishing"* section. The VS Code guide (F2) and Microsoft Learn (2026-10-28) name it as the method for GitHub Actions: a policy on the publisher's *Trusted Publishing* page with the repository owner, the repository, the workflow file and, as an option, the environment. Learn names the Entra identity as the method for Azure Pipelines. The Marketplace credential lives 15 minutes. vsce 4.1.0 has no dry check for it (F6). Two public reports say that it works from GitHub Actions with vsce 4.1.0 (2026-10-28, 2026-10-30), one of them with an environment. Not checked here: the `remsoftdev` publisher page. | `@vscode/vsce@4.1.0` `README.md`, `out/oidc.js`, `out/main.js`; <https://learn.microsoft.com/en-us/azure/devops/extend/publish/overview#publish-with-oidc-trusted-publishing>; `microsoft/vscode-vsce` release v4.1.0 and issue #1275 (all read 2026-12-01) |
| F14 | **An organization-scoped PAT publishes, as a temporary workaround.** A collaborator of `microsoft/vscode-docs` keeps a pinned issue with the steps: a PAT for one Azure DevOps organization (any organization of the publisher's Microsoft account), scope *Marketplace → Manage*. A Marketplace team member wrote on 2026-10-21: *"An organization-scoped PAT can serve as a temporary workaround"*. One publisher reported a real publish with it on 2026-10-20. This contradicts `PUBLISHING.md:90-91` and the vsce 401 hint. Not checked here. | <https://github.com/microsoft/vscode-docs/issues/10526>; <https://github.com/microsoft/vscode-docs/pull/10519>; <https://github.com/microsoft/vsmarketplace/issues/2121> (read 2026-12-01) |
| F15 | Three runs of `release.yml` in this repository. **46068886151** (tag `extension-v1.24.2`, 2026-11-27): green, *"Published remsoftdev.creds-for-devs v1.24.2."* with the PAT. **43094879535** (tag `extension-v1.21.3`, 2026-11-11): the publish passed, then `actions/upload-artifact` failed. **42792112748** (`workflow_dispatch` from a branch that was not `main`, 2026-11-10): it reached the publish step and stopped at *"remsoftdev.creds-for-devs v1.18.0 already exists."* | `gh run view <id>`, read 2026-12-01 |
| F16 | Two jobs of `release.yml` hold `id-token: write` today: `cli-sign` (`:521-523`) and `mcp-sign` (`:771-773`). A test allows only these two: `src_vs_code/src/test/releaseSigning.test.ts:319-327` (T4 of `todo/PLAN_windows_code_signing.md`). Another test finds the job `extension` by its name: `src_vs_code/src/test/workflowMount.test.ts:125`, `:207`. | this repository, read 2026-12-01 |

**Not confirmed — each one is checked by a step below:**

- **N1** — Which Marketplace UI adds the identity (*Members → Add*), and that it takes the profile `id`
  and not a client, object or resource id. Microsoft Learn now names both *"the service principal or
  managed identity"* as a publisher member (F13), for Azure Pipelines. One secondary source said on
  2026-10-09 that an app registration fails at publish
  (<https://dev.to/emrecodes/publishing-to-the-vs-code-marketplace-with-ci-4p2h>). Checked at O5.
- **N2** — Whether `remsoftdev`, a publisher created with a Microsoft account
  (`src_vs_code/docs/PUBLISHING.md:77-82`), accepts an identity from an Entra tenant. Checked at O5/O6.
- **N3** — Whether the identity needs an Azure role. F2's Reader is for a subscription-scoped Azure
  Pipelines connection, and `allow-no-subscriptions: true` needs none. So no role is assigned. If the
  probe's login fails, Reader is granted on the identity's resource group, and that is recorded.
- **N4** — Whether the portal's "GitHub Actions" scenario can produce the immutable subject (F10). Not
  checked, so the credential is created with an explicit subject.
- **N5** — The stored PAT's **expiry date**. Secrets are write-only from here. The owner records it
  (O7).
- **N6** — Whether the Entra road works from GitHub Actions at all. Microsoft documents it for Azure
  Pipelines only (F2, F13). There the identity is already known to an Azure DevOps organization. It is
  an inference that `profiles/me` answers for an identity that belongs to none. V1 shows it.
  - **If it fails:** add the identity to a free Azure DevOps organization connected to the same tenant
    (Stakeholder access), then re-run O4.
  - **If that fails too:** the Entra road stops, and D0 is answered with trusted publishing.
- **N7, N8** — the state of the stored PAT on a given day, and the error text of a retired PAT: in
  the stories document of E1, "Before S0 is merged".

## 3. Design

### 3.1 The road

`--azure-credential` + a user-assigned managed identity + GitHub OIDC through `azure/login` (F2, F4,
F7). This is the road that the owner named on 2026-12-01.

Trusted publishing (`--oidc`) is the method that Microsoft names for GitHub Actions, and it needs no
Azure subscription (F13). The choice between the two roads is owner decision **D0** (§3.6). S0 (§5) is
the same on both roads, so it does not wait for D0.

Manual upload (F3) is the break-glass path, not the plan. An organization-scoped PAT (F14) is a
repair for the rollback, not the plan.

### 3.2 Close the PAT-wins trap first (F5)

A "migration" that leaves the old `env:` block in place keeps publishing with the PAT. It would pass
review, and it would break on the day the PAT stops. `verify-pat` reads `VSCE_PAT` the same way, so a
green preflight could be the PAT too. Three layers:

- **Structural.** Every `run:` that passes `--azure-credential`, in the release job and in the probe,
  is `env -u VSCE_PAT npx vsce … --azure-credential`. The variable cannot reach vsce, whatever `env:`
  someone adds at step, job or workflow level. A separate guard step would not work: `env:` is per
  step, so it would never see a variable added to the publish step.
- **Absent.** No `VSCE_PAT` key in any Entra step's, that job's or the workflow's `env:`.
- **Pinned.** T1 (§6) fails on either.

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
  Branch `main` is there for the dry run and the probe. A dispatch from any other branch is refused
  by the environment. Today that dispatch reaches the publish step (F15).
- **`--skip-duplicate`** lets a re-run pass the publish step: vsce exits 0 when the version exists (F7).
  **The flag does not show which package is published; the gallery gate does.**
- **The gallery gate: one version is one set of bytes.** Each path (`pat`, `entra`, `manual`) ends at
  one step. On a tag it compares the SHA-256 of the package that the public gallery serves for the
  exact tagged version with this run's artifact. Equal: green. Different: red, and the owner reconciles
  by hand. A failed download is never a success: the step is red after 10 minutes of tries.
  `extension-release` needs it green. The URL, the cases and the measurement (F17) are in E1.2.
- **The Entra steps (S2)**, each with `if:` on the path `entra`, in this order:
  `azure/login@a641126d1b8aa4d1fa005f4f92df94a3a4c4c906 # v3.1.0` with `client-id` and `tenant-id` from
  `vars.AZURE_CLIENT_ID` and `vars.AZURE_TENANT_ID` and `allow-no-subscriptions: true`; then
  `env -u VSCE_PAT npx vsce verify-pat remsoftdev --azure-credential` (the membership preflight, F6);
  then `env -u VSCE_PAT npx vsce publish --skip-duplicate --packagePath creds-for-devs.vsix --azure-credential`
  (tag only). Nothing slow belongs between the login and the two vsce steps: the az session exchanges
  the short-lived GitHub assertion when vsce asks for the token. T1 pins that order. The `mode` step is
  red for `entra` when `vars.AZURE_CLIENT_ID` is missing.
- **Provenance guards against accidents, not against a writer** (E1.1). The real boundaries are outside
  the workflow: the tag ruleset (D2), `main`'s pull-request protection, and the single collaborator.
- **Actions stay pinned by SHA.** The `azure/login` pin is re-resolved at implementation (F11).
  Dependabot's `github-actions` ecosystem (`.github/dependabot.yml:67`) keeps it fresh.
- **`AZURE_*` values go to `azure/login` as `with:` inputs**, never exported into the vsce step (F4).
- **Every `npx vsce` in this plan means `npx --no-install vsce`**, which refuses to download.
- **Each new job has `timeout-minutes`**, as every job of this workflow has.

### 3.4 The switch, and the date of the rollback

An environment variable `MARKETPLACE_AUTH` in `marketplace` chooses the path:

| `MARKETPLACE_AUTH` | Path |
|---|---|
| unset | **`pat` until S3.** After S3: `entra`. The `mode` step prints the path that it took. |
| `pat` | The stored PAT, with today's command plus `--skip-duplicate` and the tag guard. It reads the repository secret, which stays until S3. |
| `entra` | The Entra path of 3.3. Before S2 it is red. |
| `manual` | **Break-glass.** The person has uploaded the `.vsix` by hand (F3). The job uploads nothing. The gallery gate (3.3) checks that the gallery serves the exact tagged version with the bytes of this run's artifact. Then the job succeeds, so `extension-release` runs and the GitHub release does not stay a draft. Without this value a hand upload would leave the release stuck: `extension-release` needs this job green. |
| anything else | red, listing the accepted values |

**Why unset means `pat`.** The owner's setup has not started, and the owner's word (2026-12-01) is
that the PAT publishes until the setup is complete. So the switch starts on the PAT, and going to
Entra is one deliberate act.

**The flip.** It needs all of these first: O0–O7 are done; the probe is green (V1, V2, V3); the owner saw
the role **Contributor** on the Members page; S2 is merged. Then:

1. `gh variable set MARKETPLACE_AUTH --env marketplace --body entra -R oleksandrdubyna88/dew_flow_creds_for_devs`;
2. at once, dispatch `release.yml` with `target: extension` on `main`. After S0 this is a dry run. It
   must be green: the release workflow's own login and `verify-pat` pass, and nothing is published (V7);
3. if it is red, set the variable back to `pat`.

**What no dry check proves.** `verify-pat` passes for any role (F6). The right to upload shows only
in a real publish. That proof is R1, the next real release after the flip. If R1 fails, nothing is
published, and the rollback below repairs it in the same run.

**Rolling back.** Set `MARKETPLACE_AUTH=pat`, then *Re-run failed jobs*. That re-runs
`extension-marketplace` and the `extension-release` it held back, on the same artifact.

**The date of the rollback.** The PAT path ends at the first of these:

- the day Azure DevOps stops the stored PAT: possible from 2026-12-01, announced for 2027-01-27 (F1,
  F2). An organization-scoped PAT in the same secret keeps the path alive after that (F14);
- the PAT's own expiry (N5, O7);
- **S3**, which deletes the `pat` path and `check_pat`. S3 is due 14 days after R1. `manual` stays.

**The `pat` step has no date refusal.** The Entra path does not exist yet, so a date refusal would
stop the only path that publishes. Microsoft moved the date once (F1), so a date in the workflow
would be wrong again. The publish step's own error and its hint show the end (§1), and each `pat` run
prints a warning.

### 3.5 The probe workflow, kept as the dry check

`.github/workflows/marketplace-identity.yml` (S1) is `workflow_dispatch` only. It has one job in
`marketplace`, with `contents: read` and `id-token: write`, and no `vsce publish`. It prints the
identity's profile `id` for O5 and proves membership with `verify-pat --azure-credential`. With the
input `check_pat` it proves that the stored PAT authenticates, without publishing and with no Azure
setup (N7). It stays after the migration, as the cheap answer to "does publishing still
authenticate?". Its steps, T2 and V5 are in the stories document of E1 (E1.4).

### 3.6 Owner decisions

- **D0 — the road: Entra or trusted publishing. Open.**
  - **The facts:** Microsoft names trusted publishing as the method for GitHub Actions, and the
    Entra identity as the method for Azure Pipelines (F2, F13). The vsce that this repository runs has
    `--oidc` (F7, F13).
  - **Trusted publishing needs:** one form on the publisher's *Trusted Publishing* page (owner
    `oleksandrdubyna88`, repository `dew_flow_creds_for_devs`, workflow `release.yml`, environment
    `marketplace`). No Azure subscription, no identity, no `azure/login`, no `AZURE_*` variables.
    N1, N2, N3, N4 and N6 do not apply to it.
  - **What is not known about it:** nobody opened the `remsoftdev` publisher page for this plan.
    vsce 4.1.0 has no dry check for `--oidc` (F6), so the first proof is a real release, with the PAT
    as the rollback. A policy is per publisher, not per extension. Whether the form accepts a
    repository with immutable subjects (F10) is not checked.
  - **Recommended:** before O0, the owner opens the *Trusted Publishing* page of `remsoftdev` and looks
    (two minutes). If the form is there, trusted publishing is the shorter and the documented road.
  - **Until the owner answers, this plan is the Entra road,** by the owner's word of 2026-12-01.
  - **If the owner takes trusted publishing:** §3.1, the two Entra steps of 3.3, the probe's steps 1–3,
    O0–O2 and O4–O6 are written again, as a change in `## Plan changes`. S0, the switch, the tag guard,
    `--skip-duplicate`, the `manual` path and S3 stay.
- **D1 — one identity for the publisher, or one per repository.**
  - **Recommended: one.** A user-assigned managed identity `remsoftdev-marketplace-publisher`. This
    plan gives it one federated credential, for this repository (1 of 20, F8).
  - **Why one is enough:** the Contributor role is per publisher, so separate identities do not narrow
    anything. Another repository adds its own credential later, by its own plan (§9).
  - **Either choice works with this plan**, because the code reads `vars.AZURE_CLIENT_ID`.
  - It is not the signing identity of `todo/PLAN_windows_code_signing.md` (D8 there): that one may
    sign, this one may publish.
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
  and this plan does not widen that set. O3 re-reads the ruleset, and V6 proves it (V6 is in E1.5). If the ruleset is
  ever relaxed, D2 becomes **yes**. The owner may choose yes now; no code changes either way.
- **D3 — the untagged dispatch does not publish.**
  - Only an `extension-v*` tag ref uploads (3.3). A dispatch is the dry run. Today the dispatch
    publishes from `main` without a tag, and `PUBLISHING.md:35-37` documents that ("for a re-run after
    a transient failure").
  - **Why:** a dispatch reached the publish step from a branch that was not `main` (F15). The flip
    needs a check of the release workflow that does not publish (3.4). And the re-run case is covered
    better by *Re-run failed jobs* on the tag's run, which `--skip-duplicate` makes safe.

## 4. Owner steps, once (no code)

The list is in the order of the work. The ids (O0–O9) are the names that the other sections use.
**Nothing in this list goes into a GitHub secret.** The two Azure values are identifiers, and they go
into environment **variables**.

1. **O3, part 1 — GitHub: make the environment `marketplace`. It needs no Azure, and S0 and S1 need
   it first** (F12: a run that names a missing environment creates it with no rule).
   - *Settings → Environments → New environment*, name `marketplace`.
   - *Deployment branches and tags → Selected branches and tags*: add branch `main` and tag
     `extension-v*`.
   - Add no secret. Do not set `MARKETPLACE_AUTH`: unset means the PAT (3.4).
   - D2 decides whether it gets a reviewer.
2. **O0 — Azure: a subscription exists** in your Entra tenant (portal.azure.com → *Subscriptions*).
   A managed identity is an Azure resource, so it needs one.
   - If there is none, create a **pay-as-you-go** subscription, not a free trial. A trial is disabled
     when it ends, and what then happens to the identity was not checked.
   - Add a budget alert of, say, 1 USD. The identity itself costs nothing.
   - The same subscription serves `todo/PLAN_windows_code_signing.md` (O1 there).
   - Answer D0 before this step.
3. **O1 — Azure: create the identity.**
   - Create a resource group `rg-marketplace-publishing`.
   - In it, create a *User Assigned Managed Identity* named `remsoftdev-marketplace-publisher`.
   - Assign **no** role (N3).
   - Copy two values: the identity's **Client ID** (on the identity's *Overview* page), and the
     **Directory (tenant) ID** (on *Microsoft Entra ID → Overview*).
4. **O2 — Azure: make the identity trust this repository.**
   - First re-read the subject prefix:
     `gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/actions/oidc/customization/sub`.
   - On the identity: *Federated credentials → Add credential → Other issuer*.
     - Issuer: `https://token.actions.githubusercontent.com`
     - Subject: `repo:oleksandrdubyna88@71817001/dew_flow_creds_for_devs@1343621986:environment:marketplace` (F10)
     - Audience: `api://AzureADTokenExchange`
     - Name: `creds-marketplace`
   - Copy the subject exactly. A wrong subject is accepted here and fails later (F8).
   - The same thing in Cloud Shell:
     `az identity federated-credential create --name creds-marketplace --identity-name remsoftdev-marketplace-publisher --resource-group rg-marketplace-publishing --issuer https://token.actions.githubusercontent.com --subject '<subject above>' --audiences api://AzureADTokenExchange`.
5. **O3, part 2 — GitHub: put the two ids into the environment `marketplace`, as variables.**
   - `AZURE_CLIENT_ID` = the Client ID of O1.
   - `AZURE_TENANT_ID` = the Directory (tenant) ID of O1.
   - `gh variable set AZURE_CLIENT_ID --env marketplace -R oleksandrdubyna88/dew_flow_creds_for_devs`
     (and the same for the tenant).
6. **O4, O5, O6 — the identity becomes a member of the publisher. This needs S1 merged.**
   - **O4:** dispatch *marketplace-identity* on `main`. The run is red at `verify-pat`, as expected.
     Step 2 prints the profile `id`. Copy it.
   - **O5:** at <https://marketplace.visualstudio.com/manage>, open `remsoftdev` → *Members → Add*,
     paste the id, and choose role **Contributor** (F2, N1).
   - **O6:** dispatch the probe again. It must be green. That proves membership only (F6), so check
     the role on the Members page by eye. Then dispatch it once more with `check_pat`; it must be
     green, which proves the rollback.
7. **O7 — record the stored PAT's expiry** in §11. Read it at dev.azure.com → *User settings →
   Personal access tokens*. Note there also whether the token is global ("All accessible
   organizations"). S0 moves the date into `src_vs_code/docs/PUBLISHING.md`. **The rollback is only
   as long as the PAT.** If the PAT is global, or if it expires before the flip, the owner chooses one
   of two things and records the choice in §11:
   - **replace it now** with an organization-scoped PAT in the same secret (F14), then run the probe
     with `check_pat`;
   - **declare the rollback to be manual upload only** (F3). The `pat` path then only waits for S3.
8. **O8 — the flip, after S2.** The three steps of 3.4. The owner does it, or says the word and the
   agent does it.
9. **O9 — after R1 and S3: retire the PAT.**
   - `gh secret delete VSCE_PAT -R oleksandrdubyna88/dew_flow_creds_for_devs`.
   - Revoke the token on dev.azure.com **once no repository still needs it**. On 2026-10-09 it was
     possibly shared with the twins: `dew_flow_connect_other_ais` held a `VSCE_PAT` repository secret,
     and `wsl_care` held one as an environment secret (§9).

## 5. Build order

S0 and S1 need nothing from Azure. They start now.

| Step | What | Who | When |
|---|---|---|---|
| O3, part 1 | the environment `marketplace` with its ref rule | owner (or the agent, on the owner's word) | before S0 and S1 merge |
| **S0** | PR: the PAT path made safe. The three jobs (3.3) and the switch (3.4) with the paths `pat` and `manual`; the tag guard on the publish step; `--skip-duplicate`; the Node setup and the gallery gate (3.3); the failure hint. No Entra code, no `id-token`. Tests T0 and T3. Docs: the list is in E1.3. | agent | now |
| V0 | After S0 merges: dispatch `release.yml` with `target: extension` on `main`. It is a dry run now. It must be green and must publish nothing. | agent | after S0 |
| **S1** | PR: `marketplace-identity.yml` (3.5) + test T2. With `check_pat` it answers N7 as soon as the environment exists. | agent | now |
| D0 | the road | owner | before O0 |
| O0–O2, O3 part 2 | subscription, identity, trust, the two variables | owner | the owner's time |
| O4–O7 | profile id, membership, dry proof, PAT expiry | owner | after S1 |
| **S2** | PR: the Entra path. The three Entra steps of 3.3; `id-token: write` on `extension-marketplace`; `entra` stops being red. Tests T1, and `releaseSigning.test.ts:319-327` now allows three holders (F16). `PUBLISHING.md`: Entra first, the PAT section marked as the dated rollback. **S2 does not start before O6 is green.** | agent | after O6 |
| O8 | the flip, with its dry run (V7) | owner | after S2 |
| R1 | The next `extension-v*` tag publishes through Entra, observed (V4). It is the proof of the publish right. This repository made 17 `extension-v*` tags in 2026-11, so R1 comes with the normal work. If none is due within 14 days after the flip, the owner decides whether to cut a patch release. | owner + agent | after O8 |
| **S3** | PR: delete the `pat` path and `check_pat`; unset now means `entra`; `PUBLISHING.md` loses the PAT section; `src_vs_code/package.json:82` `"publish": "vsce publish"` is the local PAT route, and it is removed, or `PUBLISHING.md` says that it is break-glass only. Then O9. | agent, owner | 14 days after R1 |
| — | **the announced end of global PATs (F1)** | | **2027-01-27** |

S1 comes before S2 because it proves each Azure and Marketplace step with nothing at stake. If O5
fails (N1/N2), S2 does not start, and D0 is answered with trusted publishing. S0 does not wait for
any of that: its value is the same on both roads.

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

The tests and checks of S0 and S1 are in the stories document of E1
([PLAN_marketplace_entra_publish_E1.md](PLAN_marketplace_entra_publish_E1.md)): T0 and T3 (S0), T2
(S1), and V0, V5, V6, V8 and V9. The tests go in `src_vs_code/src/test/`.

- **T1 (S2)**:
  - the jobs with `id-token: write` are exactly `cli-sign`, `mcp-sign` and `extension-marketplace`
    (F16), and `extension-marketplace` declares `environment: marketplace`;
  - every command carrying `--azure-credential` starts with `env -u VSCE_PAT`;
  - `VSCE_PAT` is in no Entra step's `env:`, nor in the job's or the workflow's;
  - `azure/login@` is followed by a 40-hex SHA and immediately by the two Entra vsce steps;
  - the Entra publish step has the tag condition (T0's rule covers it).

  **Break-it:** put `VSCE_PAT: ${{ secrets.VSCE_PAT }}` back into the Entra publish step, and separately
  drop its `env -u VSCE_PAT`. Watch T1 fail naming F5 each time, then restore and watch it pass. Both
  outputs go in the PR.
- `npm run typecheck` and `npm test` in `src_vs_code`, the server suite (untouched, as a guard), and
  `ci-server.yml`'s actionlint job (`ci-server.yml:425-426`) over the two workflow files.
- `plan-lifecycle.mjs` and `pin-check.mjs` of `.agents/conventions/tools/`.

On the real services:

- **V1 (O4)** — the probe prints a profile `id`. This proves the credential, the immutable subject
  (F10) and `azure/login`.
- **V2 (O6)** — `verify-pat --azure-credential` prints *"The Personal Access Token verification
  succeeded for the publisher 'remsoftdev'."* That is the literal string in vsce's `store` module,
  even for an Entra token. It proves membership (F6).
- **V3 (O6)** — `check_pat` passes, so the rollback is alive.
- **V4 (R1)** — the tag's `extension-marketplace` log shows the path `entra` and `Published
  remsoftdev.creds-for-devs v<version>.`, with no `VSCE_PAT` in its environment. `npx vsce show
  remsoftdev.creds-for-devs` serves that version within minutes. The GitHub release became public
  only after that. **V4 is the only proof of the publish right** (3.4).
- **V7 (O8)** — the dry run of the flip: the same dispatch as V0, with the path `entra`. The log shows
  the `azure/login` step and a passed `verify-pat --azure-credential`, and no `Publishing '…'` line.

## 7. Growth surfaces

None that grows without a bound in our hands:

- the probe keeps nothing;
- the `extension-vsix` artifact already exists (`release.yml:925-928`) and its retention is unchanged;
- the identity holds one federated credential (1 of 20, F8);
- each run of a job in `marketplace` leaves one deployment record at GitHub: about 20 a month at the
  rate of 2026-11 (17 extension tags, plus dry runs and probe runs). GitHub holds them; they are a
  few hundred bytes each, and nothing here reads them;
- the rollback path has an end (3.4), and S3 deletes it.

## 8. Risks and follow-ups

- **The PAT stops after S0 and before the flip.** The publish step goes red and prints the hint. The
  repairs: a new PAT in the same secret (F14) and *Re-run failed jobs*; or the manual path of §5.
- **The Entra road is not the documented road for GitHub Actions (F2, F13, N6).** D0 is the answer.
  S1 proves the road before S2 starts.
- **N1/N2 fail at O5.** The plan stops before any release code depends on them. D0 is then answered
  with trusted publishing.
- **No Azure subscription.** O0 is the first Azure step for that reason. Trusted publishing needs
  none (D0).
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
`wsl_care · todo/PLAN_marketplace_entra_publish.md` are not started. Their text is from 2026-10-09
and was not changed on 2026-12-01. No step of this plan waits for a twin, and no fact of this plan is
held only in a twin (§2).

| Item | This plan | The twins (not started) |
|---|---|---|
| Managed identity + `remsoftdev` membership | built here (O1, O5). It is per publisher, so it can serve the twins later (D1). | each twin's own plan adds its own federated credential. |
| Federated credential | `creds-marketplace`, this repository's immutable subject | their own; not made by this plan |
| Workflow, environment, tests, docs | here | theirs. On 2026-10-09 the coai publish **skipped** with a warning when unconfigured, where this one **fails**; each keeps its own contract. |
| `VSCE_PAT` | deleted here at O9 | their secrets are not touched. The token itself is revoked only when no repository needs it. |
| D0, F1, F13, F14 | recorded here on 2026-12-01 | not in the twins' text. They apply to the twins in the same way. |

**Disjoint:** no file is shared. Noted for `wsl_care`'s author and not edited from here (read
2026-10-09, not read again on 2026-12-01): its `.github/workflows/release-extension.yml:51` sketched
the name-only subject, but `wsl_care` also answered `use_immutable_subject: true`. The same comment
put `--azure-credential` on `vsce show`, which takes no credential.

Inside this repository there is one more boundary: `todo/PLAN_windows_code_signing.md`. It shares
the subscription question (O0 here, O1 there), it names this plan's identity as a different one (D8
there), and S2 widens its test T4 (§8).

## 10. Definition of Done

- [ ] D0 answered by the owner, and recorded in §11.
- [ ] E1 is done: the "Done when" list of its stories document (the environment, S0 and S1).
- [ ] O0–O7 done and recorded (§11): the identity, a federated credential with the immutable subject,
      the two variables, the Contributor member, and the PAT expiry. V1 and V2 observed.
- [ ] S2 merged; `id-token: write` on `cli-sign`, `mcp-sign` and `extension-marketplace` and on no
      other job; T1 watched failing with `VSCE_PAT` in the Entra step and passing without it;
      `PUBLISHING.md` says Entra first.
- [ ] The flip done with its dry run (V7).
- [ ] One real `extension-v*` release published through Entra and observed (V4), before the stored PAT
      stops (announced: 2027-01-27).
- [ ] S3 merged within 14 days after R1; `VSCE_PAT` deleted here; the token revoked once no
      repository needs it.
- [ ] Deviations recorded, N1–N8 as observed, and the plan promoted to `research/` with
      `IMPLEMENTED <date>`.

## 11. Recorded by the owner

Identifiers and dates only, never a secret.

| Item | Value | Date |
|---|---|---|
| D0 — the road (Entra / trusted publishing), and what the *Trusted Publishing* page showed | | |
| O0 — subscription exists (yes/no, offer type) | | |
| O1 — identity client id / tenant id | | |
| O4 — profile `id` | | |
| O5 — what the Members UI asked for (N1) | | |
| O7 — `VSCE_PAT` expiry; global or organization-scoped; the choice of O7 | | |
| O8 — the date of the flip | | |
| R1 — the first release through Entra (tag, run id) | | |

## 12. Open questions for the owner

- **D0 is still open** (§3.6): the Entra road, or trusted publishing (`vsce publish --oidc`). This plan
  is built on the Entra road. S0 needs neither of the two.

## Epics

Three epics, in this order. Each epic's stories are one document,
`todo/PLAN_marketplace_entra_publish_E<n>.md`, written when that epic starts.

### E1 — the release path made safe on the PAT, and the probe (S0, S1)

- **Goal.** The defects of §1 that need no Azure are repaired, and the dry checks exist.
- **Scope.** S0 and S1 of §5.
- **Depends on.** The environment `marketplace` (O3, part 1). Not on D0, and not on Azure.
- **Done when.** The "Done when" list of its stories document.
- **Cornerstones.** The publish guard: the tag condition on each `vsce publish`, and the gallery gate.
- **Stories.** [PLAN_marketplace_entra_publish_E1.md](PLAN_marketplace_entra_publish_E1.md).

### E2 — the Entra path and the flip (S2, O8, R1)

- **Goal.** An `extension-v*` tag publishes with no stored long-lived credential.
- **Scope.** The owner's O0–O7, S2 with T1, the flip O8 with V7, and R1 with V4.
- **Depends on.** E1; D0 answered with Entra (with trusted publishing, this epic is written again
  first, D0); O6 green.
- **Done when.** The lines of §10 for O0–O7, S2, the flip and R1.
- **Cornerstones.** The credential boundary: which jobs hold `id-token: write` (T1), and the PAT-wins
  trap (3.2).

### E3 — the PAT retired (S3, O9)

- **Goal.** No stored publish credential remains.
- **Scope.** S3 and O9.
- **Depends on.** R1 observed (E2).
- **Done when.** The line of §10 for S3.
- **Cornerstones.** None.
