# PLAN — the extension reaches the Marketplace through Microsoft Entra ID, not a global PAT

> Status: **plan only, nothing implemented yet — written 2026-10-09, refreshed 2026-12-01 against
> `main` at `3f418d98`. Not approved yet. Owner decision D0 (§3.6) is open, and it comes before any
> Azure work.** Scope: the `extension` job of `.github/workflows/release.yml` (the Marketplace publish
> and the GitHub release around it), one new dispatch-only workflow, the GitHub `marketplace`
> environment, `src_vs_code/docs/PUBLISHING.md`, the workflow tests in `src_vs_code/src/test/`, and
> the owner's one-time Azure and Marketplace setup. No product code, no server, no contract change.
>
> **The date moved.** This plan was written for a hard deadline of 2026-12-01. On 2026-10-23 the Azure
> DevOps announcement moved the end of global PATs to **2027-01-27** (F1). The VS Code guide still
> says 2026-12-01 (F2). This plan takes the careful reading: the stored PAT can stop on any day from
> 2026-12-01, and its announced end is 2027-01-27.
>
> **The owner's word, 2026-12-01:** start this plan for this repository only. The PAT stays as the
> dated rollback. The switch to Entra waits for the owner's one-time Azure setup. The twin plans in
> `dew_flow_connect_other_ais` and `wsl_care` are not started and are not changed (§9).

## 1. The symptom and the goal

**What runs today.** An `extension-v*` tag, or a `workflow_dispatch` with `target: extension`
(`release.yml:19-37`, `:843`), runs one job, `extension` (`release.yml:841-962`):

1. `npm ci`, typecheck and tests (`:868-882`);
2. it refuses a placeholder publisher (`:884-892`) and a tag that disagrees with `package.json` (`:897-908`);
3. it packages once (`:912-913`);
4. it publishes with a stored token, **failing closed** when the token is absent:

   ```yaml
   # release.yml:915-923
   - name: Publish to the Marketplace
     env:
       VSCE_PAT: ${{ secrets.VSCE_PAT }}
     run: |
       if [ -z "${VSCE_PAT}" ]; then echo "VSCE_PAT secret is not set — see docs/PUBLISHING.md."; exit 1; fi
       npx vsce publish --packagePath creds-for-devs.vsix --pat "${VSCE_PAT}"
   ```

5. Only after the publish does it upload the build artifact (`:925-928`). For a tag, it then writes the
   notes and makes release-please's draft public with the `.vsix` attached (`:932-962`).

`VSCE_PAT` is a repository secret, set 2026-08-24 (`gh secret list`, read 2026-12-01). The handover doc
says it must be created for **"Organization: All accessible organizations"**, scope *Marketplace →
Manage* (`src_vs_code/docs/PUBLISHING.md:84-93`, and `:39-48` for the secret). That is a **global** PAT.
The last publish, 1.24.2 on 2026-11-27, worked with it (F15).

**Three defects of this job. Each one is measured (F15) or read from the code.**

- **The publish stops when the PAT stops.** Azure DevOps ends global PATs (F1). From that day step 4
  fails on every tag.
- **A dispatch publishes from any branch.** Step 4 has no tag condition. A `workflow_dispatch` from a
  branch that was not `main` reached `vsce publish` on 2026-11-10. Only the error *"already exists"*
  stopped it, because that branch held a version that was already published.
- **A re-run after a late failure cannot pass.** The publish has no `--skip-duplicate`, and it comes
  before `actions/upload-artifact`. On 2026-11-11 the publish of 1.21.3 succeeded and the upload step
  failed. A re-run of that job runs `vsce publish` again, and vsce refuses a version that exists.

**What happens to a release now, before any step of this plan is merged.**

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
   and *"already exists."* (the version is published; see the third defect).
3. Nothing is published, and nothing is half-published. The steps after the publish do not run. So
   the run holds **no** `extension-vsix` artifact, and release-please's draft stays a draft.
4. **The first repair to try, when the cause is the PAT:** make an organization-scoped PAT (F14).
   Check it on your own machine with `npx vsce verify-pat remsoftdev --pat <token>`; that publishes
   nothing. Put it in the same secret
   (`gh secret set VSCE_PAT -R oleksandrdubyna88/dew_flow_creds_for_devs`), and select
   *Re-run failed jobs* on the tag's run. The workflow does not change.
5. **The second repair, by hand:** check out the tag. In `src_vs_code` run `npm ci` and
   `npx vsce package --out creds-for-devs.vsix`. Upload the file at
   <https://marketplace.visualstudio.com/manage> (F3). Then finish the GitHub release by hand:
   `gh release upload <tag> creds-for-devs.vsix --clobber` and
   `gh release edit <tag> --draft=false --title "CredsForDevs <version>" --notes-file <notes>`.
6. **Do not dispatch `release.yml` with `target: extension` as a test.** Before S0 it publishes.
   Before S0 or S1, CI has no safe test of the stored PAT: the first sign is a red publish step on a
   real tag. This repository made 17 `extension-v*` tags in 2026-11, so that sign comes fast.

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

Each fact shows the date it was last read. Facts with no new date were read on 2026-10-09 and were
not read again. The twin plan in `dew_flow_connect_other_ais` holds the long quotes of 2026-10-09.
This plan does not depend on it: each fact that this plan uses has its source in this table.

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
| F13 | **Trusted publishing (`vsce publish --oidc`, no Azure) is public now.** On 2026-10-09 it was hidden and not complete. vsce 4.1.0 (2026-10-28) shows it in `--help` (PR #1348) and its README has a *"Trusted publishing"* section. The VS Code guide (F2) and Microsoft Learn (2026-10-28) name it as the method for GitHub Actions: a policy on the publisher's *Trusted Publishing* page with the repository owner, the repository, the workflow file and, as an option, the environment. Learn names the Entra identity as the method for Azure Pipelines. The Marketplace credential lives 15 minutes. vsce 4.1.0 has no dry check for it (F6). Two public reports say that it works from GitHub Actions with vsce 4.1.0 (2026-10-28, 2026-10-30), one of them with an environment. Not checked here: the `remsoftdev` publisher page. | `@vscode/vsce@4.1.0` `README.md`, `out/oidc.js`, `out/main.js`; <https://learn.microsoft.com/en-us/azure/devops/extend/publish/overview#publish-with-oidc-trusted-publishing>; `microsoft/vscode-vsce` release v4.1.0 and issue #1275 (all read 2026-12-01) |
| F14 | **An organization-scoped PAT publishes, as a temporary workaround.** A collaborator of `microsoft/vscode-docs` keeps a pinned issue with the steps: a PAT for one Azure DevOps organization (any organization of the publisher's Microsoft account), scope *Marketplace → Manage*. A Marketplace team member wrote on 2026-10-21: *"An organization-scoped PAT can serve as a temporary workaround"*. One publisher reported a real publish with it on 2026-10-20. This contradicts `PUBLISHING.md:90-91` and the vsce 401 hint. Not checked here. | <https://github.com/microsoft/vscode-docs/issues/10526>; <https://github.com/microsoft/vscode-docs/pull/10519>; <https://github.com/microsoft/vsmarketplace/issues/2121> (read 2026-12-01) |
| F15 | Three runs of `release.yml` in this repository. **46068886151** (tag `extension-v1.24.2`, 2026-11-27): green, *"Published remsoftdev.creds-for-devs v1.24.2."* with the PAT. **43094879535** (tag `extension-v1.21.3`, 2026-11-11): the publish passed, then `actions/upload-artifact` failed. **42792112748** (`workflow_dispatch` from a branch that was not `main`, 2026-11-10): it reached the publish step and stopped at *"remsoftdev.creds-for-devs v1.18.0 already exists."* | `gh run view <id>`, read 2026-12-01 |
| F16 | Two jobs of `release.yml` hold `id-token: write` today: `cli-sign` (`:521-523`) and `mcp-sign` (`:771-773`). A test allows only these two: `src_vs_code/src/test/releaseSigning.test.ts:319-327` (T4 of `todo/PLAN_windows_code_signing.md`). Another test finds the job `extension` by its name: `src_vs_code/src/test/workflowMount.test.ts:125`, `:207`. | this repository, read 2026-12-01 |
| F17 | **The public gallery serves the bytes that were uploaded.** For 1.24.2 the package from the gallery has SHA-256 `467ed3e6…b8f2b2bf`, by both URL shapes (`…/publishers/remsoftdev/vsextensions/creds-for-devs/<version>/vspackage` on `marketplace.visualstudio.com`, and the `assetbyname` shape of 3.3). The asset `creds-for-devs.vsix` of the GitHub release `extension-v1.24.2` has the same digest. For 1.24.1 the gallery (the `vspackage` shape) and the release asset are equal too (`a33323da…352f89a1`). The wire body can be gzip; the hash is of the decoded body. An absent version (`9.99.99`) answers **404** on both shapes. Not measured: how long after an upload the gallery serves a new version; whether `vsce package` gives equal bytes twice. | `curl` to the two URLs, and `gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/releases/tags/<tag>` (`.assets[].digest`), read 2026-12-02 |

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
- **N7** — Whether the stored PAT works on a given day. The last proof is 2026-11-27 (F15). The probe's
  `check_pat` (S1) or a dry run (S0) answers it without a publish.
- **N8** — The text of the error for a retired global PAT. §1 lists what the vsce source can print.

## 3. Design

### 3.1 The road

`--azure-credential` + a user-assigned managed identity + GitHub OIDC through `azure/login` (F2, F4,
F7). This is the road that the owner named on 2026-12-01.

On 2026-10-09 this road was chosen because trusted publishing (`--oidc`) was not ready. **That reason
is gone (F13).** Trusted publishing is now the method that Microsoft names for GitHub Actions, and it
needs no Azure subscription. The choice between the two roads is owner decision **D0** (§3.6). This
plan stays on the Entra road until the owner answers D0. S0 (§5) is the same on both roads, so it
does not wait for D0.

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

| Job | Does | Permissions | Environment |
|---|---|---|---|
| `extension` | `release.yml:852-913` unchanged: checkout, the shared rules, install, typecheck, test, the publisher and version guards, package. Then the upload of `extension-vsix` (`:925-928`). **The publish step and the release steps leave.** It gains `outputs: version: ${{ steps.version.outputs.version }}`, because `:960` reads that step and a different job cannot. It keeps its name: a test finds it by the name (F16). | `contents: read` (it no longer writes the release) | — |
| `extension-marketplace` (new) | `needs: extension`, with the same `if:` as `extension` (`:843`); `defaults.run.working-directory: src_vs_code`. **One** checkout, with `fetch-depth: 0`. A second checkout would `git clean -ffdx` away `node_modules` and the downloaded `.vsix`, because the action's default is `clean: true`. Provenance comes next (below), then `actions/setup-node` with Node 22 and a check of the Node version (below), then `npm ci --ignore-scripts`, so the lock file decides which vsce runs (F7). Then download `extension-vsix` with `path: src_vs_code`, using the pin `actions/download-artifact@9000827ccba6bdab643e8b6fd33ac0654aef8333 # v8.0.2` already used at `release.yml:237`. Then the steps below, in this order. | `contents: read`; S2 adds `id-token: write` | `marketplace` |
| `extension-release` (new) | `needs: [extension, extension-marketplace]`, `if:` tag; `defaults.run.working-directory: src_vs_code`. Checkout, for `package.json` and `CHANGELOG.md`, the same `actions/setup-node` step (the notes step runs `node`, `:935`), and the artifact with `path: src_vs_code`. Then `release.yml:932-962`, with its `GH_TOKEN` env (`:948-949`) and **one** change: the title at `:960` reads `needs.extension.outputs.version`. | `contents: write` | — |

`extension-marketplace`, step by step:

```yaml
- provenance: git merge-base --is-ancestor "$GITHUB_SHA" origin/main, right after the single fetch-depth: 0
  checkout and before anything is installed (a depth-1 clone cannot prove that a tag behind main's tip
  is an ancestor)
- actions/setup-node@949feb2413d6458794dcd2491c4babbbce0c15c1 # v7.1.0   with: node-version: 22.x   (no cache: input)
  # the pin and the version of the job `extension` (:862-864). Each job has its own runner, so that job's
  # Node 22 does not carry over. vsce 4.1.0 needs Node 22 or newer (F7).
- node --version   # printed; RED unless it starts with "v22." — on every run, the dry run too
- npm ci --ignore-scripts;  then the download of extension-vsix into src_vs_code
- id: mode   # writes path=pat|entra|manual and prints it as a notice; never "exit 0 to skip"
  # unset -> pat until S3 (after S3: entra);  pat -> pat;  entra -> entra;  manual -> manual
  # entra before S2 -> RED ("the Entra path is not built yet");  ANY other value -> RED, naming the three
  # entra with no vars.AZURE_CLIENT_ID -> RED, as a missing VSCE_PAT is today (:919-922)

# --- the Entra path (S2); every step: if path == 'entra'
- azure/login@a641126d1b8aa4d1fa005f4f92df94a3a4c4c906 # v3.1.0
  with: client-id: ${{ vars.AZURE_CLIENT_ID }}, tenant-id: ${{ vars.AZURE_TENANT_ID }}, allow-no-subscriptions: true
- env -u VSCE_PAT npx vsce verify-pat remsoftdev --azure-credential       (membership preflight, F6)
- env -u VSCE_PAT npx vsce publish --skip-duplicate --packagePath creds-for-devs.vsix --azure-credential   (TAG ONLY)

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

Each login, `verify-pat` and publish step carries an `if:` on `steps.mode.outputs.path`. Environment-scoped
variables cannot be read in a job-level `if:`, so the switch has to be step-level. **`azure/login` sits
directly before the two Entra vsce steps**: the az session exchanges the short-lived GitHub assertion when
vsce asks for the Azure DevOps token, so nothing slow belongs in between. T1 pins that order.

**The gallery gate (`src_vs_code/scripts/gallery-identity.cjs`).** One version is one set of bytes.
`--skip-duplicate` takes "the version exists" as success. It does not show that the published package
is this run's artifact, and `extension-release` would then attach other bytes to the GitHub release.
A hand upload has the same risk. So each path ends at one gate, and `extension-release` needs it green:

1. The gate asks the public gallery for the package of one exact version, with no credential:
   `GET https://remsoftdev.gallery.vsassets.io/_apis/public/gallery/publisher/remsoftdev/extension/creds-for-devs/<version>/assetbyname/Microsoft.VisualStudio.Services.VSIXPackage`.
   The version is in the URL. A newer version in the gallery changes nothing, so an older tag can be
   recovered.
2. **200:** it computes the SHA-256 of the decoded body and of `creds-for-devs.vsix`, and prints both.
   Equal: green. Different: red at once, with *"the gallery serves a different package for
   <version>"*. Then see item 5.
3. **Each other result is not an answer:** 404 (the version is not served, F17), 429, a 5xx, a network
   error, a timeout, a body larger than 50 MB (the package is about 1.3 MB). The gate asks again each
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

Notes:

- **The tag guard is on the publish step.** Each step that runs `vsce publish` has
  `startsWith(github.ref, 'refs/tags/extension-v')` in its own `if:`, together with its path. No other
  step uploads. So a `workflow_dispatch` on a branch is a **dry run**: it builds, tests, packages and
  authenticates (`verify-pat`), and it publishes nothing (D3). T0 pins the condition on every
  `vsce publish`.
- **The environment guards the refs.** `marketplace` admits tag `extension-v*` and branch `main`.
  Branch `main` is there for the dry run and the probe. A dispatch from any other branch is refused
  by the environment. Today that dispatch reaches the publish step (F15).
- **A dispatch against a tag ref passes the tag guard.** `workflow_dispatch` accepts `extension-v1.2.3`
  as its ref. The tag was made by the release App (D2). For a published version the publish step skips.
  That run built a new `.vsix`, so the gallery gate is red unless the bytes are equal (item 6 above).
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

**Why unset means `pat` now.** The text of 2026-10-09 made Entra the default, because the owner's
setup was planned before the code. On 2026-12-01 the setup has not started, and the owner's word is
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

The text of 2026-10-09 made the `pat` step refuse on or after 2026-12-01. That refusal is removed.
The date is today, and the Entra path does not exist yet, so the refusal would stop the only path
that publishes. Microsoft moved the date once (F1), so a date in the workflow would be wrong again.
The publish step's own error and its hint show the end (§1), and each `pat` run prints a warning.

### 3.5 The probe workflow, kept as the dry check

`.github/workflows/marketplace-identity.yml` is `workflow_dispatch` only. It has one job in
`marketplace`, with `contents: read` and `id-token: write`. It contains no `vsce publish`. Its steps:

0. Checkout (`persist-credentials: false`), the job's only one.
1. `azure/login` (as above).
2. `az rest -u https://app.vssps.visualstudio.com/_apis/profile/profiles/me --resource 499b84ac-1321-427f-aa17-267ca6975798 --query "{id:id,displayName:displayName}"`.
   This prints the profile `id`, which O5 pastes. It is an identifier, not a secret. It is the cheapest
   first answer to N6, and it runs before any Node setup.

   2b. `setup-node` (the pin and the Node 22 of 3.3), then `npm ci --ignore-scripts` in `src_vs_code`. This runs before any `vsce`, so
   `npx vsce` resolves the lock file's 4.1.0 (F7) from `node_modules/.bin`. A fresh runner has no vsce
   of its own, and `npx` with nothing installed would fetch whatever version is newest.
3. `env -u VSCE_PAT npx vsce verify-pat remsoftdev --azure-credential`, with **no**
   `continue-on-error`. Before O5 the run is red, as expected, and step 2 has already printed the id.
   After O5 a green run is the evidence.
4. `npx --no-install vsce show remsoftdev.creds-for-devs --json`, with
   `if: always() && steps.install.outcome == 'success'` on the step (2b carries `id: install`),
   printing the served version. It still runs when step 3 failed, but **never after a failed
   install**: with no local vsce, a plain `npx` would download whatever version is newest and run it in
   a job holding `id-token: write`. This is a public read with no credential.
5. A boolean input, `check_pat` (default false). When it is true, steps 1, 2 and 3 are **skipped**
   (2b still runs), and one step runs `npx vsce verify-pat remsoftdev` with `VSCE_PAT` in its own
   `env:`. That separate run proves that the stored PAT authenticates, without publishing (N7). It
   needs no Azure setup, only the environment (O3).

It stays after the migration. It is the cheap answer to "does publishing still authenticate?".

### 3.6 Owner decisions

- **D0 — the road: Entra or trusted publishing. New on 2026-12-01, and open.**
  - **What is new:** Microsoft now names trusted publishing as the method for GitHub Actions, and the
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
    O0–O2 and O4–O6 are written again before approval. S0, the switch, the tag guard,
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
  and this plan does not widen that set. O3 re-reads the ruleset, and V6 proves it. If the ruleset is
  ever relaxed, D2 becomes **yes**. The owner may choose yes now; no code changes either way.
- **D3 — the untagged dispatch. Changed on 2026-12-01: it no longer publishes.**
  - **Before:** the plan kept the publish from `main` without a tag, as `PUBLISHING.md:35-37`
    documents it ("for a re-run after a transient failure").
  - **Now:** only an `extension-v*` tag ref uploads (3.3). A dispatch is the dry run.
  - **Why:** a dispatch reached the publish step from a branch that was not `main` (F15). The flip
    needs a check of the release workflow that does not publish (3.4). And the re-run case is covered
    better by *Re-run failed jobs* on the tag's run, which `--skip-duplicate` makes safe.
  - `PUBLISHING.md:35-37` changes in S0 to say so.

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
| **S0** | PR: the PAT path made safe. The three jobs (3.3) and the switch (3.4) with the paths `pat` and `manual`; the tag guard on the publish step; `--skip-duplicate`; the Node setup and the gallery gate (3.3); the failure hint. No Entra code, no `id-token`. Tests T0 and T3. Docs: `PUBLISHING.md:20-23` and `:116-117` (what the workflow does), `:32-33` (`--skip-duplicate`), `:35-37` (the dispatch is a dry run), `:39-48` and `:84-93` (the PAT is the dated rollback; the repairs of §1; `:41-42` "on the organisation that owns the publisher" contradicts `:90` "All accessible organizations", and F14 changes both), `:143-152` (a check "the publish credential authenticates": the dry run; and the PAT expiry line). Also `research/architecture.md:376` and `:404-406`, and `research/module_extension.md:8490-8495`, where they describe the publish. NOT the root `POST_DEPLOY.md`, which is the server deploy checklist; its `:51-53` says that extension checks belong with the extension. That also keeps S0 out of `ci-server.yml`'s push `paths` (`:19`), so merging it does not rebuild the server image. | agent | now |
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

**Changed on 2026-12-01:** S0 is new. On 2026-10-09 the three jobs and the switch came in S2, after
the owner's setup, with dates from 2026-10-16 to 2026-11-24. None of those dates was met, by the
owner's decision of 2026-10-09 not to implement yet. S0 takes out of S2 the part that needs no Azure,
so the three defects of §1 are repaired before the owner's setup.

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

The tests go in `src_vs_code/src/test/`. `releaseSigning.test.ts:32-142` already slices `release.yml`
into jobs and steps, with comment lines dropped and CRLF normalised. S0 moves those helpers into one
shared test module, and both test files use it. A second copy of the slicer is not written.

- **T0 (S0)**:
  - `vsce publish` appears **only** in `extension-marketplace`, and not in the job `extension`, the
    probe or any other workflow;
  - every step that contains `vsce publish` has `startsWith(github.ref, 'refs/tags/extension-v')` in
    its `if:`, and its command has `--skip-duplicate` and `--packagePath creds-for-devs.vsix`;
  - `secrets.VSCE_PAT` appears **only** in the two `pat` steps (and in the probe's `check_pat` step);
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
  - `mode` takes unset as `pat`, rejects unknown values, and is red for `entra` (until S2);
  - the `manual` path has no upload step, and on a tag the gate gets `needs.extension.outputs.version`;
  - `extension-release` `needs` both jobs, so a failed publish never makes the release public, and
    its title reads `needs.extension.outputs.version`, never `steps.version`;
  - both new jobs set `working-directory: src_vs_code` and download the artifact into it.

  **Break-it:** remove the tag condition from the `pat` publish step, and separately remove its
  `--skip-duplicate`. Watch T0 fail each time, then restore and watch it pass. Both outputs go in the
  PR.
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
- **T2 (S1)**: the probe workflow is dispatch-only, in `marketplace`, and contains no `vsce publish`.
  It runs `npm ci --ignore-scripts` before its first `vsce`. Its Entra `verify-pat` starts with
  `env -u VSCE_PAT` and has no `continue-on-error`, and its `vsce show` runs only after a successful
  install (`steps.install.outcome == 'success'`). No `npx` in it may download (`--no-install`). Its
  `az rest` prints a `--query` projection, not the raw response.
- `npm run typecheck` and `npm test` in `src_vs_code`, the server suite (untouched, as a guard), and
  `ci-server.yml`'s actionlint job (`ci-server.yml:425-426`) over the two workflow files.
- `node .agents/conventions/tools/plan-lifecycle.mjs` and `node .agents/conventions/tools/pin-check.mjs`.

On the real services:

- **V0 (after S0)** — a dispatch of `release.yml` with `target: extension` on `main` is green. Its
  `extension-marketplace` log shows a Node version that starts with `v22.`, the path `pat`, a passed
  `verify-pat`, and no `Publishing '…'` line. The gallery gate prints the gallery's answer for the
  manifest's version. `extension-release` is skipped.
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
- **V5 (S1, negative)** — a probe dispatched from a branch other than `main` is refused by the
  environment (F12). That covers branches only. Tags are covered by the ruleset (V6). The provenance
  step only catches accidents (3.3).
- **V6 (O3, negative)** — the tag guard D2 relies on. Read
  `gh api repos/oleksandrdubyna88/dew_flow_creds_for_devs/rulesets/23780086`. It must still list
  `refs/tags/extension-v*` with the rules `creation`, `update` and `deletion`, and only the release App
  as a bypass actor.

  The check is a **read, deliberately not a push.** A probe tag pushed while the guard happens to be
  missing would START `release.yml`, because every `extension-v*` tag triggers it. Its version check
  (`release.yml:897-908`) should stop that run, but a verification step must not depend on another
  guard holding.
- **V7 (O8)** — the dry run of the flip: the same dispatch as V0, with the path `entra`. The log shows
  the `azure/login` step and a passed `verify-pat --azure-credential`, and no `Publishing '…'` line.
- **V8 (the first tag after S0)** — the first real release on the new jobs, still on the PAT: the log
  shows the path `pat` and `Published …`, the gallery gate prints two equal hashes, and the GitHub
  release becomes public after it. A real publish is the only proof of the new publish step itself.
- **V9 (after S0, no publish)** — the gate against the real gallery. On a developer machine, run
  `gallery-identity.cjs` for a published version with the asset of its GitHub release: the answer is
  `same`. Run it with a different `.vsix`: the answer is `different`. F17 is this check done by hand
  with `curl` on 2026-12-02.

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

- **The PAT stops before S0 is merged.** §1 gives the two repairs. Nothing is half-published.
- **The PAT stops after S0 and before the flip.** The same publish step goes red and prints the hint.
  The repairs: a new PAT in the same secret (F14) and *Re-run failed jobs*; or a hand upload and
  `MARKETPLACE_AUTH=manual`, which S0 makes one variable and one re-run.
- **The Entra road is not the documented road for GitHub Actions (F2, F13, N6).** D0 is the answer.
  S1 proves the road before S2 starts.
- **N1/N2 fail at O5.** The plan stops before any release code depends on them. D0 is then answered
  with trusted publishing.
- **No Azure subscription.** O0 is the first Azure step for that reason. Trusted publishing needs
  none (D0).
- **The gallery gate adds a wait to each release, and it depends on the public gallery.** The wait is
  the time until the gallery serves the new version (not measured, F17). If the gallery is slow or
  refuses, the run is red at the deadline. *Re-run failed jobs* repairs it, and the upload is not
  repeated.
- **Splitting the job changes which job writes the release.** T0's assertions on `extension-release`
  and V8's ordering check exist for that reason.
- **S0 changes the release path while it is on the PAT.** V0 proves it without a publish. V8 proves
  the publish step. A revert PR is the rollback.
- **S2 widens a test of the signing plan.** `releaseSigning.test.ts:319-327` (T4 of
  `todo/PLAN_windows_code_signing.md`, `:431` there) allows `id-token` on `cli-sign` and `mcp-sign`
  only. S2 adds `extension-marketplace` as the third holder, in the same PR, and says why in the test.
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
| Managed identity + `remsoftdev` membership | built here (O1, O5). It is per publisher, so it can serve the twins later (D1). | each twin's own plan adds its own federated credential. On 2026-10-09 this plan said "built by whichever repo goes first"; that repository is now this one. |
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
- [ ] The environment `marketplace` exists with its ref rule (tag `extension-v*` + `main`) before the
      first run that names it.
- [ ] S0 merged; T0 watched failing without the tag condition and without `--skip-duplicate`, and
      passing with them; T3 watched failing with a failed download taken as `same`, and passing
      without it; V0 and V9 observed (a green dry run on Node 22, nothing published; the gate answers
      `same` and `different` against the real gallery); V8 observed on the next real tag; `PUBLISHING.md`, `architecture.md` and `module_extension.md` describe the three jobs,
      the dry run and the repairs.
- [ ] S1 merged; V3 observed (the stored PAT authenticates), and V5 and V6.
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

## 12. What the refresh of 2026-12-01 changed

The plan is not approved yet, so it has no change ledger. This list is the record.

- **The plan review of 2026-12-02 added three things to 3.3:** the Node 22 setup and check in
  `extension-marketplace`; the gallery gate, which compares the published package with the built one
  (F17, T3, V9); and the exact-version check in place of `.versions[0]`. After `main` was merged into
  the branch, three references moved again and are corrected (`package.json`, `module_extension.md`).
- **Moved references.** Every `file:line` of this repository was read again on `3f418d98`. `release.yml` grew from 749 to
  962 lines, and the `extension` job moved from `:644-749` to `:841-962`. `PUBLISHING.md` did not move.
- **vsce.** 4.0.0 → 4.1.0 in the lock file. Nothing to bump. F4, F5 and F6 hold in 4.1.0.
- **The date.** 2026-12-01 → 2027-01-27 by the announcement (F1); the careful reading is in the
  status block.
- **D0 is new and open:** trusted publishing is public (F13).
- **D3 changed:** a dispatch no longer publishes; the tag guard is on the publish step.
- **The switch changed:** unset means `pat` until S3, and the `pat` step has no date refusal (3.4).
- **The build order changed:** S0 is new and comes first (§5).
- **T1's first line was wrong on today's code:** `cli-sign` and `mcp-sign` hold `id-token: write` (F16).
- **The twins are no longer a dependency** (§2, §9). The owner's dates of 2026-10 are removed.

## 13. Open questions for the owner

- **D0 is still open** (§3.6): the Entra road, or trusted publishing (`vsce publish --oidc`). This plan
  is built on the Entra road. S0 needs neither of the two.
