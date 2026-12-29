# Publishing CredsForDevs to the VS Code Marketplace

Everything that can be prepared in advance is prepared. What remains needs an account only you can
create, so this document is the handover.

## Releasing, from here on

Publishing is a **git tag**. Everything else is `.github/workflows/release.yml`.

```bash
# 1. bump the version and write its CHANGELOG section
#    (src_vs_code/package.json + src_vs_code/CHANGELOG.md)
git commit -am "chore(extension): 0.34.0"

# 2. tag it and push — this is the whole release
git tag extension-v0.34.0
git push origin main --tags
```

The workflow then runs three jobs:

1. `extension` installs, typechecks, runs the tests, **refuses if the tag and `package.json`
   disagree**, packages the `.vsix` once, and uploads it as the build artifact `extension-vsix`.
2. `extension-marketplace` (in the GitHub environment `marketplace`) publishes THAT file to the
   Marketplace, and then runs the **gallery gate**: it asks the public gallery for exactly this
   version and checks that the package it serves is the artifact this run built.
3. `extension-release` runs only when both are green. It opens the GitHub release with the `.vsix`
   attached and the notes taken from this version's CHANGELOG section.

So a failed publish, or a gallery that serves other bytes, never makes the GitHub release public.

Three things worth knowing:

- **The tag prefix picks the product.** `extension-v*` releases the extension,
  `server-v*` builds and pushes the container image. Tagging one never ships the other.
- **The version lives in `package.json`, not in the tag.** The tag is what a human typed;
  the Marketplace takes the manifest's version. They are checked against each other
  because otherwise `extension-v0.34.0` can quietly publish `0.33.0`.
- **A version can be published only once, and one version is one set of bytes.** A tag is never
  moved: bump instead. After a transient failure (a publish that timed out, a job that failed later)
  select *Re-run failed jobs* on the tag's run. The publish step then passes over a version that is
  already published (`--skip-duplicate`), and the job is green only when the gallery serves the
  package of THIS run. *Re-run all jobs* builds a new `.vsix`; for a version that is already
  published that run is red at the gallery gate, and that is correct.

`workflow_dispatch` → *release* → `extension` **on `main`** is a **dry run**. It builds, tests, packages
and checks that the publish credential is accepted (the token exchange on the path `oidc`, `vsce
verify-pat` on the path `pat`, nothing on the path `manual`), and it **publishes nothing**: only a
*pushed* `extension-v*` tag publishes, and only a pushed tag makes the GitHub release public. The
environment `marketplace` admits `main` and the tags `extension-v*` only, so a dispatch from any other
branch is refused before a step runs.

**Never dispatch on a tag.** GitHub then runs the workflow file of that tag. In a tag older
than this rule (all up to `extension-v1.29.0`, and any newer one without the output `releases` in
`release.yml`) that file checks the ref only, so a dispatch there can publish the tagged version and make
its GitHub release public. A repair is *Re-run failed jobs* on the tag's run, never a new dispatch:
a re-run keeps the event of the push.

At the end of a dry run the gallery gate prints what the gallery serves for the manifest's version. Its
output begins with "report only: this run published nothing". The manifest's version is usually
already published, and the dry run rebuilt the `.vsix`, so *another package* is the expected answer
there: nothing is wrong, and there is nothing to reconcile.

### The environment `marketplace` and the switch

The environment must exist, with its ref rule, before the first run that names it: a run that names
a missing environment creates one with no rule. *Settings → Environments → New environment*,
`marketplace`; *Deployment branches and tags → Selected branches and tags*: branch `main` and tag
`extension-v*`. It needs no secret.

The environment variable `MARKETPLACE_AUTH` chooses how the job publishes. The job prints the path it
took.

| `MARKETPLACE_AUTH` | Path |
|---|---|
| `oidc` | **Trusted publishing** (below). No stored credential. |
| unset, or `pat` | The stored PAT, the dated rollback (below). |
| `manual` | **Break-glass.** You uploaded this run's `.vsix` by hand; the job uploads nothing, and the gallery gate checks the gallery serves the artifact of this run. |
| anything else | Red, listing the accepted values. |

```bash
gh variable set MARKETPLACE_AUTH --env marketplace --body manual -R <owner>/<repo>
```

### Trusted publishing: the path `oidc`

The job asks GitHub for its OIDC token, and vsce exchanges it at the Marketplace for a credential that
lives 15 minutes. Nothing is stored in GitHub. The Marketplace accepts the token because the publisher
has a **policy** that names this repository, its workflow and its environment.

**Make the policy, once.** Sign in at
<https://marketplace.visualstudio.com/manage/publishers/remsoftdev> → *Trusted Publishing* → *Create*:

| Field | Value |
|---|---|
| Policy name | `creds-for-devs release` (free text) |
| Repository owner | `oleksandrdubyna88` |
| Repository | `dew_flow_creds_for_devs` |
| Workflow | `release.yml` (the file name only) |
| Environment | `marketplace` — never leave it empty: other jobs of `release.yml` can get an OIDC token too, and this field keeps them out |

These fields come from Microsoft's guide; nobody has checked them against the form yet.

**Go over to it.** Check first that the PAT still works, so that there is a way back: dispatch *release*
with `target: extension` on `main` while the switch is unset. Then:

```bash
gh variable set MARKETPLACE_AUTH --env marketplace --body oidc -R <owner>/<repo>
gh workflow run release.yml --ref main -f target=extension -R <owner>/<repo>
```

The dry run must show the path `oidc` and *"The token exchange passed. Nothing was published."* If it is
red, go back and compare the policy with the table. A green dry run proves the policy, not the right to
upload: the first real release proves that.

**Go back.** The variable belongs to the environment, so `--env marketplace` is needed: a repository
variable of the same name changes nothing while the environment has one.

```bash
gh variable set MARKETPLACE_AUTH --env marketplace --body pat -R <owner>/<repo>
```

**Take the access away.** The switch only chooses the path. While the policy exists, the job
`extension-marketplace` can get a Marketplace credential on every path. To stop that at once, delete the
policy on the publisher's page.

### The stored PAT: the dated rollback

`VSCE_PAT` — a Personal Access Token from **dev.azure.com** (not GitHub), scoped
*Marketplace → Manage* (see "Get a Personal Access Token" below for which organisation) — is the one
long-lived credential, and the publish path until the switch says `oidc`. It is a **dated
rollback**, not the plan. Azure DevOps ends *global* PATs on 2027-01-27; the stored token is not a global
one (below), so that date does not stop it. Each publish on this path prints a warning.

```bash
gh secret set VSCE_PAT --repo <owner>/<repo>
```

Tokens also expire on their own (a year at most).

**Expiry of the stored token: 2027-08-23.** It is scoped to one organization, so it is not global (read by
the owner on 2026-12-29 at dev.azure.com → *User settings → Personal access tokens*). Change this line
when the token changes.

### When the publish step is red

The steps after the publish do not run, so the GitHub release stays a draft. A red publish step does
not prove that the Marketplace has no such version: it may have accepted the upload before the client
timed out. Before any upload by hand, ask the gallery for that exact version (the `curl` below); if it
answers with a zip, the version is published and *Re-run failed jobs* lets the gate decide.

On the path `oidc`, a failed token exchange starts with `GitHub Actions OIDC token request failed` or
`Marketplace OIDC token exchange failed`: compare the policy with the table above. To release now, go
back to `pat` (above, with `--env marketplace`) and select *Re-run failed jobs*, while the PAT works.

On the path `pat`, the log of *Publish to the Marketplace with the stored PAT* shows `Publishing 'remsoftdev.creds-for-devs
v<version>'...` and then an `##[error]` line. These texts are read from the vsce 4.1.0 source, not yet
observed:

- `Unauthorized(401)`, to which vsce adds *"Be sure to use a Personal Access Token which has access to
  all accessible accounts"*. Do not follow that hint: it asks for the kind of token that is retired;
- *"Personal Access Token used has expired"*, or *"Invalid Resource"* with *"You're likely using an
  expired Personal Access Token"*;
- a 403.

Two other red results are not this problem: *"VSCE_PAT secret is not set"* (the secret is missing)
and *"already exists."* (the version is published: *Re-run failed jobs* and the gate decide).

**First repair: an organization-scoped PAT.** Make a PAT for one Azure DevOps organization (any
organization of the publisher's Microsoft account), scope *Marketplace → Manage*. Check it on your own
machine, which publishes nothing:

```bash
read -rs VSCE_PAT; export VSCE_PAT      # a prompt that does not echo; paste the token
npx vsce verify-pat remsoftdev
unset VSCE_PAT
```

Never put the token on a command line: it would sit in the shell history and in the process list.
vsce 4.1.0 reads `VSCE_PAT` as the default of `--pat`.

Put it in the same secret (`gh secret set VSCE_PAT -R <owner>/<repo>`) and select *Re-run failed jobs*
on the tag's run. The workflow does not change.

**Second repair: by hand.**

- *While the run's artifact exists and the run is less than 30 days old* (GitHub re-runs a run only
  within 30 days of its first attempt): download `extension-vsix` from the tag's run (the job `extension` has
  uploaded it before anything publishes), upload `creds-for-devs.vsix` at
  <https://marketplace.visualstudio.com/manage>, set `MARKETPLACE_AUTH=manual` (above), and select
  *Re-run failed jobs*. The gallery gate checks the upload and `extension-release` makes the draft
  public. Set the variable back afterwards.
- *When the artifact has expired, or the run is 30 days old or older:* a re-run fails at the artifact
  download or is not offered, and a file you build yourself is not checked by any gate. So finish the GitHub release by hand with the **gallery's**
  package, which is the truth for that version. If the version is not published yet, check out the
  tag, run `npm ci` and `npx vsce package --out creds-for-devs.vsix` in `src_vs_code`, and upload that
  at the management page first. Then download what the gallery serves, with the address the gate uses:

The block runs in a subshell that stops at the first failed command, so the draft is made public only
after the download, both checks and the upload have succeeded. A 404 means the gallery does not serve
the version yet: wait a few minutes and run the block again.

```bash
(
  set -euo pipefail
  VERSION=<version>; TAG=extension-v$VERSION
  curl -fsSL --compressed -o creds-for-devs.vsix \
    "https://remsoftdev.gallery.vsassets.io/_apis/public/gallery/publisher/remsoftdev/extension/creds-for-devs/$VERSION/assetbyname/Microsoft.VisualStudio.Services.VSIXPackage"
  [ "$(head -c 4 creds-for-devs.vsix | xxd -p)" = 504b0304 ]          # a zip, not an error page
  unzip -p creds-for-devs.vsix extension/package.json | grep -q "\"version\": \"$VERSION\""
  sha256sum creds-for-devs.vsix                                       # write it in the release notes
  gh release upload "$TAG" creds-for-devs.vsix --clobber
  gh release edit "$TAG" --draft=false --title "CredsForDevs $VERSION" --notes-file <notes>
)
```

### The gallery gate

`scripts/gallery-identity.cjs` is the last step of `extension-marketplace`, on every path. It asks the
public gallery (no credential) for the package of the exact tagged version and compares its SHA-256
with the artifact of this run. A newer version in the gallery changes nothing, so an older tag can be
recovered.

- **Equal:** green.
- **Not served yet (404), 429, a 5xx, a network error, a timeout, a body over 50 MB, or a 200 whose
  body is not a zip (an empty body, an error page):** none of these is
  an answer. The gate asks again every 30 seconds for at most 10 minutes, because a new upload shows
  after minutes, and then it is red with *"the identity is not established"*. A failed download is
  never a success. Select *Re-run failed jobs* later: the publish step skips, and the gate asks again.

#### The gallery serves a different package

The gate is red at once with *"the gallery serves a different package for <version>"*. Nobody re-runs
to green. Two sets of bytes are never published for one version, so you choose one of two:

- the gallery's package is the truth for that version: attach it to the draft release and make the
  draft public by hand, and leave the run red; or
- release the next patch version.

## What is already done

| Requirement | State |
|---|---|
| `license` | `MIT`, with `LICENSE` beside `package.json` so it ships inside the `.vsix` |
| `icon` | `media/icon.png`, 128×128 — regenerate with `npm run icon` |
| `repository` / `bugs` / `homepage` | set, pointing at this monorepo with `directory: src_vs_code` |
| `categories` / `keywords` | set |
| `galleryBanner` | set to the extension's own blue |
| `CHANGELOG.md` | present; the Marketplace renders it on the version tab |
| `private: true` | **removed** — it was left over from the internal build |
| `.vscodeignore` | trimmed so the `.vsix` carries only `out/`, `media/`, and the three docs |
| CI | `npm run typecheck`, `npm test`, and `vsce package` run on every push |

`vsce package` succeeds with no warnings, and the publisher id is set: **`remsoftdev`**.

## The publisher

`package.json` carries a deliberate placeholder:

```json
"publisher": "remsoftdev"
```

The release workflow **refuses to publish while that value is there**, so this cannot be shipped by
accident.

### 1. Create the publisher

1. Sign in at <https://marketplace.visualstudio.com/manage> with a Microsoft account.
2. *Create publisher*. The **ID** is permanent and appears in the extension's URL and in
   `code --install-extension <publisher>.creds-for-devs`. Lowercase letters, digits and hyphens.
3. Put that id in `package.json`. **Done — it is `remsoftdev`.**

### 2. Get a Personal Access Token

The Marketplace authenticates through Azure DevOps, which is not obvious the first time:

1. Go to <https://dev.azure.com>, same Microsoft account.
2. User settings → **Personal access tokens** → *New Token*.
3. **Organization.** The earlier advice here was “All accessible organizations”, because a token
   scoped to one organization failed with a 403 that does not explain itself. A *global* token is the
   kind Azure DevOps is retiring (see the dated rollback above), and vsce's own 401 hint still asks for
   it. Microsoft's Marketplace team named an **organization-scoped token a temporary workaround** on
   2026-10-21 (<https://github.com/microsoft/vsmarketplace/issues/2121>). This repository publishes with
   one. Check a new one with `npx vsce verify-pat remsoftdev`, the token in `VSCE_PAT` as in
   *First repair* above (never on the command line), before you rely on it.
4. **Scopes: Custom defined → Marketplace → Manage.**
5. Copy the token. It is shown once.

### 3. Publish

Either from your machine:

```bash
cd src_vs_code
npx vsce login remsoftdev             # paste the PAT
npm run publish
```

Or through CI, which is the better habit — it publishes only what passed its tests:

1. Add the PAT as the repository secret **`VSCE_PAT`**
   (*Settings → Secrets and variables → Actions*).
2. Tag and push:

```bash
git tag extension-v0.24.0
git push origin extension-v0.24.0
```

`.github/workflows/release.yml` then typechecks, tests, verifies the publisher is not a placeholder,
packages and uploads the `.vsix` as a build artifact, publishes that file, checks at the gallery that
it is the file the gallery serves, and opens the GitHub release (the three jobs above).

> Tags are prefixed per product: `extension-v*` publishes the extension, `server-v*` publishes the
> container image. A tag never ships both.

## Version discipline

`vsce` refuses to publish a version that already exists. Bump `package.json`'s `version` and add a
`CHANGELOG.md` entry in the same commit as the tag — the Marketplace shows that changelog to
everyone deciding whether to update.

Semantic versioning, with one product-specific rule: **anything that changes the vault format or the
server contract is at least a minor bump**, and the changelog entry says what an existing user has to
do about it.

## Before the first publish, read this once

The Marketplace listing is the README, rendered. It is currently written for developers who found the
repository, which is the right audience — but check that:

- the first screen explains what the extension does before it explains how it is built;
- every relative link resolves (the Marketplace rewrites them against the `repository` +
  `directory` fields, which is why both are set);
- there is at least one screenshot or GIF. There is none today, and it is the biggest gap in the
  listing.

## Verifying what you are about to ship

```bash
npx vsce ls --tree      # exactly which files go into the .vsix
npm run package         # build it without publishing
code --install-extension creds-for-devs-<version>.vsix   # install it as a user would
```

Install the built `.vsix` into a clean VS Code profile (`code --profile clean`) before publishing.
It is the only way to notice that something the extension needs was excluded by `.vscodeignore`.

### The publish credential authenticates, with nothing published

Dispatch *release* with `target: extension` on `main` (the dry run above). Its `extension-marketplace`
log must show a Node version that starts with `v22.`, the path it took, a passed `verify-pat` (path
`pat`) or a passed token exchange (path `oidc`; the path `manual` has no credential to check), and no `Publishing '…'` line. The gallery gate prints the gallery's answer for the
manifest's version, and `extension-release` is skipped. Do this before a release when the stored PAT
is old, and after any change to the secret, the policy or the switch. The expiry of the stored token is on
the line "Expiry of the stored token" above.
