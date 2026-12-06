# Architecture

How the two halves of `dew_flow_creds_for_devs` fit together, and the one boundary that
everything else follows from.

> Cross-repository citations are **paths, not links** — a relative link that resolves only on one
> machine is worse than a citation naming its source.

## The system in one picture

```mermaid
C4Container
    title CredsForDevs + Cred Vault Server

    Person(dev, "Developer", "Has SSH hosts, keys, VPN configs, DB connections")
    System_Ext(agent, "AI agent", "Claude Code and other MCP clients. Receives no secret, ever")

    Container_Boundary(workstation, "The developer's machine") {
        Container(ext, "CredsForDevs", "VS Code extension, TypeScript", "Holds every secret. Does ALL cryptography. The only component that ever sees plaintext")
        Container(cli, "creds", ".NET Native AOT", "Terminal client of the broker. Holds no secret")
        Container(mcp, "creds-mcp", ".NET Native AOT", "MCP server. Relays an agent's request to a window; gated per entry by switches that are off by default")
        ContainerDb(secretstore, "VS Code SecretStorage", "OS keychain", "Twelve kinds: passwords, private keys, VPN configs, notes, DB connection strings, TOTP seeds, config bodies, attachments, images, login/URL, payment records, second values")
        ContainerDb(globalstate, "VS Code globalState", "JSON", "The node tree, tombstones, version vectors — metadata only")
    }

    System_Ext(idp, "Microsoft Entra / Google", "Issues the token that proves who the caller is")
    System_Ext(releases, "GitHub releases", "A public list, read anonymously. What version of each binary is published")

    Container_Boundary(deployment, "Self-hosted, one docker compose") {
        Container(nginx, "nginx", "TLS termination", "Certificates, security headers, per-IP rate limiting, ACME webroot")
        Container(api, "Cred Vault Server", ".NET 10 minimal API", "Zero-knowledge blob store + share relay. Cannot decrypt anything it holds")
        Container(certbot, "certbot", "ACME client", "Issues and renews; ~6-day certs in IP mode")
        ContainerDb(disk, "Host directories", "Filesystem", "vaults/{hash}.bin, shares/{hash}/{id}.json — ciphertext only")
    }

    Rel(dev, ext, "Uses")
    Rel(agent, mcp, "Asks", "JSON-RPC over stdio")
    Rel(mcp, ext, "Relays", "loopback HTTP, /v1/mcp/*, no token — the switches are the gate")
    Rel(cli, ext, "Relays", "loopback HTTP, /v1/use/*, grant token")
    Rel(ext, secretstore, "Reads and writes plaintext secrets")
    Rel(ext, globalstate, "Reads and writes metadata")
    Rel(ext, idp, "Signs in", "OAuth 2.0 + PKCE")
    Rel(ext, releases, "Asks what is published", "HTTPS GET, anonymous — no token, no email, no server location")
    Rel(ext, nginx, "Sync + share", "HTTPS, Bearer token, ciphertext bodies")
    Rel(nginx, api, "Proxies", "HTTP, X-Forwarded-Proto: https")
    Rel(api, idp, "Validates token signatures", "OIDC discovery")
    Rel(api, disk, "Stores opaque bytes")
    Rel(certbot, nginx, "Answers HTTP-01 through the shared webroot")
```

## The trust boundary

**The server never holds enough to open a vault alone.** Everything else in this document is
downstream of that sentence — and it was rewritten on 2026-09-06, from *"the server never holds a key
that opens a vault"*, because a corporate server now holds one factor of a developer's.

**What changed, exactly.** A developer's vault wraps are sealed to `HKDF(scrypt(accountId + PIN) ‖ S)`,
where **S** is a 32-byte login key the server mints and hands only to that person while their account is
active (`module_server.md` §The login key). The file plus the PIN no longer opens anything: without S
there is no key to try. That is the point — a copied vault, a laptop taken home, a repository somebody
cloned, all stop working the day the person is deactivated.

**What did NOT change, and why the weaker sentence is still a strong one.** S is one factor of two. The
server has never seen the PIN and has never seen the master key, so it cannot open a vault with what it
holds. An operator with S and a stolen file can attack the PIN offline — which they could already do
against an unbound `pin` wrap, with no S at all. **The operator's position is unchanged; the position of
a stolen FILE is what changed.** Stating it as "never holds a key" would now be false, and stating it as
"holds nothing" would be a lie by omission; this is the true version, and the table below carries it.

| | Sees plaintext | Holds a decryption key | Can forge a sender |
|---|---|---|---|
| The extension | yes — it is the only one | yes, derived from a PIN or a security key | n/a |
| The server | **no** | **no** — one FACTOR of a developer's wrap key (S), never the wrap key and never the master key | **no** — it stamps identity from a verified token |
| Anyone with disk access to the server | no | S, for the developers on that server — which without their PIN opens nothing | no |
| An AI agent granted access | **no** — it holds a capability token; the extension runs `ssh` on its behalf | no | n/a — its first use of a token needs a human's click |

The last row is the same sentence in a second setting: something is given the *use* of a credential
without being given the credential. The extension is still the only thing that sees plaintext; what
the agent has is a token that buys one entity's worth of work in the window that minted it, gated by
a modal and written down in an audit channel. See
[module_extension.md](module_extension.md#the-agent-broker--using-a-credential-without-handing-it-over).

**The gate is bound to a live request (2026-10-09).** A click authorises only a request that is still
there to be answered: the broker ties each request to its connection (`requestLife.ts`), and a client
that leaves — `creds-mcp` killed, the CLI interrupted, any HTTP client hanging up — turns its request into
an `ABANDONED` line wherever it is on the path. The modal it raised stays on screen (VS Code cannot close
one) but answering it decides nothing; nothing is remembered, no use is counted, nothing starts, and a
child already started is cancelled. The cross-process half is the client's: a process that is still
alive keeps its connection open, which is why `creds-mcp` cancelling its broker call when its own client
goes is part of the same plan (E2.S3). Record: [PLAN_wsl_bridge_outlives_its_client.md](PLAN_wsl_bridge_outlives_its_client.md) §5.7.

What the server contributes is the thing a shared folder cannot: **authenticated identity**. It
knows who is calling, because the caller presents a token their identity provider signed, and it
uses that identity for exactly three decisions — which vault you may read, which inbox you may read,
and whose name goes on a share you send.

### Why that is worth a server at all

The extension works with no server, syncing through a shared folder. That mode has two problems the
server exists to solve:

1. **Everyone with folder access can read everyone's ciphertext.** Offline, at leisure. The only
   thing standing between them and the secrets is the strength of a PIN.
2. **A share's sender is a claim, not a fact.** Anyone who can write to the folder can drop in an
   item labelled "from your team lead". `research/PLAN_sharing.md` records this as a known
   residual; `todo/PLAN_nas_sender_pki.md` is the folder-mode answer nobody has needed enough to
   build, because the server answers it for free.

## What a sync actually does

```mermaid
sequenceDiagram
    participant U as Developer
    participant E as Extension
    participant K as VaultKeys
    participant N as nginx
    participant S as Server
    participant D as Disk

    U->>E: edits a credential
    E->>E: stamp a version vector {deviceId: seq}
    Note over E: debounced 5s, then a sync cycle

    E->>K: unlock(account)
    alt master key cached
        K-->>E: key
    else PIN or security key
        K->>U: prompt for PIN / touch the YubiKey
        K->>K: scrypt(N=2^17) or HKDF(WebAuthn PRF) -> unwrap master key
        K-->>E: key
    end

    E->>N: GET /api/vault (Bearer id token)
    N->>S: proxied, X-Forwarded-Proto: https
    S->>S: validate token, resolve email, check domain
    S->>D: read vaults/{sha256(email) first 32}.bin
    D-->>S: ciphertext
    S-->>E: 200 ciphertext (or 404 — nothing stored yet)

    E->>E: AES-256-GCM open, verify envelope MAC
    E->>E: mergeProfiles(local, remote) — causal, per node
    Note over E: version vectors decide — ties break on updatedAt, then deviceId

    E->>N: PUT /api/vault (ciphertext)
    N->>S: proxied
    S->>D: atomic write (temp file, rename)
    S-->>E: 204
```

The merge is **causal, not clock-based**: each node carries a version vector, and a vector that
dominates wins outright. Wall-clock time is only a tiebreaker for genuinely concurrent edits. That
is what lets two machines edit different credentials offline and both survive — see
[module_extension.md](module_extension.md).

## Cross-cutting concerns

### Every host the extension reaches (2026-09-12)

Three, and the third was on the diagram late rather than added late. The identity provider, the
person's own server, and **GitHub's public release list** — read anonymously, with no token, no
email, no account id and no server location, to answer "is a newer version published" for the four
tag lines this repository ships. It has been called since the binary installer existed; the Server
section's Version row made it a second caller, which is why one module owns it now
(`githubReleases.ts`) rather than two copies that would drift.

What that call must not become is a beacon. It carries an `Accept` and a `User-Agent` and nothing
else, a test asserts that no `Authorization` header can appear on it, and the answer is memoised for
six hours — so an editor left open for a week asks a handful of times rather than three hundred. A
check that fails waits before asking again, which is what keeps a refusing proxy from spending the
anonymous quota in a minute and then being unable to ask at all.

### Identity

One flow, two providers. VS Code has a built-in Microsoft provider; it has none for Google, so the
extension registers its own (`googleAuthProvider.ts`) implementing the full authorization-code +
PKCE dance against a loopback listener. The server accepts **Microsoft access tokens** and **Google
id tokens** — the asymmetry is real and load-bearing: a Google access token is opaque and cannot be
validated by a third party, so the id token is what travels.

**The scope is a cross-module contract, and the server owns it.** A Microsoft token is only
usable if the extension asked Entra for the *operator's own* API scope; ask for `user.read` and
what comes back is a Graph token, which Microsoft makes unverifiable by third parties. That value
therefore has to travel from the deployment to every client, and having each developer paste it
into their own `settings.json` was the arrangement that produced this system's worst failure mode —
an empty Team, no error, nobody at fault. Since server 0.2.3 the server publishes it on the
anonymous `GET /api/client-config` and the extension configures itself; the local setting remains
as an override and still wins. Anonymous is not a concession here: the caller has no token yet by
definition, and a client id is public by construction.

A third scheme, `Local`, is an HMAC-signed token with no cloud dependency. It exists for air-gapped
deployments and for the test suite. Anyone holding its signing key can impersonate any allowed
email, which is why the deployment guide says to leave it empty wherever a real IdP exists.

### Authorization

Four rules, applied in this order on every authenticated request:

1. **The email comes from the token**, never from the request. `TokenIdentity.Email` walks a claim
   priority list and rejects a token that explicitly marks its email unverified.
2. **The domain must be allowed.** Outside `Vault:AllowedDomains` is 403, even with a perfectly
   valid token.
3. **On a corp server, the account must be active** (2026-09-06). A registry record saying
   `active: false` is 403 with `X-Creds-Reason: account-deactivated` — a header, so a client can tell it
   from the domain's 403 without matching prose — and a record the server cannot read is 503, never a
   pass. Officers pass whatever their record says (the roster is configuration, and the break-glass
   quorum must not be lockable by its own records); a personal server consults no registry at all. The
   check sits inside the one caller gate every route opens with, so no route can forget it; the five
   branches are in [module_server.md](module_server.md) §Authorization. One rule looks the other way
   for the same reason: `POST /api/shares` also checks the RECIPIENT's standing, because the gate judges
   whoever is calling and a share is addressed to somebody else — material must not be delivered into an
   inbox its owner is locked out of.
4. **The resource is derived from the email.** There is no vault id and no inbox id in any URL —
   `GET /api/vault` means *your* vault by construction, so there is no parameter to tamper with.

### Rate limiting

Two independent layers, because they defend against different things:

| Layer | Partitioned by | Stops |
|---|---|---|
| nginx | source IP | unauthenticated floods, before they reach the app |
| the app | **verified caller email** | one noisy account exhausting the service for everyone |

The app's layer requires the caller to be resolved *before* the limiter runs, which is why the
pipeline authenticates in middleware rather than inside each endpoint. Getting this wrong is not
hypothetical — see [SECURITY_REVIEW_2026-08-23.md](SECURITY_REVIEW_2026-08-23.md), finding 1.

### Storage layout

```
${DATA_DIR}/
  vaults/
    <sha256(lowercased email)[..32]>.bin      the encrypted vault blob
    <sha256(lowercased email)[..32]>.email    the plaintext email, for team discovery
  shares/
    <sha256(recipient email)[..32]>/
      <guid>.json                              one pending share
  org/                                         ONLY on a server with a corporate roster
    members/<key>.json                         one person: role, flags, project assignments
    projects/<guid>.json                       one project: its name, whether it is archived
    settings.json                              the runtime settings an admin may change
    events/<yyyy-MM-dd>.ndjson                 the corporate event log, one file per UTC day
    login-keys/<key>.bin                       one developer's login key, under the deployment KEK
```

Filenames are hashed so the directory listing is not a staff directory, and the `.email` sidecar
exists only because team discovery needs to answer "who else uses this server". Writes are atomic
(write to a temp file, rename), which is what lets `backup.sh` run against a live server.

**`org/` appears on the first WRITE, never at startup.** A personal deployment grows none of it, and
that is a decision rather than laziness: an `org/` tree on disk tells an operator this server has a
roster when it has none. What each record holds, and why each is shaped as it is, is in
[module_server.md](module_server.md).

### The corporate event log (2026-09-07, epic 4)

A corporate server keeps one append-only record of what happened — shares with their outcome, roles,
blocks, projects, assignments, login keys — as NDJSON, one file per UTC day under `org/events/`, kept
forever and swept by nobody (about 18 MB a year at 200 people). **Metadata only**: an entry's name and
kind, which a share already carries in plaintext, and never a byte of a payload.

`GET /api/org/events` reads it back, and the one thing worth knowing at this level is that **the
server decides the scope, not the client**: an administrator or a recovery officer reads the whole
domain, everybody else reads only rows naming them as actor or subject, and a caller's filters can
narrow that and never widen it. So the log is a *server-enforced* rule in the umbrella's Boundaries
table, not an honest-client one — the extension's tab draws what it is handed and cannot ask for more.
Full detail: [module_server.md](module_server.md) §`GET /api/org/events`,
[PLAN_corp_event_log.md](PLAN_corp_event_log.md).

### Logging

Serilog, console plus **a new file per run** under `logs/{UTC date}/{app}-{HH-mm-ss}-{pid}.log`.
A file per run rather than a rolling daily file, because the question during an incident is almost
always "what did *that* run do". Levels come from configuration; changing verbosity is a config
edit and a restart, never an edited call site.

**One configuration for every .NET host (2026-10-09).** The sinks (`AnsiConsoleSink`,
`DailyRunFileSink`), the retention sweep (`LogRetention`), the UTC enricher and the explicit level
binding live in `src_service_defaults` (`CredsForDevs.ServiceDefaults`, AOT-compatible), moved there
unchanged out of the server. Two entry points over one core, `CredsLogging.Build`:

```mermaid
flowchart LR
    subgraph shared["src_service_defaults"]
        build["CredsLogging.Build<br/>prune · console · file"]
        create["CredsLogging.Create<br/>env: CREDS_LOG_*"]
        run["HostRun<br/>start line · exit line"]
    end
    server["server<br/>AddCredVaultLogging<br/>appsettings Serilog:* / Logging:*"] --> build
    mcp["creds-mcp serve<br/>creds-mcp-wsl pump"] --> create
    relay["creds relay<br/>creds relay-pipe"] --> create
    create --> build
    mcp --> run
    relay --> run
    build --> files[("{root}/{yyyy-MM-dd}/<br/>{app}-{HH-mm-ss}-{pid}.log")]
```

| Host | App name | Root | Console |
|---|---|---|---|
| the server | `cred-vault-server` | `Logging:Directory`, else `logs/` beside the binary (the container mounts `/logs`) | stdout |
| `creds-mcp`, serving natively | `creds-mcp` | `CREDS_LOG_DIR`, else `%LOCALAPPDATA%\creds-for-devs\logs`, `$XDG_STATE_HOME/creds-for-devs/logs` (or `~/.local/state/…`), `~/Library/Logs/creds-for-devs` | **stderr** — stdout is JSON-RPC |
| `creds-mcp`, the Linux half of the WSL bridge | `creds-mcp-wsl` | as above, on the Linux side; the Windows half writes its own `creds-mcp` file on Windows | stderr |
| `creds relay` | `creds-relay` | as above | stderr — stdout is the `export SSH_AUTH_SOCK=` line |
| `creds relay-pipe` | `creds-relay-pipe` | as above, on Windows | stderr — stdio is the agent protocol |

The AOT binaries take their levels from the environment — `CREDS_LOG_LEVEL` (verbose or debug for more;
Information is both the default and the ceiling, so the start and exit lines and the sentences a person or
the extension reads — the relay's *already served* refusal among them — always reach the file), `CREDS_LOG_RETENTION_DAYS` (14, 0 disables) — because a
single-file binary ships no `appsettings.json`; the deviation coai records for `COAI_LOG_LEVEL`.
One-shot verbs (`--help`, `ls`, `ssh`, `config`, a usage error) write no file and keep their plain
`[creds-for-devs]` line on stderr. Every serving run writes a **start line** (mode, version, pid,
parent pid) and an **exit line** (code, reason, uptime); the MCP server adds the client's name once
the handshake names it and, at Debug, each incoming method NAME. The relay's socket path is logged (it prints
it on stdout anyway). **Never logged:** argument values, other environment values, the forwarded caller record (only that one was present), protocol bodies, tool
arguments or results, stream bytes, tokens — a process test greps a marker out of every one of those
places. Design record: [PLAN_wsl_bridge_outlives_its_client.md](PLAN_wsl_bridge_outlives_its_client.md) §5.1.

Container logs are separately capped by Docker's json-file driver at 10 MB × 5 per service, so a
log loop cannot fill the disk that holds the vaults.

### Error handling

The two halves answer failure differently, because they fail differently.

**Server.** One `UseExceptionHandler` at the edge logs the exception with its method and path and
returns a bare `{"error":"internal error"}` — the client is told nothing about internals. Below
that, expected failures are *values*, not exceptions: a missing vault is a 404, an oversize body is
a 400, a foreign domain is a 403. `catch` appears in exactly three places, and each one is a
boundary where continuing is correct rather than optimistic:

| Where | Catches | Why continuing is right |
|---|---|---|
| `VaultStore.ListVaultOwners` | `IOException`, `UnauthorizedAccessException` | One locked sidecar must not break team discovery for everyone |
| `VaultStore.ReadShareOrNullAsync` | `JsonException`, `FileNotFoundException` | One corrupted inbox item must not fail the whole listing |
| `CredsLogging` (all .NET hosts) | `IOException`, `UnauthorizedAccessException`, `ArgumentException`, `NotSupportedException` | An unwritable log mount is a degraded log, not an outage |

Startup is the opposite: misconfiguration **throws and stops the host**, because a credential
server that silently accepts everyone is worse than one that does not start.

**Extension.** Failures reach the user as a sentence, not a stack trace, and the sentences
distinguish causes that need different actions — "did not answer within 60s" is a different problem
from "unreachable", and a 401 ("sign in again") is different from a 403 ("outside the allowed
domain"). Decryption is the exception to all of this: a wrong PIN is detected *only* by the AEAD
tag failing, never by a heuristic, so there is exactly one way to be wrong.

### Build, test and release

**Separate workflows, not jobs in one file.** Each product owns a pipeline that appears under its
own name in the Actions tab, runs only when its own paths change, and fails on its own terms.

```
ci · extension      src_vs_code/**
                    npm ci -> typecheck -> node:test -> vsce package
                    (packaging proves the manifest is publishable)

ci · server         src_minimalapi_server/**, deploy/**, the MSBuild baseline
                    dotnet build -c Release -> the xUnit v3 runner EXECUTABLE
                    (never `dotnet test` — no VSTest host exists here)
                    + compose validated in all four TLS modes, + shellcheck
                         │
                         │ workflow_run, only on success
                         ▼
docker image        build -> RUN it -> wait for healthy -> assert 401 on /api/vault
                    (its containers and volumes are named in the owner form, labelled, and removed by
                    one always-run step that never decides the verdict; a check step after it fails
                    the job while one is left)
                    -> on main: push :edge and :sha-<commit> to ghcr.io, multi-arch

deploy/acme-test    by hand, never in CI: run.sh owns its run. The compose project is the lower-cased
                    name of an owned folder, every container, the network and the four named
                    volumes carry the owner label, `down -v` and the helper's folder removal run on
                    every exit, and the next run's janitor call collects a killed run's leftovers

docs · plans        plan-lifecycle.mjs + pin-check.mjs + leftovers-check.mjs (--profile node) from the shared submodule

release             tag-driven: server-v* -> image, extension-v* -> Marketplace (three jobs: build, publish, GitHub release),
                    cli-v* / mcp-v* -> the `creds` / `creds-mcp` binaries (Windows ones through the signing workflow, below)
```

`deploy/**` sits in the server's path filter deliberately: the compose stack is how this server is
delivered, so a change to it re-runs the server pipeline and therefore the image pipeline.

The server's backup harness (`src_minimalapi_server/scripts/backup-archive-itest.cjs`) makes its scratch folders through the
extension's leftovers wrapper and exit module (`src_vs_code/scripts/lib/leftovers.cjs` and `harnessScope.cjs`), which load the
mounted shared rules. So `ci · server` fetches the `.agents/conventions` mount and sets up Node 22 before that step, and its path
filter includes `src_vs_code/scripts/lib/**` and `.agents/conventions`. No diagram in this file shows that edge, so none is re-rendered.

The image pipeline is **chained rather than parallel** — an image is not worth building from code
whose tests have not passed. `workflow_run` has two traps and both are handled: it fires on
completion regardless of outcome (so the job checks `conclusion == 'success'` itself), and it runs
in the context of the default branch (so the checkout names `head_sha`, or it would build main's
tip while claiming to build the commit that passed).

Two further properties worth naming:

- **The image is tested before it is published, and the publish reuses that build's cache**, so
  what reaches the registry is what passed. The push steps are gated on
  `github.ref == refs/heads/main`, so a pull request can never move a tag an operator pulls.
- **The docs are checked like code.** `plan-lifecycle.mjs` fails the build on a plan filed in the
  wrong folder, a missing status line, a link that does not resolve, or a `todo/README.md` index
  that has drifted from the folder. `pin-check.mjs` fails when the conventions submodule pin trails
  its remote.

Releases are tag-driven and per product — `server-v*` publishes a multi-arch image and moves
`:latest`; `extension-v*` publishes to the Marketplace and **refuses while the publisher id is
still a placeholder**. A tag never ships both.

The extension's release is three jobs: `extension` builds, tests, packages and uploads the `.vsix`; `extension-marketplace`
(environment `marketplace`, `contents: read`) is the only job that publishes, and it ends at the **gallery gate**
(`src_vs_code/scripts/gallery-identity.cjs`), which compares the SHA-256 of the package the public gallery serves for the exact tagged
version with this run's artifact; `extension-release` needs both and makes the GitHub release public. Only an `extension-v*` tag uploads: a
`workflow_dispatch` on a branch is a dry run that publishes nothing (the guard reads the ref only, so a dispatch on an `extension-v*` tag ref can publish that tag's version: nobody dispatches on a tag, and the plan proposes an event-aware guard). The credential is the stored PAT, a dated rollback, behind the switch
`MARKETPLACE_AUTH` (`src_vs_code/docs/PUBLISHING.md`).

**The Windows binaries go through a signing workflow before they are published; releases stay unsigned until the
owner activates a provider (2026-11-03, [PLAN_windows_code_signing.md](../todo/PLAN_windows_code_signing.md)).**
Smart App Control can block an unsigned `creds.exe` or `creds-mcp.exe` on a machine that has it on, so the `cli-v*`
and `mcp-v*` pipelines no longer zip their Windows legs. A Windows leg uploads an unsigned package
(`unsigned-cli-win-x64`, …); the job `cli-sign` / `mcp-sign` calls the reusable `sign-windows.yml` of
`dew_flow_release_signing` (pinned by the commit of `v1.1.0`), zips the package and uploads the final
`cli-win-<arch>` / `mcp-win-<arch>` with its checksum; the release job waits for it. With a full configuration in
the `release-signing` environment (six variables, no secret, GitHub OIDC) that workflow signs the exe with Azure
Artifact Signing. That is the wiring, not the state: no provider is active, so the environment holds none of the
six variables (M2) and the repository variable `ALLOW_UNSIGNED_RELEASES=true` (M1) lets a tag take the unsigned
path, with a warning and an `UNSIGNED RELEASE` banner. If the variable is missing or not exactly `true`, a tag run
whose environment holds no signing variables fails; one to five variables set fails in every case. A dispatch with
the input `required: true` takes the tag's decision and publishes nothing. Only the two sign jobs may ask for an
identity token, and no caller passes `environment`. Activation is a later cutover (A6 removes the switch). Every
cli and mcp artifact keeps 7 days, so *Re-run failed jobs* after a signing outage still finds every platform's
asset.

### Where a copy of the whole deployment lives (2026-09-07, epic 5)

A flow across all three modules rather than a feature of any one of them, which is why it is here as
well as in each.

```
  extension                       server                          off the machine
  ─────────                       ──────                          ───────────────
  Server Backup… ──PUT settings──▶ org/backup/settings.json
                                     │  credentials sealed under the deployment KEK
  Mint key ──────POST key────────▶ org/backup/key.sealed ── the words, ONCE, to a modal
                 ◀── BK1-… ─────     (what is kept is their HKDF output)
                                     │
  Back up now ───POST run────────▶ claim ▶ archive ▶ upload ──────▶ S3 / Azure Blob
                                     │                              (retention at each)
  ◀── status (polled) ────────────  org/backup/status.json
  Download ──────GET archive─────▶ stream ─────────────────▶ a file the admin chose
                                     │
                            restore-archive.sh ◀── the same BK1- words, on the host
```

Four things about it are decided ACROSS modules rather than inside one:

- **The backup key outranks the KEK.** The KEK is inside the archive; the backup key is not. One
  archive and one key reconstitute every vault, every sealed login key and the local signing key —
  which is why the words are shown once, by a modal that will not close on a dismissal, and why
  neither half ever writes them to disk.
- **The extension holds no policy about who may do this.** Every route is `RequireAdmin` and the
  server decides. The menu entry appears on the corporate-admin and officer rows because those are
  the callers the server accepts, not because the extension has an opinion about roles.
- **The nag rides the policy fetch epic 1 already runs**, so this machine has one corporate cadence
  rather than two — and only a SUCCESSFUL read may change what it believes, the same rule the
  project folders rest on.
- **The deployment gains a second restore path and keeps the first.** `restore.sh` reads the
  host-side unencrypted tar, certificates included; `restore-archive.sh` reads the server's
  encrypted archive and asks for the words. Neither replaces the other —
  [module_deployment.md](module_deployment.md) has the table of what each one answers.

## Module map

| Module | Document | What it owns |
|---|---|---|
| The extension | [module_extension.md](module_extension.md) | All cryptography, the data model, sync and sharing, the UI |
| The server | [module_server.md](module_server.md) | The HTTP contract, authorization, storage |
| The deployment | [module_deployment.md](module_deployment.md) | Containers, TLS, updates, backups |
| The CLI | [module_cli.md](module_cli.md) (`src_cli/`; how to use it: [../src_cli/README.md](../src_cli/README.md)) | `creds` — the terminal client of the broker. A .NET Native AOT binary holding no secret: it relays a request to the VS Code window named by a grant token and prints what comes back. `creds relay` inside WSL is its one long-lived verb: a unix socket whose every connection becomes a Windows `relay-pipe` child — stopped when the connection ends, and all of them when a signal ends the relay (E3) |
| The broker client | [module_broker_client.md](module_broker_client.md) (`src_broker_client/`) | Discovery, the health probe, the wire contract and the WSL bridge — shared by both binaries, so a fix to any of it is made once. The bridge is an instance per binary (`WslInterop.Creds`, `WslInterop.CredsMcp`), each with its own override variable, because one shared `creds.exe` would have sent an MCP handshake to the CLI. Each launch resolves its Windows binary once (`WindowsBridge.Resolve`): the override variable, then — for `creds` only — the pointer file `creds/windows-binary` below the config home (`WindowsPointer`, read by `WindowsPointerFiles`), then the bare name on the interop PATH. Discovery reads the extension's per-window announcements and, since 2026-10-11, never dials a window whose pid is gone (`Endpoints.ReadLive`), while the probe's loopback connect is refused at once on Windows (`LoopbackConnect`) — together they took a refusal over 35 stale announcements from 68 s to well under the 3 s the plan asked for; the extension sweeps the dead files at activation ([PLAN_stale_endpoint_files_slow_every_refusal.md](PLAN_stale_endpoint_files_slow_every_refusal.md)) |
| The shared logging and lifetimes | [module_service_defaults.md](module_service_defaults.md) | `CredsForDevs.ServiceDefaults` — the repository's one Serilog configuration, used by the server and both AOT binaries: the coloured console, the file per run, retention, the level binding, and `HostRun`'s start and exit lines (see *Logging* above) — and, since E2/E3, the process-lifetime primitives every serving host composes: `ShutdownSignals`, `ParentWatch`, `ChildLifetime` |
| The MCP server | [module_mcp.md](module_mcp.md) (`src_mcp/`) | `creds-mcp` — what an AI agent talks to. **Eighteen tools** over the same broker, across two objects: entries (list, use, rotate, create, delete, export-env, and `creds_config_snippet` — read-only public text, how code reads a config, from the viewer's own catalog) and folders (list, create, edit, delete, since 0.85.0) — plus, since 1.12.0 / relay 0.9.0, the kind catalogue `creds_kinds` / `creds_kind_help` (`GET /v1/mcp/kinds`, `/v1/mcp/kind-help`, read-only, answered from the window's one per-kind table `agentKindFields.ts`: a folder says what it `holds`, a kind which fields an agent may set, and `creds_create` refuses anything else). Every one is gated by a switch that is off by default — **two ladders, ten switches, inherited down the whole tree** — and by the same consent prompt. Holds no secret and can obtain none, and no request it can compose has a field the switches could arrive in. **Inside WSL it carries the session rather than serving it** — see below |

### Connecting over SSH from a remote window (2026-09-17)

The same boundary as the MCP crossing below, met by a different feature and answered differently.
`extensionKind: ["ui"]` keeps the extension host on the local computer, so in a window attached to
WSL the extension is on Windows while `createTerminal` opens the DISTRIBUTION's shell. Connect SSH
composed its line from `process.platform` — the host's — and posted it into that shell, which is why
a bash prompt was handed a `c:\Users\…\keys\<pid>\<guid>.key` after `-i`.

**Translating the path is not the answer, and that is measured rather than argued**: `/mnt/c` is
DrvFs without `metadata`, every file on it reads as 0777, `chmod` there does nothing, and OpenSSH
refuses such a key as too open. What that rules out is precisely one thing — the DISTRIBUTION's `ssh`
using a Windows-side key — and an early draft of this paragraph over-read it into "there is no route
at all". There are two.

**The agent relay**, which already existed, is preferred wherever it can serve: the command carries
no `-i` at all and is prefixed with `env SSH_AUTH_SOCK='<the relay socket>' ` for that one command,
so the key stays on Windows, the signature still asks there (*Allow once*, a 10-minute window for any signature, or — for an SSH login only — *Allow longer…*, a window of 1, 4, 8 or 12 hours, never for SHA-1 RSA and never while the vault is locked or idle auto-lock is off; during a window any process in the distribution signs with that key without asking, a login window covering SSH logins only — until it runs out or the vault is locked: any lock of the vault in any VS Code window of the profile ends every window, in all of them (#270, 2026-12-06: one stamp file in the shared `globalStorage`, read before every decision — `lockSignal.ts`), and *Ask for Every Use Again* on the key's row ends that key's windows in its own VS Code window; 2026-10-22, #197 E3), and the client is
the distribution's own — its `~/.ssh/config`, its resolver, its network namespace.

**The Windows client**, otherwise. WSL launches `/mnt/c/Windows/System32/OpenSSH/ssh.exe` through
interop, and that process reads the same key file under the Windows ACLs where its permissions are
real — measured with an Ed25519 key in `openssh-key-v1`, the format `ssh-keygen` writes (the
extension's own agent reads it too since #440; this route uses no agent). It needs no agent, no relay, no parser and not even the distribution's NAME, because
nothing on this route is translated: the `-i` path and the pinned `UserKnownHostsFile` stay spelled
the Windows way. What it costs is said at the moment of the click and only where it applies — a `-L`
forward binds on WINDOWS, and `-A` carries the Windows agent's keys, because `SSH_AUTH_SOCK` does not
cross interop unless `WSLENV` names it.

The order is the decision: the relay is the one that FITS, the Windows client is the one that always
WORKS, so the second takes what the first cannot serve — which today is nearly everything, because
nearly every key is in a format the agent cannot read.

What remains is refused by name, with the remedy as a button: a password (its askpass helper is a
script on this machine and a Windows process cannot exec it), a key of either kind where no Windows
OpenSSH is installed, a distribution that cannot be identified *when something has to be translated
against it*, a relay that is off or silent, a relay socket that cannot be quoted, and every non-WSL
remote kind — Remote-SSH and containers are the broker bridge's territory, not this one, and the
bridge BUTTON is offered only to an `ssh-remote` window, because nothing here reaches a container. The
decision is four `vscode`-free modules (`remoteWindow`, `remoteRoute`, `remoteWindowMessage`, and
`wslProcess`'s bounded ask) with one thin reader, `remoteConnectHost`, which BOTH connect call sites
use — the tree's button and the broker's terminal action — so one window cannot take two routes.
Record: [PLAN_connect_in_a_remote_window.md](../todo/PLAN_connect_in_a_remote_window.md).

### The scoped Remote Bridge: extension, server clients, note (2026-11-27, change 11.1)

Three modules meet here. The **extension** opens a loopback listener of the bridge's own (its own port and key, behind the scope
wall of E1), runs `ssh -R <fresh socket on the server>:127.0.0.1:<that port>`, and writes a **note** on the server with a one-shot
`ssh`: `~/.creds-for-devs/bridge/<id>.json`, owner-only, holding the socket, the port and the key. **`creds` and `creds-mcp`** on the
server (`src_broker_client`, `BridgeNotes`) find that note before the local windows' announcements, and send every call into the
socket with the listener's port in `Host` and its key in a header; the listener admits only that pair and only the entries in the
bridge's scope. No secret crosses: the laptop performs the use and only the output returns. A set `CREDS_BROKER_SOCKET` (the released
road, which forwards to the MAIN broker port and so reaches the whole broker, cause D5) still wins over a note.

**The vault's lock drives the bridges** (`extension.ts`): `VaultKeys.onDidLock` closes every bridge
(`bridgeSessions.lockAll`) and `onDidUnlock` brings back the ones the lock closed (`unlockAll`). Every road to an unlock
fires `onDidUnlock`: a PIN, a security key, and since 2026-12-01 the unlock of a window where no account has a vault yet
(`unlockWithNothingToCheck`, decided by `noVaultUnlock.ts`; NV10).

**The new flow is off in every build that ships** (`bridgeFlowSwitch.ts`, `BRIDGE_FLOW_ENABLED = false`): with it off the extension
opens the released road and writes no note, so the clients behave as before. Details: [module_extension.md](module_extension.md)
(*The 72-hour slice of the scoped Remote Bridge*) and [module_mcp.md](module_mcp.md) (*A Remote Bridge's note*). Plan:
[PLAN_remote_bridge_scoped.md](../todo/PLAN_remote_bridge_scoped.md), *The 72-hour slice*.

### The MCP server inside WSL (2026-08-28)

An MCP client usually runs inside the distribution and starts `creds-mcp` as its own child, which
puts the server in a Linux kernel while the window it must reach listens on the **Windows**
loopback — and `127.0.0.1` there is the virtual machine's own. The announcement files are on
Windows too, at a `globalStorage` path whose shape depends on the VS Code edition.

So the Linux binary does not try to reach the window at all. It re-executes `creds-mcp.exe`
through WSL interop and becomes its stdio:

```
MCP client ──stdin──► creds-mcp (Linux) ──pipe──► creds-mcp.exe (Windows) ──loopback──► window
           ◄─stdout──                   ◄─pipe──
```

Three consequences worth stating, because each was a decision:

- **Nothing new listens anywhere.** The bridge is a process boundary, not a socket, so the broker
  stays exactly as loopback-only as it was — the same argument `creds` makes for the same trick.
- **A session is carried, not relayed.** `creds` uses `WindowsBridge.Relay` (one call, streams
  inherited, an exit code back); MCP is a long-lived JSON-RPC conversation in both directions, so
  this uses `StartPiped` and a pump that closes both halves together.
- **`creds config` is the one verb that is NOT relayed as typed (2026-10-09).** Its key would sit in
  two command lines. The Linux half parses and refuses the argument form itself, reads the key from
  its own stdin or `CREDSFORDEVS_KEY`, checks the Windows `creds.exe --help` for `config-key-stdin`,
  and starts `creds.exe config -` through `WindowsBridge.RelayWithInput` — stdin carries the key,
  stdout and stderr stay inherited. An old Windows binary is refused, never fed the key as an
  argument.
- **The Windows half does the finding.** No Linux-side guess at `/mnt/c/Users/…`, which breaks on
  the first machine whose disk is not `C:`.
- **Where the Windows half is, is told, never guessed.** `creds-mcp` is told by its client's config
  (`CREDS_MCP_WINDOWS_BINARY`). `creds` has no config block: a terminal, or a server something else
  started, runs it by name. So it reads a **pointer file**, `creds/windows-binary` below
  `XDG_CONFIG_HOME` (or `~/.config`): one line, the answer `wslpath` gave. It is read at each launch,
  so it has none of the lag of a PATH that a process inherits once. The order is the override
  variable, the pointer, the interop PATH; a launch resolves once and uses that one answer for its
  guard check, its start and its message, and `creds config` once for its probe and its launch.
  - The pointer is opened without blocking and read only if the open descriptor is a regular file of
    at most 4,096 bytes: a FIFO in its place is refused, never waited on.
  - Its first line must be an absolute path to a regular file (the kind is asked first: a folder, a
    FIFO or a device can carry execute bits) that this process may execute (`access`, `X_OK`).
  - No pointer is silent. A pointer that cannot serve is ignored with one note on stderr per process,
    naming the file and the reason and never its content.
  - Linux on x64 and arm64 only; `creds-mcp` has no pointer and never reads one.
  - A person writes it with one line, the constant `WindowsPointer.SetupCommand`, which the
    could-not-start sentence, `creds --help` and `src_cli/README.md` all print. The line asks for the
    Windows path and reads it as data, so nothing in the path is read as shell; the tests run that
    line in a box ([module_tests.md](module_tests.md)). The rules in full:
    [module_broker_client.md](module_broker_client.md).

- **Who is asking is computed on the Linux side and forwarded as an ARGUMENT (2026-09-12).** The
  consent modal names its caller — agent, session, folder — and the Linux half is the process the
  MCP client actually spawned, so its environment holds the session; the Windows half's belongs to
  `wsl.exe`, and a pid found there would name somebody else's session. The record crosses as
  `--caller <base64url json>` (environment variables do not cross the bridge — measured), and only
  after a once-per-session hermetic `creds-mcp.exe --help` probe shows the Windows half knows the
  flag: an old half handed an unknown argument dies with a usage error before the handshake, which
  is a dead server rather than a degraded one. Every failure of the probe starts the Windows half
  without the flag. The Windows half fills only the agent's name, from the client that shakes hands
  with it — *the side that spoke to the environment names the session; the side that spoke to the
  client names the client.*

**Each half logs its own run (2026-10-09)**: the Linux half as `creds-mcp-wsl` (the Windows child's pid,
which side ended the session, the child's exit code), the Windows half as `creds-mcp` on Windows. Log
settings do not cross the bridge (no `WSLENV` for them), so the Windows half runs at its own defaults. The one
variable the bridge does name in `WSLENV` is `CREDS_RELAYED_FROM_WSL` (E3): the Windows half's loop guard and the
reason its parent watch is off, which nothing carried across before.

**Neither half outlives the other (2026-10-10, E3 — the promise [PLAN_mcp_wsl_bridge.md](PLAN_mcp_wsl_bridge.md)
made and the RESULTS record found broken).** The Linux half holds its Windows child in a `ChildLifetime`
([module_service_defaults.md](module_service_defaults.md)) and ends it by whichever of three things comes first:

```mermaid
flowchart TB
    eof["the client hangs up<br/>stdin end-of-stream"] --> close1["close the child's stdin"] --> wait["wait for its stdout<br/>at most 6 s (drain + deadline)"] --> grace2["grace 2 s · then the tree"] --> exit0["exit: the child's code, clientClosed"]
    sig["SIGINT · SIGTERM · SIGHUP · SIGQUIT<br/>(Claude Code: SIGINT, SIGTERM +100 ms, SIGKILL +~450 ms)"] --> now["PumpAsync returns at once"] --> kill["close stdin · kill the tree NOW<br/>(the /init proxy dies, the Windows half with it)"] --> exit128["exit 128 + n, signalled"]
    parent["the parent is gone<br/>getppid poll"] --> now2["PumpAsync returns at once"] --> grace["close stdin · grace 2 s · the tree"] --> exitP["exit 0, parentGone"]
    stdout["the child closes its stdout"] --> grace5["grace 5 s · the tree"] --> exitW["exit: the child's code, windowsHalfClosed"]
```

A signal gets no grace because the client's SIGKILL arrives before any grace would end (measured through a shim,
[RESULTS](RESULTS_wsl_bridge_orphans.md), *The fix, measured*), and a Windows half that still ignores end-of-stream
— a stale install in defect A — must not get the half-second it needs to be left behind. The same lifetime serves
the SSH-agent relay: `creds relay` stops every `relay-pipe` child it started when a signal ends it (the SIGHUP a killed
`wsl.exe` delivers included) and removes its socket after them, and each connection's child is stopped — stdin
closed by name, 2 s, the tree — the moment its connection ends, which is defect C fixed.

**The guard that needs no wrapper code (2026-10-14, E6 — defect D).** The `ChildLifetime` above needs the Linux
wrapper to run to stop its child. Defect D is the case it cannot reach: a process-tree terminator SIGSTOPs the
`/init` interop proxy (only SIGSTOP stops it) and then SIGKILLs the wrapper, so no cleanup runs, and a stopped proxy
forwards no end-of-stream — its Windows half, which exits on end-of-stream since defect A, leaks. So the Windows half
is launched through `setpriv --pdeathsig KILL --` in the shared `WindowsBridge.StartPiped` (`src_broker_client`): the
proxy carries `PR_SET_PDEATHSIG(SIGKILL)` and the kernel ends it the instant the wrapper process dies, even while it
is stopped. This is cross-cutting — the one shared launch covers **both** the MCP pump and the relay's `relay-pipe`
children. Because the signal fires on the death of the thread that forked the child (and .NET forks on a pool worker
that retires mid-session), every guarded fork runs on one dedicated long-lived thread. `setpriv` is resolved only
from trusted system directories and probed once for `--pdeathsig` support; where it is absent the launch falls back
unchanged and the pump logs one WARNING (`CREDS_NO_PDEATH_GUARD=1` is the off switch). See
[module_mcp.md](module_mcp.md) and [RESULTS](RESULTS_wsl_bridge_orphans.md), *Defect D*. Measured on 2026-10-16, one
day after the guard shipped and with no restart: 0 orphans, 0 stopped proxies ([RESULTS](RESULTS_wsl_bridge_orphans.md),
*The one-day count after E6*) — one day on one machine, not a proof.

**Proved on the real bridge (2026-10-11, E5).** Two harnesses drive this on a Windows machine with a distribution,
with every binary copied into a run-unique directory and every watch asking by executable path on BOTH sides
([module_tests.md](module_tests.md), *The bridge, proved on the real machine*): a Claude-Code-shaped client inside
the distribution ends the session five ways — SIGINT, SIGTERM, SIGHUP, a closed stdin, SIGKILL of the wrapper —
and the Windows `creds-mcp.exe` of the run, alive before each ending, is gone within 5 s after it (by the first poll,
measured); ten relay connections leave 0 `relay-pipe` on Windows and the relay's descriptor count at its baseline,
and the manager's `dispose()` takes down a relay holding a live connection, its Windows child included. Against the
pre-E2/E3 build the same harnesses are RED with the defects' own symptoms — a wrapper dying by the signal's default
disposition, an unbounded wait after a hang-up, a `creds-mcp.exe` that only the sweep removed
([RESULTS](RESULTS_wsl_bridge_orphans.md), *E5 — the harnesses on the real bridge*). The release smoke of
`creds-mcp` (`.github/scripts/mcp-listen-smoke.sh`) now ends the published binary the way Claude Code does — the
listen held open, then end-of-stream — and `ci-clients.yml` runs the clients' process tests on Windows too.

### How long a `creds-mcp` lives (2026-10-10)

*A creds process that serves a client ends within a bounded time of losing it, and says in its log which
signal it was* — [PLAN_wsl_bridge_outlives_its_client.md](PLAN_wsl_bridge_outlives_its_client.md).
For the server answering here (natively, or as the Windows half of the bridge) that is `ServerLifetime`
(`src_mcp/src`), which holds the token of the SDK's `RunAsync`. The SDK does not end on its own once a
client opened `subscriptions/listen` — every Claude Code session does — so without that token a closed
session left its server running (51 on one machine in a day, [RESULTS](RESULTS_wsl_bridge_orphans.md)).

```mermaid
flowchart TB
    eof["stdin end-of-stream<br/>MessageReader.Completion"] --> drain["drain 1 s<br/>(the last reply still goes out)"]
    sig["SIGINT · SIGTERM · SIGHUP · SIGQUIT<br/>ShutdownSignals"] --> cancel
    parent["parent gone<br/>ParentWatch"] --> cancel
    drain -->|run still going| cancel["cancel the run token<br/>listen + tool calls + broker HTTP"]
    drain -->|run finished| done["exit line · return"]
    cancel -->|stopped| done
    cancel -->|5 s deadline, dedicated timer<br/>covers closing the transport too| forced["exit line · flush · Environment.Exit"]
```

- **Exit codes:** 0 for end-of-stream and a lost parent, 128 + n for a handled signal — also when the signal
  arrives during the drain; the reason (`clientClosed`, `parentGone`, `signalled`) is the log's, never a new
  contract exit name, and the exit line is written once whichever path ends the run.
- **Cancellation reaches the broker.** Every tool delegate takes the request's `CancellationToken`, and it
  flows through `Windows` into every `BrokerClient` call as a linked source bounded by the call's own
  ceiling — so the window sees the connection close the moment the session ends, not ten minutes later.
- **The parent watch** (`ParentWatch`, shared in `src_service_defaults`): a handle on the parent on Windows,
  with a start-time check that catches a reused pid; `getppid()` every 2 s elsewhere. **Off** for the Windows
  half of the bridge (`CREDS_RELAYED_FROM_WSL` — its parent is the distribution's session-long `wsl.exe`),
  for a process that started with ppid 1, and with `CREDS_MCP_NO_PARENT_WATCH=1`.
- **`creds-mcp --version`** prints `creds-mcp <version>` at once; inside WSL a second line follows once the
  Windows half has answered, `windows half: <its answer> (<the executable asked>)` — where no answer (a usage
  error, which is what a half too old for the flag gives, or a timeout) reads `older than --version, or no
  answer`, an answer with no version in it `answered without a version`, and a half that cannot be started
  `not started`.

The Linux half of the bridge (the pump) and the SSH-agent relay have the same guarantees since the plan's E3
(2026-10-10): both hold their Windows children in the shared `ChildLifetime`, both end on the four signals with
128 + n, the pump on its parent's death too, and each stops what it started before it goes — the diagram and the
grace rule are under *The MCP server inside WSL* above, the relay's half in `src_cli/README.md`.

`CREDS_MCP_WINDOWS_BINARY` overrides the executable — its own variable, never the CLI's. Design
record and what the build taught: [PLAN_mcp_wsl_bridge.md](PLAN_mcp_wsl_bridge.md); the caller
record: [PLAN_caller_identity_in_consent.md](PLAN_caller_identity_in_consent.md).

## Where the contract lives

**Two contracts now, and both are implemented twice.** (Three binaries share the second: the
extension, `creds` and `creds-mcp` — which is why the C# half became a library rather than a copy.)

The HTTP contract between the extension and the server is stated once, in
[module_server.md](module_server.md), and implemented in `Program.cs` and
`src_vs_code/src/serverTransport.ts`. A change to one without the other ships a broken client,
which is why `CLAUDE.md` makes keeping them together a repository rule rather than a hope.

The **broker** contract — how a terminal client asks a VS Code window to use a credential —
used to be a TypeScript module shared by its only two callers, which made it a shared
implementation rather than a specification. With `src_cli/` it gained a second implementation in
another language, so since 2026-08-26 it is a generated file: `contract/broker-v1.json`, emitted
from `brokerProtocol.ts` by `npm run contract`, embedded into the CLI binary at build time, with
a test on **each** side asserting its own tables match it. Since 2026-09-12 it also carries a
`caller` block — the optional label every performing body may carry so the consent modal can name
who is asking: its field name, the four sub-fields, the flat fallback prefix and the 80-character
cap, read off `brokerCaller.ts` rather than retyped. Additive, so the wire's `version` stays 1.

That check earns its place because this class of drift is silent. A client posting `vpn-up` to a
route the broker renamed, or reporting exit 95 where the other reports 0, raises no error
anywhere — it surfaces as an agent drawing a wrong conclusion in somebody’s terminal, with
nothing in any log to explain it. Exactly that bug was found on the Node side while the CLI was
being written: every verb whose answer carries no `exitCode` reported success as failure 95.
