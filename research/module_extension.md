# Module: CredsForDevs (VS Code extension)

`src_vs_code/` — TypeScript, compiled with `tsc`, **zero runtime dependencies**: Node built-ins and
the `vscode` API only. That has survived a YAML/TOML/INI validator, a Shamir split, an SSH agent and
an unreleased QR decoder — each of which had an obvious package and was written instead.

## Purpose

Keep a developer's SSH hosts, keys, VPN configs, database connections and passwords in the editor,
one tree per signed-in account, and connect with one click. Everything sensitive lives in the OS
keychain; everything that leaves the machine is encrypted first.

## Layers

```mermaid
flowchart TD
    subgraph UI
        TREE[treeDataProvider.ts<br/>the sidebar tree + drag/drop]
        SEARCH[treeSearch.ts<br/>the filter — never over secrets]
        FORM[entityFormPanel.ts<br/>webview: create/edit]
        VIEW[entityViewPanel.ts<br/>webview: read-only]
        DLG[dialogs.ts<br/>quick picks and prompts]
    end

    EXT[extension.ts<br/>activation, 56 commands]
    KEYCMD[commands/keyCommands.ts<br/>security keys, Set Auto-Lock, locking]

    subgraph Domain
        SYNC[syncManager.ts]
        MERGE[syncMerge.ts + versionVector.ts + syncIdle.ts<br/>pure, causal]
        SHARE[shareInbox.ts<br/>sharingManager.ts + shareFormat.ts]
        BACKUP[backupManager.ts]
    end

    subgraph Agent["Agent broker (loopback)"]
        BROKER[credsAgentServer.ts<br/>consent + audit]
        UA[useActions.ts<br/>kind,action registry]
        SSHUSE[sshUseActions.ts<br/>exec + terminal]
        RUN[sshExecRunner.ts<br/>spawn, ceilings]
        CLI[agentCli.ts<br/>plain node, no vscode]
    end

    subgraph SshAgent["SSH agent (socket / named pipe)"]
        AGWIRE[sshAgentWiring.ts<br/>wireSshAgent + the lock link + the settings link + the row text]
        AGSET[autoLockSetting.ts<br/>the one reader of credSshManager.autoLockMinutes]
        AGMGR[sshAgentManager.ts<br/>keys in memory, the gate]
        AGKEYS[sshAgentKeys.ts<br/>LoadedKey, parsedKey, the socket tidy-up]
        AGHOLD[sshAgentWindows.ts<br/>SigningWindows, the holder of the book, vscode-free]
        AGSIGNAL[lockSignal.ts<br/>a lock told to the other VS Code windows: one stamp file, vscode-free]
        AGPROMPT[sshSignPrompt.ts<br/>the signing modal + the length list]
        AGCONSENT[agentConsent.ts<br/>the answers, the offer, the lengths, autoLockIsOn, pure]
        AGTEXTS[sshAgentTexts.ts<br/>the prompt, list and notice texts, pure]
        AGTURN[consentTurns.ts<br/>one prompt per key, the slot, the cap]
        AGBUDGET[sshPromptBudget.ts<br/>six modals per key in ten minutes, then a pause, an immutable value]
        AGPAUSE[sshPromptPauses.ts<br/>holds the budget value, the pause line, notice and timer]
        AGRESUME[sshPromptsCommand.ts<br/>Resume SSH Agent Prompts]
        AGVOICE[sshAgentVoice.ts<br/>the agent log, its messages, the notice with a button]
        AGQ[keyedQueue.ts<br/>one job per key at a time]
        AGWIN[allowWindows.ts<br/>the window book, pure]
        AGSRV[sshAgentServer.ts<br/>protocol over net]
        AGPROTO[sshAgentProtocol.ts<br/>framing + what is being signed]
        AGKEY[sshKeyParse.ts + sshKeyOpenSsh.ts + sshAgentSign.ts<br/>read a key, make a signature]
    end

    subgraph MaskedRun["Run with secrets"]
        REF[secretRef.ts<br/>creds:// resolution]
        PLANR[runPlan.ts<br/>rewrite to env reads]
        MASK[outputMask.ts<br/>stream masking]
        MTERM[maskedTerminal.ts<br/>pseudoterminal we own]
    end

    subgraph Crypto
        CU[cryptoUtils.ts<br/>AES-256-GCM + scrypt]
        KW[keyWrap.ts<br/>key slots]
        VK[vaultKeys.ts<br/>unlock decision tree]
        PRF[webauthnPrf.ts<br/>YubiKey]
        PIN[pinPolicy.ts]
    end

    subgraph Transport
        TF[transportFactory.ts]
        ST[serverTransport.ts<br/>HTTPS]
        FT[folderTransport.ts<br/>NAS/folder]
    end

    subgraph Storage
        SM[storageManager.ts]
        SS[(SecretStorage<br/>OS keychain)]
        GS[(globalState<br/>metadata)]
    end

    AUTH[authManager.ts<br/>googleAuthProvider.ts]

    EXT --> TREE & FORM & VIEW & DLG
    TREE --> SEARCH
    EXT --> SYNC & SHARE & BACKUP
    EXT --> BROKER
    EXT --> AGSET
    KEYCMD --> AGSET
    EXT --> AGWIRE --> AGMGR --> AGSRV --> AGPROTO & AGKEY
    VK -.->|onDidLock| AGWIRE
    AGWIRE -->|publish on every lock| AGSIGNAL
    AGHOLD -.->|look before every read of the book, via lockedElsewhere| AGSIGNAL
    AGWIRE -.->|refresh, signWindowLabel| TREE
    AGWIRE -->|lockedNow, autoLockOverdue, autoLockMinutes, endLoginWindows| AGMGR
    AGWIRE --> AGSET
    VK -.->|isLocked, dueForAutoLock| AGWIRE
    AGMGR --> AGKEYS
    AGMGR --> AGWIN
    AGMGR --> AGHOLD --> AGWIN
    AGMGR --> AGPROMPT
    AGMGR --> AGCONSENT & AGTEXTS
    AGMGR --> AGPAUSE & AGVOICE
    AGPAUSE --> AGBUDGET
    AGWIRE --> AGRESUME
    AGBUDGET --> AGCONSENT
    AGPROMPT --> AGCONSENT & AGTEXTS
    AGWIN --> AGCONSENT
    AGWIRE --> AGCONSENT & AGTEXTS
    AGMGR --> SM
    EXT --> REF & PLANR --> MTERM --> MASK
    REF --> SM
    CLI -.->|HTTP 127.0.0.1| BROKER
    BROKER --> UA --> SSHUSE --> RUN
    SSHUSE --> SM
    SYNC --> MERGE & VK & TF
    SHARE --> TF
    TF --> ST & FT
    ST --> AUTH
    SYNC --> SM
    VK --> CU & KW & PRF & PIN
    SM --> SS & GS
```

### The `vscode`-free rule

`cryptoUtils`, `keyWrap`, `pinPolicy`, `shareFormat`, `syncMerge`, `versionVector`, `dbConnString`,
`googleOauth`, `backupNaming`, `defaultFolders`, `secretClipboard` and `serverTransport` import **no
`vscode`**. That is why their edge cases are real unit tests under `node:test` rather than hopeful
comments — no VS Code test harness is needed anywhere. Keep new pure logic on that side of the line.

`sshCredential` belongs on that list too, and for the reason the rule exists: it decides which secret
an SSH connection authenticates with — referenced key entity, stored key, key path, password, in that
order — for **both** the human Connect path and the agent broker. A regression there changes two
surfaces at once, so the order is asserted in `sshCredential.test.ts` rather than re-derived by
whoever reads it next. (The empty-string `sshKeyPath` case has its own test: historic entities use it
to mean "no `-i` flag", and reading it as falsy would start sending stored passwords to hosts only
ever reached with a key.)

The agent broker added a second reason to stay on that side: `grantToken`, `grantRegistry`,
`useActions`, `brokerProtocol`, `sshExecCommand`, `agentCliArgs`, `agentShareSnippet` and
`agentAuditLog` are `vscode`-free because **`agentCli.ts` runs under plain `node`** and imports them.
A `vscode` import anywhere in that graph is not a testing inconvenience there; it is a CLI that
cannot start.

`remoteWindow` joined the list for a third reason: it answers **which machine will run the command
this window composes**, and that answer has to be exhaustively table-tested because every branch of
it is a different operating system. `extensionKind: ["ui"]` pins the extension host to the local
computer, so in a window attached to WSL the extension is on Windows while the integrated terminal is
in the distribution — which is why Connect SSH handed a WSL shell
`ssh -i "c:\Users\…\keys\<pid>\<guid>.key"`. Two things in it are measured rather than reasoned, and
both would be invisible in a comment. **The authority is lower-cased**: VS Code records `wsl+ubuntu`
while `wsl -l -q` answers `Ubuntu`, and `WslRelayManager.socketPathFor` is an exact-key `Map.get`, so
handing it the authority's spelling finds no relay and the window is told the relay is not running —
`windowSide` therefore returns the CONFIGURED spelling, preferring the one a relay is actually
serving under. And **the distribution is a ladder rather than a lookup**, because one workspace folder
is not a reliable source: folders spanning two distributions answer `problem: 'ambiguous'`, and a
window with no folder at all falls back to the single distribution that is known or says `'unknown'`
— never a guess, because guessing points `SSH_AUTH_SOCK` at a socket that does not serve this key,
which is a wrong answer that looks like a working one. Record:
[PLAN_connect_in_a_remote_window.md](../todo/PLAN_connect_in_a_remote_window.md).

`remoteRoute` and `remoteWindowMessage` are the other two halves of that decision, and both are on
the `vscode`-free side for the same reason. **`remoteRoute` is one total function over
(side × credential × agent × relay readiness)**, enumerated as a table test rather than sampled,
because this defect surfaced one argument at a time: fix the `-i` and the pinned `UserKnownHostsFile`
breaks identically, fix that and the askpass script does. Two shapes in it are deliberate. Readiness
arrives as a **record** (`enabled`, `running`, `socket`) rather than a socket string, because a
string cannot tell "the relay is switched off" from "it is on but has not started yet" — two
different sentences with two different buttons. And a refusal carries **every** reason, ordered by
what must be fixed first, so the one case that can list several (a stored key) says "the relay is off
AND the agent does not hold this key" in one go; a credential that no relay can carry — a password's
askpass script, a key path on the Windows disk — refuses ALONE, because listing relay problems beside
it would point at a button that cannot help.
**A WSL window has a third route, and it is the one that usually answers: the WINDOWS client.** The
premise the table was first built on — a key on the Windows disk cannot be used from a WSL shell —
is only half true. The DISTRIBUTION'S `ssh` cannot use it (0777 on /mnt/c, `chmod` a no-op). The
WINDOWS `ssh`, launched through interop at `/mnt/c/Windows/System32/OpenSSH/ssh.exe`
(`wslWindowsSshClient` in `sshProgram.ts`), reads the same file under the ACLs that make those
permissions real — measured with an Ed25519 key in the `openssh-key-v1` format (which the agent
reads too since #440; this route uses no agent). So `kind: 'windowsClient'` needs no agent, no relay, no parser and not even the
distribution's NAME: nothing is translated on it, which is why `distro-ambiguous` and
`distro-unknown` stop blocking a key-backed connection, and why `withTranslatedKnownHosts` is
SKIPPED there — a `/mnt/c/…` path is precisely what that client cannot open.

The ORDER is the decision: the relay is tried first, because it runs the distribution's own client
with the distribution's config, resolver and network namespace; the Windows client is the one that
always works, not the one that always fits. What it costs is said out loud by `windowsClientCaveat`
and only where it applies — a `-L` forward binds on WINDOWS, and `-A` carries the Windows agent's
keys, because `SSH_AUTH_SOCK` does not cross interop unless `WSLENV` names it. And `buildSshCommand`
grew a `program` option for it rather than a second platform: **the client's operating system and
the shell's are two facts**, and everywhere else in the codebase they were one value. Quoting still
follows the SHELL; only the first word and the untranslated paths follow the client.

**The Windows words (fix `fix/windows-shell-quoting-injection`, 2026-11-10).** In a LOCAL Windows window Connect types
its line into PowerShell (pwsh 7, else 5.1), so every word that line carries is decided by ONE function, `windowsWord`
in `sshCommand.ts`; a value from vault data (sync, a share, the ssh-config import) must never be able to run a local
command there. The rule: a word is **bare** only when it is on the whitelist (letters, digits, `. _ : @ \ / [ ] = + -`;
NOT `,`, because a bare `a,b` is a PowerShell array and a two-hop `-J a@b,c@d` would split) and does not start with `@`
(a splat) or with `-` and hold `:` (`-p:1` splits). A path keeps its `"…"` spelling (cmd reads it too) only when the value
holds no `$`, no backtick and no double-quote character (the ASCII one, U+201C, U+201D, U+201E, and by defence in depth
U+201F and U+2033). Anything else is ONE PowerShell **single-quoted** word, built by `hostShell.quoteFor('powershell')`,
which doubles every character PowerShell reads as a single quote (`'` and U+2018, U+2019, U+201A, U+201B), each with
itself. `Name=value` words (`UserKnownHostsFile=`) go through the same rule, with the name inside the quotes when the
value needs them. A password connection's askpass is a `.bat` run by cmd.exe: `askpassScript('win32')` has CRLF line ends
(the file that is written is the file cmd reads) and uses `setlocal EnableDelayedExpansion` with `echo(!CREDS_SSH_PASSWORD!`,
because cmd expands `%VAR%` BEFORE it parses the line and a delayed-expansion value is not parsed again. `envPrefix`
(`wslRelay.ts`, the `env NAME='value' ` prefix of the relay line) REFUSES a value it cannot single-quote: a value that
holds any character PowerShell reads as a single quote (the ASCII one and U+2018 to U+201B, because a WSL window's default
profile can be pwsh) gets no prefix at all, and the Connect call site turns that into the `relay-socket-unusable` refusal
instead of connecting without the agent (see the two refusals below for why a silent fallback is the wrong answer
there). The POSIX `-p` word stays bare on purpose: `typeGuards.ts` (`hasValidSshFields`) accepts only a number as a port, so a
string port never becomes an entity. **Where the proofs live:** `test/shellQuotingRoadScan.test.ts` lists every site that
quotes, escapes or wraps a value for a shell (each counted, each with its parser and whether vault data reaches it), feeds
a hostile value into every string field of the win32 line and reads the result word by word, and shows that
`isEntityMetadata` refuses a string port; `test/windowsParsers.test.ts` hands the words to the REAL cmd.exe, Windows
PowerShell 5.1 and pwsh and checks that the value is read back unchanged and that no injected command ran (it runs in
the `runner-windows` job of `ci-extension.yml`, and every child it starts is killed as a whole tree on a timeout); the
strings themselves are pinned in `hostShell.test.ts`, `sshCommand.test.ts`, `sshAskpass.test.ts` and `wslRelay.test.ts`.
Record: [PLAN_windows_shell_quoting_injection.md](PLAN_windows_shell_quoting_injection.md).

**Known limit — the askpass variables and `SendEnv` (accepted by the owner, 2026-11-10).** A password connection keeps `CREDS_SSH_PASSWORD` (with `SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE`) in the local `ssh` process's environment. A person's own `SendEnv` pattern that matches it, together with a server `AcceptEnv` that matches it, would send the password to the server. `-o SendEnv=-NAME` cannot prevent this: OpenSSH removes only a literally equal pattern, not a wildcard (measured with `ssh -G` on OpenSSH 10.2 and Windows OpenSSH 9.5). Recorded in `research/PLAN_windows_shell_quoting_injection.md` §8.


`remoteWindowMessage` carries the wording, and it is the lesson of `wslRelayReadiness` one layer up.
The sentence this replaces was `Identity file c:\Users\…\keys\23284\<guid>.key not accessible` —
true, and useless: the file is exactly where it was put, and the fact worth saying is that the
extension and the terminal are on two different computers. So every message **names both machines**
before it names anything else. The module yields an `action` rather than a command id, which is what
keeps it `vscode`-free; `remoteConnectHost.ts` is the call site that maps an action to
`credSshManager.setUpWslRelay` and friends.
Its button label reads *Set Up the Relay and Connect* rather than *Turn It On and Connect* because
the command it runs opens a distribution picker and a readiness check first, and it drops the
promise entirely — to *Set Up the WSL Agent Relay* — whenever switching the relay on is not the whole
fix: beside a key the agent does not hold, or for `relay-not-running`, which means the relay is
already on and still silent. A label may not promise a silence it will not deliver.

`connectEntity` is where those three meet the window, and the ORDER inside it is the fix. The route
is decided **before `connectionOptions` writes a known_hosts file and before any key is
materialised**, so a refused window leaves nothing on disk at all; `sshClientPresent()` is skipped
off-local, because it stats the extension host's PATH and would vouch for a client the terminal will
not use; `openSshTerminal` is handed `terminalPlatform(side, process.platform)` instead of reading
`process.platform` itself; and the WSL route emits **no `-i`** with
`env SSH_AUTH_SOCK='…' ` in front of that one command. A per-command prefix rather than
`EnvironmentVariableCollection`, which is a single namespace per window and so cannot serve a Windows
terminal and a WSL one at once — the same limitation `PLAN_wsl_agent_relay.md` recorded when it
declined to export the variable for you.

Everything in that paragraph up to the terminal is `prepareSshSession` (`sshSession.ts`, E1.S3 — the seam):
it opens no terminal and returns `ready`, `refused` or `stopped`, and `connectEntity` keeps only the open half
and the refusal's modal. The contract is a table of what is on disk after each result: `stopped` and `refused`
leave nothing (every exit after `connectionOptions` took its pin file back through one helper — or, for a failed
translation, inside `withTranslatedKnownHosts` — and a stored key that cannot be written now does too — the one
deviation from the old behaviour; a second, harmless one: a safe host with an unsafe `user` also gives its pin back,
because `buildSshCommand` returns `undefined` through `isSafeSshTarget` while `knownHostsLine` checks only the host,
so the pin was written, and the old code left it); `ready` holds the key and the
pin, and its OWNER calls `cleanup()` (key and pin, idempotent) on every exit that did not hand the session to
a terminal or a child. With `isolate: true` only the PIN carries a per-preparation uuid (`known_hosts-<id>-<uuid>`), so two sessions of
one SSH entry never share a pin; the key is `call-<uuid>.key` on every road (`materializeCallKey`, rule C), with `isolate` and
without; `connectEntity` never sets `isolate` and keeps the pin name `known_hosts-<id>`.

The key file of a **Connect** is owned by `openKeyTerminal` (`sshConnect.ts`). It forgets the file when its terminal closes, at
once when no terminal opened, at once when `openSshTerminal` THROWS (`createTerminal`, `show` or `sendText` failed:
`forgetWhenTheOpenThrows` forgets the file in a `catch` around that one call and rethrows the same error; no listener is registered, and
there is no `finally`, because after a normal return the key of a new terminal stays until that terminal closes), and at once when `openSshTerminal` gave back a terminal that was in the window before the call (a
reused live terminal of the entry: it types nothing, so no line names the new file and no `ssh` reads it). The file named by the
reused terminal’s own line stays until that terminal closes. So an open Connect terminal holds at most one key file (the one its own line names) and one close listener,
however often it is asked for; the file of a reused call exists for a moment, between prepare and the open half.

A **pinned host key survives** the WSL route: `UserKnownHostsFile` has no mode requirement, so the
file is translated by asking the distribution (`translateWindowsPath` → `wslpath -a`, bounded and
tree-killed), and a translation that fails deletes the file it had already written rather than
stranding a host pin on disk. Two call sites reach all of this — the tree's button
(`agentCommands.ts`) and the broker's terminal action (`sshUseActions.ts`) — and the second had
never passed `agentServesKey` at all, which was invisible while it only meant materialising a key
the agent could have served, and is not invisible in a WSL window, where it refuses as
`agent-has-no-key` while the agent is holding the key. `remoteConnectHost.ts` does the `vscode`
reads for both, and `sshDepsFor` now assembles the broker's dependency record, because
`extension.ts` is under a size ratchet that only moves down — growing it to wire a feature is the
move that ratchet exists to refuse.

**Two refusals are raised by the call site rather than by the route**, and the second is the one worth knowing about. `envPrefix` DROPS a value it cannot single-quote — correct for its original caller, where the relay then falls back to the PATH. Here the fallback would be `ssh` with no agent and no `-i`, which does not fail: it silently authenticates with whatever keys that shell already has. So a relay socket holding a quote refuses as `relay-socket-unusable` instead of connecting. The other is `known-hosts-translation-failed`. And the refusal's retry has a **budget of one**: the recursive call passes `allowRetry: false`, so a remedy that never fixes anything shows two modals and stops rather than becoming a ride. Both were found by a code round, which is also why `remoteConnectParity.test.ts` exists: the two call sites must decide about the window in the same place, and they had already diverged once over `agentServesKey`.

## Data model

`TreeNode` is stored **flat**; the tree is derived from `parentId` at render time.

```mermaid
erDiagram
    StoredAccount ||--o{ TreeNode : owns
    TreeNode ||--o| EntityMetadata : "details (plaintext)"
    TreeNode ||--o{ SecretStorage : "secrets, keyed accountId_entityId[:field]"
    StoredAccount ||--o{ ShareItem : "inbox"

    StoredAccount {
        string accountId
        string email
        string provider
    }
    TreeNode {
        string id
        string name
        string type
        string parentId
        object v
        number updatedAt
    }
    EntityMetadata {
        string host
        string user
        number port
        string publicKey
        boolean isSshKey
    }
    ShareItem {
        string id
        string fromEmail
        string entityName
        string salt
        string iv
        string tag
        string data
    }
```

| Data | Where | Encrypted by |
|---|---|---|
| Passwords, private keys, VPN configs, notes, DB connection strings, TOTP seeds | `SecretStorage` | the OS keychain |
| Node tree, tombstones, version vectors, device id | `globalState` | nothing — it is metadata |
| The off-machine vault blob | NAS folder or server | **this extension**, AES-256-GCM |

The extension's own crypto wraps only what *leaves* the machine. Local storage is protected by the
OS keychain, which is the platform's job.

### The kind is carried, not re-derived (0.58.x, audit A4)

An entity now states what it is: `EntityMetadata.kind`, read through **`resolveKind`** in
`entityKind.ts` — the only code allowed to fall back to the old flags. `kindOf` still exists
but is reachable only from there; nothing else in `src/` calls it any more.

- **Migration is the fallback, not a rewrite.** A record written before the field existed has
  no `kind`, so `resolveKind` derives it from the flags exactly as before. No vault is
  converted, no version is bumped, and a record from a NEWER build carrying a kind this one
  does not know falls back rather than being thrown away.
- **A write states the kind AND keeps the flags in step.** `stampKind` runs inside
  `StorageManager.stampVector` — the one line every local write already passes through, so no
  call site can forget it. The flags are rewritten *from* the kind (a stale flag would win on
  an older machine and make the entity two things at once), and they are still written at all
  because a vault syncs to builds that predate the field: dropping them would make every
  synced entity read as a plain credential over there and silently lose its Connect, Start
  and Run. They are a compatibility shim with a defined end, not a second source of truth.
- **A new kind is a build error.** `kindIcon` ends in `assertNever`, and the two label tables
  are `Record<EntityKind, …>`. Verified by adding a hypothetical `totp` kind: three compile
  errors, one of them *"Argument of type `'totp'` is not assignable to parameter of type
  `never`"*. That is the guarantee S5 asked for — `terminal` in 0.26.0 and the missing
  `script` selector entry were both this defect.
  **`folderIcon` was outside that guarantee until 0.91.1**, and it is the clearest case yet of
  what the guarantee is worth: it was a SECOND switch over the same union with a `default` at
  the bottom, so `script` and `config` — added to `ENTITY_KINDS` later — simply started falling
  through to the generic folder glyph. Not obscure either, because `defaultFolders.ts` seeds a
  folder of each kind: every vault this product has ever created had two of them. It now asks
  `kindIcon` instead of listing the kinds again, so there is one table and the ninth kind is a
  compile error for folders too; `project` stays named there because nothing is OF that kind,
  and the `default` stays for a type a NEWER build wrote, which a row must still draw.
- **`oneUse` cannot be set on a kind the broker never serves.** A burn fires only through the
  broker and the broker does not serve `sshkey`, so `{kind: 'sshkey', burnPolicy: 'oneUse'}`
  would be a promise nothing could keep — the entry living forever while the UI said it would
  vanish after first use. `stampKind` drops it on write, so the impossible state cannot reach
  the vault even if a form offers it. Temporary SSH keys for a customer's instance are the
  first thing anyone reaches for here, which is why this is refused rather than documented.
- **"Can I connect over SSH" is one predicate, and deliberately broader than the kind.**
  `canConnectSsh` — the tree keyed its `:ssh` menu on a host being present while `kindOf` keys
  the kind on `isSshEnabled` (the S5 divergence). They are one named function now, and the
  breadth is kept: narrowing it would remove Connect from host-bearing entries that have it
  today, which is a product decision rather than a refactor. Stated and tested, not left to be
  re-discovered.

### Entity kinds — one list, three consumers

A node's kind is not a stored field. It is **derived** by `kindOf()` from the flags in
`EntityMetadata` (`isSshKey`, `isVpn`, `isDb`, `isTerminal`, host present, …), which is why an
older vault syncs into a newer extension without a migration: an entry written before `terminal`
existed simply has no `isTerminal`, and reads back as a credential.

Three surfaces need that list — the folder-type picker, the entity form, and the tree's icon and
`contextValue`. `ENTITY_KINDS` and `ENTITY_KIND_LABELS` in `types.ts` are the single source, and
`types.test.ts` fails when a kind has no label. This is written down because the alternative was
tried: the picker held its own hand-written copy of the five kinds it knew, so `terminal` shipped
in 0.26.0 as a type **nobody could select**. Default folders seed once, at account creation, so a
brand-new profile had the folder and every existing account had no way to make one — the feature
looked present in testing and absent in use.

| Kind | Recognised by | Action it adds |
|---|---|---|
| `credential` | nothing more specific matches | copy password |
| `ssh` | `host` | Connect via SSH (green triangle) |
| `sshkey` | `isSshKey` | install to `~/.ssh`, materialise for `ssh -i` |
| `vpn` | `isVpn` | Start / Stop (WireGuard, OpenVPN — green triangle), copy config |
| `db` | `isDb` | open in a DB extension |
| `terminal` | `isTerminal` | Run in Terminal (green triangle), Copy Command |
| `script` | `isScript` | Run, Copy, materialise |
| `config` | `isConfig` | write the file, diff it, open it to code |
| `payment` | `isPayment` | card, bank details or a hidden phrase — see below |

#### `payment`, and the two predicates that default to the wrong answer

Added with [PLAN_payment_instruments.md](PLAN_payment_instruments.md). Three FORMS in one
kind — `paymentForm: 'card' | 'bank' | 'phrase'` (`paymentForm.ts`) — because the three differ only
in their fields while the tree, the folder types, the sharing, the backup and the trash treat them
identically. Making them three kinds would have tripled nine per-kind seams to buy nothing.

Two things about adding a ninth kind are worth keeping, because neither is visible in a diff:

**The compiler demands four maps and misses everything else.** `ENTITY_KIND_LABELS`
(`types.ts`), `EVERY_KIND_HAS_A_SHAPE` (`entityShape.ts`), `kindIcon`'s `assertNever` switch
(`treeIcons.ts`) and `KIND_HINT` (`entityFormPage.ts`) all fail the build. The flag ladder
(`kindOf`), the legacy flags (`legacyFlags`), the context token (`treeRowText.ts`) and the seeded
folder (`defaultFolders.ts`) do not — they compile perfectly while doing nothing.

**The values are one JSON record under one keychain key** (`paymentFields.ts`, suffix `:payment`),
following `entityFields.ts` and its stated reason: a field added later is a key in that object rather
than another pass through the nine files a secret kind touches. Twenty-two keys across the three
forms. Four rules, each a test: an unparseable string is no fields rather than a throw; an all-empty
record serializes to `undefined`, which DELETES the key; a wrong-typed value is dropped rather than
coerced (turning `4111` into `"4111"` would invent a card number, and records arrive from imports and
foreign builds); and `shuffledFields` is filtered to the five fields §3a allows to be woven.

Two of those came out of the code review. **`shuffledFields` describes the record, not a form** — a
card with a woven PIN keeps it — so emptiness is measured over the VALUE fields only; otherwise a card
whose fields were all cleared left a keychain entry holding nothing but the names of fields that no
longer existed, which nobody would ever look for again. And `clearForForm` drops the names whose
fields do not survive a form switch, so the viewer cannot draw a method picker over an absent field.

**Storage is one `SECRET_KINDS` row** (`storageManager.ts`) plus four typed accessors — for the
TABLE-DRIVEN seams. Export, import, snapshot and delete-with-the-entry all walk that list, so the
record reaches the backup, the restore and the keychain cleanup with no line written at any of those
sites, asserted rather than assumed.

#### The write-order invariant — one sentence, five write paths

Not a payment rule. The plan filed it as one and the exploration found it is not: `§3d` asked for
*"secret, then node"*, which is right for a WRITE and, read as a global rule, destroys data on a
DELETE. Two rounds of the review gate shaped what replaced it.

> An orphaned secret — bytes in the keychain that no node references — is the only torn state allowed
> to exist. It is invisible, harmless and collectable. A node claiming a record that is not there is
> visible, broken, and it **syncs**.

**Rule A — the referrer is written on the safe side of its referent.** Node metadata refers to a
secret. **Adding** a reference writes the referent first (secret, then node); **removing** one writes
the referrer first (node, then secret). One save does both, because a form's filled fields are
additions and its `clearX` checkboxes are removals — which is why `applyFormSecrets.ts` is
`applyAdditions` + `applyRemovals` and every caller puts its node write BETWEEN them. A single
ordered call cannot be right for both halves.

**Rule B — a durable record naming what is about to become unreachable exists before it becomes
unreachable.** For a deletion that record is the tombstone, so `deleteNodeRecursive` writes
**tombstone → node → secrets**. Interrupted after the tombstone, the entry is both live and
tombstoned, which the sweep deliberately refuses to touch: the deletion is merely unfinished.

| write path | order | note |
|---|---|---|
| create (`treeMutationCommands`) | additions → node | a create has no removals, but the pass runs: a `clearX` can arrive on a new entry |
| edit (`entityEditCommands`) | additions → node → removals | the case a single call cannot serve |
| delete (`storageManager`) | tombstone → node → secrets | Rule B |
| **restore / sync-apply (`importBundle`)** | **secrets → record vanishing → tree → drop-vanished → clear** | had it backwards in BOTH halves; the record is LOCAL, not a tombstone |
| share accept (`shareImport.landShare`) | folder decision (`arrivalPin`) → folders → secrets → node → mark (`applyCreatePin`) | the fresh id must reach `details.id` too — see *An arriving entry must NAME ITSELF*; a folder that asks is asked BEFORE its folders are written (2026-10-03) |
| **import (`importCommands`)** | **folder decision → folders → secrets → node → mark, per entity, compensated** | inverted; every entry in a file had its own window. The decision before the folders (2026-10-03): a declined destination writes no folder shell |
| **agent create (`mcpHooks`)** | **secret → node, compensated** | the secret may have been GENERATED here, so a lost one is a value nobody asked for |
| **account removal (`storageManager`)** | **record intent → unlist → secrets → tree/tombstones/horizon → clear** | the record is LOCAL. See `pendingCleanup.ts` |

The `importBundle` one is the find worth keeping: the review asked which other paths write both, and
that was the answer. Its vanished-id list is now captured from the OLD tree before `saveNodes`,
because afterwards those ids are no longer in the tree to iterate — moving the call without that
would have silently narrowed what it cleans.

##### `orphanSweep.ts` — the sweep the plan assumed existed

`§3d` called an orphan "cleaned by a startup sweep". There was no sweep, and one could not simply be
written: `vscode.SecretStorage` is `get`/`store`/`delete` on a KNOWN key, and every secret read here
walks the LIVE node list — so a departed node's id is derivable from nothing. The review proposed
budgeting a durable key index. **It already exists under another name:** the tombstones. Which is why
Rule B moved the tombstone write ahead of the node write — so no interruption can produce an orphan
that nothing names.

It runs inside `EphemeralSweeper`, whose own header already said a window OPENING is when what a
crashed window left behind is found. An orphaned secret is that, for a deletion instead of an expiry —
one trigger, one place to look. **The honest limit:** a tombstone pruned by the horizon before any
sweep ran leaves an orphan that is never collected. That is a keychain slot holding ciphertext no read
path reaches — the state the invariant permits, tolerated rather than hidden.

##### `entityWrite.ts` — the create's orphan is the one nothing can collect

A deletion's orphan is collectable because the tombstone names it. A **create** has no tombstone: if
the node write fails after the secret is stored, that id is in neither the tree nor any record, and
the bytes stay in the keychain until the machine is wiped. The review escalated this from tidiness to
security, and the framing is fair — a create that keeps failing keeps leaving unaccountable slots.

`createEntityWithSecrets(writeSecrets, writeNode, undoSecrets)` compensates for every failure this
process can **observe** — a keychain refusal, a rejected node write, a validation throw — deleting
what it wrote before rethrowing. If the undo fails too, the caller still hears the **original** error:
a failure to tidy up must not mask the failure that made tidying necessary.

**The caller supplies the undo**, which is the design: it knows exactly which secrets it wrote, and
undoing precisely those is safe where "delete everything this id owns" would not be. It is for
CREATES only — on an update that phrasing would delete the values being replaced. Taking callbacks
also meant no new `StorageManager` method, on a file at its size-ratchet baseline.

**What it deliberately does not cover:** a process KILL between the two writes. Covering that needs a
durable record written before the first secret, and both candidates were rejected for stated reasons —
reusing the tombstone list would **sync a deletion for an id that never existed** (another machine
could then apply it to a live entry), and a machine-local pending-id list needs an expiry window to
tell an abandoned id from one in flight, which is a second consistency problem to keep honest. The
residual is written down in the module header rather than left to be rediscovered.

### Payment instruments — the ninth kind

A card, a set of bank details, or a phrase somebody must not lose. One entry kind, three FORMS, and
one encrypted record under one keychain key — the shape `entityFields.ts` already established for a
credential's login and URL, which is why a payment did not have to go through all nine secret seams a
tenth time.

| module | what it owns |
|---|---|
| `paymentForm.ts` / `paymentFields.ts` | the three forms, the 22 field keys, and which form owns which |
| `cardBrand.ts` | nine payment systems as a table of BIN ranges and issued lengths |
| `cardBrandIcons.ts` + `media/brands/` | generated marks, deliberately generic rather than the networks' logos. All nine are drawn into the page hidden and one is revealed, so a STORED system never reaches the HTML — which needs `.brandMark[hidden] { display: none }` in `BRAND_MARK_STYLES`, because an author rule carrying `display` beats the browser's own `[hidden]`, and without it the card showed all nine at once. The webview mark is 64px (four times the 16px tree glyph), scaled by CSS over the viewBox so the generated files stay 16; the form lays its row out as `.brandLine`, or the select's `width: 100%` pushes the mark onto the line below |
| `paymentFormSwitch.ts` / `paymentSaveGate.ts` | what a form switch erases, and the two questions asked before a save |
| `decoyDigits.ts` / `decoyPhrase.ts` | decoys that cannot be told from the real half |
| `paymentWeaving.ts` | where the marks become woven values |
| `paymentValidation.ts` | a failing checksum: a hint when plain, a confirmation when about to be woven |
| `mixedFieldGuard.ts` | a woven record cannot be opened in the edit form |
| `wordlists.ts` + ten `wordlistBip39*.ts` + `wordlistMoneroEn.ts` | the lists and the checksum that reads them |
| `moneroChecksum.ts` | Monero's own checksum — a different FAMILY, not a variation on BIP-39's |
| `phraseLayout.ts` / `phraseReassembly.ts` | two columns, the arithmetic that decides which layouts exist, and the way back |
| `cardNumberFormat.ts` | a number as it is READ (groups of four, 4-6-5 for Amex) against as it is STORED (digits) |
| `addressFormat.ts` | a billing address as six cells, the parse that guesses them, and five countries' orders |
| `weaveExample.ts` | what a weaving method does, drawn on two samples: generated characters for a card field or a password, six fixed made-up WORDS for a phrase (`mixed`) |
| `weaveExampleScript.ts` / `formWeaveScripts.ts` | the ONE painter of that picture, and the order the weaving page scripts assemble in — painter first, exactly once |
| `phraseGenerate.ts` | drawing a checksum-valid phrase, with the list and the length chosen |
| `secretEnvelope.ts` | a secret that describes itself: woven, or locked under a PIN, in one write |
| `phraseFormMarkup.ts` / `phraseFormScript.ts` / `phraseSaveGate.ts` | the phrase form, and the record a phrase save writes |
| `paymentViewCard.ts` / `paymentViewMessages.ts` / `paymentViewHost.ts` | the read-only card: its markup, what the host answers, and what is asked first |
| `revealGate.ts` / `phraseBuffer.ts` | the rung that asks again, and the bytes that get zeroed |
| `paymentRedaction.ts` / `secretClaims.ts` | what leaves in a share, and what a node may claim to hold |

#### Two windows of one profile — the lock

`SerialQueue` serializes this extension's dangerous operations within ONE instance and says so in its
own header. VS Code runs an extension host per WINDOW and every window of a profile shares one
`globalState` and one `SecretStorage`, so two windows were serialized by nothing.
`crossWindowWrites.test.ts` reproduces what that cost: window B's import **succeeds and is reported
as successful**, then window A's account removal wipes it — an end state that is perfectly
self-consistent and missing the person's data, which is why no sweep could ever find it.

| module | what it owns |
|---|---|
| `windowLock.ts` | the lock: an atomic `mkdir`, a heartbeat, a stale break, a fenced release |
| `leasedQueue.ts` | `SerialQueue` plus that lock; the wait, the skip, and the sweep's retry |
| `leasedWrites.ts` | the only `vscode`-facing part: the status-bar notice, and the wiring |

**The primitive is a directory, and that is the whole design.** The first draft was a lease record in
`globalState` with a write-then-read-back to settle ties; its review round returned three Blocking
findings from three vendors independently, all the same — `Memento.update` is asynchronous and a
foreign write arrives by broadcast with no ordering against a local read, so both windows read empty,
both write, and each re-reads its own value. `fs.mkdir` without `recursive` either creates or fails,
and `globalStorageUri` is a directory every window of the profile already shares.

Three things around it that are not decoration:

- **A heartbeat, not a renewed deadline.** A holder is valid while its timestamp is fresh, so a window
  that dies stops being a holder without having to notice — which is what a killed window and a wedged
  one have in common. A long import simply keeps beating.
- **A fenced release.** The holder file names the ACQUISITION, and release removes the lock only if it
  still names ours; otherwise a holder that overran its TTL deletes the lock of whoever replaced it,
  and the failure arrives through the exit.
- **The sweep skips and comes back.** Another window holding the lock IS that window doing the sweep's
  work — but the sweep runs once at startup, so a holder killed a moment later would leave its
  half-finished removal for nobody. A skip schedules another attempt after the TTL, three times.

**Without a lock directory it is a `SerialQueue` and nothing else**, which is what every test that
builds a `StorageManager` with two arguments gets. That is the behaviour this extension had until
now, so the fallback is a degradation to the previous guarantee rather than a failure.

**The residual race is in `windowLock.ts`'s own header** rather than in a plan: breaking a stale lock
is `remove` then `mkdir`, two operations, so a third window's fresh claim made in the instant between
them can be removed. Microseconds wide, and it needs a holder to have already exceeded the TTL.

**The same folder carries a vault lock to the other windows' SSH agents (#270).** `lockSignal.ts` keeps one file,
`lock-signal/stamp`, holding a random id that every lock replaces by draft + rename (and, when that fails, writes over
in place or moves aside, to `stamp.gone`); a window's holder of signing windows reads it synchronously before every decision and ends its
windows when what it reads — the bytes and, on POSIX, the file's inode and change time — differs from what it last
saw or wrote. It is a third user of the shared folder beside the window lock and the bridge board, chosen for the same
reason the lock left `globalState`: a synchronous read that starts after the rename returned sees the new bytes, with
no broadcast to wait for. It locks nothing and serializes nothing — the SSH agent table's row *A lock in any VS Code
window of the profile…* has the whole of it.

#### The read side, added in the UI tail

Until [PLAN_payment_ui_tail.md](PLAN_payment_ui_tail.md), `entityViewPage.ts` did not contain the
string `payment` at all: a saved card was readable only by opening it for EDITING, six of the modules
above had no production caller, and the weave boxes were disabled because nothing could unweave. The
card closed that, and it carries three rules worth knowing before changing it.

**The card is drawn from METADATA.** `paymentCardMarkup` is given which form, which keys the record
holds and which of them are woven — never a value, so none can be interpolated. Values arrive by
`postMessage` and are set as DOM *properties*. The claim asserted by the test is precise, because the
loose one is false: no stored value is built into the page's HTML **string** — the thing that gets
concatenated and, when something goes wrong, logged. A value that has arrived is in the live DOM, and
that was never what the rule was about.

**Two representations of one mark, and one question.** A woven digit field is named in
`shuffledFields`; a woven PHRASE is not, because `mixed` is not a field that got woven — it IS the
woven phrase, and `SHUFFLEABLE_KEYS` excludes it under a compiler-checked `satisfies`. `wovenKeys()`
is the single question both are asked, by the edit guard, by the card and by the record builder. Before
it existed, `hasMixedField` knew only the first, so a saved phrase would have been editable and
destroyed on the next save — the exact destruction S3.4 built the guard to prevent, reached by the one
record shape the guard had never seen.

**Two checksum families, one question.** BIP-39 reads a phrase as bits — a word is its INDEX, and the
trailing bits are a SHA-256 of the entropy. Monero does none of that: it CRC-32s the first three
characters of each word and the remainder names which word is repeated as the twenty-fifth. `Wordlist`
therefore carries a `checksum` field and `checksumHolds`/`mnemonicFor` dispatch on it; the Monero half
lives in its own module because the two share nothing but the question. The registry's tests are
scoped the same way — every "every list is 2048 words" assertion was always about the BIP-39 family
and now says so.

**The gate covers the picker, not only the button.** `revealGate` decides that a CVV, a PIN and an
assembled phrase ask a second time; `paymentViewHost` asks it for `reveal` AND for `reassemble`, since
a woven PIN reached through a method picker is the same value. The grant is per field and per card,
dropped when the panel re-renders another entry — this viewer is the shared preview tab. **A Copy
asks nothing and grants nothing** (#153, 2026-09-25): Copy and Show are separate actions, and only
Show asks. Until then a Copy went through the same grant — it opened "Show the CVV?", copied, left the
box masked, and its answer silently opened the next Show. The owner chose the rung in front of the
screen, not the clipboard; `entityViewPanelWiring.test.ts` pins that the panel's copy path puts up no
question, and `paymentViewHost.test.ts` that `copyReading` neither asks nor grants.

#### The four decisions worth knowing before changing any of it

**1. The method is stored NOWHERE.** A woven field is the person's value and a decoy shuffled together
under one of twelve methods, and the method lives only in their memory. Everything else follows from
that: the value has to be right the first time (hence `paymentValidation`'s confirmation), the decoy
has to be indistinguishable (hence `decoyDigits`' Luhn and mod-97 work), and the entry can never be
opened in the edit form again (hence `mixedFieldGuard`) — a second weave doubles the length under two
unknown methods, then four, with no error at any step.

**2. The decoy matches the real value's checksum STATE, not "is valid".** Somebody who deliberately
re-ordered their own phrase has one that does not converge; a converging decoy beside it would point
straight at the correct method. And the constraint applies only where a checksum exists at that length
in the decoy's own list — otherwise the generator hunts something no draw can produce.

**3. A stored payment record is never rendered into the page's HTML.** Every other kind's stored value
is (a db connection string, a config body). For a CVV and a PIN that is one place too many, because
the HTML is a string that gets built, concatenated and — the moment anything goes wrong — logged. It
travels by `postMessage`, on request.

**4. Claims are kept to what can be shown.** `phraseBuffer.ts` does not promise one copy in memory:
that is false and unverifiable, since no test here can count copies in a heap. It promises fewer copies
*we* control and a buffer we zero — and the help says the limit in plain words. The same discipline
produced the export warning (counts, never values) and the "what weaving does not buy" paragraph in
the form itself.

#### What the reviews caught, since it shaped the code

Four safety nets shipped with **no caller** across this feature — `clearForForm`, `withheldFromShare`,
`validatePayment`, and `EntityFormOptions.initialPayment`. The last was the worst: editing a saved card
opened a blank form over it and saving DELETED the record, while the destructive-switch confirmation
could never fire because it read the same absent value. Each is now held by a test that asserts the
CALL, not only the function.

**And then six more, which is the number worth remembering.** An audit on 2026-09-02 scanned the
imports rather than the story table and found `revealGate`, `phraseBuffer`, `phraseReassembly`,
`phraseLayout`, `decoyPhrase` and `wordlists` (with its ten lists, ~245 KB) reachable from nothing but
their own tests. Ten no-caller modules in one feature is not ten oversights; it is what building
pure logic bottom-up produces when "the tests are green" is allowed to answer "does it work". The
lesson the reviews already stated for the first four — *a test that asserts the CALL, not only the
function* — is the one that would have caught all ten, and it is why every story in the tail plan
named a caller before it named a module. **All ten are wired as of the UI tail**, and the count is
kept here rather than deleted, because the shape recurs.

The other class was drift between two sides of one rule: `ibanConverges` normalised its input and
`ibanDecoy` did not, so an IBAN typed with spaces crashed the save and a lowercase one silently
produced a decoy failing the very checksum that makes it indistinguishable. Both directions now share
one normaliser.

##### `pendingCleanup.ts` — the record that must NOT sync, and the resume that reads it

Two operations remove things in a sequence a crash can interrupt: removing an account, and applying a
bundle that drops entities (a restore, or a sync apply). Both need Rule B's durable record, and for
both the first answer tried was a **tombstone**. Two review rounds killed that answer twice, for the
same reason each time — a tombstone *syncs*:

| attempt | what went wrong |
|---|---|
| account removal: tombstones, then wipe the tree | killed in between, the ids are both tombstoned and live — a state the sweep deliberately refuses, so nothing ever finished the removal, while the tombstones told every other machine to delete entries this one still shows |
| restore: mint a tombstone with an EMPTY version vector, to keep it weak | a weak record LOSES the merge to a live remote node, which then syncs back over secrets this machine has already deleted. A record strong enough to win instead publishes a deletion that was only ever meant locally |

What these operations need is a note to **this machine** about work in flight — nobody else's business,
and actively harmful as a published fact. One key, never in a bundle, never in a snapshot, cleared when
the work lands. `removeWithIntent` wraps the removal; `resumePending` finishes whatever a killed window
left, on the same trigger as the orphan sweep.

**The resume is explicit, not inferred.** An earlier version compared stored keys against the account
list to work out what had been interrupted, and both review providers said the same thing about it: an
inference cannot tell an interrupted removal from an account mid-creation, an id being reused, or a key
left by some other lifecycle. It reads the recorded intent instead.

**An account that is re-added FINISHES its interrupted removal first** (`finishBeforeReuse`, called by
`upsertAccount`). Two rounds went into this one. First: a stale marker must never wipe the tree a
person just re-added — account ids are stable per provider account, so "sign out, sign in again, open a
window" is ordinary. Then the review caught what skipping alone would leave: an interrupted wipe has
deleted *some* entities and *some* secrets, and letting that back in as a live account is worse than
either finishing or deleting it. So the re-add finishes the wipe and clears the marker, and what comes
back is a clean profile that can pull its vault — not the wreckage of the deletion that was ordered.
This is also the only point at which both facts are known: that a removal was pending, and that
somebody wants this account back.

**Liveness is re-read per id**, not sampled once: there is an `await` between every delete and a sync
apply can land in one, so an answer from before the previous await is an answer about a tree that may
no longer be the tree.

**Pending secret deletions check liveness before acting** — and before EVERY key, not once per entity:
deleting one entity is a dozen awaited keychain calls, and a sync apply can land in any of them.
Interrupted *before* the tree was replaced, those entities are still live and still hold their values;
deleting them then would be precisely the data loss the invariant exists to prevent.

##### The race was never going to close one side at a time

Three rounds went into narrowing one window: re-check liveness before each key, then clear the pending
list from the writer's side before the first secret is written. Each round the reviewers said the same
thing in a new way, and they were right — **a narrower window is not a closed one.**

The window existed because applying a bundle, removing an account and finishing interrupted work are
all `async` and all touch the same secrets, so every `await` inside one is a place another can start.
The fix is that they do not: all three go through a **`SerialQueue`**, which already existed in this
codebase for exactly this shape of bug in `GitTransport` — a read hard-resetting the working directory
out from under a write. One instance, not two windows, which is the same boundary the sweep already
exists for.

With that holding, the pending-list clear moved back to AFTER the restore, where a crash cannot lose
the intent. That ordering was only ever forced by the race it no longer has to guard.

**And a removal killed before it unlisted is now FORGOTTEN, not carried out later.** The same record
cannot mean two things: a marker whose account is still listed belongs to a removal that destroyed
nothing, and skipping it left the marker to fire on the next upsert of that account — wiping a live
profile nobody asked to remove.

**The account order, unchanged and still the point:** unlist FIRST. The account is then invisible to
the UI and to the sync cycle, which iterates `getAccounts()`, so nothing about it can be published
while its data is being taken apart. Whether other machines lose the account is a separate question the
product already asks out loud — *"Also delete this vault from &lt;location&gt;? Other machines syncing
this account will lose it too"* — and answers with `transport.deleteVault`, not with tombstones.

##### The compensation covers ONE case, and the review is how that was settled

`createEntityWithSecrets`' undo went through three shapes, and the third is the one worth keeping:

1. **delete the secrets and rethrow** — worse than nothing when `writeNode` fails *after* the node is
   persisted, because the live node is then claiming a record that is not there;
2. **retract the node first, then the secrets** — safe locally, and the retraction needs a tombstone
   once you notice a sync cycle can publish in that window;
3. **compensate only when the node never landed** — where it stayed.

Shape 3 exists because the two review providers demanded **opposite** things about shape 2's
tombstone. One: built from the node's own vector it may not dominate a concurrent remote edit, so the
remote live node syncs back over deleted secrets. The other: one that *does* dominate will clobber a
peer where the entity legitimately exists. Both are right, and together they say there is no local
answer — **a machine cannot decide, from its own failure, what other machines are entitled to keep.**

So `nodeLanded()` is the single question the compensation asks — and it is a **read of the tree**
(`!storage.provenAbsent(...)`), never an inference from the error. That distinction is what makes it
safe: sync publishes from this same tree (`getSnapshot` → `exportBundle` → `getNodes`), so a node that
is not in it was never published, whatever the failed write reported.

**And it has THREE answers, not two.** `nodePresence` returns `present | absent | unknown`, because
`openNodesSlot` answers `[]` and records a `metadataFault` when the sealed cache will not open — a
device key reset, a corrupted cache, `init()` not run — and every node then reads as missing. Harmless
for rendering, since the tree repopulates from the next sync; catastrophic for a compensation, which
would conclude nothing landed and delete the secrets of entities that all exist.

Failing closed alone was not enough either, and the review said so: it left the aborted create's
secrets with nothing naming them, which is the uncollectable orphan this story exists to shrink. So
`unknown` **defers** — the id goes into the same local `pendingCleanup` record the removals use, and
the sweep collects it once the tree can say it is really gone.

False: nothing could have published the node, its secrets are unreachable by construction, and deleting
them is unambiguous. True: leave both halves alone. The entry is live and holds its values — a
consistent entry reached by a failing path.

**And the caller is told which happened.** `EntryLandedError` wraps the original error with a sentence
saying the entry exists, because both providers raised the same consequence of the quiet version: shown
"creating failed", the person retries the same form and ends up with two entries and no way to tell
which is real. An entry that exists when the person was told it did not is a surprise worth naming; a
credential deleted from under a node other machines can see is data loss.

**Changing the thrown error was not enough** — the next round said so, and it was right: an uncaught
`EntryLandedError` reaches VS Code's generic command-failure notification, which reads as "it did not
work". The interactive create catches it and shows the sentence itself (`createdOrExplained`); the
import path already wraps its failures in `Import failed: …`, which carries the message through.

##### `secretClaims.ts` — the permanent version of "a node claiming a secret that is not there"

The write order handles the TORN version of that state, the one a crash leaves for a moment. An audit
asking "is there a path that writes a node claiming a secret it never writes" found the version that
is never repaired — a claim copied onto a node whose secret is never written. It does not heal, and it
syncs.

Two paths had it, and it was the same mistake in both (spread `details`, fix up the id), so the fix is
one table rather than two lists that would drift:

| path | what it inherited | consequence |
|---|---|---|
| **Duplicate** (`cloneNode`) | everything | a *Copy One-Time Code* menu with no seed; a download row for no file; env bindings that fill nothing; and `configKeyHash` — two entries answering to one application key make `findConfigKeyHolder`'s `.find()` a race the empty copy can win, and the running application is answered **401** |
| **Share** (`shareableDetails`) | attachment / image metadata | `SharePayload.secrets` has no attachment or image field at all, so that content STRUCTURALLY cannot travel — while its file name, size and "changed by" attribution did |

The same audit found a third: `shareInbox`'s "the one REMOVAL on this path" called
`setPassword(undefined)`, which **keeps**. For as long as that line existed, a sender who deleted a
password and re-shared as an update left the old credential on the recipient's machine.

##### `secretMaps.ts` — the twelve rows, out of the class that used them

`SECRET_KINDS`, `SecretMapKey`, `SecretMaps` and `emptySecretMaps` moved out of `storageManager.ts`
in S1.4. Five other files carry lists that must AGREE with this table (below), and a shared truth
living inside the one class that happens to use it is a shared truth nothing else can be checked
against. `emptySecretMaps` is now **derived** from the rows instead of hand-written — it was an
eleventh list, and the kind that is wrong for a release before anyone notices, because a missing key
reads as "this bundle carried no payments" rather than as a mistake. (Not `secretKinds.ts`, which is
about what the extension can GENERATE.)

##### The row is half the job, and the other half deletes if you forget it

Adding a secret kind to `SECRET_KINDS` is free for everything that walks the table and **actively
destructive** for everything that does not. Five lists are hand-maintained and must agree with it, and
the code review of S1.2 found three of them missing while the tests were green:

| hand-maintained list | what forgetting it does |
|---|---|
| `syncMerge.ts` — `ProfileSnapshot`, `emptySnapshot`, `fingerprint`, the `copySecret` line, the `merged` literal | **DELETES.** The row already puts the kind into the snapshot `getSnapshot` builds, so a merged snapshot returning without it reads as an absence and `dropAbsentKinds` deletes that key for every entity. Save a card, let any ordinary change arrive from another machine, lose the card |
| `syncManager.ts` — the vault read-back (`payload.x ?? {}`) | Drops the FAR side's values on arrival, so the fingerprint never matches and every cycle pushes. Its own comment records `fields` being forgotten here in 0.82 |
| `idQuarantine.ts` — `remapBundle`'s `rekey` list | Strands the record. An unsafe imported id is renamed, the value stays under the old key, the restored entry reads empty and the only copy becomes an unreachable keychain orphan |
| `revisionHistory.ts` — `RevisionSecrets`, `SMALL_FIELDS`, `revisionSnapshot.ts` | A rollback returns the entry without that field. **Closed for `payment`** — all five lists now carry it |
| `externalSecretsApply.ts` — `EXTERNAL_SECRET_KEYS` | Silently DISCARDS the value on an external (broker/CLI) import. It had stopped agreeing twice — `config` since 0.77.0 and `payment` from S1.3 — which is why the loop is now driven from one exported table instead of written out at the call site |

Only one of these is caught by a test today, and it is worth copying rather than admiring:
`syncManager.test.ts` derives its slot list from `emptySnapshot()` **at run time**, so a new slot is
covered by construction — that test is the only reason the vault read-back was noticed, and its own
comment says it was written for exactly this. The other three needed a reviewer.

#### The twelfth kind: a second value the person typed (#52)

The weave has always had two halves. Until now the other one was a DECOY this product generated, and
the person never saw it. #52 asks for the half to be theirs — two passwords, two seed phrases, "seed
1, seed 2, password 1, password 2" — and for a second value to be kept, encrypted, even when the
field is NOT woven. That second half is what `secondValues.ts` stores.

**One record under one key** (`secondValues.ts`, suffix `:second`), keyed `password2`, `number2`,
`cvv2`, `pin2`, `iban2`, `accountNumber2`. Six keys and one secret kind, for the reason the payment
record states about its own: a seventh second value one day is a key in this object rather than
another pass through the files a secret kind touches. The keys are **derived** from the weave points
by a template-literal type (`SecondKey = \`${WeavePoint}2\``) so the two lists cannot drift, and the
way back is a total `Record` rather than `key.slice(0, -1)` — which works until a weave point ends in
a digit and is then wrong silently.

**What is deliberately NOT in it is the point.** A second value that was WOVEN is not here. It lives
inside the woven string and nowhere else, because storing it beside the pair would hand any reader of
the vault the half to subtract, and the twelve methods would stop being twelve — they would stop
being anything. So this record holds the second values of fields kept in the CLEAR, and the save is
what enforces it (`secondRecordFor`, PR B).

**The method is still stored nowhere.** `ownSecond` and `passwordSecondOwn` are marks of the same
kind as `shuffledFields` and `passwordWoven`: they say a field's partner was the person's own value.
They do not say what that value was, and nothing anywhere says how it was woven.

**Five lists again, and the repository caught the same omission for the fifth time.** The table row
and the `ProfileSnapshot` field landed in one commit, as the section above insists; the vault
read-back in `syncManager.ts` did not, and `syncManager.test.ts` — which derives its slot list from
`emptySnapshot()` at run time — turned red for it. That comment now records five forgettings and one
test that has caught three of them. `secondSurvival.test.ts` drives the dangerous direction that has
no test elsewhere: the legacy side's edit WINS, so its snapshot, which has no seconds record at all,
is the one the merge reads first. Watched failing with the guard removed: *"Cannot read properties of
undefined (reading 'e1')"*.

**The pair rule** (`secondPair.ts`) decides whether two TYPED halves can be woven: the same number of
characters counted in CODE POINTS, not identical, and drawing on the same character classes. The
class comparison reuses `classesUsed` from the decoy generator, which is the whole argument for it —
a generated decoy is BUILT to match the original's class set so that neither half can be picked out
by inspection, and a typed pair that does not match on the same terms loses that property. It is not
a checksum demand: a typed second card number that fails Luhn is the person's business.

Two review rounds shaped that rule, and both were right:

- *"A password-shaped class check will refuse every card."* It does not — the comparison is between
  the two typed values, so two card numbers are digits on both sides and nothing is refused. There is
  a test whose only job is to keep that prediction answered.
- *"A stranger character is its own class, so two Cyrillic passwords have two different class
  sets."* This one was a real defect and a bad one: unless the halves were spelled with the very same
  letters — which the identical-halves rule forbids anyway — the check refused **every pair a Russian
  or Ukrainian speaker could type**, in a product whose help ships in five languages including both.
  The generated decoy never hit it, because its alphabet is built from the original's own characters.
  A stranger is now ONE class. What that gives up is a pair written in two DIFFERENT non-Latin
  scripts, which is separable on sight; naming a script needs a table of every script there is, and
  one always an alphabet out of date would refuse real pairs for a case nobody types by accident.

**A second value is stored exactly as typed.** The record used to trim, and the woven path does not —
so the same keystrokes made two different secrets depending on a box ticked elsewhere, and the
altered one simply would not work. Whitespace now decides only whether there is a value at all.

**The directions it travels** are the payment record's, with one change: there is no share row yet
(PR B decides the withholding), and the agent row is stronger than "absent by construction". The
guarantee is DRIVEN rather than scanned — `secondTravel.test.ts` hands `visibleMcpEntries` a vault
that really holds a second value of every kind and asserts against the JSON that would cross the
wire, because an absent getter proves nothing when a slot is registered with the generic secret maps.
A third test runs the identical check against a payload shaped exactly as the leak would shape it, so
the check is known to have teeth without anybody writing the leak.

**The masker works the other way round.** What a tool prints is a password, never the JSON record the
vault keeps them in, so masking the serialised record would match nothing and leave every second
value in the clear in output an agent is about to read. Each value is masked on its own, under a
label naming which it was (`SECOND_PASSWORD`, `SECOND_CVV`, …).

**`stateKeys.ts` exists because of this kind.** `storageManager.ts` sat at exactly its ratchet
baseline, and the ratchet lets an exempted file shrink and never grow — so a new secret kind could
not add a line to it. That is the situation `secretKeys.ts` was extracted in, and the same move again:
`nodesKey`, `tombstonesKey`, `horizonKey` and `siblingOrder` are pure, `vscode`-free and read nothing
off the manager. The file went 1029 → 1001, the four accessors brought it to 1023, and the baseline
is locked at the smaller number so it cannot grow back.

##### What a person actually does with it (PR B)

**One control, and it is the phrase form's.** Under the method picker sits *The other half* —
*A decoy, generated for you* against *My own second value*. That control is `phraseSecondMode`
widened rather than copied: the phrase form has offered exactly this choice since phrases shipped,
and a second shape for one decision three fields away is the drift the reuse rule exists to stop.
A plan round's reviewers asking for "an explicit toggle" were asking for the one this product
already had; the first answer written here — the box as its own switch — was wrong for that reason
and is recorded in the plan's deviations.

**One mode per FORM, a box per field.** Whose the other half is, is decided once for what is being
saved; which value goes opposite which field is per field. A page carries TWO of these controls —
the password's and the payment section's — so the fragment scopes each `.secondMode` to its own
fieldset. Taking the first one would let the password's answer decide whether a card's boxes are
shown, and EMPTY them when it said decoy, with the person watching what they typed disappear.

**Two conditions, two scripts, neither answering for the other.** A box appears when its FIELD is
being woven (`cardFormScript.refreshSecondRows`) and when the person asked to supply the half
(`secondModeScript`). A box under an unticked weave box is a box for nothing, whatever the mode
says. A hidden box is also an EMPTIED box, because a value left in a field nobody can see would
still be read by the save.

###### The state table, which is the whole design

| weaving | mode | the box | what is stored |
|---|---|---|---|
| ON, not yet woven | own | filled | Woven with THEIR value; `ownSecond` / `passwordSecondOwn` marked, and the typed half stored nowhere else |
| ON, not yet woven | own | blank | **Refused.** They chose to supply a half and supplied none; a decoy drawn behind their back would store something they did not choose |
| ON, not yet woven | decoy | — | A generated decoy, exactly as before |
| ON, ALREADY woven | — | — | Nothing. `weavePaymentFields` filters a key already in `shuffledFields`, `wovenSave` keeps `wasWoven`, and neither control is read |
| OFF | — | filled | Stored in the record, exactly as typed |
| OFF, something stored | — | blank | **Kept** — the rule an empty password box already follows, so an unrelated edit cannot silently delete a secret |
| any, something stored | — | *Clear* ticked | Deleted, through the `clearPassword` affordance |

**The pair is judged BEFORE anything is woven**, on both sides: `weaveProblem` for the password and
a gate ahead of the checksums for a payment. A refused pair means nothing was woven, rather than a
value woven under a method whose partner was then rejected. And the confirm dialog takes the same
second half as the save, because its own note says the two must never disagree about which state a
save is in — a refusal the dialog did not mention would be a person clicking Save and getting
something else.

**There is no path from woven back to un-woven through the form.** Unticking the weave box on a
woven entry does nothing on its own, which `weaveNotice` already says in a sentence, so no partner
secret has to be restored or discarded.

###### The viewer, and the rung a second value inherits

A stored second value gets a masked row with Copy. A second CVV and a second PIN ask the same
question the first ones do — `gated` reads `needsReveal` about the FIELD the key belongs to rather
than adding `cvv2` to `GATED_FIELDS`, which answers about the fields of a card, and a variant suffix
cannot slip past the Show because the KEY is what is gated. The Copy of a second value asks nothing,
like every Copy since #153.

A WOVEN field has no second row, and not because anything filters it: the save consumed that half
into the woven string and stored nothing, so the record has no key. Where the person's own woven
second value comes back is the method picker — both rows of the reading are their own real values,
which is what "seed 1, seed 2" asked for. What does not exist, and must not, is a product that can
hand over either row by itself.

###### Out of the vault

A share withholds every second value, for every kind and not only for payments: a share names one
credential for a colleague, and a second value is something the person added for themselves. It is
asserted at the BOUNDARY — a real payload built from a vault holding one of every kind — because an
allowlist unit test passes for a payload a generic serializer picked the slot up into. The decided
case is pinned beside it: a woven field still travels exactly as it does today, because a woven value
is ONE value with its other half inside it and withholding it would mean withholding the field.

The sender is told by NAME what stayed behind, once per kind however many entries a folder share
carries. `shareWithheld.ts` holds that answer because the two withholdings have different reasons and
belong in one sentence — and because `shareInbox.ts` was at its line ceiling.

An export keeps them and says how many, and its sentence changed shape: *"3 values a share would
remove, across 1 entry"* rather than *"3 CVV/PIN values across 1 payment record"*. A second value
belongs to credentials as well as to cards, so the old words would have understated the file — the
one direction a warning must never be wrong in.

###### The help, and the check that it was written

All five languages changed in the same commit, and a test asserts each one mentions the control.
`bodyFor` marks a MISSING translation and never a STALE one, so a language still explaining the old
behaviour is a complete, non-fallback body that the coverage test rewards. This is not the full
answer — a content-version check across languages is — but it catches the failure that actually
happens: four languages changed and the fifth forgotten.

###### What this story cost in extractions, and why each is a seam

`entityFormShape.ts` (the form's two interfaces, out of a file at 799 lines), `shareWithheld.ts`,
`secondCollectorScript` and `secondRowScript` in `cardFormScript.ts`. None is line-shuffling: the
collectors read BOTH forms' boxes because the save writes one record, and the row switch is about
which FIELD is being woven rather than about the mode.

#### The six directions, and why they have no common answer

`paymentRedaction.ts` holds the one rule, in one place, because the plan's §2.5 exists for a defect of
exactly that shape: the promise *"the CVV and the PIN do not leave"* stood in three places and was
covered by ONE test, against the agent filter.

| direction | CVV and PIN | why |
|---|---|---|
| Local backup | **carry** | it is your own encrypted vault; scrubbing them loses them at restore |
| Sync | **carry** | the same, between your own machines |
| Revision history | **carry** | or a rollback returns the card without half its fields |
| External export | **carry** | owner's decision: an export is a full copy, and it already carries private SSH keys |
| **Share to a person** | **STRIP** | the value leaves your vault and lives on in theirs |
| Agent surface | **absent entirely** | `McpVaultSource` has no reader for a payment record, so this surface cannot obtain one however the shaping code is later edited |

**The share/export asymmetry is a decision, not an oversight.** A shared copy lives on in someone
else's vault and travels to their machines without a further choice by anyone. An export is a file a
person made once, deliberately, with a warning.

Every direction has its own test, and **both sides of each** — because the export test is the one that
earns its keep in a year. Somebody reading "the CVV must not leave" out of context will eventually add
a scrub there, and every restored card after that comes back unusable.

Two details worth keeping. The stripped field NAMES leave with their values **for free**: the S1.2 rule
that a mark may not outlive its value means deleting `cvv` deletes it from `shuffledFields` too, so the
recipient's card draws no method picker over a field it does not have — asserted rather than
re-implemented, because two implementations of one rule is how they drift.

And **redaction runs at BOTH ends, through one function.** The first version of this ran on the sending
side only, on the argument that redacting on arrival would be two opinions about one rule. The review's
counter is better and it won: `importShared` is a TRUST BOUNDARY, and everything reaching it was written
by somebody else's process — so *"a share cannot carry a CVV"* has to be true of what ARRIVES and not
merely of what we send. A crafted or replayed payload, or one from a build whose redaction was removed,
could otherwise put a CVV into the recipient's vault while the product claimed it could not. The two
arguments reconcile: `redactArrivedPayment` calls the SAME allowlist the sender calls, so it is one
opinion applied twice — the shape sender identity already uses, stamped from a verified token and never
accepted from the body.

One deliberate asymmetry between the ends. The SENDING side refuses outright when a stored record exists
and cannot be parsed, because a refusal there costs nothing. The ARRIVING side imports the entry and
reports that the payment details could not be read, because a share that reached a person is theirs and
refusing to store the readable half would lose more than it protects — but it says so, which the first
version did not, and two reviewers rejected that silence independently.

The sender is also told, by field name and never by value, what a share withheld: somebody sharing a
hidden phrase would otherwise read "Shared …" and believe the phrase arrived, when it cannot have.

#### `secretKeys.ts` — an extraction the ratchet forced, and the test that made it safe

`storageManager.ts` sat at exactly its checked-in ratchet baseline, and the ratchet lets an exempted
file shrink but never grow — so a new secret kind could not add a line to it. The `SecretStorage` key
builders moved out: pure, `vscode`-free, reading nothing off the manager. 1168 → 1121 lines, baseline
lowered so it cannot grow back.

The record worth keeping is what the review said about it. Eleven builders were moved and rewritten
through one `suffixed()` helper, and **nothing checked that the strings survived**. A separator changed
by one character would pass the build, the typecheck and every payment test, and orphan every secret a
person already had — reported to them as simply missing. `secretKeys.test.ts` now holds the literal key
each builder must produce, hardcoded and deliberately not composed the way the code composes them: a
test that agrees with itself cannot fail. Proven with teeth — `:` changed to `_` reddens three of its
seven tests, including the one guarding the `x:sshPrivateKey` collision the escape exists for.

**Worse: three lists are written BY EXCLUSION, so a new kind defaults to `true` in each.**
`keepsPassword`, `canBurnOnAgentUse` and `formSections.ts`'s `passwordSection` are all
`allBut(...)` / `kind !== 'x'`. Left alone, a payment instrument would have had an invisible,
uneditable password slot **and** a Secret section offering it **and** a burn-after-first-use that
nothing in the product can fire, since the broker serves no payment field. All three now name
`payment`. The `passwordSection` one is the same defect class as the 0.92.0 config/TOTP drift, so
`formSections.test.ts` no longer asserts a fixed list for it — it asserts the rule: *a kind
`keepsPassword` refuses is never shown the Secret section.* That test caught `payment` on the
commit that added it.

#### The label of a weaving method is a property of the CODE (2026-09-03)

`shuffle.ts` said it in writing from the start — *"The methods, in their permanent order. The UI
shows them SHUFFLED; the code never moves"* — and neither half was true. The form listed the twelve
codes unshuffled and labelled them by position, so "Method 5" was always `f5`; the card drew a fresh
order on every open (`methodOrder`) and labelled THAT by position, so its "Method 5" was a different
algorithm each time the card was opened.

The method is stored **nowhere** — it lives in one person's memory — so a label that names a
different algorithm on the surface where the value has to be read back is not a cosmetic
disagreement. It is the value becoming unreadable by the only route there is. `METHOD_LABELS` /
`methodLabel` now bind the name to the code, on both surfaces, and only the ORDER is drawn afresh —
which is what makes "a method remembered by position is one a later release could move" an argument
rather than a slogan. Nothing stored needed re-reading: the form's naming was the correct one all
along, so every value woven before the fix keeps the label it was saved under.

*The PHRASE picker was missed, and agreed by luck (2026-09-12).* It was still built straight from
`SHUFFLE_CODES` and labelled by index — which happens to produce the same pairs `methodLabel` does,
so the two surfaces were identical and nothing was holding them so. It draws its order through
`methodOrder` and names each code through `methodLabel` like the other two, and `phraseForm.test.ts`
asserts both halves against a fixed draw.

#### One painter, one picture, and controls the form that owns them can reach (2026-09-12, #51)

Three forms draw the same "what this method does" picture, and two of them had their own copy of the
painter. Every colour rule for it is scoped under `.weaveEx` — `WEAVE_EXAMPLE_STYLES`, which lives
beside the painter in `weaveExampleScript.ts` and is interpolated by the form's sheet and by
`paymentCardStyles()`, so the viewer draws the same picture from the same one definition. (The rules
were a literal block inside `entityFormStyles.ts` until the viewer became a second consumer; two
copies of the colours is the same defect as two copies of the painter, wearing the other hat.) The
second column's caption is the caller's — `SECOND_COLUMN_LABEL` is only the FORM's default, because
in the viewer that column is one of two rows the build refuses to tell apart and calling it the decoy
would answer the question the row exists not to answer. The card's copy
created that block, the password's appended three bare columns into a container with no class — so
the password example was three grey unboxed lines under the controls. `weaveExampleScript.ts` is the
only painter now (`exampleBlock` / `exampleColumn` / `paintExample`), `formWeaveScripts.ts` assembles
the four fragments in the one order that works — painter first, exactly once, then the three form
scripts — and a test asserts one definition in the composite and a call from each of the three. The
phrase form gained the picture it never had, drawn on six fixed made-up words (`mixed`): a phrase is
WORDS, there is no word-decoy generator here, and `shuffleLayout` is index-based, so a token is a
word as easily as a character.

Found while verifying the same family: **the bank form's weaving controls were unreachable, and the
save wove anyway.** `#mixControls` was emitted inside `cardMarkup`, which `formSections.ts` hides
whenever the form is not `card`, while the bank's two weave boxes live in `bankSection`. Ticking
*Store the IBAN woven with a decoy* showed no picker, no warning and no example — and the save read
`#mixMethod` off the hidden select and wove the IBAN under a method nobody saw. The method is stored
nowhere, so that value was unreadable from the moment it was written. `mixControlsMarkup` is emitted
after both fieldsets, outside either, and `cardMixMarks` keeps the card's three boxes with the card's
fields. Visibility is unchanged and was always right: `refreshMix` shows the controls when any
`.mixMark` is ticked, a class both fieldsets' boxes carry — except that a box in a fieldset the chosen
form HIDES no longer counts (`visibleMark`). Ticking *store the number woven* on a card and switching
the entry to bank details left that box ticked in a hidden fieldset, which put the controls on a bank
form with no bank box ticked, offering a method for a field `clearForForm` is about to drop. The SAVE
was already safe; this is about not asking the question.

*What the code round added.* **A page script is now RUN, not only read.** Every test here matched
strings against a page script's generated SOURCE, and every one of them passed while the password
example was three grey lines — a string cannot see a missing ancestor. `src/test/miniDom.ts` is a DOM
small enough to execute a fragment: the handful of APIs these scripts use, a `querySelector` that
understands exactly the selector shapes they pass, listeners a test can fire, and a window that
delivers one host answer. It answers `null` on a miss like the real one, which is not pedantry — it
first answered `undefined`, and every `!== null` guard in a page script passed silently until that was
found. It is deliberately tiny and must stay so; when a test needs something real, the answer is a real
integration test. **The card listener asks positively**: a field belongs to the payment form iff this
form has a `.mixMark` box for it (`ownMark`), rather than a list of the other forms' fields to skip — a
list somebody must remember to extend, and a fourth weaving form would have been painted into
`#mixExample` as well as its own host. **And the phrase example is asked for only while the phrase form
is on screen**, because every payment entity carries all three fieldsets and hides two: an
unconditional request on mount asked the host a question on every card and bank form ever opened.
Both visibility checks read `style.display`, which is what the page's own `show` helper writes; a test
pins that coupling, so a later move to a CSS class is a red test rather than two checks that answer
"visible" forever after.

#### `brand` is confirmed, not merely derived (2026-09-03)

`paymentFields.ts` has always described `brand` as stored rather than derived — *"a field the person
confirms"* — because a number woven with a decoy has no first digits left to read a system from. Its
only writer derived it from the typed number on every save, and no control existed anywhere to
confirm or correct it, so a card whose prefix this build does not recognise stored no system at all.
The form now offers the choice, defaulted to *Detected automatically*.

The marks themselves had been drawn and wired to nothing: `brandIconFile` and `BRAND_ICON_FILES` had
no consumer outside their own module, though all eighteen files existed under `media/brands/`. The
DRAWING moved out of the generator script into `cardBrandIcons.ts`, so a file on disk and a glyph in
a webview are one mark; the webview inlines it with `currentColor`, which is why no panel had to open
its `localResourceRoots`. All nine marks are rendered hidden and the page reveals the one the value
names — a glyph for a stored system, with that system never interpolated into the page's HTML.

#### The card number is read as it is printed (2026-09-03)

Grouping is presentation, and the record keeps digits. Not a preference: a woven number is permuted
per CHARACTER, so a stored space would be woven in among the digits and the original could never be
rebuilt. `cardNumberFormat.ts` formats on the way to the screen and strips on the way to the record,
the caret is counted in DIGITS so a keystroke in the middle of a saved number does not throw the
cursor to the end, and the number row carries two clipboard buttons — digits for a form that refuses
spaces, groups of four for reading it aloud. A copy VARIANT is a shape and never a key.

#### The billing address is six cells (2026-09-03)

It was one free textarea, which is where an address goes to become unusable — nobody can copy just
the postcode out of one. It follows the doctrine `commandParse.ts` already states for a pasted
command line: *every guess it makes is written into a field the user can see and correct, never
applied invisibly.* `address` STAYS as the derived block, rewritten from the cells on every save
exactly as `brand` is derived and stored, which is what lets the share, the export, the import and
the agent filter go on seeing one field — and `paymentRedaction` names the cells beside it, because
redacting the assembled string while shipping its parts would be the same address in a share that
says it removed it. An older record's block is parsed back into cells on open, visibly and
correctably.

#### The weaving controls show what a method does (2026-09-03)

Somebody was asked to choose one of twelve methods, told in the same paragraph that the choice is
stored nowhere and that forgetting it loses the value — and shown nothing at all about what any of
them does. Per marked field there are now three columns: a generated value, a generated decoy, and
the weave of the two with every token painted by the half it came from. **Both columns are
generated**: drawing somebody's real number beside the decoy it is woven with, under the method that
wove them, would put the answer on screen next to the question. The third column is `shuffleLayout`
itself, the same function the real weave reads, so the picture cannot show one thing while the save
does another.

#### A phrase can be drawn (2026-09-03)

`mnemonicFor` had produced checksum-valid phrases since the decoy work and was reachable from one
caller. The phrase form now has a Generate control; the draw happens in the host from
`crypto.randomInt`, and a length the chosen list cannot checksum is moved to one it can with the
note saying so. Word LENGTH is offered for the password's passphrase and never for a stored phrase:
on a BIP-39 list the lengths are the list's, and filtering them produces something no wallet
accepts. Where it IS offered, the strength is recomputed from the pool actually left.

#### The secret envelope (2026-09-03)

`secretEnvelope.ts` — the value and the facts about how it is protected, written in ONE operation.
The mark cannot live on the tree node, where it would sync for free, because the keychain and
`globalState` are not one transaction and a mark that can exist without its value is unreadable
data. A locked secret is a fresh random data key sealing the value, that key wrapped under the PIN
(`sealBlob` + `wrapWithPin` — the vault's own primitives, no new cryptography), and the plaintext
nowhere. A string this build never wrote IS a plaintext secret, so there is no migration. Reading
answers a typed `locked` result and never prompts: the readers include background sync, the tree
renderer and headless tooling, none of which can show a modal.

Its second consumer — a PIN on an entry or a folder — is still
[PLAN_woven_passwords_and_entity_pin.md](PLAN_woven_passwords_and_entity_pin.md)
Part 2. The first shipped; it is the section below.

#### A PIN on an entry, and on everything in a folder (2026-09-04)

The second consumer of `secretEnvelope`, and the one it was built for. Every secret slot an entry
holds is re-encrypted under a PIN of its own: a fresh random data key seals the value, the PIN seals
that key, the plaintext is nowhere. The owner's model, in their words — *"галочка на папке папку не
шифрует, она просто сетает всем сущностям внутри рекурсивно пин и шифрует"* — makes the folder
command a LOOP over the entry command, so a folder is never a thing that has a PIN and nothing is
inherited at read time.

| Module | What it holds |
|---|---|
| `entitySlots.ts` | the ten slots, as one table everything walks — and the fixed ORDER. Each row names its revision field and, since the typed-secrets plan's E1 (2026-10-01), its `bundleKey` — the sync/backup map it travels in, asserted with attachments and images to be exactly `SECRET_KINDS` and to equal `syncPinRule.SEALABLE_MAPS`; `snapshotForRevision` walks the table instead of ten hand-written reads |
| `storedSecret.ts` | `StoredSecret`, the phantom type of a value as the keychain holds it ([PLAN_typed_stored_secrets.md](PLAN_typed_stored_secrets.md) §2.2), with its `stored()` mint and `carried()` — defined in E1 and returned by nothing yet (the getters flip in E3); what it must and must not compile is held by `test/typedFixtures.test.ts`, and which modules may mint, strip, parse or seal a stored string by `test/storedSecretFunnel.test.ts` (E2) |
| `entityPin.ts` | `protectEntity` / `unprotectEntity` / `siblingsOpened` / `lockedSlotCount`, pure of `vscode` |
| `pinSession.ts` | the grant: a module-level Map in the extension host and nothing else. It lasts until the vault locks or the window closes: `forgetPinsOnLockOrSignOut` (`lockNow.ts`, subscribed once in `extension.ts` before any command is registered, disposed with the extension) calls `forgetAllPins` on `VaultKeys.onDidLock` — every lock road fires it: *Lock Vaults*, the idle timer, a corporate deactivation — and on the storage's account-removal change (`whole`), because *Sign Out / Remove Account* locks nothing; a removal another window made is heard at the latest when a grant is next read, because `grantedPin` first runs the look `forgetPinsOnLockOrSignOut` installs (`lookBeforeGrants`: `StorageManager.catchUpWithOtherWindows([accountId])`, the look the SSH agent takes before a listing; a look that throws forgets every grant and is logged); a removal that throws part-way is told as `removal: 'failed'` (`REMOVAL_FAILED`, `profileChanges.ts`) before its error reaches the caller, and forgets every grant too. Every grant of every account goes. A question open across that event stores nothing and opens nothing when it is answered: `forgetAllPins` moves one epoch (`pinEpoch`), every grant (`pinGate`'s box, `firstPinFor`) takes the epoch before its box opens and passes it to `grantPin` (a required argument), which refuses a stale one; `pinGate` then answers `interrupted` with `interruptedReason` instead of the value, so the clicked operation stops and says the vaults were locked, and a kept version's own box (`historyPin.versionValues`) refuses the same way; `firstPinFor` answers `undefined`, so Edit, a share update and a version restore stop as on a cancelled PIN. A fault reported for the removal listener forgets every grant before it is logged. Until #446 `forgetAllPins` had no caller outside the tests, and an entry opened without its PIN after a lock and an unlock |
| `pinGate.ts` | opening one value for an operation somebody CLICKED; `automaticPinRefusal` for everything else |
| `pinAdmission.ts` | the door — asked ONCE per entry, not per field |
| `pinPrompt.ts` | the thin `vscode` edge: the one input box, with the one wording; `admitted` and `pastTheDoor` — what every door does after `admit` answered `in` (the kept versions healed, a released value said, a conflict asked), shared by the share door (`PLAN_waiting_rotation_visible` W2) |
| `pinCommands.ts` | the three commands, and the folder run |
| `pinFolderPlan.ts` | what a folder run would do, and the sentences it says before doing it |
| `pinOnCreate.ts` | a new entry in a folder whose entries are protected; `firstPinFor`, the first PIN of an entry protected while empty; `SettledPin`, what a new entry's writer is made from (`entryWriter.writerForNew` since E2 — it was `writerForNewEntry` here); `folderPrefersPin` (the preference walk, exported 2026-10-03) and `folderQuestion(storage)`, the port an arrival is asked through |
| `arrivalPin.ts` | where an ARRIVAL lands and the answer once per folder per command: `landingOf`, `arrivalPins` (the memo, `declined()` for a batch tally), `FolderQuestion` — no `vscode` |
| `shareImport.ts` | `landShare` — an opened share landing in the tree (extracted from `shareInbox.ts`, 2026-10-03): the origin question, the folder decision, the recipient's own PIN where the folder asks none, the write; `ShareLanding` |
| `sharePayloadBuild.ts` | the payload builder, lifted out of `shareInbox` when this pushed it over its ceiling |
| `shareTotpQuestion.ts` | *"What travels with this share?"* — the same lift, for the same ceiling |
| `nodeOwnId.ts` | `withOwnId`: the node's record names the node it is in, at the import and at every read |
| `sealValue.ts` | `sealValue` — the one seal every writer into a protected entry uses (woven mark kept, a sealed value untouched) |
| `pinAttempts.ts` | five wrong PINs → a wait; `attemptUnlock` is the choke point, `attemptAcross` the sibling checks' |
| `editPrefill.ts` | Edit over a protected entry: `openEntryForEdit`, `pinForSave`, `NOTHING_OPENED` (its `sealedWriter` moved into `entryWriter.ts` in E2) |
| `sealingAtWrite.ts` | R3 at write time: seal, write plain, or refuse — and since E2 the `Sealing` is a branded PROOF only this module makes: `sealingAtWrite` (Edit, Restore — decided right before the first write), `sealingForNew` (a brand-new entry), `sealingForUpdate` (a share's *Update it*, doors injected), `unattendedSealing` (the rotation: plain only with no sealed slot and no mark, never sealed) |
| `entryWriter.ts` | the ONE road from text to a stored value (E2): `EntryWriter`, `writerFor(storage, a, e, sealing, opened)` — the plain writer, EVERY write of which runs under the storage's cross-window lease with its own re-check for a proof about an entry that existed (`ProtectedMeanwhile`), and whose new-id proof is verified at the first write (no node may carry the id), or the sealing writer (sealed in memory before each raw setter, an unchanged value skipped) — plus `writerForNew` and `writeUnattended` (`UnattendedRefusal`) |
| `rotationStore.ts` | `rotationCurrent` — what the rotation replaces, read after a waiting value went in (the security review's fix 2) — and the rotation's store: unattended first (landed → any older hold of that slot superseded); refused because the entry was protected while the far side changed, or failed for any other reason → HELD beside the entry (`quarantined`, the agent answered at once, the person told by a modal nobody waits for — which names the PIN only for a PIN refusal; after any other failure it names that failure, says the value goes in at the entry's next use or within a minute, and offers *Store it now*, the door, which asks nothing on a plain entry — `PLAN_waiting_rotation_visible` W3); when even the hold fails, E2's chain, awaited (a ONE-USE entry — `burnOnUse.burnedByAgentUse` — is offered the copy ALONE, awaited before the answer, because the burn after it would take a hold or a store with it) — stored under the entry's PIN (an older hold of the slot superseded after it, as after a landed store), or offered to copy with the clipboard-history warning — never dropped |
| `rotationQuarantine.ts` | a rotated value the vault could not store, held until the entry's PIN (`PLAN_rotation_quarantine`): one keychain item per entry (`:rotationQuarantine`, in `ENTITY_KEY_BUILDERS`, in no slot and no bundle kind), a local never-synced index, the hold (`holdRotated` with a salted `Fingerprint` of the replaced value — HMAC-SHA-256 under 16 random bytes drawn per hold; `supersedeHeld`), the release (`releaseHeld` with the `AT_THE_DOOR` or `UNATTENDED` proof, `dropHeld`, `releaseUnprotected`), the deletion with an entry a bundle apply removes (`forgetHeld`) and the tree's and the delete confirmations' reads (`waitingKeys`, `waitingUnder`); since `PLAN_waiting_rotation_visible` also `isWaiting` (the index ALONE — a memento read, no keychain `get` — which a click on an unprotected entry asks before taking the door, W1), `releaseBeforeAutomaticUse` (the release `automaticRead.automaticOpenerFor` makes at every automatic read, W5, telling the person through the words `announceReleasesWith(storage, …)` gave THAT storage — kept on its `QuarantineStore`, never in this module) and `releaseUnprotected` answering WHICH values went in (`ReleasedValue`, entry name and slot, W6); the ONLY module that names the item (`rotationQuarantineBoundary.test.ts`) |
| `rotationWaiting.ts` | the person's words for it: what the door released, the conflict question (*Store the rotated one* / *Keep the current one*), the row's *rotated password waiting* hint (its tooltip names the PIN only for an entry that carries the mark; an unprotected one's says the value goes in at the next use or within a minute — W3), the sentence a permanent delete — Delete, Empty Trash, *Burn Now…* — adds, `releaseAndSay` — the sweeper's and the post-pull release, each value said once in the door's words (W6) — and `sayReleasedValues`, the same words for an agent's release |
| `automaticRead.ts` | `automaticOpenerFor(storage, accountId)` — the ONE automatic opener (`PLAN_waiting_rotation_visible` W5, the code round of 2026-10-03): a rotated value waiting beside an unprotected owner goes in first and a value read before it is re-read, then `secretOpener.automaticOpener` decides; every automatic reader opens through it, and the bare opener is named nowhere else (scanned in `waitingRotationVisible.test.ts`) |
| `secretOpener.ts` / `pinClick.ts` | the automatic opener and the click opener every sink stands behind; since E2 also `fieldReadingOf` (an opener's answer as a `FieldReading`), the owner-less reads `plainText` (hygiene) and `unsealedText` (masker, tree hints), and `pinClick.grantedOpener` (the click opener's silent half, for a value read right after a door); the click opener skips the door for an unmarked entry with an unsealed value UNLESS the local index lists a rotated value waiting beside it (`needsDoor` asks `rotationQuarantine.isWaiting` last — `PLAN_waiting_rotation_visible` W1) |
| `historyPin.ts` / `historyHeal.ts` / `revisionDoor.ts` | kept versions: sealed, healed at the door, opened through the live entry's door |
| `revisionRestore.ts` / `restoreVersion.ts` | *Restore This Version…*: the command, and the writes in the order that keeps R3 — a plain restore through `writerFor` with its plain proof (under the lease, re-checked), a sealed one with every value sealed first |
| `shareUpdateSeal.ts` | a share's *Update it* into a protected entry: the door, then every arriving value sealed; into an entry protected while empty, its first PIN first — since E2 the decision is `sealingAtWrite.sealingForUpdate` and the writer `entryWriter.writerFor`, never the storage itself |
| `syncPinRule.ts` / `syncProtection.ts` | the merge's protection rule (`pinEpoch`), and the losing copy kept as a revision |

**The entry PIN has its own floor (issue #55, 2026-09-12).** `pinPolicy.ts` carries a `PinScope` —
`'vault' | 'entry'` — and `pinFeedback` / `pinInput.pinValidator` take it as a third argument that
DEFAULTS to `vault`, so a box that forgets to say gets the stricter rule. The `entry` scope is
`validateEntryPin`: empty refused, fewer than `MIN_ENTRY_PIN_LENGTH` (4) refused with *"Use at least 4
characters."*, and nothing else — digits alone, one character repeated, the blocklist and the crack-time
estimate are all the vault's and do not apply. Exactly four boxes pass `'entry'`: the two in
`pinPrompt.ts` (opening a protected entry; choosing a new PIN — which the recipient of a protected share
reaches through `shareRecipientPin.ts`, and is an entry PIN by nature: one imported entry, wrapped on
their own machine behind their own open vault), the sibling check in `pinCommands.ts` (*"type the PIN
the others use"*) and the one in `pinOnCreate.ts` (a new entry in a protected folder). Every vault box —
`vaultKeys`, `syncManager`, `backupManager`, `recoveryCommands` — and the transit PIN in
`transitPinPrompt.ts` keep the vault policy, and `transitPinPrompt.test.ts` drives `1234` through that
box and watches it refused with the vault's own sentence; `pinPrompt.test.ts` drives the four entry boxes
through their REAL `validateInput` and watches `1234` accepted.

*The trade-off, recorded so it is a decision.* The entry wrap uses the vault's scrypt primitive and the
wrapped envelope DOES leave the machine — backups and sync carry it — so a four-character entry PIN is
offline-attackable by somebody who holds the file **and** has the vault open. That is weaker than the
vault PIN's position by design: the vault PIN is the first lock and keeps its floor (the 2026-08-24
review's M-1 is why that floor is eight, and the scope must never become a way around it); the entry PIN
is a lock against a shoulder, a screen share, an agent, a colleague at an unlocked desk — and a lock
nobody sets because the box refuses `1234` is weaker than one that is set. The owner chose this. The rule
is stated in the `entity-pin` help in all five languages, and `helpCatalog.test.ts` asserts each language
states the four-character floor in its own words, because a stale translation is invisible to the
completeness checks.

*Four CHARACTERS, and only while one is being chosen.* Both floors were written as `value.length`,
which counts UTF-16 code units: one flag emoji is four of them and cleared the entry floor by itself,
and a woman-technologist is seven, clearing the VAULT floor of eight with one keypress — the floor the
M-1 finding above exists to hold. `pinPolicy.typedLength` counts graphemes through `Intl.Segmenter`,
falling back to code points where it is missing (which still catches every surrogate pair and can only
under-refuse). Both validators now take a `PinMode` — `'choosing' | 'entering'`, defaulting to the
strict `choosing` — and `measuredLength` applies the grapheme count only when a PIN is being INVENTED.
A PIN being TYPED BACK keeps the code-unit floor deliberately: an entry PIN is stored nowhere and has
no recovery, `entryPinGate`'s validator BLOCKS Enter on a refusal, so raising the floor under an
existing PIN would not strengthen anybody's lock — it would shred what the lock guards. Found by the
automated reviewer on PR #78 (CWE-521); the vault half is the same defect and was fixed with it.

**Idempotent and self-describing, NOT atomic.** Three reviewers said the plan's "all-or-nothing per
entry" was a promise nothing could keep, and they were right: `SecretStorage` has no transaction, so
a process killed between two slot writes leaves a mixture, and holding the values in memory first
changes nothing. What makes that survivable is the decision the woven password already rests on —
**the mark is inside each value** — so a half-protected entry is not a state nothing can describe: it
is an entry whose password is locked and whose notes are not, and `readSecret` says exactly that per
slot. `protect` therefore skips what is already locked and **re-running IS the resume**, with no
progress marker to go stale when the entry gains or loses a slot between runs. A slot locked under a
DIFFERENT PIN is left alone and reported; a CORRUPT one is never overwritten, because damaged
ciphertext is the only copy of the evidence; a wrong PIN on the way out fails before the first write;
and the password is wrapped LAST, so an interruption leaves the most-wanted value in the state the
person last chose deliberately.

**Attachments and images are deliberately not slots** — megabyte base64 blobs held in memory twice to
seal, protecting nothing an attacker who has the file does not already have.

**The reader survey, done before the code.** *(2026-09-29: this hand-kept survey had no row for the
viewer's card or the edit form, and that is how the owner lost a card — see "The entry PIN keeps its
promise" below, where the survey is a test, `pinReaderBoundary.test.ts`. `exportSecrets` below now
opens every value: that is the external export, not the backup.)* The plan said every read path must
learn about `locked` and was written before anyone read them. Enumerated, most need no change at all,
because a locked envelope is a STRING and they move strings: the existence flags, the tree badges,
`mcpEntries.storedSecrets`, `revisionSnapshot`, and the vault backup — a backup of a locked entry
stays locked, which is what its owner asked for. What changed is a dozen callers, each in its own
way: the viewer asks at the DOOR (four values are read eagerly to build the page, and a per-field
gate would ask four times while anything that slipped past reached the page as envelope JSON); env,
the terminal, `creds://` and the SSH broker withhold through `FieldReading`; an agent rotation is
refused; the hygiene scan SKIPS, because the ciphertext of a random data key always grades "strong
and unique" and scanning it would tell somebody their weakest habit is fine; the masker skips what no
tool will ever print; and a share unwraps at share time.

**Agents do not see a protected entry.** `hiddenFromAgents` is written once and called before a
listing, a search result, a tree serialisation and a **direct id** — enumeration filters alone leave
the way in that matters, an agent holding an id from an older listing. It answers `undefined`, not
`closed`: "closed" would say the entry exists and name the switch to ask for, and a PIN is not a
switch anybody can throw. `pinProtected` on the entry is a MIRROR of the wrap, not the truth about
it — the truth is inside each value — and exists because these surfaces answer synchronously. It
fails CLOSED: missing when it should be set leaves the entry listed, where every automatic path still
refuses its values with a reason. The mark is written AFTER the values it describes, so an
interruption never hides an entry whose values are still readable. The same holds for an entry that an agent
may view and that BORROWS from a protected one: a refusal of `creds_exec`, `creds_rotate` or a linked `creds_run` does not name the owner of a
borrowed key (or a hidden jump host) that the agent may not view (a protected one whose mark is set, or one with no *View*); it reads the
fixed sentence of rule B, which names the addressed entry only (see *A lookup and a refusal
name only what the agent may view*, below).

**A folder may hold entries under two PINs, and the interface says which one you typed.** Four
reviewers converged on the plan's "accepted when it opens AT LEAST ONE protected sibling": with
siblings under two PINs either is accepted and nothing says which was used. A stored folder PIN and a
dropdown of sibling PINs are both impossible here — nothing stores a PIN, by design. What ships is a
COUNT, said as the PIN is typed: *"this PIN opens 4 of the 7 protected entries in this folder"*. The
run also names what it will SKIP before it runs, because somebody running with a new PIN expects
uniformity and would otherwise lock themselves out of the other entries while believing the opposite.

**What the code round changed.** Nine reviewers over the branch found five real holes, and one of
them was the serious kind: sharing a FOLDER delegated to a walk that built payloads with no gate, so
the folder holding a protected entry sent its raw envelope — a payload the recipient can never open.
The walk goes through the gated path now, and one declined entry stops the whole folder. The others:
`openedText` returned a CORRUPT envelope as text (into the notes box, the connection string and a
share payload) where the envelope's contract says damaged and not-mine are different answers; a
session grant was keyed by entity id alone, which a restore can put into two profiles; `protectEntity`
accepted an empty PIN, locking an entry under nothing; and a folder run said nothing when an entry
failed and showed no progress, so a name alone could not tell "working" from "stuck" during minutes
of scrypt.

**The share, both ends (2026-09-05).** The sender types the entry's PIN and every value is
unwrapped, because a payload wrapped under a PIN nobody at the far end has is a payload nobody can
ever open. So the copy arrives in the clear — and 0.99.0 shipped it arriving with `pinProtected`
still on, claiming a wrap it did not have: hidden from the recipient's agent surfaces, its form
saying *PIN — on*, and the command that form points at reading the values, finding nothing locked,
and contradicting it. `pinProtected` now sits in `SECRET_CLAIM_FIELDS` (which fixes the clone path
too, since a clone copies settings and no secrets), and copies that already arrived are repaired at
the door: a mark over a value in the clear with nothing locked is self-diagnosing, so `admit` clears it
on the first open. **The evidence is the plaintext, not the missing lock** (review of 2026-09-30): a
marked entry that holds NO value at all is an entry protected while empty, and keeps its mark — see
*Protected while empty* below.

What travels in its place is `pinAskOnImport` — an instruction to ask, never a claim about a value —
inside the sealed payload, so the server learns nothing. On accept the recipient chooses a PIN of
their OWN, typed twice; and the prompt names the SENDER, because `acceptMany` walks several shares in
a row and two people may well have sent something called `prod-db`. Declining imports nothing and says
why. **The wrap happens in memory, before a single write**: import-then-protect leaves an unprotected
copy on disk if anything fails between the two steps, which is exactly what "declining imports
nothing" promises against.

Two ways to get nothing, and they are DIFFERENT facts, so `sealedForRecipient` (in `shareImport.ts` since 2026-10-03, asked inside the landing) is the step
that tells them apart: a decline is a decision and the message says how to change it; a wrap that
FAILED is a machine problem whose reason has to reach the person, and it used to escape `acceptOne`
past both of its try blocks, leaving only VS Code's generic command failure. Either way nothing is
written — the wrap builds a whole payload or rejects, and the payload is what the import takes, so
there is no partial state to reach. The seconds it costs are `withProgress`'s to explain: nine slots
is nine scrypt derivations, and an accept command sitting silent for that long reads as a hang.

**The folder that asks (2026-09-05).** Whether an ENTRY is protected stays DERIVED from the entry —
that cannot drift and is self-repairing. `TreeNode.folderAsksForPin` closes the one case derivation
cannot: a folder the command ran on while it was EMPTY. It is a PREFERENCE, and the wording is
load-bearing — "entries created here are asked for a PIN" describes no value, so it cannot disagree
with one. It is validated in `hasValidFolderExtras` like every other stored field, and that is not a
formality: a field the guard does not know about is stripped by every sync and import, so a folder
protected while it was EMPTY would lose the one record of that fact and the next entry created there
on another machine would be stored with no PIN and no question asked. The ancestor walk that reads it
goes through `storage.getNode` one parent at a time — indexed — rather than rebuilding a map of the
whole account on every create. *Stop Asking for a PIN Here* turns it off, because a preference with no way off is a trap;
turning it off changes nothing about the entries, which keep their own PINs. A MOVE is not a create
and does not ask.

**One thing that is NOT built, recorded rather than implied.** The plan asked for a headless share
import to fail fast naming its PIN argument. There is no such surface: `openShare` exists only inside
the extension, and no CLI or MCP path imports a share — so there is nothing to fail fast, and the line
was inherited from the plan's first draft. The two items that stood here on 2026-09-04 — the
recipient's own PIN, and the folder that asks while empty — are the two sections above.

#### The entry PIN keeps its promise (2026-09-29, extension 1.12.0)

The owner protected a payment card and View then showed only its name: nothing was deleted, but the
StorageManager getters return the RAW stored string, three typed getters parsed it and kept only keys
they knew, and a sealed envelope has none — so a locked record read as `{}`, indistinguishable from
"empty". The audit that followed found the same shape at ~18 sites, the worst of them Edit, whose Save
wrote that `{}` back and deleted the card. The design record:
[PLAN_entry_pin_keeps_its_promise.md](PLAN_entry_pin_keeps_its_promise.md) (with the superseded
[PLAN_edit_reseals_a_protected_entry.md](PLAN_edit_reseals_a_protected_entry.md)). The gate primitives
were sound and are reused; what changed is that every reader now goes through one of them, and a test
says which.

**The rules.**

- **R1 — one door per operation a person clicked.** `admitEntry` (asks only when a slot is locked, with
  a *purpose* the box says — *"Enter it to copy its password"*), then `openStored`/`openedText` through
  a **silent** gate: behind a door nothing asks again, and a value the granted PIN does not open (two
  PINs mixed by a sync) is refused in words, never with a second box. No click path receives an envelope.
- **R2 — nothing automatic prompts, and every refusal is SAID.** `automaticPinRefusal` /
  `pinFieldRefusal` (the wrap first, the mark second) / `automaticOpener` answer a withheld reading, an
  audit line or an error sentence — never an envelope, never a silent "absent".
- **R3 — a protected entry is never written in the clear, not even for a moment.** Edit, Restore,
  share-update and the history rewrite seal IN MEMORY (`sealValue`) and then write; `protectEntity` runs
  afterwards only as an idempotent sweep. Tests watch the keychain's write log, because the final state
  of "write plaintext, then sweep" is identical to a sealed save.
- **R4 — a save never erases what it could not read.** Edit refuses to open over a damaged or
  unopenable value, and a value equal to what was opened is kept byte-identical — no re-seal, no sync churn.
- **R5 — the mark follows the values.** Every writer carries `pinProtected`; the door restores a missing
  mark on an entry whose values are sealed and seals stray plaintext it finds there; the mark is written last.
- **R6 — protection is a decision with a counter.** `TreeNode.pinEpoch` counts protect/unprotect decisions.

```mermaid
flowchart LR
  subgraph readers["every src/** reader of a slot (pinReaderBoundary.test.ts)"]
    C[carrier]
    D[door]
    A[automatic]
    P[presence]
  end
  D -->|"admitEntry(purpose)"| G{slot sealed or entry marked?}
  G -->|no| V[value as stored]
  G -->|yes| B[PIN box once, grant in pinSession]
  B --> S["openStored via silent gate"]
  S --> V2[plaintext]
  A --> R{"pinFieldRefusal / automaticOpener"}
  R -->|sealed or marked| W["withheld + the PIN sentence"]
  R -->|plain| V
  P --> E["!== undefined only"]
  C --> X["sealed in, sealed out"]
  B -.->|"five wrong: pinAttempts wait"| B
```

**The reader boundary is a test, not a survey.** The 2026-09-04 survey above was a list a person kept,
and it never had a row for the viewer's card or the edit form. `pinReaderBoundary.test.ts` derives the
getters from `SECRET_SLOTS` (each row's `read` run against a recording storage), adds the slot table's
own `.read(` and `getHistory` (a kept version holds the same ten values), finds every `src/**` file
that reads one, and requires each to be classified in its checked-in `READERS` table — **carrier**,
**door**, **automatic** or **presence**. An unlisted reader fails naming file, line and getter; a
listed file that reads nothing fails too. **Since 2026-09-30 the scan is the TypeScript syntax tree and
the rule is per READ** (`test/readerScan.ts`): a read is any property access, string-literal bracket
access or destructured binding of a getter name, called or not — a `.bind` alias and a getter handed on
as a value are reads — and each read of a door or automatic file must sit in a function that holds its
class's primitive, in a local helper that holds one (one level), in a callback handed straight to a
primitive, or in a function named in `GATED_BY_CALLER` with the gate its value goes through (a function
listed there that no longer needs it fails). A presence read must itself be `(await ….getX(…)) !==
undefined`. The per-file version passed a classified file with one gated function and one ungated one.
The stricter scan found two misreports, both fixed: `envApply`'s DB password parsed a sealed connection
string before the refusal saw it (an entry with a lost mark read *absent*, not withheld), and the tree's
*Open Site* flag asked only the mark (a sealed login/URL with a lost mark read "no URL"). The same file pins `unlockSecret(` to
`secretEnvelope.ts` and `pinAttempts.ts`. Classifying found one more gap on the spot — the broker's
database query (`agentUseActions.dbQueryAction`) launched the client with the envelope — and it now
refuses with the PIN sentence. The three silent typed getters (`getFields`/`getSecond`/`getPayment`)
are deleted, so a read that empties a locked record no longer compiles. `pinSlotMatrix.test.ts` walks
the grid: for every slot, with only that slot sealed, the viewer, the revision viewer, Edit's prefill,
the click door, export and the share payload get the plaintext and never `"lock":`, terminal variables
and `creds://` are withheld in words, an untouched Edit-save is byte-identical, and a changed slot is
stored sealed (the write log says never in the clear) and opens to the new text. Its fixture table is
`Record<keyof RevisionSecrets, …>`, so an eleventh slot without a fixture does not compile.

**Where each surface stands.** The viewer reads the card's SHAPE through its gated reader
(`entityViewerCommands.loadEntry`). Edit is `editPrefill.ts`: `openEntryForEdit` opens only the seven
prefilled slots (in parallel, behind a progress notification — each is a scrypt of about a second)
and records presence for the rest; the sealing writer `entryWriter.writerFor` answers for a sealed
proof is what a protected save writes through (it was `editPrefill.sealedWriter` until E2 of the
typed-secrets plan); `pinForSave` re-reads the grant at Save (`EntityFormOptions.beforeSave`: a decline keeps the
form). **Whether a save seals at all is decided immediately before its first write**
(`sealingAtWrite.ts`, shared with Restore): an entry opened sealed fetches its PIN then, and is refused
if it holds no sealed value any more; an entry opened plain is refused if it now holds a sealed value
or has gained the mark (*"… was protected with a PIN while this form was open. Nothing was saved. Close
the form and open Edit again."*). Until 2026-09-30 the writer was chosen when the form OPENED, so an
entry protected from another window or a sync while the form was open got the typed value in the clear
and lost its mark. An entry opened plain that is now marked and holds nothing is refused the same way.
`attachmentMeta.carryMarks` carries the mark (a pure copy since 2026-09-30); the env bindings get the WRITTEN details. Clicks
go through `pinClick.clickedSecret`/`clickOpener`; a file written from a protected value says it is
outside the PIN; Connect over a key borrowed from another entry asks the OWNER of the value. Automatic
readers: the config route body is a `FieldReading` (withheld answers the same 401 as an invented key
and audits `withheld (PIN)`), the git deploy key and the SSH broker's stored key refuse before
`materializePrivateKey`, `creds://` notes and codes read withheld, the config-validity flag judges
nothing sealed. Export (`admitForExport`, `exportOpener`) asks each protected entry's PIN, aborts whole
on a decline, writes opened values and no `pinProtected`. Share *Update it* (`shareUpdateSeal`) goes
through the live door and seals every arriving value — and into an entry protected while empty it asks
the entry's first PIN first (below, *Two plaintext windows closed*).

**Protected while empty (2026-09-30).** *Protect with a PIN…* on an entry that holds nothing has no
value to seal, so it writes the mark alone and the PIN typed there is stored nowhere. *Remove PIN
Protection…* on it (`pinCommands.nothingSealed`) takes the mark off as one protection decision without a
PIN box — nothing is sealed, so nothing could check one — where it used to answer "is not protected". Until this date
the door read "marked, nothing locked" as the 0.99.0 false mark and cleared it, and the first value
typed into the entry was stored in the clear. Now `pinAdmission.repairFalseMark` clears the mark only
over a value in the clear (`entityPin.lockedSlotCount(...).plain`), and "marked, nothing stored" is
PROTECTED: Edit opens with nothing to unseal (`EditPrefill.held` is false), and Save — when the save
stores a value (`applyFormSecrets.addsSecret`, the additions pass run against a recording writer) —
asks for the entry's first PIN through `EntityFormOptions.beforeSave(values)`: `pinOnCreate.firstPinFor`,
typed twice with `newPin`, or typed once and checked against the protected entries of the folder the
way a new entry in that folder is (`pinCheckedAgainstFolder`, shared with `pinForNewEntry`). The PIN is
granted to the window; a decline keeps the form. `sealingAtWrite` then seals every new value with it
before the first write (`FirstSeal`, required of every writer; `chosenOnce` keeps Save's answer for the
write), re-reading first: a value sealed meanwhile goes under ITS PIN (`pinAtWrite`), a mark gone
meanwhile is refused. A save that stores nothing asks nothing and keeps the mark. *Restore This
Version…* into such an entry asks the same first PIN after its confirmation when the version holds a
value (`restoreVersion.holdsValue`).

**Two plaintext windows closed (2026-10-01, `fix/two-plaintext-windows`).** Found by the T0 re-read of
the typed-secrets plan (`research/PLAN_typed_stored_secrets.md` §2.7) and fixed ahead of its epics, as the
cadence consultation advised — each RED first against the real `StorageManager` with every keychain
write logged, then shown red again with its fix reverted:

- **Add into a folder that asks for a PIN** wrote the additions through the storage itself and sealed
  afterwards with `applyCreatePin`, *"because it wraps what is THERE"* — the write-then-protect order R3
  rejected for Edit, and the one the agent's create in the same folder was built without. A process
  killed between the two left the values plain under a node that claimed nothing. Now
  `pinOnCreate.writerForNewEntry(settled, storage, a, e)` — the storage for `none`,
  `editPrefill.sealedWriter` over `NOTHING_OPENED` for `pin` — is the one writer BOTH creates take:
  Add's `runCreate` writes its secrets through it (`treeMutationCommands.ts`), and `mcpHooks.makeAgentEntry`
  replaced its own inline ternary with the same call. `applyCreatePin` still runs after either — with
  nothing left plain it is the idempotent sweep, the history and the mark. `addEntityPin.test.ts` drives
  the registered `credSshManager.addEntity` handler: the write log sees only sealed values; a create
  killed after its first slot write leaves that slot sealed and the node absent, and the next Add
  converges.
- **A share's *Update it* into an entry protected while empty** asked only the slots
  (`shareUpdateSeal.writerFor` → `firstLockedStored`), never the mark — so an entry marked while it held
  nothing was updated plain under its mark (the plan gate's finding 2 of 2026-09-30). Now `writerFor`
  decides at the write what `sealingAtWrite` decides for Edit and Restore: a sealed slot → the door and
  a writer sealing under the PIN it took (unchanged); no sealed slot and no mark → the storage; the mark
  over nothing in any slot (`lockedSlotCount(...).total === 0`, the test `emptyAtOpen` makes) →
  `pinOnCreate.firstPinFor` — typed twice, or checked against the folder's protected entries, granted to
  the window, the road Edit's `saveGateFor` and Restore take — then `sealingWriter` under that PIN; a
  declined first PIN updates nothing and keeps the share, as a declined door does; a payload carrying no
  secret asks nothing (`FirstSeal.adds`, asked of the share). A mark over values in the clear stays the
  0.99.0 false mark the door clears at the next open, and is updated as the plain entry it is.
  `shareUpdateSeal.test.ts` holds the three cases through the real `ShareInbox`.

**A share or an import into a folder that asks (2026-10-03,
[PLAN_pin_folder_asks_on_accept_and_import.md](PLAN_pin_folder_asks_on_accept_and_import.md)).**
The owner's answer to the typed-secrets plan's §2.7 question: a folder that asks for a PIN asks it too when
something ARRIVES in it. Until then an accepted share and both imports wrote their new ids through
`writerForNew(…, NO_PIN)` — no question, no mark — so a protected folder could hold plain entries while
still reading as protected. Now the four roads that put a new entry into a folder are one road:

- **The decision — `arrivalPin.ts`, free of `vscode`.** `landingOf(storage, a, under, chain)` walks a share's
  folder chain the way the landing always has (reuse a child folder of that name) and answers
  `{ accountId, existing, creates }`, writing nothing. `arrivalPins(question)` is the per-command memo — one
  answer per (account, folder), a decline included, dropped with the command, nothing persisted or granted.
  The root asks nothing; a landing that creates no folder is asked what Add asks there; a landing that
  creates folders lands in empty ones, so only a PREFERENCE on the existing folder or above reaches it, and
  then the answer settled for the existing folder covers its whole new subtree (one question, not Add's
  fresh first PIN per new subfolder — §9.1 of the plan). The question is a port (`FolderQuestion`: `ask` +
  `prefers`), bound by `pinOnCreate.folderQuestion(storage)` to `pinForNewEntry` and `folderPrefersPin`.
- **The write — Add's road, unchanged.** `writerForNew(…, settled)` (sealed in memory before each raw setter,
  rule R3), the node, then `applyCreatePin` (the mark and the first `pinEpoch`, last). Asked before the first
  write of its landing — the folders the arrival creates included — so a decline writes nothing: no value,
  no node, no folder shell. No lease is held across a box: the writers take it per write, after.
- **Shares (`shareImport.landShare`).** One share carries ONE chain, so it is one landing and one decision,
  written whole or not at all; it answers `ShareLanding` (`landed` | `left`). Declined, the share stays in
  *Shared with me* and says why. `acceptMany` keeps ONE memo for the whole conversation, across its
  transit-PIN rounds and accounts, and its tally names the declined folders.
- **The sender's protection and the folder's ask are one question.** `pinAskOnImport` asks the recipient's
  own PIN (`shareRecipientPin.forThisRecipient`, now called inside the landing) only where the folder settled
  no PIN; where it settled one, the instruction is spent on the node and the folder's PIN seals the values.
  *Update it* asks the own PIN after the question, so a dismissed share asks none.
- **Imports (`importCommands`).** `importEntities(storage, location, entities, question)` — the question is
  REQUIRED — answers `{ created, skipped }`; each entry's landing is built directly (the import's folders are
  always new), a decline skips its entries and the folders made only for them, and the command names them.
  A CredsForDevs bundle lands through `landBundle`: every root sits under one existing folder, so the bundle
  asks the folder it lands in at most once — plus, since the security review, one first PIN for each folder it
  recreates that asks (below); `applyExternalSecrets` takes a REQUIRED `pinFor`.

```mermaid
flowchart LR
  A[accepted share / import / bundle] --> L["landingOf / importLanding<br/>existing + creates (nothing written)"]
  L --> M{"arrivalPins memo<br/>(account, folder)"}
  M -->|root, or creates + no preference| N[none]
  M -->|"ask (pinForNewEntry) once"| Q{answer}
  Q -->|PIN| S["writerForNew(settled): sealed in memory<br/>→ node → applyCreatePin"]
  Q -->|declined| D["nothing written<br/>share left pending / import names skipped"]
  N --> P["writerForNew(none) — as before<br/>(a share: the sender's own-PIN offer)"]
```

**The security review's six (2026-10-03).** *Update it* is asked too where it would place an UNPROTECTED
root entry in a folder that asks (an update keeps the entry's folder, but a root entry takes the share's):
the folder's question through the same memo, the values sealed under its PIN and the entry marked —
declined, nothing written, the entry not moved. The revision of what it was is sealed under that PIN in
memory BEFORE it is written (`updateInPlace(…, historyPin)` → `historyPin.sealedRevision`, which shares
`sealedInMemory` with `protectHistory`): R3 for kept versions, so no crash can leave plaintext history under
the protected entry. On an entry already PROTECTED, a `pinAskOnImport` share
asks no own PIN: the door's PIN is the one question. The share's missing folders of an update are only
PLANNED (`plannedChain`) and written after the update's decision, just before its node. A bundle carries
each folder's `folderAsksForPin` (`FolderSeg`), and a landing that creates such a folder is asked its first
PIN once (`FolderQuestion.first`) for everything under it. `ArrivalPins.created` hands a folder the batch
created to later landings inside it, so it is not asked again; `declined()` never rejects — a failed
question is not a decline, and the batch still ends with its tally. Tests: `arrivalPinReview.test.ts`.

**The memo, after the second code round (2026-10-03).** `arrivalPins` is the class `ArrivalMemo`. An answer a
folder INHERITED from the landing that created it covers later landings into it — unless it is no PIN and a
folder the later landing creates asks: that folder is decided on its own (a plain `Project` no longer hands
"no PIN" to `Project/Secrets`). `created` gives each created folder the answer of the landing that ENDS at it,
and only an answer a question gave at or above it — never to a plain ancestor — reading the memo without
asking (it runs while folders are written). Each answer is kept with the folder it was asked in, which
`askedFolder` consults first, so an inherited decline names the folder that was asked. A recreated folder's
first PIN names it (`first(accountId, folderName)` → `pinOnCreate.firstPinIn`). Tests:
`arrivalPinMemo.test.ts` (the memo alone) and `arrivalPinReview.test.ts`.

**The doors and the one writer (typed-secrets plan, E2 — T3 and T4, 2026-10-01).** The second epic of
[PLAN_typed_stored_secrets.md](PLAN_typed_stored_secrets.md): every read of a stored string
outside a handful of modules goes through an opener, and every write through one writer made from a
proof. Getters and setters were still `string` then; E3 flipped them to `StoredSecret` (below).

- **Reads (T3).** `secretOpener.ts` gains `fieldReadingOf(opened, claimedBy?)` — an opener's answer as a
  `FieldReading` (stopped → withheld with its sentence, open value → value, nothing or `''` → absent; with
  the entry passed, a protected entry withholds even a field it does not hold, which terminal variables and
  `creds://` have answered since the entry-PIN plan and `pinSlotMatrix` holds) — and two owner-less reads:
  `plainText` (a value in the clear that is not woven: the health report, an agent's connection string) and
  `unsealedText` (the stored text unless sealed: the output masker, the tree's config and URL hints).
  The four automatic readers that called `pinFieldRefusal` and then used the string themselves —
  `envApply.bindableFieldReading`, `entityFieldReading` (notes, one-time code), `agentUseActions.dbQueryAction`,
  `transportFactory.usableDeployKey` — go through `automaticOpener` + `fieldReadingOf`, so a DAMAGED wrap is
  withheld as damaged on all four (it was handed on as text — the database client was launched with it).
  The health report no longer grades a damaged wrap or a woven pair as a strong, unique password; an agent
  is no longer shown a sealed connection string's envelope.
- **Kept versions are admitted once.** `viewerOptions` splits its seam: `StoredReader` (what is stored —
  `storageSecretReader`, `revisionSecretReader`) and `SecretReader` (what a page reads — built only by
  `gatedSecretReader`). The revision viewer, the live viewer's history-row Copy (`EntityViewOptions.resolveRevision`,
  replacing the raw read of `options.history[i].secrets` in `entityViewCopy`) and *Show Config Changes*
  read a kept version through `revisionDoor.openKeptVersion` once and then the silent gated reader
  (`entityViewerCommands.keptRead`, `pinClick.grantedOpener`) — never `clickOpener`, whose door would be a
  second question. A woven kept password is copied as the live viewer copies it, and a protected entry's
  history row no longer puts a sealed envelope on the clipboard.
- **Writes (T4).** `sealingAtWrite.Sealing` carries an unexported brand on `plain` and `sealed`, and only
  that module makes one — `sealingAtWrite`, `sealingForNew`, `sealingForUpdate`, `unattendedSealing` — while
  `entryWriter.writerFor` is the only way to a writer (`EntryWriter`: the twelve plaintext setters of the
  additions pass plus the three raw record setters a share and an import write). The sealing writer is
  `editPrefill.sealedWriter` and `shareUpdateSeal.sealingWriter` merged; `SecretWriter`, `ShareWriter`,
  `pinOnCreate.writerForNewEntry` and the callerless `applySecrets` are gone. Edit, Add, an agent's create,
  a share's accept and *Update it*, the import, an external bundle's import, Restore's plain path and the
  rotation's store (`writeUnattended`) all take their writer from it; `StorageManager.writes` — the
  `LeasedQueue` — is public so the writer can use it. `SecretSlot.write` takes a `SlotSink` (the ten
  setters of an `EntryWriter`), so a slot table row can be handed a writer.
- **The decision and the writes under one lease** (CodeRabbit on PR #175, CWE-362; the E2 code round). A
  `plain` proof about an entry that existed carries what its decision saw of the mark; EVERY write of the
  plain writer runs under `StorageManager.writes` — the cross-window lock sync, creates, Protect's seals
  and every node write take — after its own re-check, and a sealed slot or a mark the decision did not see
  refuses THAT write with `entryWriter.ProtectedMeanwhile` before it is stored (`recheckedEach`). Nothing
  is cached between writes, so one write failing for a passing reason never fails the next (until the
  code round only the first write was re-checked, the rest ran outside the lease, and a rejected first
  write rejected every later one). A `fresh` proof (a new id) is VERIFIED at EVERY write, under the
  lease, by a readable tree holding no node with that id (`freshVerified`, an in-memory read, no keychain slot) — sufficient because an entry is
  protected only through its node and every new-id caller writes the node after the secrets (Rule A) —
  and nothing is remembered between writes; a node found there, or a tree that cannot be read
  (`metadataFault`), sends that write down the re-checked road. No lease is
  held across a PIN box or a modal. The SEALING writer commits each sealed value under the same lease,
  its sealing done before, outside it (`put`; CodeRabbit on PR #177) — so a sealed write can no longer land
  between Protect's re-read and its write (`entityPin.sealIfStill`) and be overwritten with the seal of
  the value Protect read before.
- **Protect takes the lease** (the E2 security review, finding 3). `entityPin.protectEntity` seals each
  slot OUTSIDE the lease (scrypt, about a second) and writes it inside, after reading the slot again
  (`sealIfStill`): unchanged → the seal; changed by a plain write in that second → that value sealed
  instead, inside the lease (one step, never a retry loop that could be overtaken without end); sealed,
  emptied or damaged meanwhile → nothing. Before, Protect wrote seal(the old value) over a value a plain
  write had just stored, and the plain writer's re-check guarded nothing against it. Protecting an EMPTY
  entry is the mark alone, a leased node write the re-check reads under.
- **A rotation never drops what the far side accepted, and never waits on a person for it** (the E2
  security review, finding 1; code round findings 5 and 14; [PLAN_rotation_quarantine.md](PLAN_rotation_quarantine.md),
  2026-10-01). The far side changes first; the store (`rotationStore.storeRotated`) is unattended. Landed
  → any older hold of that slot is superseded (`supersedeHeld`), and the agent hears what it always
  heard. An entry protected while the statement ran refuses it (`UnattendedRefusal` — the PIN sentence, or
  the re-check's fact without "do it again from the entry"), and the value is then **held beside the
  entry** (`rotationQuarantine.holdRotated`: index first, item second, one step under the lease; the last
  value wins): the agent is answered at once with `stored: "quarantined"` and a sentence that tells it not
  to retry, the journal says `rotated, quarantined`, and the person is told by a modal nobody waits for —
  *Store it now (asks for the PIN)*, which is the entry's own door, or *Later*; no copy button. Only when
  even the hold write fails is the value handed to the PERSON as before: *Store it (asks for the entry's
  PIN)* — `sealingForUpdate` with `shareUpdateSeal.updateDoors`, a sealed proof, the sealing writer —
  and declined, dismissed, refused or failed, *Copy the new password / connection string* through
  `copySecret`, both modals carrying the clipboard-history sentence (a clipboard history keeps its own
  copy; the automatic clear does not reach it). The agent then gets `stored: false`, never the value.
  **A ONE-USE entry is not rotated at all** (the final security review, fix 1): `rotateAction.prepare`
  refuses it FIRST among `notRotatable`'s refusals — beside the woven and the PIN ones, before the secret is
  drawn and before the statement runs — because the broker burns it right after the answer, new value and
  all (an unprotected one-use entry stored the value, answered 200, and burned with it). The agent gets an
  `invalid_request` saying the entry is one-use and to take "one use" off first; the journal records it as
  every prepare refusal, with the word of the line, `400` (`burnOnUse.detailsBurnedByAgentUse`, the burn's own predicate over the details), and the page
  counts that row under no filter: only an outcome that is a code of `REFUSALS` is a refusal there (F6 of `research/PLAN_agent_small_truths_n8_n9_n2.md`).
  An entry made one-use WHILE the statement ran still takes no hold road (the security review, finding 7c):
  the held item would burn unread — so the value is handed to the person BEFORE the answer, awaited — as a
  COPY ONLY (`copiedBeforeTheBurn`, `8d107e84`): *Store it* would seal it into the entry the burn takes, so it
  is not offered, and the modal says the entry burns with this answer, naming the PIN only when a PIN was the
  reason and the store's own failure otherwise (fix 4); the agent hears `stored: false` (through
  `burnOnUse.burnedByAgentUse`). On the awaited handed road ANY throw of the PIN road — the door included —
  becomes the reason the copy offer names (`storedUnderPinOrWhyNot`, fix 3), so the in-memory value is
  always offered. And an older hold of the slot is superseded after the handed
  store lands too, as after a landed one (finding 5) — kept, its *Store the rotated one* at the next door
  would have put the older value back over the one the far side holds.
- **The held value goes in at the next PIN.** `pinAdmission.admit` releases it after `healProtected`
  (locked path) and after `repairFalseMark` (unlocked path), AWAITED before the door answers, best-effort
  (`rotationQuarantine.releaseHeld`, which never throws): read the item; open the live slot through a
  silent gate; equal to the held value → only the drop is left (a release that died between its write and
  its drop); the item's `was` (below) does not match it — or cannot be checked at all — → a CONFLICT, nothing written; otherwise
  `sealingForUpdate` with doors that ask nothing (`AT_THE_DOOR`: the grant the door just took, no first
  PIN) and the write through `writerFor` — a sealed slot sealed in memory and committed under the lease
  (R3), a plain entry re-checked under the lease, marked-over-nothing stopped; then, under the lease, the
  slot is dropped from the item only if its `at` is unchanged. `Admission`'s `in` carries `released` and
  `conflicts` (ids and times). `admitEntry` says *"The new password of "X" from <time> is now stored,
  sealed under its PIN."* and ASKS a conflict before it returns (what the person releases there is merged into
  the release `pinPrompt.admitted` hands a click, so a click after *Store the rotated one* re-reads the slot —
  the final security review, fix 2): *Store the rotated one* (a snapshot
  first, then the release past its check) or *Keep the current one* (confirmed, then dropped); dismissed
  → kept and asked at the next door. So Edit, a share and an export that admitted first read the
  released value. Without a door — *Remove PIN Protection…*, the startup sweep and every tick
  (`EphemeralSweeper.releaseWaiting`), a pulled sync — `releaseUnprotected`/`releaseHeld` with the
  `UNATTENDED` proof store it PLAIN in an entry that is neither marked nor sealed, exactly the store the
  rotation would have made; a protected entry's hold is left alone, even while this window holds its PIN.
- **A value waiting beside an UNPROTECTED entry is used and said** (`research/PLAN_waiting_rotation_visible.md`,
  W1–W6). An unprotected entry holds one when the rotation's store
  failed for a reason other than the PIN (a keychain error — `heldOrHanded` holds on every failure), or when
  its PIN was removed by a sync or another window after the hold. Until this plan a click skipped the door for
  such an entry and used the replaced password until the sweep's tick (≤60 s), an agent did the same, and the
  sweep's release went to the log alone.
  - **A click takes the door when, and only when, something waits** (W1). `pinClick.needsDoor` asks, last,
    `rotationQuarantine.isWaiting` — the local index alone, a memento read — so an unlisted entry's click still
    reads the clicked slot and nothing else. A listed one goes down the protected road: `beforeTheDoor` →
    `pinPrompt.admitted` → `admit`'s unlocked branch, which releases under `AT_THE_DOOR` → `plainOver(false)`
    (the plain writer, re-checked under the lease) → `settleRelease` says *"The new password of "X" from <time>
    is now stored."* (no "sealed" for a plain slot) and asks a conflict after the release returned (no lease
    across the modal) → `rereadAfter`, so the click opens the released value. A PIN box appears only for a SEALED slot: an entry whose mark was lost while a slot stayed sealed is asked for its PIN at that door, which is right by R3 — an entry with no mark and nothing sealed is never asked. A release that fails keeps the item and the index entry; the click uses
    the stored value and the row keeps saying the value waits.
  - **The share door says it and asks, like every door** (W2). `shareInbox.payloadsFor` keeps its own `admit` and
    its own decline wording and, on `in`, calls `pinPrompt.pastTheDoor` — the half of `admitted` after the door
    (`healKeptVersions` + `settleRelease`), extracted so both doors run one copy. A value that went in at the share is
    said (*"…is now stored, sealed under its PIN."* for a protected entry, no "sealed" for a plain one), a conflict is
    asked, and the payload is built after, from storage — so *Store the rotated one* is what travels; dismissed, the
    stored value travels and the hold waits for the next door. A folder share reaches the same line through its walk.
  - **Every automatic read releases first, unattended — by construction** (W5, the owner's decision; the code
    round of 2026-10-03). `automaticRead.automaticOpenerFor(storage, accountId)` is the ONE automatic opener:
    before `secretOpener.automaticOpener` decides (sealed or claiming a PIN → refused, damaged → refused), it asks
    the index (`isWaiting`, no keychain read for an unlisted owner); for a listed owner it takes `beforeTheDoor`'s
    snapshot, releases (`rotationQuarantine.releaseBeforeAutomaticUse` — the sweep's own `releaseIfUnprotected`:
    a marked or sealed owner is skipped before its slots are walked, otherwise `releaseHeld` with the
    `UNATTENDED` proof) and re-reads a value its reader read before the release. Every automatic reader opens
    through it: `creds_query` (`agentUseActions.dbQueryAction`), `envApply.bindableFieldReading` (env apply,
    `creds_export_env`, `creds://` through `entityFieldReading`, the viewer's set-env), notes and TOTP
    references, config bodies (`configCommands`), the deploy key (`transportFactory`), the agent's ssh credential
    (`sshCredential`'s default opener; the person's Connect passes a click opener whose door says it) and the SSH
    agent's startup sweep (`sshAgentManager.load`'s default). The bare `automaticOpener` is named only in
    `secretOpener.ts` and `automaticRead.ts`, and `waitingRotationVisible.test.ts` scans for any other use. A
    conflict is never decided there: nothing is written, the item and its index entry stay, the reader gets what
    is stored and the person's next door asks. The opener re-reads only a value read from the RELEASED slot — the
    reader names it — `SecretOpener`'s third parameter, REQUIRED (`RotationSlot | undefined`, so every reader and
    click states its slot or `undefined`; the compile-fail harness keeps it required) — and a slot that was EMPTY
    before the rotation is re-read too (`undefined` compared as what the slot held) — never one whose text merely
    equals the replaced value (the security review, fix 3: notes equal to the old password came back as the new
    password). **The broker releases first** (fix 1): `CredsAgentServer.handle` runs the `releaseWaiting` hook
    (`rotationQuarantine.releaseBeforeAutomaticUse`) BEFORE `tableOrFail`, so the pre-run mask table holds the value
    the action will use and a printed new password is masked; the opener's release stays the backstop. **A rotation
    fingerprints what it really replaces** (fix 2): `RotateDeps.current` is `rotationStore.rotationCurrent`, which
    releases before it reads, so a failed store's hold carries the `was` of the value the statement ran against.
    What went in is SAID (the owner's follow-up): through
    `storage.heldRotations.announce`, the words THAT storage was given — `announceReleasesWith(storage, …)`,
    which `extension.ts` calls once at activation with `rotationWaiting.sayReleasedValues` (the code round: per
    storage, never a module-level hook). An info message, never a modal, never awaited, so the agent's call is
    not held; injected because the quarantine module and every automatic reader stay free of `vscode`.
  - **The sweep and a pulled sync say what they stored** (W6 and the owner's follow-up): `releaseUnprotected`
    returns `ReleasedValue[]` and `rotationWaiting.releaseAndSay` — what `extension.ts` wires into
    `EphemeralSweeper.releaseWaiting` AND calls in the sync's post-pull callback — says each once in the door's
    words; a pass that stored nothing says nothing.
  - **The words match the entry** (W3): the hold's modal names the PIN only for `UnattendedRefusal`; after any
    other failure it names that failure (`whyNotStored`), says *"It is stored the next time you use "X", or
    within a minute"*, and its button is *Store it now* (the door, which asks nothing on a plain entry). The
    row's tooltip says *"open the entry and enter its PIN"* only for an entry with the mark.
- **The rotation's own answer never carries the new value** (Q1 of that plan). It masks its answer with
  the values it holds — the drawn secret and the stored form — whatever the store did, and on the failed
  statement's path too (`rotateAction.maskedAnswer`). The broker's post-run table could not: a value
  stored sealed, held, or stored nowhere is in no table `maskEntries` can build, and a statement composed
  to echo its input handed the agent the secret. `maskEntries` is not taught the held item: no later call
  can print it — a protected entry refuses every automatic path, and a released plain value is in the
  ordinary table.
- **The held value is not a slot, so R3 holds and it never travels.** It is one keychain item per entry
  (`${a}_${keyPart(e)}:rotationQuarantine`), in `ENTITY_KEY_BUILDERS` — deleted with the entry, its
  account, by the orphan sweep — and in neither `SECRET_SLOTS` nor `SECRET_KINDS`: Protect, Remove PIN,
  the door's walk, the revision snapshot, Restore, sync, backup, export and a share never read or touch
  it; a bundle apply never reads it and touches it only to DELETE it with an entry the apply removes
  (`forgetHeld` — an older backup restored, no tombstone; the security review, finding 7a — else the
  plaintext item outlived its entry for good), and a protected ENTRY is still never written in the clear.
  **Its protection is the OS keychain's alone** — what an unprotected entry's password has — from the
  refused store until the next PIN (the owner's accepted trade-off). The item's `was` — the fingerprint of
  what the rotation replaced; the release overwrites nothing else — is a `Fingerprint`: **scrypt** of the
  replaced text (`{ kdf: 'scrypt', N: 2^14, r: 8, p: 1, salt, key }`, 16 random bytes of salt per hold, a
  32-byte key, async `crypto.scrypt` on the thread pool, ~32 ms; compared with `timingSafeEqual`), the cost
  stored so it can be raised and bounded when read back (record v3; CodeQL js/insufficient-password-hash on
  PR #179 — the replaced text is a password, and the salted HMAC before it was a fast offline guessing
  check). No fast hash of a slot's text is computed anywhere in the feature. A v1 (plain SHA-256) or v2
  (HMAC) record, written only by development builds and never released, is read as HELD with an UNKNOWN
  fingerprint: never dropped, never written automatically — the door asks the person (a conflict), and the
  unattended road leaves it alone. A local, never-synced `globalState` index (ids only) feeds the tree's
  *rotated password waiting* hint and the sweep; a permanent delete's confirmation — Delete, Empty Trash,
  *Burn Now…* (finding 7b) — names the copy it would lose.
- **Restore goes through the re-checked road** (the E2 security review, finding 2). A plain restore hands
  `restoreVersion` its plain proof (`RestoreUnder`) and writes through `writerFor` — it used to drop the
  proof and write `slot.write(storage, …)` around the lease — and the node is rebuilt from the node as it
  is inside the lease, so a mark set meanwhile stays. A sealed restore is unchanged.
- **A batch accept survives one refused share** (the E2 security review, finding 5): `importOpened`
  catches each share's save failure — the share kept, logged through `noteFailed`, counted pending and
  named in the tally (`shareDiagnostics.notSavedNote`) — and imports the rest. **And `creds_list`**
  (finding 4) reads an agent's connection string through `plainText`: a damaged wrap is no longer listed
  as one.
- **The funnel, the syntax half** (`test/storedSecretFunnel.test.ts` over `test/funnelScan.ts`): outside an
  allowlist with reasons, no module uses `stored`, `carried`, `readSecret`, `isLockedSecret`,
  `isCorruptSecret`, `isWovenSecret`, `plainSecret`, `lockSecret` or `sealValue` (by import, so a local
  `stored(` is not one) or writes `as StoredSecret`; no reader of kept versions uses `clickOpener`; and —
  T4's interim rule, its plaintext-writer half retired by E3 where the type took over (below) — outside `entryWriter.ts` and `entitySlots.ts` the storage
  is never a writer (`applyAdditions(storage`, a `store` bound to it, a slot setter called on it with a
  value; a deletion with `undefined` is not a write), and no slot table row is handed the storage itself
  (`slot.write(storage`) outside an allowlist keyed `file#function`: Protect's `sealIfStill`, Remove PIN's
  `unprotectEntity`, Restore's `writeSealed`. `test/fixtures/typed/sealing_is_a_proof.ts`: a
  hand-built `plain` without the brand does not compile.

**The type takes over (typed-secrets plan, E3 — T5, 2026-10-01).** The third epic of
[PLAN_typed_stored_secrets.md](PLAN_typed_stored_secrets.md) flips the ten slots, one commit
each in the plan's order (payment, second values, login/URL, notes, config, VPN, one-time code,
connection string, private key, password), then takes the transitional `| string` off the seams in an
eleventh commit. Nothing a person sees moves: the phantom is erased by `tsc`, so no stored byte, no
revision and no sync payload changed.

- **The type.** `storedSecret.StoredSecret` is a `string` at run time and an object type to the compiler,
  assignable neither to nor from `string`. Every slot getter returns `Thenable<StoredSecret | undefined>`
  (minted by `storedRead`, identity — no extra microtask); every raw setter takes a `StoredSecret`
  (`carried` at the keychain write); the typed setters (`setFields`, `setPayment`, `setSecond`) serialise
  and mint. `RevisionSecrets`, `SecretSlot.read`, `viewerOptions.StoredReader`, `ExportOpen`,
  `RotateDeps.current`, `McpEntryContext.dbConnection` and the five hand-written structural interfaces
  (`entityFlags`, `exportSecrets`, `maskEntries`, `mcpEntries`, `shareWithheld`) hold the stored form. So a
  stored value handed to an API typed `string` — a file write, a parser, a page's `string` field — does not
  compile. The compiler does NOT see a template literal, `+`, `String(value)`, `JSON.stringify(value)`, a
  truthiness test or a cast: those are §3's limits, and the funnel test's syntax half and the AST reader
  guard are what refuse them.
- **Text comes out through a door, a read, or a carrier — and goes in through one writer.** Out:
  `openStored` / `openedText` / `gatedSecretReader` and the click openers (door), `automaticOpener` +
  `fieldReadingOf`, `plainText`, `unsealedText` (automatic and owner-less), and `carried()` only at the raw
  carriers — the export's byte-identical branch, an unprotected entry's share, Restore's plain road (a kept
  version's bytes to the plain writer), the keychain write — and inside the doors' own parse and return
  points (`readSecret`, `openedText`'s unprotected branch, `unsealedText`). In: `entryWriter.writerFor`, the
  one road — the plain writer mints `stored(v)`, the sealing writer mints what it sealed. The storage
  satisfies no `EntryWriter` (its raw setters take `StoredSecret`), so `applyAdditions(storage, …)` does not
  compile — since the first flipped slot, not the eleventh commit: the `| string` window only ever covered
  the read seams. A stored form straight into the keychain — Protect's seal, Remove PIN's opened values,
  Restore's sealed road — goes through the slot table's new **`store`** column beside `write` (plaintext,
  through a writer).
- **Minted at the boundaries, never cast.** No `as` to or from `StoredSecret` outside `storedSecret.ts`.
  Mints: the getters; the kept-version parse (`revisionHistory.pushRevision`); the bundle maps where the
  sync rule reads their sealed state (`syncPinRule`, `syncProtection`); the producers' call sites
  (`plainSecret` / `lockSecret` / `sealText` return text the caller mints; `sealValue` takes a stored form
  and returns one — split from one overload in E3's code round); `historyPin.openRevision`, whose opened fields are
  `stored(plainSecret(value, woven))`, so a kept version reads as `value` with its woven flag exactly as an
  unprotected entry's field does (second plan round, finding 0); and two metadata values read as the plain
  stored form they are — the legacy note (`entityFieldReading.notesReading`) and the public key
  (`envApply.openedField`). `sshExecAuth` re-checks opened TEXT with `secretEnvelope.isSealedText` (the same
  parse; only `locked` is sealed). `rotateAction.draw` reads the stored connection string through
  `unsealedText` — the compiler named it; §10's count had missed that reader.

```mermaid
flowchart LR
  K[(keychain)] -->|"storedRead (getters)"| S[StoredSecret]
  S -->|"door: openStored / openedText / gatedSecretReader / click openers"| T[text]
  S -->|"automatic: automaticOpener + fieldReadingOf, plainText, unsealedText"| T
  S -->|"carried: export, unprotected share, Restore's plain carry"| W[wire / raw bytes]
  T -->|"entryWriter.writerFor (a Sealing proof)"| M["stored(v) / stored(sealed)"]
  M -->|"raw setter"| K
  S -->|"SecretSlot.store (allowlisted)"| K
  X["string"] -.->|"does not compile"| K
```

- **The funnel test, and what stays a rule.** `test/storedSecretFunnel.test.ts` (over `funnelScan.ts`)
  keeps its allowlist of the modules that may use `stored` / `storedRead` / `carried` / the parser / the
  producers, each with its reason (the plan's §3 table plus `entityFieldReading.ts` and `envApply.ts` for
  their metadata mint), with a negative fixture and a positive control that now includes the export's
  `carried(`. T4's interim rule is retired where the type took over — `applyAdditions(storage` and
  `store: storage` — and the rest is now **permanent**: no slot setter called on the storage itself, and no
  `slot.write(storage` / `slot.store(storage` outside its `file#function` allowlist (Protect's `sealIfStill`,
  `unprotectEntity`, Restore's `writeSealed`). The type cannot say whether a `StoredSecret` is plain or
  sealed, so a plain stored form copied into a protected entry would type-check, and the typed setters
  still take a record; that is the rule's job.
- **The compile-fail harness** (`test/typedFixtures.test.ts`, every fixture under
  `test/fixtures/typed/` declaring `// expect TS<code> at line <n>` or `// expect compiles`): a stored secret
  is not a string, a string is not a stored secret, `carried` gives text (the control), a hand-made `Sealing`
  is no proof, one fixture per slot — each getter's result is not a string — and **the storage itself is not
  a writer** (`applyAdditions(storage, …)` is TS2345).
- **The reader classes table stays** (above): the type proves the door was used somewhere on the value's
  path; `pinReaderBoundary`'s per-read AST rule proves it was used in the SAME function. Its lists are
  unchanged; every `GATED_BY_CALLER` reason now ends "(typed since T5)" — each claim *"the caller opens it"*
  has a compile-time twin.
- **Limits.** Casts defeat any brand; a template literal, `+`, `String(s)`, `JSON.stringify(s)` and a
  truthiness test still accept a `StoredSecret` (the funnel's type-aware half is the plan's §3 item 2).
  `syncProtection.SNAPSHOT_MAP` is still a third hand copy of the slot → bundle-map pairing.

**History is sealed, opens through the door, and can be restored.** Kept versions live per machine in
the keychain (cap 3). Protect runs `historyPin.protectHistory` before the mark; on every OTHER machine
the door heals it — `historyHeal.healKeptVersions` seals this machine's plaintext versions in the
background with a status-bar message, after a successful admission — and asks again, after the
sealing and before the write (`protectHistory`'s `stillWanted`), whether the entry still holds a sealed
value, so a sync or a Remove PIN inside those seconds is not undone. `StorageManager.replaceHistory`
rewrites the list as it is at write time and writes nothing when history is absent or does not parse.
The revision viewer goes through `revisionDoor.openKeptVersion`: the LIVE entry's door, then
`openRevision` — the grant silently, then the version's own PIN once, never granted (a version sealed
under a PIN the live entry no longer has). **Restore This Version…** (`credSshManager.restoreRevision`,
registered from `registerPinCommands`; `revisionRestore.ts` the command, `restoreVersion.ts` the
writes) reads the entry's protection and PIN AFTER its confirmation (`sealingAtWrite`, in its own
words — *"… while this confirmation was open. Nothing was restored. Run Restore This Version… again."*;
they were taken before it until 2026-09-30), opens and seals everything in memory first, records
today's state as the newest version, writes the values (password last), keeps today's `pinProtected`, `pinEpoch`, agent access, code-access
key, expiry, burn policy, agent key and every attachment/image claim, removes what the version lacked
through `SecretSlot.remove`, refuses over a damaged live value, and is idempotent.

**Remove PIN** (`entityPin.unprotectEntity`): the PIN is checked on the first sealed value (a kept one
when the live entry holds none), live values AND kept versions are opened in memory, a damaged live
value throws `DamagedSlots` before any write (unless *Remove the PIN from the rest*, `keepDamaged`),
values are written with `plainSecret(value, woven)` so a woven password stays woven, then the history
is rewritten, the mark cleared and the epoch bumped. Protect on an entry that already holds a PIN offers
*Remove PIN Protection…*; Remove PIN is offered while any live or kept value is sealed. **Protect
verifies before it records anything** (2026-09-30): it checks for an existing PIN before its two boxes,
and another window can protect the entry under a different PIN while they are open — `protectEntity`
leaves those values as they are, so after it `pinCommands.protectOne` asks `entityPin.opensEverySealed`
whether every sealed value opens with the PIN just typed, silently (`retryGranted`: a miss is not a
guess). If one does not, no history is sealed, no mark written and no epoch counted, and the run report
(`pinFolderPlan.runReport`'s third list, `RacedEntry`) says the entry was already protected in another
window under a different PIN — nothing was changed on it — or, when both windows sealed in the same
seconds, which of its values went under this PIN.

**The sync rule** (`syncPinRule.ts`, used by `mergeProfiles`). Dominance decides first; concurrent
vectors whose SEALED state (read from the envelopes, never the mark) differs are decided by the higher
`pinEpoch`, equal epochs to the sealed side; an override keeps the merged vector so an older build
accepts it by dominance. The per-slot fallback takes a value only in the winner's sealed state (both
directions), and **two sealed sides that raced take nothing from each other** — one node wins
wholesale, so a value sealed under the loser's PIN never lands in the winner's entry — **except where
the winner has no map for that kind at all**: a snapshot from a build that predates the kind (`seconds`
is the one that can meet a sealed entry) could not have deleted a value it cannot store, so the loser's
SEALED value fills the slot (`syncMerge.copySecret`; an EMPTY map stays wholesale). Losing the only copy
is worse than one entry holding two PINs, over which Edit refuses naming the slot it cannot open. The
vault reader (`syncManager.ts`) keeps the three optional maps absent rather than coalescing them to `{}`,
or the merge could not tell the two apart. Protect, Remove PIN, create-with-PIN and a sealed share
import write the mark and `pinEpoch + 1` in one node write
(`protectionDecision`, a function patch evaluated inside the write lease); the door's mark repair
never bumps it. `syncProtection.keepProtectionLosers` records this machine's losing copy as a revision
BEFORE `applySnapshot` and says so once, **whenever the merge discards a sealed value this machine held**
for an entry both machines changed concurrently — a Protect that won, a Remove PIN that won, or the other
machine's own sealed edit (two edits under the PIN, the sealed state unchanged — until 2026-09-30 only
the first two were recorded, against owner decision 6). The door's history seal then covers it.

**Attempts** (`pinAttempts.ts`, in memory, keyed like `pinSession`). Five wrong in a row → 30 s,
doubling to 15 minutes; the right PIN resets; nothing is wiped. `attemptUnlock` is the one choke point
(the gate's box, `entityPin`, `historyPin`); `retryGranted` retries a PIN already granted without
counting a miss (a silent gate behind a door is not guessing); `attemptAcross` is the folder and
new-entry sibling checks — a typed PIN that opens NONE of N protected siblings is one wrong attempt on
each, one that opens SOME charges nobody, and `pinPrompt.refusedWhileCooling` refuses before the box
while any sibling is cooling. It slows guessing at an unattended window; it does not stop an offline
attacker, for whom scrypt is the cost.

**Known limits, recorded.** Re-running an interrupted restore adds one more kept version (the
pre-restore record); the first door seals stray plaintext synchronously (about a second per value);
and Remove PIN for an entry whose only sealed values are kept versions is reached through the Protect
modal: the row's menu token is derived from the mark (`treeRowText.ts:184`), and the provider that
would have to read kept versions to change that, `treeDataProvider.ts`, is at 795 of its 800 lines. The compile-time
secret type that turns the reader rules into a type error landed with
[PLAN_typed_stored_secrets.md](PLAN_typed_stored_secrets.md) E3 (above).

#### A woven password (2026-09-04)

A credential's password can be stored the way a card's PIN already could: interleaved with a decoy
of its own shape, under one of the twelve methods, and **the method is stored nowhere**. What is on
screen when you open the entry is two rows of characters with nothing marking either — you pick the
method you chose and read the row you recognise.

**The mark is a FIELD of the entry** (`EntityMetadata.passwordWoven`), and that is the one place
this feature parts company with the envelope above. The PIN wrap keeps its mark INSIDE the value
because it must: a wrap whose mark is lost is ciphertext nobody can identify. A woven value whose
mark is lost is whole and merely mislabelled, and the person sets it again. That asymmetry is the
whole reason Part 1 could ship on its own — `getPassword` still returns a plain string, so the
export, the share and the hygiene scan needed no change, and `storageManager.ts` was not touched.

| Module | What it holds |
|---|---|
| `wovenSecret.ts` | `weaveSecret` / `unweaveSecret` / `weaveRefusal` — a password and its decoy, and the two readings a method gives back |
| `wovenPasswordSave.ts` | the four states a save meets; `passwordPairRefusal` — an own second half that cannot pair REFUSES the save (the first gate in `entityFormPanel.agreed`, with `secondSave.ownHalfRefusal`'s sentences, the ones a payment field refuses with); and `unwovenWarning` — what to ASK when the form will not do what it appears to promise (too short, no method, unticked-but-woven — never the pair) |
| `wovenPasswordHost.ts` | the viewer's half: what a Show or a Copy on the two rows is answered with |
| `wovenRow.ts` | the two-column row itself, serving the card and the password from one implementation; its button reads **Unweave** (#135, owner 2026-09-24) — only a woven row says so, every other field keeps **Show** |
| `rowFlip.ts` | `RowOrderStore` / `displayed` / `rowIn` — which of a reading's two halves is shown first, drawn once per entry and held only in the host |
| `wovenPicture.ts` | `wovenPictureTokens` — the stored value token by token, each tagged with the ROW it is shown in, never with which is real |
| `viewWeaveScripts.ts` | the viewer's page script in its one legal order — painter, then the picture fragment, then the card script (the mirror of `formWeaveScripts.ts`) |
| `wovenFormScript.ts` | the form's page script — when the controls appear, and the live example |
| `fieldReading.ts` | `value \| withheld(reason) \| absent` — see *withheld is not absent* below |
| `entityFieldReading.ts` | every field a `creds://` reference can name, as one of those three |

**A decoy is the same LENGTH and character CLASSES as the password** (`decoyDigits.passwordDecoy`).
A character from a class the real password does not use would be provably decoy, and the halves
would separate by inspection.

**The automatic paths refuse, and say why.** An environment variable, a terminal, the SSH broker and
an agent rotation are all handed a sentence rather than a guess: nothing here — this build included
— knows which half is the person's. The alternative, prompting for the method and the column at each
use, was considered and rejected by the owner: it puts the choice of which half is real in front of
somebody at the moment they are least able to check it.

**Withheld is not absent.** Every automatic path used to answer `string | undefined`, so "there is
nothing here" and "there is something here and you may not have it" arrived identically, and each
caller invented its own sentence. A `creds://` reference to a woven password reported *"X has no
password stored — … resolves to nothing"*, false in both halves. `FieldReading` puts the difference
in the TYPE: the only route to the value is a reading that carries the refusal with it, so a new
consumer cannot fail to see it. `bindableFieldReading` decides the policy once;
`bindableFieldValue` is its narrowing, kept for `applyEnvBindings`, which writes what it can.

**What cannot be undone is UNWEAVING, and the form says exactly that.** The stored value cannot be
unwoven — that needs the method. Replacing it always works, and the weaving box arrives ticked for
an entry that already has it, so a replacement stays protected unless somebody unticks it
deliberately. A weave the form REFUSES — a one-character password, or a method code the build has no
name for — is put to the person BEFORE the save settles, in the shape `confirmInvalidSave` set: the
panel stays open and Cancel leaves the cursor where it was.

**A rotation is refused rather than silently unmarked.** An agent rotating a woven password would
store a new unwoven value while the entry went on saying `Woven — on`, leaving the viewer with a
two-column row over a plain password. Unmarking is a decision about somebody's protection and
nothing automatic is entitled to make it; the form is where a replacement chooses.

**A share carries the mark**, or the recipient opens an entry whose password is unreadable with
nothing on screen explaining why.

#### The first row is not always yours (2026-09-16)

The row said *"nothing here can tell you which one is yours, and that is deliberate"* and the build
did not keep it. `weaveSecret` weaves the real value as the FIRST column, `unweaveSecret` returns it
as `first`, both hosts put `first` into row **a**, and `rowOf` mapped `b` to the decoy outright — so
under the correct method row one was always the person's value, and twelve methods were twelve
readings to try rather than twenty-four.

**Which half is shown first is now drawn**, once per `(entityId, key)`, from the house CSPRNG
(`cryptoRandom`). One extra bit and no more: the METHOD is still the only real secret and is still
stored nowhere, and the note on the row now says that rather than implying more.

| Where it lives | Why there |
|---|---|
| `RowOrderStore`, constructed by **`entityViewPanel`** | one store per panel, handed to BOTH hosts — a credential's woven password never passes through `PaymentViewHost`, and a Show and the Copy that follows it must read one order |
| cleared when the **entry changes**, and on dispose | another entry is another draw. Clearing on every *render* was wrong: re-rendering the same entry while a keychain read is in flight would post rows under the old order into a page whose Copy resolves the new one — the clipboard and the display disagreeing about the same secret, with nothing on screen saying so |
| the order is sampled **before every await** | the modal in `grant` and the keychain read are both awaits, and a render behind either clears the store. Sampled first, the copy follows what was on screen. The entity id is sampled there already, for the same class of reason |

**The order is in no message, id, class or caption** — a `flip: true` in the reading answer would be
the answer written down, and deriving it page-side from a nonce fails the same way, because the
derivation is in the source. A test compares the whole message under both orders with only the two
rows removed; comparing keys and shapes alone passes for a host that leaks the order through a
caption or a count.

**What that buys, exactly, and what it does not.** *(Found by the automated reviewer on the pull
request, and it is worth stating rather than discovering.)* The PICTURE's colours are the order
expressed: `woven[i].side` equals `shuffleLayout(half, code)[i].side` for every token under `as-read`
and is its exact inverse under `swapped`, and the message carries `code` while `shuffleLayout` is a
pure function of the shipped source. So anyone who can read the message — the developer inspector,
on this machine, while a reading is on screen — recovers the order, and since `weaveSecret` always
weaves the person's value as the arithmetic FIRST column, recovers which row is theirs.

So the extra bit holds against the reader this feature names: a shoulder, a screen share, a
screenshot, a backup file. It does not hold against devtools. That is not a regression — before this
work row one was always the person's value for EVERY reader — but it is the honest bound, and the
note on the row says it in those words rather than promising more. The only thing that would close
it is randomising which column holds the real value at WEAVE time, which changes what is stored and
helps nothing already saved; it is tracked as
[PLAN_weave_time_column_choice.md](../todo/PLAN_weave_time_column_choice.md), which records the one
fact that makes it buildable — nothing automatic unweaves, so no consumer depends on the real half
being first — and the two owner decisions it cannot be built without.

`rowOf`, `copyTextFor` and the password's copy all take a **`DisplayedPair`** — `ReadingPair` with a
type-only brand — so an arithmetic pair cannot reach them by accident. The compiler refused four call
sites the moment the type changed, which is the mistake this work exists to prevent, caught
mechanically. `rowIn` is the single mapping of `a`/`b` to a row, shared by both hosts.

#### Where the time goes (2026-09-03)

`startupTiming.ts` answers a report of a slow start and about five seconds before a command opens.
It is a MEASUREMENT rather than a fix, and deliberately: the cross-window lock (four operations take
it, no launch among them), the tool probes, the mask table, `StorageManager.init` and the bundle
were each read and eliminated first, and none accounts for seconds. `PhaseTimer` records the
activation phases; `timed` wraps every command through the ONE `register` helper, so ninety call
sites are instrumented by a single wrap and anything over 750 ms names itself in the per-run
diagnostic file.

### Terminal commands

A CLI invocation is stored as a verb plus **rows**, never as one string: `args: CommandArg[]`,
each with its own value, its own note, and an enabled flag. `commandLine.ts` is `vscode`-free and
holds the whole of the logic — `normalizeArgs`, `buildCommandLine`, `describeCommand`, and since S2
of `PLAN_terminal_folder_run.md` `resolveCommand` and `shownCommandLine`, over the pure `commandName.ts`.

The row shape is the feature. What is forgotten about `aws sso login --sso-session OD-org` a week
later is never the verb; it is which value belongs to which environment and why, so every argument
carries its explanation next to it. A disabled row keeps a flag you are not using now (`--debug`)
without it reaching the command line — deleting it means retyping it from memory later.

`Run in Terminal` sends the line **with** a newline: it executes. The first implementation stopped
at the prompt and left Enter to the user; the operator overruled that, and it is theirs to
overrule. The old justification — "these are commands the user wrote and saved, not commands arriving
from elsewhere" — has been untrue since `commandTrust.ts`: sync and Accept Share both deliver commands, which
is why the line passes the trust modal once per exact body before anything is typed. `Copy Command` covers
"let me edit it before it runs".

**A terminal that may be busy (`terminalGuard.ts`, `terminalActivity.ts`, `terminalActivityTracker.ts`).**
`sendText` types keystrokes into whatever runs in the terminal — a `tmux attach` left open would receive the
next entry's line as input to the program inside it. So the line is typed into an existing terminal of the
entry's name only when the extension itself saw its last command finish: OUR OWN send, then shell integration's matched
start and end, with an exit code (a non-zero one included — a failed `aws sso login` has still finished). A start and an end
on a terminal the extension has not typed into this activation say nothing, because after a reload they could be a replay, or
a shell inside a tmux client that still runs. No live terminal:
one is opened and typed into. Anything else — the command is running, or nothing is known — and the terminal is
shown and the person asked, `Type It Anyway`; the question shows the line verbatim, and a cancel types nothing.
An end with no exit code (the sub-shell signature, e.g. tmux with an inner shell) leaves THAT terminal asking for
its life. A terminal without shell integration never delivers an event, so it asks on EVERY click; if events do not reach this
extension over Remote-SSH, every click asks too. After a window reload the first click asks, and silence returns once a person's
`Type It Anyway` has been followed by a seen start and numeric end. A terminal the extension typed into repeats a finished
command silently, as before the guard. Our own
send arms the terminal (`noteSent` runs before `sendText`, so a late end cannot restore `finished`) — except over a RUNNING
command: `Type It Anyway` into it poisons the terminal for life, so what ran there is not forgotten and an inner
start and end can never read as the terminal finishing. A question open for a terminal also stops a second send
to it, even one that reads `finished` meanwhile. A reused terminal is shown, as before. An agent-served VPN start (`startGate`) refuses instead of asking, with no await before the send.
The verdict is about the terminal OBJECT, never its name, and an override types into the object that was asked
about — if it closed meanwhile, nothing is typed. The VPN launcher takes the same guard. Between finding the
terminal and sending, on the paths that type without asking, nothing is awaited.

| state \ event | `start(e)` | `end(c, number)` | `end(c, undefined)` | `end(e ≠ c)` or an end with no start | our own send | reads |
|---|---|---|---|---|---|---|
| `unknown` (nothing recorded) | stays | stays | stays | stays | `armed` | `unknown` |
| `armed` (we typed; no start yet) | `running(e)` | stays | stays | stays | `armed` | `unknown` |
| `running(c)` | **`poisoned`** (a start before `c` ended: a sub-shell) | `finished` | `poisoned` | stays | **`poisoned`** (typed over a running command) | `running` |
| `finished` | `running(e)` | stays | stays | stays | `armed` | `finished` |
| `poisoned` | stays | stays | stays | stays | stays | `unknown` |

Only `finished` types without asking; `armed` and `poisoned` read as `unknown`. The tracker is subscribed once, from
`registerRunCommands`; its records live in a `WeakMap` keyed by the terminal object, so there is no close
listener and nothing to cap. `running + start → poisoned` and `running + sent → poisoned` are there for the
parent plan's hand check 4: tmux with an inner integrated shell must never read as finished while tmux runs.

**What this does not close.** After `Type It Anyway` on a terminal in `unknown`, the state is `armed`, so a start and a
numeric end reaching the extension from a shell inside tmux would read `finished` while tmux still runs. Measured on tmux 3.6,
its OSC 633 does not pass outward (0 of 10 sequences, also with `allow-passthrough on`; the plan records it), so such a pair does
not arrive. Not measured: through Remote-SSH, or on an older tmux. And a person pressing Enter on `tmux attach` and clicking
before the start event arrives is typed over: no code can close that.
The reducer also believes the first start after our send, so it can be a command that is not ours (a person's Enter arriving
just before the click, or a line typed ahead), which reads `finished` for the moment between that command's end and our line's
start; a second click in that gap would type. Measured nowhere; one prompt cycle plus event latency.

**`{name}`: one road, refused rather than quoted (`commandName.ts`, `commandLine.ts`).** `{name}` in a terminal
entry's command or in an enabled argument row is the entry's own name, so `tmux attach -t {name}` follows a rename.
It is the sibling of `{config}`, and not `${name}`: that is live shell syntax and the form's own template literals
interpolate it. The token is `/(?<![$#%{])\{name\}(?!\})/gu`, never `split().join()`, because `{name}` is a substring of
`${name}`, `{{name}}`, `#{name}` and `%{name}`; a replacement FUNCTION fills it, so `$&` in a name means nothing, and a
name is never scanned again. The allow-list is `^(?:\p{L}\p{M}*|\p{Nd}|_)(?:\p{L}\p{M}*|\p{Nd}|[._-])*$` (flag `u`), no
`\p{Default_Ignorable_Code_Point}`, and `name === name.normalize('NFC')`: a name arrives unvalidated by share and sync, so
`x; curl ...|sh` must not become shell syntax, and a typographic quote, a hangul filler or a right-to-left override must
not look like a plain letter. Every other name is REFUSED and never quoted: `quoteFor` (`hostShell.ts`) has no literal form
for `cmd.exe` and depends on the reader shell, which a display does not have; refusing gives one string on every road, as
`isValidAlias` (`cliAliases.ts`) does. A name with a space is refused too, which is a stated limit. A name is judged only
where it would be substituted: an entry whose line has no token runs under any name as before, and a DISABLED row neither
refuses nor is filled (but is still scanned for `creds://` references, as stored).

The name is `details.name`, the only one every road holds (`executableLine` and `entityText` have no node). A revision's
page and its Copy All both overlay that version's own name (`revisionViewOptions`, once), because a share or a sync can
leave `details.name` and the revision's name apart. Run, Copy and Show on a history row read `revision.details.name` (`nodeAt`, `entityViewerCommands.ts`), while the revision page and its Copy All overlay `revision.name`; the two differ only after a share or a sync has split the names, and what runs is still one allow-listed string or nothing runs.
The arrow titles its terminal from `details.name` too (`typeIntoEntryTerminal`, S5), as the folder run and the launcher do, so the roads find each other's terminals after a split. On a history row that is `revision.details.name`: a version finds or opens the terminal of its own name, while `revision.name` still names it in the trust modal and the warnings.

`resolveCommand(entry)` answers `empty`, `ready` (`line` plus `parts`, the pieces with `{name}` filled) or `refused`
(`template` plus `reason`). `line` exists only after narrowing, so skipping a refusal does not compile (a typed fixture
holds that). What is displayed, approved, fingerprinted and typed is that one string, on these roads:

| Road | With an accepted name | With a refused name |
|---|---|---|
| Green arrow (`runCommands.ts` `arrowLine`) | modal, trust and terminal all hold the resolved line | warns `"x" will not run: ...`, no modal, nothing typed |
| Run with Secrets (`commandJob`, `runPlan.ts` `buildCommandLineWithRefs(parts, ...)`) | the references are found AFTER filling, so `creds://me/{name}/password` is one | warns, nothing runs, no secret is read |
| Dependency step (`executableLine`) | the resolved line | answers the TEMPLATE, never `undefined`, and `stepRefusal` refuses the whole chain |
| VPN launcher (`launcherLine`) | the fingerprint is the line with `{name}` filled and `{config}` still literal | `The launcher "x" will not start: ...`, no trust modal |
| Agent run (`terminalRunAction`) | trust is checked on the resolved line | `not_supported` before the trust check |
| Viewer Full command, Show Command, Copy All, consent (`mcpCreate.ts`, with the requested name) | the resolved line | the template plus a `will not run: <reason>` row |
| Copy Command, the viewer's Copy | the resolved line | the template; Copy Command (`entityCommands.ts`) also warns, while the viewer's Copy (`entityViewCopy.ts`) copies it without a warning and the viewer shows its Will not run row |
| Form preview (`commandPreviewScript.ts`) | fills the live Name field | the template and the reason |
| Raw stored rows (viewer rows, `mcpEntries`, `treeSearch`) | as stored | as stored |

`executableLine` returns the template for a refused name because `undefined` already means three other things to its three
readers: "an annotation" (`visitNode`), "no command" (`launcherLine`) and "not pickable" (`hasCommand`). A template never
reaches a terminal, since each reader that could type one judges it first. A rename asks again, for a person and for an
agent, because trust covers the resolved line (`commandTrust.ts` is unchanged); an old entry holding a literal `{name}`
changes meaning on upgrade and is asked about once. `{config}` in a launcher stays literal in its fingerprint, so a start is
not re-asked every session. The form's preview runs the same three patterns, handed over through `jsonForScript` and never
retyped. A scan test allows `buildCommandLine(` only in `commandLine.ts`.

**The literal form.** To keep a literal `{name}` write `{na''me}`: in bash 5.3.9 `echo {na''me}` prints `{name}` and the token
does not match it, but only outside double quotes: `printf '%s' "{na''me}"` prints `{na''me}` (measured in the same bash); `{ name }` prints three words and does not keep it. `cmd.exe` (measured through WSL interop) prints
`{na''me}` for that form and `{name}` for `{na^me}`. PowerShell was not measured.

**The folder run (`folderRun.ts`, `commands/folderRunCommand.ts`, S3 of `PLAN_terminal_folder_run.md`).** `credSshManager.runFolder`
brings the Terminal entries a person ticks back, each into a NEW terminal. Since #463 it opens the picker described in the next
paragraph, which lists the folder's entries and its subfolders' entries; what follows here is how a row is judged and run. The manifest hides it from the palette (`when: "false"`), and the arrow is told below. `folderRun.ts` is pure (no `vscode`, CLAUDE.md rule 3): it judges
`storage.getChildren(account, folder)` in display order, one row per direct entry, first match wins in this order: not a
Terminal entry; no command; `{name}` refused (`NAME_REFUSAL`); a name holding a control character (`escapeControl` would change it:
VS Code draws a title without `\n`, `\r` and `\t`, read in its 1.93.0 source, and what `Terminal.name` keeps through a reload is not
measured, so the open test is not trusted for it); `{config}` (only a VPN's *Started by* fills it); the shell's
refusal (the entry's OS, or a pinned shell this window cannot reach, `entryOpenRefusal`); a duplicate name (counted only among
rows that passed everything before it, since only those would share a terminal); then `open` when a live terminal of the name
exists in ANY shell (`liveTerminalsOfEntry`, because the pinned road's same-shell find would call another shell's terminal
free), else `run`. Names and lines come from `details.name` and `resolveCommand`, never `executableLine` or `.commandArgs`.
*History, not running code:* until #463 the rows were asked in one native modal of at most 32 lines and 4,000 characters, and from #430
(`PLAN_folder_run_pages.md`) a bigger folder was asked in parts by `folderRunPages.ts`. #463 removed both (its D15), with
`folderQuestion`, `disclosures()`, `beforeAsking` and `askParts`; the rest of this paragraph down to "**The modal is always shown**"
records how that question worked, for the reader of the older plans. `folderPages` had
tries the whole question (`folderQuestion`) first; when it fits it is the one question, byte for byte. Otherwise the items (the `run`
rows, the `open` rows, the not-run rows, the subfolder names, in that order) are packed greedily and consecutively, each part within
both caps as rendered, measured with the marker of the most parts a run takes (`MAX_PARTS` = 99, `(part 99 of 99)`) so that whether a row
fits does not depend on the number of parts. A run that would need more than `MAX_PARTS` is refused before the first question by
`partsRefusal` (the entries it has, the most a run takes, "move some into a subfolder"), and `folderPages` throws on such a plan; the
packing stops at one part past the bound, so judging a huge folder stays bounded. A part is titled `Run the entries of "F"? (part 2 of 4)` and says that nothing is typed until every part is accepted;
each carries `READ_EACH_LINE` and the `(new)` note for its own lines; a section's numbering continues across parts (33 starts the second
part of a run of 40). What a question says besides its lines is ONE list, `disclosures()` in `folderRun.ts`, each item with its placement
(`everyPage` or `lastPage`); the single question and every part are written from it, so a sentence added there reaches both. The last part
alone carries `NOT_AWAITED`, the closing paragraph and, for a part, the sentence that the open entries were listed on the parts above;
when the folder's name was cut in the title at 60 characters, the last part also gives the name once, itself cut at 500 characters with
an explicit `… (N more characters)`. When that tail does not fit with the items left, it is a part of its own with no line on it.
`fitRows` judges a row at the number it would have in its section (`10.` is a character longer than `1.`), so a row that passes it fits
wherever packing puts it and packing never throws; each probe renders only as many items as can share a part (`probeLimit`), over one
list and a start index (no copy of what is left per part), so the work is linear in the number of parts rather than quadratic in the
rows left. Approving writes the trust list once: `trustAll` hands every line to `trustCommands` (`commandTrust.ts`, next to `trustCommand`, which is a batch of one over the same
key), which reads the list once, adds the fingerprints not already in a set of the stored ones and writes once (nothing new, no
write), where a write per line would rewrite the whole list a hundred times for a hundred sessions. The refusal for too many parts
counts everything the questions show (lines, rows not run, subfolder names) and advises accordingly.
The earlier parts offer `Next`, the last the single question's buttons: the run is chosen once, on the last part. `fitRows` runs before
the question: a row that alone on a part still exceeds 4,000 characters becomes a not-run row, never cut, never typed. The reason is
`its line is N characters, too long to show in one question` when the line alone (with no name) does not fit, and
`its name and line together are N characters, … shorten the name or the line` when it would (a long name with `ls`); if every line row goes, `beforeAsking` reports the names and reasons with no modal
(`beforeAsking` now stops only an empty folder or a folder with no line). A not-run name, reason or subfolder name that fits no part
alone is cut with an explicit `… (N more characters)`; a line never is, and `folderPages` throws on a plan with such a line that did
not go through `fitRows`. `folderRunCommand.ts` builds the snapshot and every part's text in one tick, shows the parts in turn, ends
the click on a dismissal or an answer that is not a button of the part, and reaches `runChosen` only from the last part: the trust,
chain, re-check and send are unchanged. Rows with no line do not count, and a folder with nothing to type says so
with no modal. **The modal is always shown** (decision C) was the rule of that question; the picker keeps it as "the page is always
shown", however trusted every line is. Pressing **Run** trusts every typed line in one batch (`trustCommands`, one read and one write of the list: a write per line
would rewrite the whole list per line, and parallel single writes would lose all but one), BEFORE the chain; `confirmTrusted` is not called, which would be a second modal. What is
typed is the line the picker showed: at Run each ticked row is derived again and typed only when it matches what was shown (next
paragraph), so an entry edited while the picker is open is not typed. Every name, line, reason and folder name that is SHOWN, in the
picker and in the report, goes through
`escapeControl` (`transitSecretReport.ts`: a vault that sync and Accept Share fill can hold a newline in a name,
and the picker shows every row of the run, so a name must not draw a row of its own); what is typed is never escaped. It covers
C0, DEL, C1, the line and paragraph separators and the bidi controls U+202A-E, U+2066-9, U+200E, U+200F and U+061C. It leaves `·` alone, which is legal and
readable in a name with no `{name}`: the field separator is `logSafe`'s own addition, because only a log line has fields to forge.
The chain's modal (`describeRunPlan`) takes the same escaper on every road, for the owner, each step and each line.

**The folder run picker (`folderRunList.ts`, `folderRunMemory.ts`, `folderRunPickerPage.ts`, `folderRunPicker.ts`, #463,
`PLAN_folder_run_picker.md`).** The arrow opens a webview page instead of a question.

- **The list** (`folderRunList.ts`, pure). `folderRunScope` walks the folder in the order of the fully expanded tree (in each folder
  its subfolders first, then its own entries, `siblingOrder`), and judges every entry with the rules above. It leaves out:
  - a subfolder named exactly `skip` (`SKIP_FOLDER_NAME`, case-sensitive) with everything in it;
  - a Trash folder;
  - a folder already visited (a parent cycle).

  `listedRows` keeps, while the tree's search box holds a search, only the rows the tree itself draws for it: the provider's
  `shownChildrenOf` is passed in as `shownTree` on `RunCommandsHost`, so the picker and the tree cannot disagree. A list over
  `MAX_PICKER_ROWS` (2,000) or `MAX_PICKER_CHARACTERS` (1,000,000) opens no page, and `overBound` says which. The characters are
  counted as the page shows them (`pickerVisible`, so a zero width counts as its six-character `​`). The bounds limit the
  page, not the work before it: `folderRunScope` walks the whole folder, and judges every row, before `listedRows` counts. The
  whole scope is the chain's exclusion, not only the listed rows.

  Nothing in a `skip` folder runs, not even as a dependency (the owner's rule, the security review's M2). For each row that runs
  its dependencies first, `skippedDependenciesStopped` follows the chain as `planDependencyRun` does: a step with a line, and
  further only through a step that runs its own. When a step lies below a folder named `skip` or in the Trash, the row cannot run:
  `it depends on "<name>", which is in a skip folder` (or `in the Trash`). The folders above a step are read through the new
  `ScopeSource.nodeOf`. Because the check is part of the scope, Run's fresh scope refuses such a row too. Each row's check keeps
  one set of the dependencies it has looked at, so a shared one is looked at once, not once per path (a diamond of 25 levels of
  two was 67 million visits); the current path still ends a cycle. It stops where the chain does: a step deeper than
  `MAX_CHAIN_DEPTH` makes the row unable to run (`its chain of dependencies is deeper than 16 steps`), since the chain would
  refuse it at Run. The picked folder itself is listed even when it is named `skip`; its entries' dependencies inside it count
  as in a skip folder.
- **The memory** (`folderRunMemory.ts`, pure). One `globalState` key, `credSshManager.folderRunPicks`, on this computer only:
  - It is never synced and never in the vault.
  - It holds a pair per (account, folder, search), with the search kept as a SHA-256 of its split terms, and the ids listed with
    1 or 0 for ticked.
  - It is bounded at 200 pairs and 5,000 rows, pruned of signed-out accounts and gone folders first.
  - `openState` restores a remembered tick only for a line approved on this machine (D10) and marks an id not listed last time as
    new; `rowView` applies D10 once more. A row whose line is not approved comes back unticked and opens when ticked (D11).
  - A remembered tick is read as an own property only (`tickIn`), since an id such as `constructor` arrives by sync.
  - The memory is written at Run only (`afterRun`), never when the page is shown and never at Cancel, so a new row stays green
    until a Run (the owner's rule; the CodeRabbit review of #469). `afterRun` sets the pair to exactly the listed ids: a ticked
    row 1; a row shown ticked and now unticked 0; any other row (it cannot run, or its line is not approved here, so it was
    shown unticked) keeps its remembered tick for the approval. A failed write is logged, warned once per picker, and never
    stops a run.
- **The page** (`folderRunPickerPage.ts`, pure). It is one HTML string:
  - a CSP of `default-src 'none'; base-uri 'none'; form-action 'none'`, with the one `<style>` and the one script by nonce
    only. There is no inline style: the zoom is the body's rule inside the nonced style;
  - every shown text, and the panel's title, through `escapeHtml(pickerVisible(…))`. `pickerVisible` is `escapeControl` plus
    every format character, every space separator but U+0020, the blank fillers, the combining grapheme joiner and the variation
    selectors, each written as `\uXXXX`, so a folder named `skip` plus a zero width is seen to differ from `skip`;
  - the script calls `keepOpen` for every tick at its start, so a ticked row whose line is not approved is open from the first
    frame;
  - rows as collapsed `<details>` with the line in a `<pre>`, a checkbox only on a row that can run, and the open, `new` and
    `not approved` marks.

  The script sends only `{type:'run', rows:[indices], closing}`, `cancel` or `zoom`. `readPickerMessage` drops anything else: a
  foreign key, an index out of range or repeated, or one naming a row that cannot run.
- **The panel** (`folderRunPicker.ts`). One picker per window: a second click disposes the first. It uses `FORM_WEBVIEW_OPTIONS`,
  and its own registry is hooked to `closeFormsOnLock`, never `formPanels`, so a lock closes it. A sign-out locks nothing, so the
  storage's whole-profile change (`onDidChangeProfile`, as `forgetPinsOnLockOrSignOut` hears it) closes it too. The html is
  written once. A message after the panel closed, or after the one Run, acts on nothing.
- **The road at Run** (`commands/folderRunCommand.ts`). `runPicked` reads the folder again, builds the scope again, and
  `pickedRows` holds each chosen index against its fresh row by a fingerprint (D12). The fingerprint is the name, line, label,
  parent id and path; the SSH link's entry id, name, line and remote argument; and `terminalOs`, `runDependencies` and
  `dependsOn`. A `RunGate` is taken at the press of Run, before the first await: it hears `vaultKeys.onDidLock`, so a lock that
  an unlock undid while the run waited still counts, and it checks that the account is signed in and the folder is still a
  Terminal folder out of the Trash. It is read after the memory's await, after the trust write (before the chain starts), after
  the chain, and last right before `typeAll`; a stop warns `lockedBeforeTyping` or `goneBeforeTyping` and types none of the
  picked lines. The chain hears it too, as `personStop` on `DependencyRunRequest` (`dependencyRunHost.ts`): read where an
  agent's `startGate` is, after the approval and before each step is handed to the shell, it stops the chain quietly, changes no
  question's kind and never throws; a step already typed is the shell's. After the trust write, `chainsCheckedAgain`
  (`folderRunList.ts`) runs the `skip` check once more on what storage holds then: a row whose chain now reaches `skip` or the
  Trash is not typed, with its reason, and its dependencies are not asked for.
  - A row gone from the scope is not typed (`it is no longer under this folder`), and the report names it.
  - So is one refused now (its reason) and one whose fingerprint changed (`it changed while the picker was open`).
  - The rest go to `runChosen`, today's launcher: trust, chain, re-check, the SSH preparation and the send are unchanged.
  - Terminals are recorded under each row's own parent.

```mermaid
flowchart TD
  A[Arrow on a Terminal folder] --> B[folderRunScope + listedRows<br/>subfolders, skip, search]
  B -->|over a bound or nothing to pick| N[Warning or notice, no page]
  B --> C[openState: memory + D10 approval]
  C --> D[showPicker: CSP + nonce page<br/>own lock registry]
  D -->|cancel, close, lock| X[Nothing typed, nothing written]
  D -->|run: indices only| R[readPickerMessage]
  R --> G[RunGate: lock watch from Run]
  G --> M2[afterRun write, the only one]
  M2 --> F[runPicked: folder and scope read again]
  F --> P[pickedRows: fingerprint per chosen row]
  P -->|gone, refused or changed| NR[Not typed, named in the report]
  P -->|same as shown| T[trust write]
  T -->|gate: locked, signed out, folder gone| S[Nothing typed, warned]
  T --> K[chainsCheckedAgain: skip and Trash on live storage]
  K -->|reaches skip or the Trash| NR
  K --> L[chain with personStop, then gate, SSH, gate, send]
```

**The composer for a Terminal entry that runs over SSH (`remoteLaunch.ts`, E1.S2 of `PLAN_terminal_command_over_ssh.md`).** One
pure module (no `vscode`) is the road from an entry and its `sshEntityId` link to a launch: `sshLinkOf(entry, lookup)` answers
`none`, `linked` or `refused` with its own sentence (itself, missing, in the Trash, not an SSH entry, unsafe address);
`planLaunch(entry, link, { stayOpen })` answers `empty`, `refused`, `local` or `remote` (the `{name}` refusal first, then the link, a
Windows remote, a line break); `typedLine(plan, prepared, localShell)` builds the typed line from the PREPARED snapshot
(`PreparedForTyping`, which S3's `ReadySsh` satisfies as it is), and `trustLineFor` and `secretsStdin` give the approval text and
the Run with Secrets stdin script. The remote command is ONE argument: `buildSshCommand` gained `options.remote`
(`-t`, `--`, the destination, the word quoted by `quoteFor` for the LOCAL shell only; without it the line is byte-identical), and
the stay-open wrapper is `eval '<line>'; …; exec ${SHELL:-sh} -l`. **Since 2026-11-11 (PLAN_ssh_line_runs_in_login_shell.md) every remote command is the login form of its text:** `loginShellCommand(inner)` is `exec ${SHELL:-sh} -l -c '<inner>'` and `planRemote` makes `remoteCommand` as `loginShellCommand(stayOpen ? stayOpenWrapper(line) : line)`. sshd runs an exec request as its own NON-login `$SHELL -c`, which reads no profile (the owner's `aws: command not found`, status 127, for a tool that only `~/.profile` puts on `PATH`); that shell now replaces itself (`exec`: one process, the line's exit code, the folder and the variables kept for the stay-open shell) by a LOGIN shell that runs `inner`. The login shell is NOT interactive (no `-i`): the interactive part of `~/.bashrc` does not run, so nvm or conda must set `PATH` in `~/.profile` (L1). `${SHELL:-sh}` stays unquoted and every `'` of the inner text is written `'\''` by ONE private function, `singleQuotedBody`, shared with the wrapper (L2, L4), so the text adds no `"` and the Windows PowerShell 5.1 refusal still fires only for a `"` of the person's own line. That refusal names only the double quote (L12): the remote command of every plan ends with `'`, so a final-backslash check could never fire and was removed (`remoteLaunch.test.ts` U8 pins the ending). The profile is read twice on the three interactive roads, once for the line and once for the shell that stays open (L6). The trust line is unchanged (L7): it is built from `plan.line`, never from the remote command, so no linked entry asks again; the copies stay the trust line (L8) and `COPY_NOTE` says that on the server the copy does not start the login shell. `creds_exec` (`ssh:exec`) and SSH Connect are not changed (L9). On bash a line that calls `exit` runs `~/.bash_logout`, and a logout file with its own `exit N` replaces the status of that line: a recorded limit of the roads other than Run with Secrets (L11); a profile that ends or replaces the shell (`exit 0`, `exec zsh`, `set -n`) makes the road report status 0 with nothing run, on every road (`todo/PLAN_profile_ends_the_shell.md`). `sshLinkGate.ts` is gone: `sshLinkRefusal` and
`withoutSshLink` live here, and `sshLinkRefusal` answers through `sshLinkOf`. Since E2.S1, E2.S2 and E2.S3 the person's roads (the arrow, a VPN's Start on the person's click, the copies, the folder run and a chain step with a road) plan through `planLaunch` and no longer call it. It is still called by exactly three functions: `secretsRefusal` (Run with Secrets for a SCRIPT that a sync linked: a linked command runs over SSH since E3.S1), `launcherRefusal` (a VPN launcher on an agent's start) and `stepRefusal` (a dependency chain with no road: an agent's start). The agent's `creds_run` no longer calls it: since E3.S2 its own gate answers (below).
`launchRoadScan.test.ts` holds that road: who imports `resolveCommand`, who reads `.sshEntityId`, which lines in the road files
send or spawn, and who calls `sshLinkRefusal`, each as a list that shrinks per story.

*The chain.* `runDependenciesFirst(dependencyRequest(…, roots, folder.name, trust, plan.directIds))` with the details of the
lines the chosen button types as roots and every direct entry as `exclude`. `planDependencyRun` keeps only roots with
`runDependencies === true`, so a skipped (`open`, under `Run`) entry's dependencies do not run; an excluded entry is neither a
step nor judged, so a sibling named under Depends on is not awaited and a refused sibling refuses nothing, but `visitNode`
still follows an excluded entry's own edges when a typed line names it. With no root asking, the chain is `NO_CHAIN`: no modal,
no terminal. A dependency that never exits holds the whole run, and no terminal has been opened for any line yet. The chain
modal names the folder (`Before "<folder>", these run in …`); a folder has no Depends on of its own, so for its request
(`ownerIsFolder`, one optional parameter of `describeRunPlan`) the missing-row note says to edit the entry that lists the row.
The lines themselves do not wait for each other.

*Opening, never finding.* Each line goes through `typeIntoNew` (`terminalGuard.ts`, now exported): `openEntryTerminal`
(`entryShell`'s pinned-or-default choice) creates and disposes nothing, then `typed` calls `noteSent` before `sendText`. It is
never `findEntryTerminal`, and never `pinnedTerminal(name, { fresh: true })`, which disposes by name.

*An SSH Connect tab names its entry (2026-11-10, the owner).* It was `SSH: <user>@<host>`; it is `Creds SSH: <folder> / <entry>`
(`Creds SSH: <entry>` with no parent folder), built by `sshTerminalTitle(EntryTerminalKey)` beside the other titles. Its own prefix
keeps it a different key from a linked Terminal entry's `Creds: …` terminal. `connectEntity` reads the key from storage once,
after `prepareSshSession` (every dialog is behind it): `placeOf` builds `SshTerminalPlace { title, accountId }` from
`entryTerminalKeyOf(storage, accountId, entity.id, entity.name)`, and `openReady` hands it to `openKeyTerminal` (which passes it
to `openSshTerminal`) or to `openPasswordTerminal` (which names its terminal with it). The tab
only shows: two entries may share a name in one folder, the same entry id may exist in two accounts, and a move changes the folder
half. So a session is found by `sshTerminalOwners.ts` (no `vscode` import, a `WeakMap` keyed by the terminal object, which the
extension host keeps for the terminal's life) by account and entry, whatever its tab. `openSshTerminal` reuses, and the password
road disposes, only a live terminal opened for the SAME entry of the SAME account, so after a move the entry's own session still
comes forward (under its old tab) and the password road still closes its old tab. A terminal from before a reload belongs to
nobody, so it is neither reused nor closed.

*The title is one key (2026-11-09, `PLAN_terminal_titles_folder.md`).* A terminal's title is both the name it is created under
and the key every lookup matches exactly, so `terminalTitles.ts` (no `vscode` import) builds every Creds terminal title and
nothing else does (`terminalTitleScan.test.ts` pins it). An entry's terminal is `Creds: <folder> / <entry>`, or `Creds: <entry>`
with no parent folder; the key is `EntryTerminalKey { entryName, folderName }`, made by `entryTerminalKey(name, folderNode)`, and
`findEntryTerminal`, `openEntryTerminal`, `liveTerminalsOfEntry`, `sendGuarded` and `typeIntoNew` take the key, never a name. The
folder is the DIRECT parent tree folder (Trash is a normal parent), and `entryTerminalTitle` is the one place that writes its name
through `escapeControl`. Each road builds its key once and in one way: the arrow in `entryAt` from the CURRENT stored node
(`entryTerminalKeyOf(storage, accountId, node.id, details.name)`, never the menu element's old `parentId`); *Run Script* from the
same key; a VPN launcher from its OWN node (it may sit in another folder than the VPN); and the folder run at two reading points
(S5, the timing contract). BEFORE the modal, synchronously from `folderAt` to the snapshot, `entryTerminalKey(name, folder.node)`
over the folder node `folderAt` re-read serves the classification (`factsOf`) and the modal's snapshot: nothing is awaited since,
and every row is a direct child of that node. AFTER the last await (`chain.ready`), the re-check (`appeared`) and the creation
(`typeIntoNew`) take each row's key from `entryTerminalKeyOf(storage, accountId, row.id, row.name)`, the arrow's own function, so
find and create cannot part; the captured node is never read after the wait. A folder renamed during the wait is typed under its
new name and finds a terminal the arrow opened under it (no second terminal); an entry moved out is typed under its new parent;
an entry deleted meanwhile is a move to the Trash and is typed under `Creds: Trash / <name>`; a trashed folder keeps its name and
its rows still run; a folder or entry removed for good gives the bare `Creds: <name>`; the line is typed in every case, as
`settleRow` re-reads nothing of the entry. An entry renamed during the wait is typed under the name the person approved. Under
`Run` the modal's snapshot is read, never acted on: a snapshot terminal still live counts as `appeared`, so its row is left alone
(not "closed meanwhile"). `folderRun.ts` still knows only `isOpen(name)`. The other three titles
are fixed shapes of the same module with no folder: `Creds: before <owner>`, `Creds run: <name>` (the node's name) and
`Creds VPN: <name>`. A terminal opened under an old title, or before a folder rename or an entry move, is not found: the arrow
opens a second one once (accepted, no search for old titles).

*`Close Open Terminals and Run`.* Authority to close is a SNAPSHOT of terminal OBJECTS taken in the same tick as the modal's
text: for each `open` row, every live terminal of its name in any shell. `Run` authorises nothing. After the choice nothing is
looked up by name in order to close it. Four cases: a snapshot terminal that exits while the modal sits is skipped
(`exitStatus` is read before `dispose`) and its line is still typed; one that starts or ends a command while it sits is closed
anyway (the modal said closing ends whatever runs there, and the tracker cannot say more after a reload); a terminal of the
same name that is NOT in the snapshot stays open, its row becomes `open`, and the snapshot terminals of that row are then not
closed either, since no line would replace them; and with only `open` rows the closing button is the only one offered. Under this
button the `open` rows' lines are typed too, in row order, trusted first and roots of the chain, so each closed terminal is replaced
by a new one running its line. Under `Run`, an `open` row whose terminal closed while the modal sat is `not run`, saying so, and
never "already open" (`settleRow`). Closing
happens per row, immediately before that row's new terminal, and only after the chain is ready, so a refused, declined or
failed chain closes and types nothing.

*One synchronous re-check.* From the chain's end to the last send nothing is awaited, so the rows are settled in one pass first
(`settleRow`: a row with a live terminal that was not authorised moves to `open`, whichever button was pressed) and only then
closed and typed; one pass is as fresh as one per line, and nothing reads `window.terminals` after a `dispose`, because a
disposed terminal may still be listed. A failure to open or to type is that row's alone; there is no rollback once typing has
begun, and a terminal closed for a line that then failed says that it was closed (`failedAfterClosing`). An in-flight mark per `account/folder` (a `Set`, checked and added before the first await, deleted in a `finally`)
makes a second click while a modal or a chain is open say so and do nothing; another folder is not held up.

*The report* says "Typed", never "started", because exits are not observed, and it says first what must not be lost, since a
notification is cut at about 1,000 characters (VS Code source, not measured here): `Typed 3 of 5 in "<folder>". Not run: e — reason.
Left alone, terminal already open: d. Typed: a, b, c.`, information when at least one line was typed and none failed, a warning
otherwise. A chain that did not end ready says `Nothing was typed in "<folder>" and no entry's terminal was closed: the dependencies
did not finish.`, because the chain disposes its own earlier terminal. `isTransient` on these terminals was rejected (parent §3).

**The arrow on the folder row (`treeRowText.ts`, `package.json`).** `folderContextValue` adds `:runall`, last, to a folder whose
`folderType` is `terminal` and which is not in the Trash; `treeDataProvider.ts` hands it the node's type, and the Trash itself stays
`trashFolder`. `credSshManager.runFolder` sits on `inline@0`, beside `+` on `inline@1`, and on `2_actions@0`, both under
`/^folder(:.*)?:runall$/`, so a folder with a PIN preference or a project lock keeps it. It stays hidden from the palette (`when: false`):
it acts on a row, and a palette call arrives with no target. The token holds no `:cmd` and no `:vpnrun`, so no entry clause reads it.
Six clauses read the plain row exactly (`addEntity` on `inline@1` and `1_create@2`, `addFolder` `1_create@1`, `changeFolderType` `1_create@3`,
`folderUp` `0_order@1`, `folderDown` `0_order@2`) and take `(:runall)?`. They were found by evaluating every clause of the menu against
every folder value with and without the token, and `folderMenu.test.ts` keeps doing that: a clause that stops matching takes its item
away with no error. Prefix clauses needed nothing, and a `folder:asksforpin` or `folder:locked` row had no exact clause to lose. The token
is discoverability: F2 and the palette reach the handler with no menu, so `folderTarget` re-reads and refuses there too.
`folderContextValue`'s `folderType` is optional with no default, because a default value counts towards the complexity limit of 4 and the function is at it;
`max-params` is not a rule here, so no options object was needed.

**The words.** The folder run, `{name}`, the busy guard and the tmux suggestions are in the `basics` article (`usage` and
`whatCanGoWrong`), in all five languages with UI labels in English (`CLAUDE.md` rule 7): that article is where a terminal entry and *Depends on*
already live. `folderRunHelp.test.ts` holds the labels and commands byte for byte in every language, because `bodyFor` marks a missing
translation and never a stale one. `helpCoverage` covers the title through the English text.
The walkthrough did not change: it shows one credential used without retyping, and a folder run is for someone who already has a folder of sessions.

**Runs on — the OS a command is written for (issue #103).** `terminalOs` (`windows` / `macos` /
`linux`, a LOOSE string in the guard so a newer build's value never drops the entity) is set by the
*Runs on* dropdown (`execFormFields.ts`): a new entry starts on the system of the window's terminal
(`newEntryOs` — this machine's locally, Linux in a WSL window, unset in another computer's window);
an existing one stays unset. Which shell then reads the entry's OWN line is `hostShell.entryShell`,
one pure decision checked BEFORE the trust modal:

| the entry | the window | reads it |
|---|---|---|
| no OS | any | the default profile — exactly as before |
| any | Remote-SSH / container | the default profile — that computer's OS is not ours to know |
| the terminal's own OS | local / WSL | the default profile **when it is a shell of that system** (pwsh 7, cmd, zsh with its aliases), else the native shell pinned |
| this machine's OS | WSL | the native shell, pinned — interop runs Windows' shell there |
| anything else | local / WSL | refused, naming both systems and the way back to "not set" |

The first review of this change pinned the native shell for every entry with an OS, and three
reviewers found what that cost: `&&` does not exist in Windows PowerShell 5.1, a macOS entry lost the
person's zsh aliases, and new entries stopped running in Remote-SSH windows. Keeping a default
profile that already speaks the entry's system fixes all three without giving back the #103 fix.
The agent's `creds_run` (`capturedRun`) and *Run with Secrets* spawn on THIS machine — unless the entry runs over SSH (E3.S1 and E3.S2, below) — not in a
window, so for them an OS means: refused on another OS, the native shell on this one. The viewer's
command row reads `Command · runs on Linux` (`commandRowLabel`).

#### Terminal entry SSH link (E1.S1 of `PLAN_terminal_command_over_ssh.md`)

A Terminal entry can name ONE SSH entry of its own vault in `details.sshEntityId` (form label *Runs over SSH*; the first option is
*— Do not use —*, and the stored value is absent or `''` for "not linked"). E1.S1 stored and showed the link and every road refused a linked entry; E2 and E3 then switched the roads to `planLaunch`. Today every road that
runs a Terminal entry either runs a linked one over SSH (E2: the arrow, a VPN's Start on the person's click, the folder run, a dependency step with a road;
E3: Run with Secrets and the agent's `creds_run`) or refuses it with a sentence of its own (the three callers of `sshLinkRefusal`, below); none runs it here.

*The field.* `sshLinkField` (`execFormFields.ts`) is a `<select>` made by the same private `entityPicker` as the VPN launcher's
*Started by*: "none" first, then the candidates, then a stored id that is no longer offered shown as *(missing entry)* so a save does
not drop it. The candidates are `collectSshCandidates` (`commandTargets.ts`): never the entry itself, and every entry that
`remoteLaunch.isLinkTarget` accepts (live at any depth, kind `ssh`, a host `isSafeSshTarget` accepts). `isLinkTarget` is the
decision `sshLinkOf` takes, asked without an entry, so the list offers exactly what the composer can use and a change to the decision
changes both. The save scrub (`execDetails`) keeps the id only on a Terminal entry, never itself, never empty. `typeGuards.ts`
accepts a string or nothing; an agent can never set it (it is outside the agent-create allow-list).

*Round trips.* A backup and a sync keep the link (the ids are one vault's own; a backup import that renames an SSH entry renames the
link, `idQuarantine.ts`). A share and an export remove it: `shareableDetails` strips it, `exportedDetails` does it with
`withoutSshLink`, and an import and an accepted share strip it again (`withoutSshLink` in `landShare` and the import), because the id
names an entity of the SENDER's vault. **Update it** on a received share keeps the RECIPIENT's own link and never takes the sender's:
`shareUpdateSeal.rebuilt` carries it with the recipient's other marks through `remoteLaunch.keepingSshLink(incoming, existing)`, so a
payload that carries a link (hand-made, or from an older build) does not set one on an unlinked entry and does not replace a linked one.
The viewer shows the linked entry's name in a *Runs over SSH* row.

*The refusal on every road.* `sshLinkRefusal(entry)` (`remoteLaunch.ts`) is the ONE sentence: `"<name>" is set to run over SSH, which
this version cannot do yet. To run it on this machine, edit it and set "Runs over SSH" to "Do not use".` It answers through
`sshLinkOf` row L1, so "is this entry linked" has one reader. It is asked, before any question, dependency, secret read or spawn, by
Run with Secrets for a SCRIPT that a sync linked (`commands/runCommands.ts` `secretsRefusal`; a linked COMMAND runs over SSH since E3.S1, below), a VPN launcher on an AGENT's start (`vpnLauncherRun.ts`,
which has no road host) and a chain step with no road (the agent's start, `dependencyRun.ts`). The agent's `creds_run` is not among them: its gate says its own sentence (E3.S2, below). After E3 the words *which this version cannot do yet* are said only to an agent's VPN start of a linked entry and to a linked script.
The copies no longer say it: they show the trust line of a linked entry (`copiedLineOf`, below). `launchRoadScan.test.ts` pins this: `.sshEntityId`
is read only by the plumbing and `sshLinkOf`/`keepingSshLink`, and `sshLinkRefusal(` is called only from the listed functions (a list
that E2 and E3 shrank to those three callers). The help article of all five languages and the README carry the field.

*The arrow, the launcher and the copies over SSH (E2.S1 of PLAN_terminal_command_over_ssh.md).* The order of the green arrow and of a VPN's
*Started by* (the person's own Start) on a linked entry: link (`sshLinkOf`) → `planLaunch` (its refusal is said before anyone is asked; no
`windowRefusal`, *Runs on* is the remote's system) → prepare → the typed line's own refusal (`typedLine`, PowerShell 5.1) → the trust question
on the trust line `trustLineFor(ready.entity, ready.jump, line)` → the dependencies → `sendGuarded` with the `ssh` target
(`SendTarget`, `terminalGuard.ts`; SSH Connect's shell, `composedShellPath`, via `findSshTerminal` / `openSshEntryTerminal`). `sshRoad.ts`
holds the road host: `SshRoad` (`prepare` through `prepareSshSession` with `isolate: true`, the window's route and the agent's answer for THAT
entry; `sayRefused` is SSH Connect's modal through `offerTheFix`, with NO retry, the person runs the entry again) and `sshRoadOf`, which
`extension.ts` imports through `sshUseActions.ts` (the size ratchet). Only the person's roads get it; an agent's `creds_vpn_up` passes none, so
a linked launcher on an agent's start keeps E1's refusal (E2-D2). The arrow and the launcher share ONE road, `runOverSsh(road, accountId, plan, key, gates)`: prepare, the typed line's own refusal, `gates(trustLine)` (the road's trust question and
dependencies), then the guarded send; `key` is a function because the launcher reads its terminal's key after the chain. ONE OWNER for every road that prepares (the arrow, the launcher, the folder run, the chain):
`ownedSessions()` gives `{ own, handOver, cleanAll }`; a road `own`s a session the moment `prepare` answers it and `cleanAll`s in its `finally` (declined trust, cancelled dependency,
a throw, a failed terminal creation, a declined busy question); `handOver(ready, terminal, earlierEnded)` removes it from the list and makes that terminal's close clean it. A
`WeakMap` keeps the sessions of each terminal under ONE listener (lead amendment A1, corrected by the E2 fix pass): a terminal reused after a `finished` verdict (`GuardedSend.earlierEnded`, true only
on that path) cleans what it held at the hand-over, because that ssh has ended; after "Type It Anyway" into a busy or unknown terminal the earlier ssh may still be running, so the terminal keeps BOTH
sessions and its close cleans all of them. ONE SNAPSHOT: from `prepare` to the send nothing reads the SSH entry from storage again.
A session that signs in with a password has an environment, which a terminal takes only at creation: its send opens a NEW terminal beside any
live one and disposes nothing (D10), and a terminal opened with an environment is NEVER found for reuse by any later run — the SSH finder, the local road's finder and the pinned finder all skip it (`carriesEnvironment`, read from `creationOptions.env`) — so a later key session or an unlinked local line never runs with a password's askpass variables. `sshReaderShell()` (`pinnedTerminal.ts`) is the shell that reads the typed line (only the PowerShell 5.1
check). A linked launcher whose line uses `{config}` is refused before prepare (`linkedConfigRefusal`): the file is on this machine. The copies
read `copiedLineOf` (`remoteLaunch.ts`): a linked entry shows `ssh … -- user@host '<line>'` with `COPY_NOTE` (it uses the person's own ssh
setup, the vault's key and password are not in it) in Copy Command, the viewer's *Full command* and *About this line* rows and copy, and Copy
All (`entityCommandRows.ts`); a broken link or a bad plan shows why and copies nothing. The copied line is REQUIRED by `commandRowsOf` and `commandBlockOf` (no fallback reading): `EntityViewOptions.sshCopy` is a required field, and `formatEntityBlock` throws for a Terminal entry given none.

*The folder run over SSH (E2.S2 of PLAN_terminal_command_over_ssh_E2.md).* A Terminal row that runs over an SSH entry is planned by `planLaunch` (not
by `resolveCommand`; `folderRun.ts` no longer imports it and no longer calls `sshLinkRefusal`) and its `line` is the SHOWN trust line
(`shownTrustLine`, from the vault as the plan reads it), so the modal lists `name: ssh … -- user@host '<line>'`, `(new)` is `isCommandTrusted(row.id, trustLine)`
and `trustAll` records the trust line, the key the arrow uses: one approval covers both roads. Of the local checks, a linked row keeps the `{name}` rule, the
control-character and line-break refusals and `{config}`, and is NOT asked `facts.shellRefusal` (the table is in `linkedLine`'s doc, lead amendment A3). After the
modal, the trust and the chain, `prepareLinked` prepares each linked row IN ROW ORDER, one after another and before the synchronous `typeAll`: the Terminal entry is
read again from storage (`liveDetails`, then `linkedNow` of `sshRoad.ts`, the same read the chain makes: a row removed, trashed or unlinked during the wait is not prepared and fails as changed), `SshRoad.prepare` answers, and `recheckedLine` (`sshRoad.ts`, shared with the chain) rebuilds the trust line from the prepared snapshot, which must be the one the modal showed, or the row fails with
`CHANGED_ROW` (its SSH entry or jump host changed while the dialog was open — run the folder again); a refused preparation fails that row alone
(`refusedRowReason`), no modal per row. A `stopped` row (an SSH connection could not be prepared: a question was cancelled, or SSH Connect said why) stops the WHOLE run: no further `prepare`, nothing typed,
linked or not, no terminal closed (`sshStopped`). The run OWNS the sessions it prepared (`ownedSessions()`, made before the first `prepare`), and `prepareAndType`'s
`finally` (`cleanAll`) cleans every session still on it, also when a later `prepare` throws (lead amendment A4); a row typed into a new terminal (the `ssh` target,
with the session's own environment for a password, D10) is handed over (`handOver`) and that terminal's close cleans it.

*A dependency step over SSH (E2.S3 of PLAN_terminal_command_over_ssh_E2.md, as amended by E2.A).* `planDependencyRun` takes an optional `lookup`. Without it (an
agent's start, which passes no road, E2-D2) a linked step still refuses the whole chain with `sshLinkRefusal`'s sentence in `stepRefusal`. With it, a step whose
`sshLinkOf` is not `none` is planned by `planLaunch(node, link, { stayOpen: false })` (D11: the BARE line, so the step ends and ssh's exit status is the remote command's,
which the chain reads). Of the local checks a linked step keeps the `{name}` rule, the line-break refusal, the Windows-remote sentence and `{config}`, and is NOT asked
`refusalOf`, the local OS (D14); the table is in `addLinkedStep`'s doc (lead amendment A3). The chain follows the FOLDER model (A2): `runDependenciesFirst` shows each
linked step by its trust line from `shownTrustLine` (`shownSteps`, NO preparation: no PIN, no host-key question, no key file before the person has agreed), the
approval is keyed on that trust line (`isCommandTrusted(trust, step.id, trustLine)`, the key the arrow uses), and only after the approval and the request's own check does
`prepareAndRun` prepare the linked steps IN STEP ORDER, before any step runs. Each step's link is read again then (`linkedNow` over `request.nodeOf`, so a step gone or trashed reads as changed, and the SSH entry as it is now; the read the folder run shares); `stopped` is quiet, `refused` shows SSH
Connect's remedy through `sayRefused` with no retry, and the prepared snapshot is checked by `recheckedLine` (`sshRoad.ts`, shared with the folder run): its trust line rebuilt by `trustLineFor(ready.entity,
ready.jump, remote.line)` must be the shown one, else the chain stops with `changedStepRefusal` ("changed while the dialog was open — run it again") before any step; a
session with an `env` (a password) is refused with `passwordStepRefusal`, because the chain's one terminal has one environment (so the PIN of a password entry may be asked
before the refusal, which only the credential kind inside `prepareSshSession` can tell); then `typedLine` (the PowerShell 5.1 refusal). The chain stops preparing at the FIRST step that cannot run (a stop, a refusal, a changed line, a password session): no later step is prepared, so no later PIN or host-key question and no later key file. The chain terminal is pinned when
any step is linked and `composedShellPath()` is set (a local window). ONE OWNER (A4): `prepareAndRun` makes the owner (`ownedSessions()`) BEFORE the first `prepare`, a session joins it
the moment `prepare` answers, and its `finally` cleans every session on it — a refused step, a thrown later `prepare`, a closed chain terminal, a *Stop*, a thrown request end;
`runAll` also cleans a step's own session when THAT step ends (its exit, the Continue answer), before the next step, so a step's key and pin are gone before the root is typed.
Every preparation is `isolate: true` (`sshRoad.ts`), so a step linked to the same SSH entry as its parent or another step has its own key and pin files and its `cleanup()`
cannot delete theirs. The chain's two sends (`sendText` without shell integration, `executeCommand` with it) type `step.typed`; `launchRoadScan.test.ts` now also scans
`.executeCommand(`. The person's callers pass the road (`withSshSteps`: the arrow, Run Script and Run with Secrets chains through `chainRequest` in `runCommands.ts`, the folder run's chain in `folderRunCommand.ts`, and
`vpnDependencies` when `ctx.sshRoad` is set); an agent's `creds_vpn_up` passes none and keeps E1's refusal.

*Run with Secrets over SSH (E3.S1 of PLAN_terminal_command_over_ssh_E3.md).* `runWithSecrets` reads the link of a COMMAND job (`secretsLinkOf`; a script never reads one, and a script that a sync linked keeps `secretsRefusal`'s shared sentence): `none` runs `runSecretsHere`, today's local road byte for byte, and a linked command runs `runSecretsOverSsh`. Before anything is prepared it says, in this order, `secretsLocalOnly` (a WSL or Remote-SSH window: the extension host spawns on THIS machine and that window's preparation is composed for another shell, E3-D6), the plan's refusals (`planLaunch` with `stayOpen: false`: the link's, the Windows remote's, the line break's, the `{name}` rule), and `NO_REFERENCE` (the references are planned from `plan.line` only, so a reference that sits in a disabled row is not read over SSH, E3-D2; E3-D3 puts the sentence before any PIN or host-key question). Then `spawnOverSsh` is the ONE OWNER: `prepare(…, 'spawn')` (E3-D4: a child spawned by the extension host does not reach the extension's agent, so the agent never serves the key and a stored key is always written to its own isolated file and named by `-i`; `SshRoad.prepare`'s third parameter), `own`, and `cleanAll` in its `finally`. `trustedThenSpawned` builds `secretsLaunch` (`remoteLaunch.ts`: `buildSshExecArgv` with the remote command `SECRETS_REMOTE_COMMAND` last after `--` and the destination, `-T` FIRST (`noTty: true`, parent D16: with `RequestTTY force` in the person's ssh config the script would otherwise be echoed by a remote pty) and no `-t`, no `-A` unless the extension's own agent is up (`ownAgent`: a forwarding entry whose agent is not up gets `-o ForwardAgent=no`, parent D17 (b)), `-o BatchMode=yes` or, for a password, `NumberOfPasswordPrompts=1`, and `-o ConnectTimeout=10`; its third parameter `ownAgent` comes from `spawnLaunch`, which `launchesOf` asks FIRST) and `SshRoad.spawnLaunch` (E3-D5) before anyone is asked, then asks the trust question on the trust line of the PREPARED snapshot (it names the host the values will reach) and runs the dependencies, then resolves the values and calls `maskedOverSsh`, the only function that hands the session to the run. `spawnLaunch` answers the program (`sshSpawnLaunch`, the one composition the agent's `ssh:exec` shares; on Windows `spawnableSshProgram` makes it absolute: the first `ssh.exe` in an absolute folder of `PATH`, else the built-in OpenSSH, else the refusal `NO_SSH_TO_SPAWN`), the working folder (the extension's `storageDir`, NEVER the workspace: on Windows a bare name is searched in the current folder first, so a repository's own `ssh.exe` would otherwise receive the askpass password and every value on stdin, CWE-426; the typed `MaskedRunOptions` requires `cwd` in argv mode), and the environment: the run ADDS only the askpass variables of a password entry and, when the entry forwards and the extension's agent is up, that agent's `SSH_AUTH_SOCK`; it REMOVES the host's `SSH_AUTH_SOCK` and every `CREDS_REF_` name (`withoutEnv` = `E3_INHERITED_DROP`, `envWithout` in `sshProgram.ts`, applied by `spawnChild`; on Windows both match in any letter case, parent D17 (a)); other ordinary variables (`PATH`, `HOME`, …) are inherited as by every spawned program; no resolved value, E3-D8. The answer also says `ownAgent` and carries the `warning`, which is a line of the banner (E3-D12), never a toast. The script on STDIN is `secretsStdin(resolved.env, secretsRemoteLine(plan, refs))`: `SECRETS_SCRIPT_FIRST` (`#creds-secrets-1`), `export` lines for the remote login shell, the line in a `{ … } </dev/null` group, `exit $?`, `SECRETS_SCRIPT_LAST` (`#creds-secrets-end`); it is written once, stdin is closed, and keystrokes are not forwarded. The hand-over is `OwnedSessions.handOverToRun`: the list and the run share ONE once-only end; the session stays on the owner's list until the masked terminal exists (one synchronous call inside the owner's `try … finally`), so a throw from the creation leaves exactly one cleaner, and after it only the run's end (`onEnded`: the child's close or error, a failed start, a close before the start, a throw from `show()`) cleans it. What ends the run (E3-D11): connecting is bounded by `ConnectTimeout=10` and no prompt is answered from stdin; closing the terminal kills the child through `childKill` (`tree: true`: on Windows `taskkill /T /F`, on POSIX `SIGTERM` then `SIGKILL`); the end destroys stdin, so an unwritten part of the script is dropped. This is the LOCAL end: the remote command has no terminal, so it can keep running on the server after a close, which is sshd's behaviour. The askpass variables of a password SSH entry are the known `SendEnv` limit above, not widened here. The banner (`maskedOverSshBanner`) says the values go on stdin, that the output is masked, that the run is not interactive and that *Run in Terminal* is the way out (without the values). `launchRoadScan.test.ts` lists the two `runInMaskedTerminal(` sites of `runCommands.ts` and the spawn line of `maskedTerminal.ts`; `linkedNeverLocal.test.ts` holds that a linked entry reaches no local sink on the arrow, Run with Secrets, the chain, an agent's VPN start and a chain with no lookup.

**The remote command of Run with Secrets since 2026-11-11 (PLAN_ssh_line_runs_in_login_shell.md L5, §3.3).** `secretsRemoteCommand(nonce)` is a text of each run (it holds the run's nonce, see below), pinned whole with a fixed test nonce by `remoteLaunch.test.ts` U4: `exec ${SHELL:-sh} -l -c 'set +avx; command trap - DEBUG 2>/dev/null; unset creds_script && creds_script=$(command cat <&3) && case $creds_script in "#creds-secrets-<nonce>"*"#creds-secrets-end-<nonce>") (eval "$creds_script") 3<&- ;; *) echo "<SECRETS_NOT_WHOLE>" >&2; false ;; esac' 3<&0 </dev/null` (the sentence holds none of `"`, `$`, a backtick, `\` and `'`). The old text, `"${SHELL:-sh}" -s`, read the script as a NON-login shell and was not the login shell the help named. **The promise:** the login profile, and what it sources, read an EMPTY standard input (sshd's shell moves the script to file descriptor 3 first), so they cannot take a value by accident, and a script that did not arrive whole is never run. **Not promised:** secrecy from the person's own startup files: they are the person's own trusted code in the same shell, and fd 3 is open while they run (measured: a child of the profile can read the script from fd 3, and then the run is refused, not wrong). Every word has a measured reason (six shells: bash, dash, zsh, mksh, ksh93, busybox ash; 2026-11-11): `3<&0 </dev/null` (a profile with `read -r x` took the first export line WITH THE VALUE under the rejected `"${SHELL:-sh}" -l -s`, and the line ran with an empty value and status 0); `set +a` and `unset creds_script` (a profile with `set -a`, or one that exported `creds_script`, put the whole script into the environment of every child of the line; a `readonly creds_script` stops the run before the line); `set +x` and `set +v` (a profile with `set -x` or `set -v` printed the script, with the values, on standard error); `command` before `cat` (an alias or a function named `cat` changed what was read: `pässwörd` arrived as `pM-CM-$sswM-CM-6rd` with status 0); the two marker lines and the `case` (a startup file that read the script first, or a child of the profile that ran `cat <&3`, left a script that is not whole: the line ran with an empty value and status 0, and 20 of 127 cuts that kept only the first marker ended with status 0; every one of 145 cuts that lose a part of the last marker now runs nothing and ends with a status that is not 0); `( … )` (an `eval` in the login shell ran `~/.bash_logout`, and a logout file with `exit 0` turned a line's status 7 into 0 and one with `exit 9` turned 0 into 9; in a subshell no `exit` reaches the login shell, no logout file runs, and the status is the line's: L11); `3<&-` (without it the line could open fd 3); `false`, not `exit 1`, in the refusal (a logout file that says `exit 0` would hide the refusal). A startup file that runs BEFORE the redirection (sshd's own shell: bash reads `~/.bashrc` for a `-c` command when `SHLVL` is not set and `SSH_CLIENT` or `SSH2_CLIENT` is set or standard input is a socket; zsh reads `~/.zshenv`) reads with the script on its input: the first line is the marker, so one `read` takes no value, and a reader that takes more (a `cat`) leaves a script that is not whole, so the run stops with `SECRETS_NOT_WHOLE` and status 1 (hand check 4 observes a real sshd). A profile that sets `PATH` without `cat` fails closed with 127. A profile that ends or replaces the shell, or says `set -n`, gives status 0 and nothing run, with no value read (`todo/PLAN_profile_ends_the_shell.md`). **The markers carry a nonce of each run (review finding S1).** A quoted value can hold a line break, so it can hold a whole marker line; a startup file that reads a part of the input (`~/.bashrc` of bash, `~/.zshenv` of zsh) left a script that started at that line, and `eval` ran the rest of the value (measured on bash 5.3: `read -r a; read -r b` in `~/.bashrc` and a value with the line `#creds-secrets-1` made the text after it run). `newSecretsNonce()` makes 128 bits as 32 hex digits for each run (`runCommands.ts` makes it once and gives it to `secretsLaunch` and to `secretsStdin`); the first and last marker lines hold it, and a nonce that is not 32 lower-case hex digits is refused. The nonce is in ssh's argv, so it is not a secret: it is not known when a value is stored. **A DEBUG trap (S2):** a profile with `set -T; trap '…' DEBUG` printed the assignments of the values in bash; `command trap - DEBUG 2>/dev/null` after `set +avx` clears it (`command` keeps dash, where `trap - DEBUG` is an error of a special builtin, from ending). The banner (`secretsOverSshBanner`) says the values go on ssh's standard input. The real-shell tests are `remoteLoginShell.test.ts` (T1-T14) and `remoteLaunchDelivery.test.ts`; each is watched RED under the form its row names (`research/module_tests.md`).

*The agent's run over SSH (E3.S2 of PLAN_terminal_command_over_ssh_E3.md; the authorisation is the security spec's, `PLAN_terminal_command_over_ssh_E3_S2_security.md`).* `terminalRunAction` (`agentUseActions.ts`) is a dispatcher over ONE gate. `linkedCall(deps, target, bridge)` answers `local` (no link: `runHere`, today's local road, the one place a Terminal entry's line reaches a shell of the agent's), `linked` or `refused`. For a linked entry the order is fixed: a bridged call is refused first with the allow-list's own words (`BRIDGE_NOT_SERVED`, code `not_supported`: a Remote Bridge never runs a linked entry); then the link through `sshLinkOf` (the one reader); then the SSH entry's OWN *Usable by agents* switch, looked up by `findUsableEntry` for `exec` in the Terminal entry's account only (`accountOnly`), so a closed switch, a PIN-protected SSH entry and an SSH entry of another account give the same answer. Since rule A that lookup answers `undefined` for every SSH entry that the agent may not view, so it cannot say why; `whyUnusable` reads the SSH entry's node once more, in the Terminal entry's account only, and chooses one of five JOURNAL sentences from it, from one ordered table (`UNUSABLE_CAUSES`, the order in which the lookup refuses; the first cause that holds wins): the node is missing → `the SSH entry is not in this account`; it is not an entry (a folder) → `the SSH link points to a folder, not to an entry`; it is in the Trash (`isInTrash`) → `the SSH entry is in the Trash`; `hiddenFromAgents(node)` → `the SSH entry is hidden from agents (PIN)`; otherwise → `the SSH entry's "Usable by agents" switch is off`. In a vault that does not change during the call the folder and the Trash never reach this table, because `sshLinkOf` refuses them first with its own reason (which is the journal line then); the two causes are a safeguard for a read of the node that differs from the link's read (`linkedRunWhy.test.ts`; [PLAN_agent_small_truths_n8_n9_n2.md](PLAN_agent_small_truths_n8_n9_n2.md)). What the agent reads does not change. The SSH entry's own *ask* policy is not consulted. Every refusal after the bridge check (`sshLinkOf` refusing the link, and `usableGate` for a missing, hidden or closed SSH entry), for every reason, is the one sentence `linkedRunRefused(name)` with code `denied` (1.20.0 said `not_supported`): it names the Terminal entry only, never the SSH entry, its host or the reason. The one exception is the bridged call, which `linkedCall` refuses before the link is resolved: on a Remote Bridge every linked entry alike gets `BRIDGE_NOT_SERVED` with code `not_supported`, not `linkedRunRefused`. The real reason goes to the journal (`journalLine`, which on a bridge ends with what the bridge was told, not with the spec's literal ending). `validate`, `summarize`, `run`, `asksAfterConsent` (`forwardsAgentNow`) and `uses` all ask the gate FIRST, so nothing that reads the SSH entry, the plan or the target runs before it has answered. `validate` refuses before any dialog.

*What the person is asked and what is compared.* `summarize` shows the SSH entry's name and target and the trust line (`linkedSummary(deps, call, entity, accountId)`: the jump-chain read needs the storage, so the signature is not the spec's `(linked, entity)`); an unlinked entry keeps today's words. `run` asks the gate again and compares in TWO parts (`changedSince`): the summary the dialog showed (`ctx.summary`, handed by the broker) with the one rebuilt now, AND the entry the broker holds (`ctx.uses`) with the gate's SSH entry. For a linked gate an ABSENT summary or a `ctx.uses` that is not the gate's SSH entry refuses (`changedWhileAsking`, `denied`, nothing runs, nothing spent); for a local gate a `ctx.uses` refuses (the broker holds the turn of an SSH entry this run no longer uses) and an absent summary is not compared (`runHere`'s trust check holds the line). The trust key is the trust line (`isCommandTrusted(trustStore, id, trustLineFor(ssh, chain, line))`), so the approval the arrow recorded covers the agent too, and the local line's trust does not.

*The used entry and its burn (`brokerCall.ts`).* A linked run is an agent's USE of the SSH entry, so the SSH entry gets the one-use promise it has under `creds_exec`. The action declares `uses(target)` (`UsedEntry { accountId, entityId, entityName }`, only when the gate answers `linked`); the server asks it once per call in the step of `summarize` (`usedByCall`) and `CallSubject.uses` carries it to `run` as `ctx.uses`. `performCall` takes the turns of the grant's entry and of the used entry in one fixed order (the spent markers first, the grant's entry first; the one-use turns in ascending lane key, a plain compare, nested), so no two calls can wait for each other; an entry that is not one-use is never queued. `burnInTurn` burns the grant's entry, then, in a `finally`, the used one, after a 200 only; the spent marker is a member of the lane's per-window set (at most 512 keys). A call that finds the used entry already spent is refused `denied` with `usedEntrySpent(name)`, naming ONE entry (the Terminal entry); an SSH entry whose delete FAILED stays spent. A waiting rotated value of the SSH entry is released right after the grant's own and before the mask table is read (`prepared()` in `credsAgentServer.ts`, which stays at 800 lines or fewer).

*The SSH call (`sshUseActions.ts`).* `execOverSsh(deps)` is the body `ssh:exec` always had (the credential from `resolveExecAuth`, which refuses a PIN-locked or woven password; a stored key is written to `keys/<pid>/call-<uuid>.key` by `materializeCallKey`, a random name, so that a text that shows the path tells no id of an entry (rule C, in *A lookup and a refusal name only what the agent may view*); the argv from `buildSshExecArgv`; the spawn; the key file removed in `finally`), taken out and shared: the caller decides WHICH entry, WHICH command and WHAT jump chain (a thunk, so `ssh:exec` still resolves it after the credential) and holds the exec slot. `sshDepsFor` returns `SshWiredDeps` (the deps plus `overSsh`), so `agentUseActions.ts`, which imports no `vscode`, receives the call by injection. The agent's linked run sends the BARE line as ONE remote command (`planLaunch` with `stayOpen: false`; no stay-open wrapper, no login shell) and says `ownAgentOnly: true` and `noTty: true`: `-T` first, no `-A` unless the extension's own agent is up (`ownAgent` is written at the call of `buildSshExecArgv`, so `launchRoadScan.test.ts` F5 finds it there), and the host's `SSH_AUTH_SOCK` and every `CREDS_REF_` name removed from the child's environment (`envWithout(prepared.env, E3_INHERITED_DROP, process.platform)`); the extension's own socket is laid on top when its agent serves the run. `ssh:exec` says `ownAgentOnly: false` and no `noTty`, and the three clicks of `commands/agentCommands.ts` call `buildSshExecArgv` with neither option: their argv and environment are today's (the recorded limit of `PLAN_ssh_exec_own_agent_forwarding.md`; `PLAN_ssh_exec_absolute_program.md` for the program and folder, which stay as they were). Since G2 (2026-11-17) every one of these argvs holds `NO_CONNECTION_SHARING` (`-o ControlPath=none -o ControlMaster=no`), so the run logs in by itself and joins no master that the person's `~/.ssh/config` and an earlier terminal made; the cost, and what it does not cover, are in *The bridge's `ssh` and no connection sharing (G2)*. One snapshot: `plan.ssh` is the object the gate's `link` carried, not a second `sshLinkOf`.

*Masking.* `maskEntriesWithLink(source, accountId, entityId)` (`maskEntries.ts`) is the broker's root for the mask table: the Terminal entry's values and, when `sshLinkOf` accepts a link, the SSH entry's too, because a run that uses its credential can print it. It widens the table in this one place, never in an action; a Terminal entry that is gone still throws `MaskSourceUnavailable`, and a missing or refused SSH entry adds nothing. The prompt-site walk's root is `maskEntriesWithLink` for that reason (a deviation recorded in the E3 stories document). `useRoute` (`bridgeAllowList.ts`) has a branch of its own for `run`: still `not_supported`, now saying E3 decided.

*Tests.* `agentSshGate.test.ts` (the gate, the refusal texts, the compare, the summary, the bridge, the mask table), `agentSshRun.test.ts` (the recorded call of the linked run, the bare line, the trust line), `agentSshOneUse.test.ts` (the used entry through the REAL broker: U1-U11) and `sshExecOver.test.ts` (`execOverSsh`, `-T` and the environment on both of its callers) over `agentSshWorld.ts`; `launchRoadScan.test.ts` (F5, and `noTty: true` at exactly two production sites). Catalogue: `module_tests.md`.

### Which shell parses the line (issue #103)

A line composed for the **host** platform used to be typed into whatever terminal the window opens
**by default**. On a Windows machine whose default profile is WSL bash that is `Start-Process -Verb
RunAs …` reaching bash — `command not found`, the reported defect. Two questions had been answered as
one: which OS the line is for, and which shell will read it.

- `hostShell.ts` (pure) answers both: `osOf`, `hostShell` (PowerShell 7 `pwsh.exe` when installed,
  else Windows PowerShell; `/bin/bash` else `/bin/sh`), `quoteFor` per family (proved against the real
  bash and Windows PowerShell in `hostShell.test.ts`; `vpnCommand.ts` and `remoteCliInstall.ts` gave
  up their private copies for it), `entryShell` (above), and the ONE `shellFamily` detector —
  `runPlan.ts` and `envProbe.ts` each used to carry a copy. The window classification is
  `remoteWindow.windowSide`'s, asked rather than re-made (`windowKind`).
  **Standing decision:** CodeQL's `js/shell-command-constructed-from-input` flags `quoteFor`'s three
  return lines, because an exported function's parameter reaches a shell. It is the escaping step
  itself, so the alerts (41–43, PR #137) are dismissed as false positives with that reason on each —
  do not re-open them for a new caller; a caller that bypasses `quoteFor` is the thing to look for.
- `pinnedTerminal.ts` is the `vscode` half, and the one way a line the extension COMPOSES for this
  machine reaches a terminal (its terminal titles come from `terminalTitles.ts`; an entry's is found and created from one
  `EntryTerminalKey`): VPN start/stop, the OpenVPN Connect import (both words single-quoted now),
  the install offer (`toolEnsure.ts`, which refuses before offering), *Run Script*, the dependency chain
  (`sendPinned` / `pinnedTerminal`), and SSH connect in a local window (`composedShellPath` — a WSL
  window composes for Linux and is pinned to `/bin/sh`). It passes `shellPath`, reuses a
  terminal only when its shell matches, and refuses in a remote window that is not WSL
  (`pinnedShellRefusal`) — Remote-SSH and containers have their terminals on another computer. A WSL
  window is allowed: interop resolves `powershell.exe` there (measured 2026-09-23:
  `/mnt/c/WINDOWS/System32/WindowsPowerShell/v1.0/powershell.exe`), and where interop is off the
  terminal closes at once, which the chain reports by name rather than waiting on.
- *Run with Secrets* spawns its child from the extension host (`maskedTerminal.ts`), so a script runs
  under the native shell with its path quoted for it; a command keeps `vscode.env.shell` unless the
  entry records an OS.
- The environment probe after an env write deliberately still reads `vscode.env.shell`: it asks what
  the person's OWN next terminal will see.

### Typed lines and environments: the rules of the review of 2026-12-06

Six holes measured in the released build, each closed at its one road in (tests in `sshLineInteractiveBash`, `runPlanQuoting`,
`programLookup`, and the T-numbered cases of `sshCommand`, `hostShell`, `scriptRender`, `agentUseActions`, `envApply`).

- **One word rule per POSIX line** (`sshCommand.posixWord`, over `hostShell.quoteFor('posix', …)`). A typed line is read by an
  INTERACTIVE shell, where `!` is history expansion even inside double quotes (`bash -c` never shows it; the pty test types the line
  into `bash -i` through `script -qec`, and its companion proves the old spelling does run there). A word is bare only when it holds
  letters, digits and `. _ : @ / = + , % -`, double-quoted only when it also holds a space or `~` (a key path), and otherwise ONE
  single-quoted word. The key path, pin file, jump value, forwards and destination all go through it. A jump host whose login holds
  `$` or a backslash is refused (`sshOptions.refuseHop`).
- **Script variables** reach a child only through `scriptRender.exportedVars`: the row is enabled, its name is an identifier
  (`envBinding.isValidEnvName`), it is not in `reservedEnvNames.ts` (ONE list: shells, search paths, the loader, interpreter
  options, program-launching hooks of git/ssh/pagers, tool roots; matched without case) and the body's text holds `${NAME}` (anywhere: a comment or a string counts). Env
  bindings are WINDOW-wide and are held to an ALLOW rule on top of the list (`envBinding.isBindableEnvName`): the default `ENV_…` name
  or a name ending like a secret's (`SECRET_ENDINGS`; `CONNECTION_ENDINGS` for the connection field only), and no hook-like word or
  prefix (`reservedEnvNames.isHookLikeBindingName`). `envApply.planBinding` withholds the rest with its own reason, by name, and writes
  nothing; a stored binding refused now is reported, never dropped. A script row stays identifier + enabled + named as `${NAME}` in the body's text + not reserved. What a person approves is
  `scriptTrustText` (body, language, exported NAMES — never values) or, for a terminal entry that records a system,
  `commandTrustText`; a script with no variable and the default language keeps its old text, so older approvals hold. Every road
  that runs a recorded line takes its approval text from `commandTrust.trustTextOf` / `commandTrustText` (folder run, chain steps, VPN
  launcher, the bridged server terminal job) or `remoteLaunch.trustLineFor(…, terminalOs)` (ssh-linked rows), so the system alone changes it.
- **Run with Secrets**: a POSIX reference is `"${NAME}"` standing alone and `${NAME}` inside the person's own double quotes
  (`runPlan.rewritePosixRefs` follows the quote state), so a value never leaves its argument. The cmd family is refused
  (`cmdReaderRefusal`: `%X%` expands before parsing). Where the values are known, `legacyNativeValueRefusal` refuses a value with `"`
  (or a space and a final backslash) for EVERY PowerShell (`hostShell.isLegacyPowerShell`): before 7.3 the argument rules are the old ones, and from 7.3 a profile can set `$PSNativeCommandArgumentPassing` back to `Legacy` where nothing here can see it, so no version is trusted and none is read (the version probe was removed). `hostShell.nativeArgumentMode` is `legacy` for any `powershell`/`pwsh` and `current` for anything else. Both roads that resolve a command's references (Run with Secrets and the bridge's laptop command) ask `runPlan.commandReaderRefusal` first: the cmd family refused, a POSIX reader's reference positions checked, before any value is read or a process starts.
- **A WSL window pins `/bin/sh`** for composed lines (`hostShell.composedShellFor`, `pinnedTerminal`); another computer's window keeps
  its default and stays refused. The extension host runs on the Windows side and cannot probe the distribution, so `composedStartWatch.watchComposedStart`
  watches the terminal: one that ends with a failure code within a few seconds (`wslShellStart.failedToStart`) gets an error naming the
  distribution (`remoteWindow.windowSide`) and `/bin/sh`, with *Retry* where the caller can run again (the password road).
- **A win32 word with a space that ends in a backslash** is refused by `buildSshCommand` (`endsInBackslashAfterSpace`).
- **Control characters** (`controlCharacters.ts`, one module): a word of an ssh line holds none (`buildSshCommand` gives no line, every platform); a typed line holds no editing control (`typedLineRefusal`, checked where the line is typed: `sendPinned`, `terminalGuard.typed`, the chain step); an agent's one-line field and the form's key path refuse one. A terminal's line editor acts on Ctrl-U, Ctrl-A/K and DEL whatever the quoting.
- **Where a reference may stand** (`posixRefScan.scanPosixRefs`): one scan that follows `'…'`, `"…"`, `$'…'`, backslashes, comments, here-documents, backticks and `$( )` levels. Outside quotes `"${NAME}"`, inside double quotes `${NAME}`; anywhere else (`posixReferenceRefusal`) the run is refused before any value is read. `shimValueRefusal` refuses cmd syntax in a value for a program not provably an exe (`.cmd`/`.bat` are re-read by cmd.exe).
- **Starting shells and tools** (`programLookup`): `shellProgram` (a shell by bare name or `true` becomes its absolute path), `spawnProgram`, `systemProgram`, `system32Tool`, `isAbsoluteWindows` (a drive or a share only), `pathOf` (`Path` first). No PowerShell version is read or trusted (`pwshVersion` was removed): every `powershell` and `pwsh` is `legacy` for the argument rules, whichever shell the window pins, and a PowerShell-LANGUAGE script is judged by its interpreter (`scriptRunPlan(…).command`), not by the pinned shell.
- **The shell of a chain** (`chainShell.chainShellOf`): native, the WSL window's `/bin/sh` (ssh steps only; any other step beside one is refused), or the default profile.
- **One line for the reference roads**: `runPlan.joinedLine` joins the command and its arguments; `commandReaderRefusal` judges, and `buildCommandLineWithRefs` rewrites, that one text. `posixRefScan` refuses a `case` or a `)` inside `${…}` in a `$( )` (it cannot follow them) when a reference is present; `shimValueRefusal` refuses a line that starts more than one program for a secret with cmd syntax.
- **Third review round (PR #467, nineteen new threads; the code threads in `runPlanQuoting`, `recheckRoads`, `secretsRoadsReview`, `sshRoadSecrets`, `bridgedRun`, `sweepAfterInit`, `binaryInstallKeepsOld`, `folderRunPickerPage`).** `posixRefScan`: `<<<` is one operator (a here-string has no body), a here-document delimiter is unquoted over the whole word (`E"OF"`, `\EOF`), a `#` after an escaped space is part of the word and not a comment, `$(( … ))` refuses only a reference INSIDE it, and the search for the `}` of a `${…}` runs once per opening and is remembered (a text with no `}` was scanned again at every character). `runPlan`: `valuesInLine` — the argument-mode and shim checks judge the values of the references that stand in the executed line only, never a disabled row's; `commandReaderRefusal` asks cmd.exe about a line only when it holds a reference; `cmd.exe` itself (any path, any case) is never "provably an exe" because it re-reads its arguments; a PowerShell call operator before one static program path names that program. `runCommands`: the cmd.exe refusal moved from the job to the local road (a linked entry runs over ssh whatever this computer's default profile is, and a line with no reference says "no reference"). Activation: the env sweep runs after `await storage.init()` (before it, a sealed tree reads as empty and the fault is cached). `binaryInstaller` stages the new file beside the old one, makes it executable and only then renames it into place. The folder picker shows `commandTrust.trustTextOf` of a local row (the recorded system included), and types the line alone.
- **Fourth review round (PR #467, thirteen threads; tests `powerShellProgram`, `posixRefScanRound4`, `typedLineRound4`, `binaryInstallKeepsOld`, `bridgedRun`, `secretsRoadsReview`).** `powerShellProgram.programTokenOf` is the ONE reader of the program a PowerShell line starts (`runPlan.shimValueRefusal` asks it): a quoted word is read by PowerShell's rules (a pair of quote characters of one kind is one quote; the ASCII and curly quotes of `hostShell.POWERSHELL_*_QUOTE_CHARS`), and is `ambiguous` — refused, never guessed — when it holds an expansion, a backtick or a mixed pair, is followed by more text, or never closes; a bare word must hold none of `; & | ( ) { } , @ $`, a quote or a backtick. `startsAnotherProgram` scans what follows with the quoted spans skipped (a `;` in `'a;b'` is data), and treats `"$( )"`, a here-string and an unterminated quote as a second program. `runPlan.refsStandingIn` (leftmost, longest reference at a place) is the one list of the references of a text: `valuesInLine`, `valuesInTexts`, `commandHoldsReference` and every non-POSIX rewrite (`replaceRefs`) use it, so a reference that is the start of another is neither judged nor substituted for it. `runPlan.shellReaderRefusal` adds an unknown shell (empty `vscode.env.shell` on win32: read as PowerShell, started as cmd.exe) to the cmd.exe refusal; `commandReaderRefusal` and the local early refusal both ask it. `posixRefScan`: the pending here-documents and the plain parentheses belong to a `Level` (a `$( )` newline does not start the outer line's document; `)` ends a word, except the `)` of `$( )`, `a=( )` and `<( )`), the delimiter reader drops a backslash-newline, and `refAt` is asked only where the text starts with the references' common prefix. `binaryInstaller.placed` renames the staged file with `fs.promises.rename`, never the editor's overwriting rename (it deletes first). The scan after a PowerShell program fails closed on structure it does not follow (review of 2026-12-11): any line break anywhere (CR, LF, NEL, LS, PS) is another program, `--%` and `<#` outside quotes are refused, and a `#` comment outside quotes ends the scan, so an apostrophe in a comment or in a `--%` line never opens a quote that hides a second command (T59).
- **Bindings**: `envApply.settleReadings` passes each name's field to `exposeEnv`; `envCollectionSweep.boundFieldsOf` and `envCollectionRef.sweepAgainstStoredBindings` sweep the window environment by the field that binds a name. *Copy Command* on an ssh entry copies `remoteLaunch.sshLineOf` alone (`copyOfSshLine`).
- **The collection** (`envApply.exposeEnv`) judges every name; `envCollectionSweep` clears, at activation, persisted names this build refuses and says them. `trustMarker.trustSafe` makes the facts' marker unforgeable in an approval text.
- **CWE-426**: `sshExecRunner.runBounded` starts every shell-less child through `programLookup.spawnProgram`: on Windows a bare
  name becomes its absolute path out of the absolute folders of `PATH` (never the current folder), or the start fails as missing. The one other child, the unpacking of a downloaded archive, goes through `archiveExtract.unpackArchive`, which runs
  the system's own `tar` by `programLookup.systemProgram` (system folders only, never `PATH`).
### VPN start and stop

`vpnCommand.ts` (pure, `vscode`-free) composes the line; `runVpn` in `vpnRun.ts` writes the config
out and shows it in a terminal pinned to the host's shell (above). `runVpn` returns whether it started
anything, and the agent's `creds_vpn_up` reports that value — it used to be told "opened" about a
refusal the person saw as a warning.

**A launcher of your own (issue #103).** `vpnLauncherEntityId` names a same-account Terminal entry
(*Started by*, a `<select>` like the SSH key picker; candidates from `collectLauncherCandidates`).
`vpnLauncherRun.ts` then runs THAT entry's command instead of the built-in composition: its OS is
checked first, its line is confirmed once per exact TEMPLATE (the substituted path contains the
process id), the dependency chain the VPN and the launcher ask for runs and is awaited, and only then
is the config written — under `launcherConfigFileName`, which keeps a plain uploaded extension — and
`{config}` replaced by its path quoted for the shell that reads it (`vpnLauncher.ts`). A launcher
makes ANY VPN type startable, so `:vpnrun` comes from `canStartVpn`. Stop with a launcher explains
where to stop it; the extension does not guess a process. A launcher that no longer exists falls back
to the built-in one with a warning. The reference is stripped from a share and remapped on import.

On macOS the launcher probe also checks the Homebrew `sbin`/`bin` directories (`vpnExec.ts`), and the
install offer is a `brew install` recipe (`toolCheck.ts`) — a Mac is no longer "a Linux without apt".

**Elevation is deliberately the OS's.** Both tools create a network interface, which an editor
extension cannot be granted, so the command is *shown* and the prompt is UAC (`Start-Process -Verb
RunAs`) or `sudo`. Nothing is elevated silently and the line is on screen before it runs.

Three constraints that are encoded rather than remembered:

- `wg-quick` derives the interface name from the **file** name, and the kernel's `IFNAMSIZ` caps it
  at 15 characters — so `vpnTunnelName` sanitizes and truncates, and `materializeVpnConfig` takes a
  file name instead of using the entity id.
- The config lands in the same `keys/` directory as materialized SSH keys, so the existing purge on
  activate and deactivate covers it. On Windows the `0600` mode is advisory; the NTFS ACL of the
  extension's storage under the user profile is what actually protects it.
- **Stop never needs the vault.** A locked vault must not be able to strand a tunnel that is up,
  which is why only start re-materializes the config and stop works from the tunnel name.

Only WireGuard and OpenVPN get a built-in launcher — the tree adds `:vpnrun` to `contextValue` for
those, and for any VPN that names a launcher of its own (above). IKEv2 and L2TP are OS-level
profiles; without a launcher a button for them could only ever explain itself.

#### Paired tokens, where an action has two directions

Three places need to offer one of two opposite items rather than one item that toggles, and each
spends **two** tokens on it: `:agenton` / `:agentoff` for the SSH agent, and `:bridged` /
`:nobridge` for the Remote Bridge. A single token would leave the other item needing "ssh AND NOT
bridged", which VS Code expresses awkwardly and which shows **both** items on any row whose value
is stale.

The bridge pair exists because of a defect a live click found: *Open Remote Bridge…* kept that
title while a bridge was running — the command toggled and the label did not — so somebody looking
for *Close* found nothing, and had to click *Open* on an open bridge to reach a quick-pick hidden
behind it. That is durable status (rule 8) inside a tree: the only place a row can show its state
is `contextValue`, so the provider asks `isBridged` per row and never caches it.

**The refresh is the load-bearing half.** It runs on open, on close, and in `SshBridgeManager`’s
`onEnded` callback — the case that decides whether the label is honest, because a bridge that dies
by itself must take its row back to *Open* rather than leave *Close* offered for something that no
longer exists. A row whose state went stale between render and click is told so ("it had already
ended") rather than told a bridge was closed that was not.

**The bridge's `ssh` and its key file (N16).** The spawner is `bridgeSpawner` in `bridgeSpawner.ts`, no longer a function of `activate`.
`exited` of a bridge's process settles on the child's `'exit'`, and also, with `null`, on the `'error'` of a child that never started
(it has no `pid`; `spawn ssh ENOENT` is one): a start that fails ends the bridge like any other end (`onEnded`, the row back to *Open
Remote Bridge…*), where it used to stay *bridged* until the window ended. The `'error'` of a started child (Node emits one when a kill
fails) settles nothing. Every `'error'` is handed to a reporter that `extension.ts` points at the diagnostic log (`describeBridgeError`:
one sentence and the text of the error, never the argv, which names the key file). `openRemoteBridge` hands the key file it wrote to the
bridge: `withWrittenKeyUntilExit` (`writtenKey.ts`) attaches one continuation to the process's `exited` that deletes it, and deletes it
at once when nothing was started or the start throws. `writtenKey.ts` is the one place where the rule "the caller that got
`materialized` deletes it when no `ssh` of its own will read the path again" is written for these three roads. The same two guards own a second file of the call, the pin file (G1): the saved host key of the entry, written by
`writePersonPin` (`personPin.ts`) as `known_hosts-<entry id>-<uuid>` through `materializeKnownHosts` with a suffix. Each guard
takes the pin writer as a required parameter, calls it inside its guarded span and only for a credential that is `ok`, and
hands the road ONE value (`CallAuth`): ready, with `knownHostsFile` when the entry has a saved host key, or refused. On the
three roads the answer of `resolveExecAuth` has no name: it is the first argument of the guard. An entry with no saved host
key (none, an empty one, one of white space) writes nothing and runs as before. A saved host key that is there and cannot be
used (the text is no host key, or the host forms no known_hosts line) is a refusal with a sentence in the form of the login:
a key entry is sent to Connect SSH, a password entry is told that there is no safe repair yet. A pin file that cannot be
written is a refusal too. On a refusal no connection starts (a cold window runs the local `ssh -V` first). The pin file is deleted where the key file is, by the same `finally`
and the same one continuation, whether or not a key file was written, and only a path that the writer returned in this call
is deleted. Each of the four argv calls of these roads names the file (E1.S3, the paragraph B10). The bound that stays: a
started `ssh` whose `kill()` fails and that never exits keeps its key file until the purge of the window's dispose or of the next
activation; `stop()` drops the row before the kill, so nothing retries it.

**The bridge's `ssh` and no connection sharing (G2).** Written 2026-11-17 (`research/PLAN_bridge_no_connection_sharing.md`, S1 and S2; S3 is this text). A bridge is closed by killing the process
that was spawned (`SshBridgeManager.stop` and `dispose`), so that process must BE the connection that holds the `-R` forward. On a laptop whose
`~/.ssh/config` has `ControlMaster auto` and a `ControlPath` it was not: the spawned `ssh` handed the forward to a master, a detached process, and exited
with 0 about half a second after its start; the kill hit a pid that was gone, the forward went on being served, and `onEnded` ran at once, so the row went back
to *Open Remote Bridge…* (that last step read from the code, not driven). `NO_CONNECTION_SHARING` in `sshExecCommand.ts`, the only file that spells it, is the
four words `-o ControlPath=none -o ControlMaster=no`. `FIXED_OPTIONS` of `sshBridge.ts` ends with it, so in `buildBridgeArgv` it stands after the authentication
words, before the host-key words, `-N`, `-R`, every word of `options.extra`, `-i`, `-p` and `--`: `ssh` takes the FIRST value it is given, so a caller's own
sharing word in `extra` comes too late (`ssh -G`, OpenSSH 10.2p1: with a second pair after the two the result is still `controlmaster false`; before them,
`controlmaster auto`). `ClearAllForwardings=yes` is NOT shared with the tunnel: it clears the forwards of the command line too and the tunnel would lose its
own `-R`. Every run of `buildSshExecArgv` holds the two words exactly once, whatever `bridged`, `auth`, `noTty`, `ownAgent`, the jump, the pin or the key say, in the
place where a bridged run has its six; the six stay as they were, in the same order (`BRIDGED_SSH_OPTIONS` is built from the constant). The five call sites
pass nothing new. The person's own terminal (`sshCommand.ts`) and the shared composer (`sshOptions.ts`) are not changed: *Connect via SSH* may share.

*What was measured, and under which conditions.* OpenSSH 10.2p1 for the client and for an `sshd` unpacked from the distribution's package and run by the user;
loopback; one user; a client config with `ControlMaster auto`, a fixed `ControlPath` and `ControlPersist`; key authentication and a pinned host key. Without
the two options: the spawned `ssh` exits with 0, a detached master holds the forward and `stop()` changes nothing; with a master already up the tunnel, with a WRONG
key and a WRONG pin, rides it (exit 0, the forward served, the `sshd` it names sees no connection); a key file with a passphrase that no agent holds, in a run,
"works" through the master. With the two options: the forward is served while the `ssh` runs, no control socket is made, `stop()` ends the `ssh` and the forward is
not served after it; with a master up the call reaches the `sshd` it names and fails on the wrong pin (`Host key verification failed`, 255) and on the wrong key
(`Permission denied`, 255). Each option alone, in that rig: `ControlPath=none` alone passes every leg; `ControlMaster=no` alone keeps the `ssh` from becoming a master
and does not keep it from joining one. So the first is the protection and the second is belt and braces, and both stay. The proof is section 9 of
`scripts/ssh-agent-itest.cjs` (`scripts/itestNoSharing.cjs`, ten legs, 42 checks; `research/module_tests.md`, *The extension's own ssh calls share no connection (G2)*).

*What a person sees.* Only a person whose `ssh` config shares connections sees any change. A bridge closes when it is closed: the row stays *bridged* while the tunnel runs
and no master is left behind by the extension. Each call logs in by itself, so a credential that needs a person fails on EVERY road of the argv builders, not only the
bridge: a key file with a passphrase that no SSH agent holds, a typed second factor and a security-key PIN used to work through a master the person opened, and now
fail with `Permission denied` (`BatchMode=yes` for a key entry; a stored password is still answered by the askpass script); a key without a passphrase and a stored
password work on every road (leg P-I1 and the control of 1.1). A key that an agent holds works only where the call keeps the host's `SSH_AUTH_SOCK`: plain `ssh:exec`
(`creds_exec`) and the bridge's own calls do, *Run with Secrets* over SSH and the agent's linked run (`ownAgentOnly: true`) do not: both remove the inherited variable from the child environment (`E3_INHERITED_DROP`, `sshProgram.ts`, applied at
`sshRoad.ts`/`maskedTerminal.ts` and at `childEnv` of `sshUseActions.ts`), so the host's agent is not passed on, and the extension's own agent can be present only when the entry forwards the agent. This is the variable, not a wall: an `IdentityAgent` in the person's `ssh` configuration takes precedence over `SSH_AUTH_SOCK` (ssh_config(5); `ssh -G` shows `identityagent` with the variable unset or set), so that agent can still be used, and the help says "unless your SSH configuration names one with IdentityAgent".
Leg P-I2 sets `SSH_AUTH_SOCK` in the run's environment itself, so it shows what `ssh` does with an agent, not what these roads give it. The help of *Remote Bridge*, *Secret references and masked
runs* and *What an agent can and cannot do* says so in five languages. A bridge that cannot log in now ends at once (exit 255) where it used to ride a master.

*The limits.* The hop legs: `-J` makes `ssh` start a nested `ssh` for each hop with `-l`, `-p`, `-F` and `-W` only, so a hop can still join or start a master (follow-up H1 of the
plan). `git` over SSH for a vault remote (`GIT_SSH_COMMAND`, `gitRemote.ts`) names no sharing option (H2). An extension host that is killed runs no `dispose`, and the
`ssh` it started goes on holding the forward, with or without sharing (H3). Not measured: a host over a network (each call adds one login), Windows (`ssh.exe` of
OpenSSH_for_Windows_9.5p2 resolves the two options as the Linux client does under `ssh -G`, by hand; whether Win32-OpenSSH shares at all is unverified) and macOS, a password
entry, `ControlMaster` values other than `auto`, an older OpenSSH.

**A third token that is not a pair: `:signwindow`** (#197 E2.2). It is on an SSH key row only while the agent's window for that key is open, so the menu offers *Ask for Every Use Again* exactly then (`viewItem =~ /:signwindow/`, once as the row's inline button and once in the context menu). It is live state like `:bridged` — the provider asks the manager per row (`signWindowLabel(accountId, nodeId)`, a non-optional hook with a default) and never caches it — and it is never the persisted `:agenton`. The same hook gives the grey description its last part, *signs without asking until 12:10*; the manager's expiry timer, not a clock in the tree, repaints the row when the window ends. That text is live state, so it is not part of what the tree filter matches.

### Pasting a command

`commandParse.ts` splits a pasted line into a verb and argument rows; `helpText.ts` reads what each
flag means out of the tool's own `--help`; `helpLookup.ts` runs it. The split is the inverse of
`buildCommandLine` and a round-trip test asserts it: a parse that silently changes a command would be
worse than no parse.

Where the verb ends is a guess with no signal to settle it — `aws sso login` and `docker run nginx`
are indistinguishable — so the rule is "subcommand-shaped tokens, at most three", and the answer
lands in an editable field rather than being applied invisibly.

**What may be executed.** Reading a description means running a binary named in a text field, and a
*shared* entry is exactly where a hostile one would come from. `isProbeSafe` therefore whitelists:
every word must be letters, digits, and the few marks real tool names contain. Anything with a shell
metacharacter is never run — which also sidesteps the Windows problem that `aws`, `npm` and
`terraform` are `.cmd` shims Node refuses to spawn without a shell. `credSshManager.readCliHelp`
turns the whole lookup off; rows still split.

Two defects here were found only by running it against real tools after every invented case passed:
a usage synopsis served as a description (`git commit -m` → `[--allow-empty-message] …`), and a
wrapped description truncated at the first line break (`docker run --rm` → "Automatically remove
the"). Both now have tests built from the real output.

### Small shared utilities (audit A1)

`describeError.ts`: the error-to-sentence rule (`Error` → its message, anything else →
`String(...)`) that 21 call sites carried inline and two files had grown named copies of —
`backupManager.describeUnknown` even special-cased `BackupError`, which extends `Error`, so
the case changed nothing. `StorageManager.exportSecretsFor(accountId, ids)`: the seven-kind
secret walk the external export used to hand-roll beside `exportBundle`'s own walk; absent
kinds are absent keys, entities without secrets keep their slot. (`sshUseActions.ts` still
carries two inline ladders — owned by a parallel work stream at extraction time.)

### The `vscode`-free rule, applied late

`entityText.ts` (the details block / `Copy All`) and `sshCommand.ts` (the `ssh` line) were carved out
of `dialogs.ts` and `terminalManager.ts` because of a bug, not for tidiness: a terminal entry
rendered its name and nothing else in the viewer and in `Copy All`, and neither could be tested
where it lived. An entire entity kind was missing from both and no suite could notice. The
regression test exists because of the move — which is the argument for the rule generally.

### Snapshots: two settings, both per-account

The folder (`accountBackupPaths` → `backupLocation`) and the schedule (`accountBackupIntervals` →
`backupIntervalHours`) are shaped identically and set from the same account menu — *Set Backup
Location…* and *Set Backup Schedule…*. Per-account because the menu item sits on an account, and a
schedule set there that silently changed every other account is a worse surprise than no menu item.

`describeInterval` / `INTERVAL_CHOICES` live in `backupSchedule.ts` (pure): the setting is in hours
because a timer needs hours, and nobody picks a schedule by thinking "168". The scheduler's own
`onDidChangeConfiguration` listener restarts it, so writing the setting is the whole of applying it —
there is deliberately no second `reschedule()` path.

### `Backup to NAS` and the key wraps

`backupPlan.ts` decides how a vault file may be written, and it exists because the answer was wrong.
`backupToNas` asked for a master PIN and wrote the PIN-only v1 envelope — over **the same file the
sync transport uses**, since both take the name from `planBackupFileNames`. A vault with a security
key registered came back as one without: the wraps were overwritten, silently, and the key stopped
opening it.

`backupWriteMode(existingRaw)` reads what is in that file, keyed off a **security-key** wrap (not "any
wrap"). `wrapped` → a webauthn slot is present, so the backup is opened through the vault's own key
slots (`VaultKeys.unlock` + `VaultKeys.encrypt`) and its master IS the sync vault's master — safe to
share the per-account key cache. `pin` → no vault yet, a legacy v1 file, or a v3 backup with only a
pin-wrap: opened by its **standalone backup PIN** through a self-contained `wrapPinVault` /
`unwrapWithPin`, never through the cache (which is keyed per account and would otherwise shadow the sync
master with the backup's freshly-minted one). **Unparseable content returns `wrapped`** — the
non-downgrading answer. Since the v1 retirement, the `pin` path writes **v3** (a pin-wrap under the
backup PIN), so backups upgrade on their next run; a legacy v1 backup still restores with its PIN.
Dated snapshots copy the sync ciphertext and never touch a key, so they are v3 whenever the sync vault
is.

### Security keys: the envelope arithmetic is its own module (audit A1)

`securityKeyOps.ts` (pure, `vscode`-free) computes the NEXT envelope for Add/Remove Security
Key; the two handlers hold only the ceremony and the conversation. Four regimes, each a unit
test against the real crypto (`securityKeyOps.test.ts`): add-to-wrapped adds a slot around the
SAME master (the PIN keeps opening it); add-to-legacy refuses without a PIN, else upgrades to a
fresh master under PIN + key; remove-last-key re-keys so the removed key and every stale backup
holding its wrap stop opening future versions; remove-one-of-many drops the slot, re-signs
around the same master, and reports `rekeyed: false` so the caller says out loud that existing
copies stay openable.

### Security keys: the RP ID is ours, not every local page's (0.81, security-tail item 1)

WebAuthn scopes a credential by RP ID *string*. Under the bare `localhost` every local page on
every port could ask the key for this vault's PRF secret, with the `credentialId` and `prfSalt`
sitting in the envelope in plaintext by design. Since 0.81 the loopback page is served as
`http://creds-for-devs.localhost:<port>` — loopback per RFC 6761 with no DNS setup, measured in Edge
151 with a YubiKey on 2026-08-28 (secure context, `create` and `get` with PRF) — and that name is
the RP ID (`webauthnRp.ts`: `CURRENT_RP_ID`, `LEGACY_RP_ID`).

An existing credential cannot follow, so a wrap carries `rpId` and one WITHOUT it is legacy.
`keyAssertionPlan` (`keyWrap.ts`) asks per RP — the current one first, the legacy one only when
legacy wraps exist and the first ask was refused rather than cancelled (`WebAuthnError.final`).
When a legacy wrap opened the vault, `VaultKeys.onLegacyKeyUsed` tells the host, and the host offers
a re-registration as a notification (`securityKeyAdd.ts`): the same flow as *Add Security Key*,
ending in `envelopeWithMigratedKey` — the new wrap goes in and the legacy one comes out in ONE
envelope, so no written state has fewer openers, and the PIN wrap is never touched. The old
credential stays on the key (an authenticator cannot be told to drop one from here) and simply
opens nothing.

### Security keys: the user handle must be stable

A discoverable ("resident") credential is keyed by `(RP ID, user.id)`. `RP_ID` is fixed, so `user.id`
carries the whole identity — and it was 16 random bytes minted at each registration, which meant
re-registering an account never replaced its own credential. It added another. A YubiKey 5 holds
about 25, cannot be told to drop one from here, and a full authenticator **refuses `create()`**,
which presents as the dialog reappearing.

`webauthnUserHandle(email)` in `cryptoUtils.ts` is now that identity: SHA-256 of the lowercased
email, so the same account replaces its own slot from any machine. Hashed because `user.name`
already carries the readable address; the identifier need not be reversible too.

### Seeding defaults needs evidence, not silence

Sign-in pulls the remote vault, quietly, before deciding whether to create the default folders — and
swallows failures, which on a fresh machine is the *normal* outcome because no sync PIN is stored
yet. An empty local tree then looks exactly like a brand-new account, so the defaults were created;
the next successful sync brought the account's real folders, whose ids differ, and the merge kept
both. Two `db`, two `vpn`, two of everything.

`RemoteState` (`no-location` | `empty` | `unknown`) is the missing third input to
`shouldSeedDefaults`. `probeRemote` answers it **without decrypting**: a vault file that exists is
proof the account has a structure, and that is the entire question — being unable to open it yet is
the ordinary state of a machine that has just signed in. Unreachable counts as `unknown`, never as
`empty`.

The seeded flag is also claimed before the first `await`, so two concurrent sign-in flows cannot
both pass the guard.

### Env bindings: names travel, values never do

`envBinding.ts` (pure) + `envApply.ts` (the collection writer). A secret field can be exported into
VS Code's environment variable collection — injected into every integrated terminal opened
afterwards, persisted across reloads. The binding's NAME lives in `EntityMetadata.envBindings` and
syncs (it is not a secret); the VALUE is written only locally, from this machine's SecretStorage, on
save or via the viewer's `Set` button. That button exists because the collection can be lost with
the extension's storage — recovery must not require re-saving the entity. `staleEnvNames` is why a
renamed or disabled binding is deleted from the collection on save instead of surviving forever —
with the guard that a name another field still binds is not deleted.

The viewer shows env UI **only for fields whose binding is on**: the name, a copy-name button, and
`Set`. Default name shape: `ENV_<ENTITYNAME>_<FIELD>` (`defaultEnvName`), minted in the form when
the toggle is switched on and editable after.

**The save says what it did, and the PIN outranks a binding (issue #48, 2026-09-12).** Not a Linux
defect — the report's `.bashrc` expectation is out of design, and no platform branch exists on the path
— but a real one: both save paths discarded what `applyEnvBindings` returned, so a written binding was
silent and a withheld one — an entry created with a PIN and a binding — was skipped without a word,
while the viewer's `ENV` button handled the same case correctly. Now:
`applyEnvBindings(env, storage, accountId, details, staleBefore?, values?)` takes an optional
`EnvValues` — `heldEnvValues(result)` (`envBinding.ts`), the password, private key and connection string
the form just carried — and answers an `EnvApplyResult` `{ written, withheld: [{ name, reason }] }`: the
loop reads through `FieldReading` rather than `valueOf`, so a woven password or a PIN-locked field is
collected with the policy's own sentence instead of dropped.

*The PIN decision (code round, gemini, 2026-09-12).* The first fix applied a create's bindings BEFORE
`applyCreatePin`, from the held plaintext, so that the variable would be written — and `boundReading`
consulted only the woven refusal before using a held value. That was a PIN bypass: a PIN-protected
entry's secret went into the collection, where every later terminal in the window read it without the
PIN, against the form's *"PIN — on"* banner and the `entity-pin` help. **A PIN-protected entry writes no
environment variable.** The seal runs first again (`treeMutationCommands.ts`: `applyCreatePin`, then
`applyEnvBindings` — the pre-plan order; and since 2026-10-01 the additions themselves are already
written sealed, through `entryWriter.writerForNew` (`pinOnCreate.writerForNewEntry` until the
typed-secrets plan's E2), so the order is about the mark the bindings read rather than the wrap), and
`envApply.bindableFieldReading` is the ONE reading every road asks: the woven refusal from the entry
(`automaticRefusal`), then the value opened by `secretOpener.automaticOpener` — the PIN refusal from the
value's own wrap and the entry's mark, and since E2 a damaged wrap withheld as damaged — read through
`fieldReadingOf`. `automaticFieldRefusal(details, field, stored)` is the same policy as one sentence for a
stored string in hand — a third policy goes there and into the opener, not at a call site.
`boundReading` takes the stored reading first and lets a held value stand in only when that reading is
not a refusal, so a held value never outranks the policy wherever it came from; the withheld name
carries the same sentence the viewer's `ENV` button says.

*Three more ways a binding used to lie, from the same round.* **An empty box is not a held value.**
The form uses an empty field to mean "keep what is stored" — `wovenSave`'s first row keeps the
password and its mark for an untyped one — so `heldEnvValues` carrying `''` through would out-rank
storage and write an EMPTY variable, reported as written: editing an entity's URL would silently blank
its bound password in every terminal opened afterwards. `carried()` drops it and storage is read for
that field exactly as before. **A key this build does not know is said, not thrown.** `envBindings` is
metadata and SYNCS, so a newer build's field name lands here as a key the held-value table has no
entry for — and calling that entry threw `HELD[field] is not a function` in the middle of a save.
**A name no shell can read is said too**: `isValidEnvName` already existed and the form has always
used it, but a name from an older build or a hand-edited vault reached `replace` unchecked.
`planBinding` decides both before anything is read, and each answers with a sentence naming what is
wrong — because a binding that is on screen and does nothing, silently, is the shape of #48 itself.

*What the automated reviewer on PR #78 added after all of that.* **A binding that stops being readable
takes its variable with it.** `staleEnvNames` covers the name that stopped being BOUND; the other half
is the one with a secret in it — the name is still bound and the value behind it has become unreadable,
because the entry was given a PIN, its password was woven, or the secret was cleared. The collection
persists across reloads, so the last value sat there being handed to every terminal opened afterwards
while the notice said *"withheld"* about a variable that was very much still set. Anything that is not
a `value` now deletes the name. **And the decision is per NAME, not per binding**: nothing stops two
fields naming the same variable, so `settleReadings` collects every reading first, writes each name
any binding can write, and deletes only a name NO binding can write — the earlier per-binding loop let
`Object.entries` order decide whether a readable password survived an unreadable sibling that shared
its name. **The `pinProtected` mark is consulted after all**, alongside the wrap. The wrap inside the
value is still the truth and is still asked first; the mark catches what the wrap cannot — an entry
marked protected whose stored value is, at this instant, plaintext, which is reachable because the EDIT
path never re-seals ([PLAN_edit_reseals_a_protected_entry.md](PLAN_edit_reseals_a_protected_entry.md)).
Either signal refuses, which cannot under-refuse, and both say `pinGate.pinRefusalFor`'s one sentence.
This is defence in depth at one consumer and not the fix: the plaintext is still on disk for every
other reader. `rotateAction`/`sshExecAuth` still decide from the value alone.

What #48 called a defect was the silence, and
that stays fixed: the person is told the PIN won. `entityEditCommands.ts` passes the old bindings (stale
names still deleted) and the held values, so an edit writes what was just typed. The sentences are
`envApplyNotice.ts`, pure: *"$A, $B are set for NEW integrated terminals in this window.
Already-open terminals keep their old environment."* and *"$X was not written: <reason>"* per withheld
name; `envCollectionRef.showEnvNotice` is the `vscode` edge that shows them, on create, on edit and from
the viewer's `ENV` button, which also writes through the shared `exposeEnv`. It lives in
`envCollectionRef.ts` rather than `envApply.ts` on purpose: `envApply.ts` names `vscode` only in type
positions, so the import is elided and the module is pure at run time — `wovenPasswordForm.test.ts`
imports `automaticRefusal` from it with no stub, and one `vscode.window` call there failed that file at
load. The agent's `exportEnv` verb keeps answering `{ written }` — `EnvExportResponseBody` is a broker
contract the CLI and the MCP read — so a binding the policy withheld is not in that answer; widening
it is a contract change across three codebases and is recorded here as the open tail.

*A window whose terminals run on another computer (E1.1 of the scoped remote bridge, 2026-11-04).* In a
Remote-SSH, container or Codespaces window the collection feeds terminals that run on the REMOTE side,
so the value lands on another computer. The person's own binding is still written (owner decision 5)
and is now said: `envAppliedNotice(result, remoteName?)` adds, after any withheld sentences, *"$X
reaches another computer: the new terminals of this window run there (ssh-remote) … where any process
running under your login can read it. The value stays until you remove the binding through Edit in this
window; deleting the entry does not remove it."* (the plural for several names: "them"). Deleting an
entry applies no bindings, so the value stays; that is recorded for E4. It is in the notice and not at the `ENV` button because the notice is the one
sentence every surface that writes the collection says. The remote name rides `envCollectionRef` as a
module variable set beside the collection (`setEnvCollection(collection, remoteName)`), so stubs without
an `env` read as local; `windowKind` decides (`local`, `wsl` and an empty name say nothing). An AGENT's
`exportEnv` is refused outright in such a window: `credentialExportEnvAction({ …, remoteName })` answers
from `validate` — before the consent modal — `denied` (403) with the one stable `EXPORT_REFUSED`
sentence (`brokerProtocol.ts`), through the `code` a `validate` result may now name (absent, it is still
`invalid_request`). `denied` and neither `not_supported` nor `invalid_request`: `not_supported` is a 404,
which the CLI reads as "not this window" and, with no other window, as exit 93 for an entry that exists;
`invalid_request` tells the agent its own request was wrong. A 403 stops both clients' walks. The sentence
claims only that the value would land in another computer's terminals, and points at a stored command the
person already has; it does not say no secret leaves the vault's computer (a person may put a value on the
server) and does not promise that a `creds://` reference works in such a window (E3.S1's Run with Secrets over SSH is for a local window only). `exportRefused.test.ts` drives
it through the real broker on `/v1/use/exec`, `/v1/alias/exec` and the real `exportEnv` routes, and
`exportWiring.test.ts` reads `extension.ts` to hold that the window passes `vscode.env.remoteName` to both. Whether the persisted collection reaches
new remote terminals at all is the M4 measurement in `research/PLAN_remote_bridge_scoped_E1.md`, taken by a
person and not yet recorded. The form's row
label reads *"Expose … in new integrated terminals as env variable"* with `ENV_ROW_HINT` under every
row: written into every integrated terminal opened after saving, in this window only, never to a file,
never to a shell outside VS Code. `envSaveNotice.test.ts` drives the REAL create and edit handlers over
an in-memory vault with the real `protectEntity`/`lockSecret`, so "the entry IS sealed when the binding
is refused" is asserted by reading the stored value back and finding an envelope; `envApply.test.ts`
pins the withheld readings, the held-value-over-a-sealed-slot refusal and `automaticFieldRefusal`'s
three answers; `envApplyNotice.test.ts` pins the sentences.

### Attachments: one file, one image, per entity

`attachment.ts` (pure) owns the rules: an allowlist of document formats (PDF, Office, text, data,
archives) with the executable family refused even as the tail of a double extension; the popular
image formats; a 4 MB cap; and the mime map the preview needs. The `accept` lists and the webview's
inline regexes are derived from the same arrays — two lists that drift is a picker offering what the
save refuses.

Content is base64 in SecretStorage (`:attachment` / `:image` keys) and rides the same records as
every secret: `exportBundle` → sync merge (`copySecret`, winner's value) → `importBundle`, backups
and snapshots included. The display NAME sits in plaintext metadata (`attachmentFileName` /
`imageFileName`), the same trade `vpnConfigFileName` already made, so the viewer can label a row
without opening the vault.

One deliberate exception to "secrets never enter the webview": the image preview. A preview cannot
round-trip through the host, so the viewer receives a `data:` URI for exactly this one secret, under
a CSP whose `img-src` allows only `data:`. Preview starts at 200×200; each click doubles it, twice;
a third click resets.

### The plaintext-leak audit (0.50.0)

Every place a secret could be read without opening the vault, and what closed it.

| Was | Now |
|---|---|
| `substituteScript` baked variable VALUES into the body, and the body went to disk and into the viewer | `resolveScriptEnv` translates `${NAME}` into the language's own env read (`$NAME`, `$env:NAME`, `os.environ.get`, `process.env.NAME`) and returns the values separately, for the child's environment only. Consequence: a **fresh terminal per run**, because VS Code sets a terminal's env only at creation — the SSH password path already made that trade |
| a script could still print its own variables | `detectSecretPrints` — a narrow heuristic over the ORIGINAL body, asked once per exact content, ignoring the normal case of passing a variable to a tool. Advisory, never blocking: this is the user's own code |
| `runScript` had no trust gate while `runCommand` did | scripts now share `commandTrust`. Sync and Accept Share are first-class features, so "you wrote this yourself" is not true of a stored script either |
| `envProbe` echoed `NAME=value` — a bound private key went to scrollback in full | `NAME: SET (len=N)` / `NOT SET`, per shell dialect; an invalid env name is refused rather than interpolated into a shell line |
| `chmod 0600` on Windows, described in comments as protection | `fileAcl.restrictToOwnerArgv` + `lockToOwner` at all four secret-write sites: `icacls /inheritance:r /grant:r <owner>:F`. The inherited ACL grants SYSTEM and local Administrators full control of everything under the user profile — the wrong audience exactly where the operator is not the administrator. Measured on the operator's own machine before deciding |
| `installKeyToSystem` was silently permanent | says so, and `removeInstalledKey` is the way back |
| DB Connect put the connection string INCLUDING the password on the clipboard, silently | the message says it, and `Copy Connection String (no password)` (`withoutPassword`, textual so query-string options survive) is the companion |
| the 45 s clipboard TTL implied completeness | `secretClipboardTtlSeconds`, and the description states what no extension can control: Windows Clipboard History captures the value at copy time, and clearing the clipboard never reaches it |

One leak was **introduced and fixed in the same day** (0.48.0 → 0.49.1): the script viewer
rendered variable values unmasked into the webview. Recorded here rather than quietly
patched, because the invariant it broke — "the read-only viewer never receives secret
values" — is stated in this file, and a broken invariant that leaves no trace is one that
breaks again.

### Multi-select (0.51.0)

`canSelectMany` plus `selectionResolver.ts`, and the resolver exists for one constraint:
**VS Code evaluates a menu's `when` clause against the anchor row only**, never the
selection. So a folder can sit in a selection whose anchor was an entity, and a foreign
profile's node in one whose anchor was yours — the menu offers the command regardless.
Three rules, all tested: non-node rows out (counted), the anchor decides the profile
(others counted), and a folder swallows its own selected descendants at any depth
(silent — an ordinary shift-click, not a mistake).

Delete is **sequential and must be**: every storage mutator is an unlocked
read-modify-write of one array per account, so concurrency would drop deletions silently.
Export unions subtrees with no second dedup — the resolver guarantees no overlap, and a
defensive pass would mask a resolver bug instead of surfacing it. Share unions payloads
into the delivery batch that was already N-safe.

### The broker beyond SSH (0.52.0)

Five kinds joined the `(kind, action)` registry; `useActions.ts` and `credsAgentServer.ts`
needed **no change** — the seam worked as designed. `runBounded` was extracted from
`sshExecRunner` because none of its ceilings were ever ssh-specific.

| Kind | Action | Where the secret goes | Note |
|---|---|---|---|
| `script` | `run` | child env (`resolveScriptEnv`) | body ignored; content-trust required |
| `terminal` | `run` | none — no secret field | body ignored; the ONE `shell: true` caller, safe because no agent text is in the line |
| `db` | `query` | `PGPASSWORD` / `MYSQL_PWD` / `SQLCMDPASSWORD` | only host/port/db on the command line — argv is world-readable in the process list |
| `credential` | `exportEnv` | the env collection | answers with NAMES; narrow, and the consent text says so. Refused in `validate` (403 `denied`, `EXPORT_REFUSED`) in a window whose terminals run on another computer (Remote-SSH, container) |
| `vpn` | `up`/`down` | materialized config | opens the human's terminal — no headless child can answer a UAC prompt |

**MongoDB is refused, deliberately.** `mongosh` has no password environment variable and
its `--eval` runs in the same JavaScript interpreter that can read `process.env` — an
agent's "query" could print the password straight back. No SQL tool has that channel
because SQL cannot read an environment. A capability that leaks by design is worse than an
absent one.

`sshkey` is excluded: a key means nothing except attached to a host, and that host entity
already has `exec`.

### Re-shares, dates and history (0.53.0)

`shareOrigin.ts` — a **local** map keyed by *(sender address, sender's own entity id)* —
answers "is this an update of something I already accepted from them". The keying is the
whole design: letting the sender name a local id is precisely the attack the original
always-fresh-id rule was written against, so the map is ours and a sender can never
address an entry they never sent. Dismissing the Update/Keep-both dialog **leaves the
share in the inbox** — the decision needs a look at what is already there, and consuming
the item to ask would destroy the only copy of it.

`createdAt` is stamped in `addNode` and never moved by `updateNode`; both dates show in the
viewer and the edit form, and pre-0.53 nodes say the creation date is unknown rather than
inventing one.

`revisionHistory.ts` keeps **3** versions in SecretStorage — a replaced password is still a
password — recorded before an edit or an accepted update overwrites anything. Two limits
are documented rather than left to be found: **no attachments** in a revision (three copies
of a 4 MB file per entry costs more than the history is worth) and **history is
per-machine**, not in the sync bundle. Entries with history wear a theme-coloured icon; the
flag is cached on the provider because reading history means reading SecretStorage, which
`getTreeItem` cannot await.

### The tree remembers what was open (0.64.0)

It did not, in two opposite ways at once: an account row was built `Expanded` unconditionally and
a folder `Collapsed` unconditionally. So collapsing an account re-opened it and opening a folder
closed it — on the next repaint, which happens on every edit, every pulled sync and every
keystroke in the filter. It read as a tree that would not stay where you put it.

`treeExpansion.ts` (pure) holds the keying and the defaults; `ExpansionMemory` sits over
`globalState`, so it survives a reload and a reboot. Every expandable row now asks
`collapsible(element, defaultOpen)` rather than naming a state, which is what makes "the tree does
not forget" one rule instead of one per row kind.

Three decisions, each of which the obvious implementation gets wrong:

- **A map of key → open, not a set of open keys.** An account defaults to OPEN, so "absent from
  the set" cannot mean closed for it and open for a folder. Recording both answers is what lets a
  deliberately collapsed account stay collapsed; a set could only express that by inverting itself
  per kind.
- **The key is NOT `TreeItem.id`.** A folder's id carries the live filter term — it has to,
  because VS Code remembers expansion per id and a stable id would honour the collapsed state you
  left behind and refuse to open on a hit (see the filter section below). Keying the memory on it
  would file one folder under a different name for every term ever typed.
- **Expansion events are ignored while the filter is active**, because the term decides what is
  open then. Recording those would leave the tree shaped by a search nobody is running any more
  the moment the filter cleared.

A leaf answers `undefined` for its key rather than a key nobody would store, so a caller cannot
remember a row that has no twisty. The map is bounded (oldest first) — a key for a deleted entry
is inert, since ids are UUIDs and the key carries the account, but inert is not free.

### The tree filter (0.55.0)

`treeSearch.ts` is `vscode`-free and holds the whole semantics; the provider only routes.
The first root the provider returns is always `{ kind: 'search' }` — the filter row, above
the first account — and it is returned **unconditionally**, including when the filter hides
every other row. A clear button that vanishes with the rows it filtered out leaves no way
back but reloading the window.

What a term is matched against is the one decision with a security argument behind it. It is
the text the row already shows: name, folder type, user, host, port, db/VPN type, `command`,
`commandNote`, `sshKeyPath`, `scriptLanguage`. It is **never** a secret — not `password`,
`privateKey`, `vpnConfig`, `dbConnection`, `notes`, the script body or a script variable's
value. A filter over secrets is an oracle: it answers "does this password contain `Tr0ub4`?"
to anyone at an unlocked window, one keystroke at a time, without opening an entry and
without a line in any of the places a revealed secret is recorded. The rule is therefore
stated as: if the row does not say it out loud, typing it will not find it — and it is a
test, not a convention (`treeSearch.test.ts` asserts that no secret field is reachable by
any term).

Three behaviours that are decisions rather than side effects:

- **A folder is kept when a descendant matches**, and while filtering it renders `Expanded`
  with the term appended to its `item.id`. VS Code remembers expansion per id, so a stable
  id would honour the collapsed state you left behind and hide the hit behind a twisty.
- **A folder matched by its own NAME shows all of its contents** (`parentMatched`). Asking
  for "Passwords" and receiving an empty Passwords folder answers a different question.
- **The walk is cycle-bounded.** Nodes arrive by sync and by external import, so `parentId`
  is data, not an invariant; an unguarded recursion would hang the extension host rather
  than render a bad row.

The row is the field because the API has no alternative: a `TreeView` renders rows, not
widgets, so clicking it opens an `InputBox` whose `onDidChangeValue` sets the term live.
Escape restores the previous term (a cancelled search is not a lost one); the inline **×**
is contributed against `contextValue === 'credSearchActive'`, which is why the row carries
two different context values. `credSshManager.search` is also in `view/title` (`navigation@0`,
a green magnifier), so the filter is reachable from anywhere in the tree, not only from the row.

**The filter stays in reach while the tree scrolls** (owner, 2026-11-18; `research/PLAN_pinned_green_search.md`). A `TreeView` cannot pin
a row, so what does not scroll carries it: the title bar has the magnifier and, beside it, Clear
Filter, shown only while the context key `credSshManager.searchActive` is true; and
`TreeView.message` — the line above the tree — repeats what the filter row says (`Search: prod — 4
found`), empty when idle. `searchPin.ts` keeps both in step. It reads the row the provider builds
with `searchRowItem`, through `getTreeItem`, so the banner can only say what the row says; it
applies the state when it is wired and again on every repaint of the tree, and sends only what
changed. It is wired in `commands/viewCommands.ts`, because `extension.ts` is under the size
ratchet. Running Search again while the box is open shows that same box (`searchBoxOpener` in
`searchBox.ts`): a second `InputBox` would hide the first, whose hide handler
reads that as Escape and puts the old filter back under the term still typed in the new box. The
opener holds the open box privately and forgets it when the box hides, so the next run makes a fresh
one. The box stays open (`ignoreFocusOut`), so the filter can be changed from outside while it is
up — Clear Filter in the title bar, `goToOriginalFolder`, `revealById`; on a hide that is not Enter
the box puts `before` back only if the tree's filter is still the term the box itself applied last
(`SearchWiring.current`), so Escape does not bring back a filter the person just cleared.
`wireSearchBox` returns a handle, and running Search again over a box whose term is no longer the
tree's filter resyncs that box in place (`reshow`: its text and its Escape baseline become the
current filter, same instance), while Enter applies the box's text when the tree does not hold it —
so what the box shows is always what Enter confirms.

Which children a filtered row draws is ONE function, `shownChildren` in `treeSearch.ts` (#463, S1): a folder that matched by its
own name opens in full, otherwise only the matching children and the folders that lead to one. `getChildren` draws with it, and
`shownChildrenOf` on the provider hands the same answer to the folder run picker, so the picker lists exactly what the tree shows
for the search.

### One notification for locked vaults (0.55.0)

`lockedNotice.ts` builds the text; `SyncManager` collects locked accounts during a cycle
(`noteLocked`) and reports once at the end (`reportLocked`). Per-account popups were the
original behaviour and the failure was structural, not cosmetic: three stack in the corner,
each covering the previous one's buttons, and a fourth is off-screen. The message **names**
every locked vault rather than counting them away, because the reason for interrupting
someone is that they cannot see which. One vault keeps its own buttons; several get one
`Unlock…` that picks an account and then offers that vault exactly the choice a single one
would have had. `warnedAccounts` still dedupes per account per session, so nothing nags.

**What a single vault is offered (1.1.1).** `lockedVaultPrompt.ts` owns the offer, and
`lockedButtons` is the rule: a vault whose Sync PIN is stored on this machine gets **only**
`Unlock…`; one with no stored PIN gets `Unlock…` and then `Set Sync PIN…`, in that order.
The second button is not a label — `setPin` → `rekeyToNewPin` re-wraps the vault under a NEW
PIN and writes it to the sync location, after which every other machine stops opening the
file until the same PIN is typed there. It was offered FIRST to every locked vault until
1.1.1, which meant a five-minute auto-lock timer proposed a fleet-wide credential rotation
as the fix, while `syncReadiness` had answered `Unlock` for the same state all along. Both
surfaces now take the word from `LOCKED_BUTTON_LABELS`, so they cannot drift apart again.

"Is a PIN stored" is a **tri-state**: `yes | no | unknown`, and `unknown` — a keychain that
would not answer — is treated as `yes`. A failed lookup is no evidence that nothing is
stored, and the safe side of that guess is the one that does not rewrite a vault. The lookup
is also **bounded** (5 s, `withTimeout`, shared with `credsAgentServer`): the notification is
raised *after* it, and `warnedAccounts` has already deduped the account by then, so a keychain
that hangs would otherwise mean no offer at all and nothing asking again until the window is
reloaded — a timeout counts as `unknown` and the unlock is offered anyway.

**`withTimeout`'s `unref` option has cost a CI run twice now**, and the second time is worth the
sentence because the first is already written in its docblock. An unrefd timer does not hold the
event loop, so a caller awaiting it with nothing else running gets **no answer at all** rather than
a late `undefined` — the process reaches an empty loop and exits. Under the broker or this offer
that is invisible, because a listening socket or the extension host holds the process; in a unit
test it shows up as `cancelled`, not as a failure, beside `fail 0`. `recordConsent` passed it for
six stories (#95) and CI cancelled three tests with *Promise resolution is still pending but the
event loop has already resolved*. It is refed now, because the bound IS that function's guarantee:
a store that never answers must not hold a call the person already allowed. **The rule stands as
the docblock states it** — pass `unref` only where something else is keeping the process alive on
purpose, and never where the timeout is the guarantee rather than a courtesy.

Nothing here goes quiet. A refused lookup, a timed-out one, a rejected notification and an
abandoned "which vault" pick each write a line to the diagnostic channel: every one of them
leaves the person with the same silent screen, and the log is what tells them apart afterwards.
Every detached promise carries its own catch — the offer is raised from a cycle nobody awaits,
so an escaping rejection would surface in the extension host with nothing pointing back here.

The unlock button is deliberately not named for the security key. `credSshManager.unlockWithSecurityKey`
is the GENERAL unlock — `unlockPlan` decides between a key touch, a typed PIN, or a choice
between them — and labelled for the key, a person with no key reads it as "not for me" and
presses the other one.

**An account with no vault (2026-12-01).** The unlock reads the vault from the account's sync location; with
none (`transports.forAccount` is `undefined`) or no file there, `noVaultUnlock.ts` (pure) decides. Its facts come from
`noVaultHost` in `keyCommands.ts`: the picked account's location from settings, and the vault file of the picked
account and of every other account of the window, each read through its transport (`readVault`, a network read
for a vault server). Each file is `absent` (no transport, or no file), `present`, or `unknown` (the read threw, for
example a server that is offline). An `unknown` vault never counts as no vault. The first rule that holds answers:

| Facts | Answer |
|---|---|
| not locked | `No vault stored for <email> yet.`, with or without the location (`noVaultSentence`), as before |
| the picked account's vault is `present` or `unknown` now | an error: the vault changed while the person was asked; run *Unlock Vault…* again |
| another account's vault is `unknown` | an error naming those accounts: the lock is not opened without a check |
| another account's vault is `present` | an error naming the accounts that have a vault: their vault is what the one shared lock opens with |
| locked, and every vault is `absent` (with a location or without) | a modal, *Unlock anyway?* with one button; the facts are read again after it; *Unlock* → `VaultKeys.unlockWithNothingToCheck()` (the lock's bookkeeping only, no key), a message, a repaint |

A location with no file there is the same as no location (NV1b): Sync makes the vault later, and asks for the PIN
then. Before it, a computer where no account syncs had no way out of a lock but closing every window (the owner's
pilot check, 2026-11-27). The lock is in memory only, so a restart of VS Code already cleared it; the modal gives
a person at the keyboard nothing more. The unlock fires `onDidUnlock` as an interactive one does, so a Remote Bridge that the lock closed comes back (NV10).
The tests: `noVaultUnlock.test.ts` (NV1-NV12).

**Every lock repaints (2026-12-01).** `repaintOnLock` (`lockNow.ts`, wired in `registerKeyCommands`) hooks
`refreshReadiness` to `VaultKeys.onDidLock`, so every lock repaints: *Lock Vaults*, the idle timer, and a corporate
deactivation, which locks through `evictAndLock` and skips `lockNow` (its row kept the green unlocked icon; CodeRabbit,
#400). `lockNow` itself no longer repaints. A repaint that fails is written to the diagnostic log (source `lock`); the
rows then wait for the next sync cycle. The tests: `lockNow.test.ts`, `commandWiring.test.ts` W1.

**A new sync location forgets the cached key (2026-12-01).** `syncLocationChange.ts` (pure), called by *Set Sync
Location…* (`accountCommands.ts`). A key cached from the vault at the old place, checked against the vault at the new
place, fails the signature check, and the sync says the file was tampered with. So the change reads the saved location
when it is made (not before the dialogs), saves the new one, and when it is another place forgets the cached key of
every account with that email (the location is kept per email). One place has one spelling: a trailing slash, and the
case of a URL's scheme and host, do not count; a URL's path and query do, because the transport sends them as saved.
Changes run one after the other in the window (a promise queue), so two at once never compare with a place the other is
replacing. The tests: `syncLocationChange.test.ts` (SL1-SL8), `commandWiring.test.ts` W3, W4.

### The two viewers share their arithmetic (audit A1)

`viewerOptions.ts` (pure): the field-to-secret ladder both viewers used to carry twice is one
`secretResolver` over a `SecretReader` — the live viewer reads the keychain at Copy time
(`storageSecretReader`), the revision viewer answers from the record (`revisionSecretReader`) —
and `dbDisplay` owns the always-show-a-port / never-inline-the-password arithmetic.
`revisionSnapshot.ts` (pure): the capture recorded before an entity is overwritten,
shared by an edit and by an accepted same-sender share update — previously two copies, where a
secret added to one would silently fall out of the other's history. Since 2026-10-01 it walks
`entitySlots.SECRET_SLOTS` (every slot, one read each), so a slot added to the table is kept by
history with no line written here; `RevisionSecrets` is typed from `SMALL_FIELDS` for the same reason.

### History as tree rows (0.56.0)

An entity with kept versions is `Collapsed` rather than `None`, and its children are
`{ kind: 'revision', accountId, node, index }` — addressed by **position** in the capped list,
which is rewritten in place, so an index stays valid where a copy of the revision would go
stale. The provider caches `historyById: Map<id, RevisionHead[]>` — heads, not revisions:
`revisionHead()` strips `secrets`, so no replaced password is resident in the extension host for
the session. A handler that needs the secret (`revisionClicked` → the viewer) reads
`storage.getHistory` at that moment through `nodeAt()`, which resolves a revision row to a node
element carrying that version's name and metadata. That is why Run, Copy Command, Show Command
and Clone needed no second code path: they take the same shape and act on "the entity as it
was". The version row's `contextValue` is `revision` plus the entity's own `:cmd` / `:script`
suffixes and nothing else — so the `^entity`, `:shareable` and `:pwd` menus never match it.
`openRevisionViewer` refuses `setEnv`/`checkEnv` (an old secret in a live variable) and passes
`history: []`. An index past the end renders *version no longer kept* rather than throwing.

### Depends on — a relationship the vault can see (0.62.0)

> Design record: [PLAN_depends_on.md](PLAN_depends_on.md). The execute half (issue #103):
> [PLAN_os_aware_execution.md](PLAN_os_aware_execution.md).

**Since issue #103 it can also be an execution chain — only where an entry asks.** *Execute what is
executable first* (`runDependencies`, inside the Depends-on body) turns that entry's OWN edges into a
chain: `dependencyRun.ts` (pure) plans it — executable means a Terminal entry with a command, a
dependency's own dependencies are followed only when it ticks the same box, dependencies-first and each
once, a cycle / a chain deeper than 16 / a step for another OS refuses the whole run, a dangling id is
reported as *missing* for the person to decide, and so is an entry in the Trash (`liveDetails`). A
step that uses `{config}` is refused with a pointer to *Started by* — only a launcher fills it in —
except the VPN's own launcher, which is excluded DURING the walk (it is the main action, not a step)
while its own dependencies still run. `dependencyRunHost.ts` lists the chain in ONE modal — with the
shell it runs in and the single-line modal's warning about synced lines — whenever a line in it is not
yet trusted or something is missing; a chain already read and run passes straight through, as a
single trusted line always has. It opens one terminal (the default profile when every step would use
it, the native shell otherwise), runs each step through shell integration and awaits its exit code
(`engines.vscode ^1.93.0` for that API). The outcome is `stepVerdict` (pure): 0 goes on; a non-zero
code or none ASKS *Continue / Stop* in a notification — not a modal, a step may be at a sudo prompt —
because an installer that finds its tool already there exits non-zero (`winget`), and a hard stop would
block the owner's chain on every start after the first; a terminal closed mid-chain stops it, checked
before each step so nothing is typed into a dead terminal. Callers: *Run in Terminal*, *Run Script*,
*Run with Secrets*, *Start VPN* (and through it `creds_vpn_up`); SSH connect does not run the chain.
The one-hop, cycles-allowed rules below still govern the ANNOTATION; the mark is stripped from a
share, so a chain can only be armed by the vault's owner.

An SSH host is useless without the VPN that reaches its network. The vault knew all three
entries and nothing about the sentence joining them, so it was re-derived by hand, usually while
something was already broken. An entity now declares what it `dependsOn`; both ends wear one
colour in the tree, and the entity depended ON grows a second sub-tree naming what needs it.

**The colour is stamped on the TARGET, never on the edge**, and that placement is the whole
feature rather than a storage detail. Pointing a second entity at `vpn / ops relay` inherits its
colour with nothing to choose; changing it once changes every row referring there — because
there is no second copy to update. There is no propagation code anywhere, and there cannot be a
drift bug, because the dependents do not store a colour at all. The cost is one extra
`updateNode` against another record at save time (`applyDependencyColors`); a crash between the
two leaves the colour unset and the next save re-picks it.

**The relation rides `EntityMetadata`, for a reason `syncMerge` decides.** `pickNode` resolves a
conflict by choosing a whole `TreeNode`; there is no field-level merge. A field on the record
therefore inherits the causal ordering, the tombstones, the horizon rollback protection and the
concurrency tie-break already written and tested. A separate edge collection would need every
one of those again — plus its own type guard and its own place in `ProfileSnapshot`,
`BackupBundle`, `SharePayload` and `Revision`. Two things it must not skip: `isEntityMetadata`,
or every sync and import silently strips the field, and `toValues`, which builds `details` as an
explicit literal and would silently drop it on every save.

**The reverse index is derived per repaint, and deliberately NOT the `EntityFlagsRefresher`
shape.** Those caches exist because their answer needs `SecretStorage`, which `getTreeItem`
cannot await; `dependsOn` and `depColor` are plaintext fields already resident in
`storage.getNodes`. `DepIndexCache` is `FilterMemo`'s lifecycle — built on demand, thrown away
in `refresh()`, where every mutation already arrives — which also avoids the hazard the
refresher exists to manage: a window after an edit in which the tree paints pre-edit answers.
The tree and the decorations hold the SAME instance, so what a row is coloured and what hangs
under it cannot disagree. `treeProviderPasswordFlag`'s "expanding a folder of 300 entities reads
the keychain zero times" is what enforces the choice.

**Colouring a row's LABEL needed an API this extension had never used.** A `TreeItem` can tint
only its icon, and that channel already means "this keeps previous versions" — one channel with
two meanings tells you neither. So every entity row carries a synthetic `resourceUri`
(`credsdep:/<accountId>/<entityId>`) and `DepDecorationProvider` answers for it. It was built as
a spike and looked at before anything was designed on top of it, because nothing in the API says
whether `FileDecoration.color` reaches a *custom* tree. It does. **`provideFileDecoration` must
refuse a foreign scheme on its first line** — a decoration provider is registered against the
whole workbench, so VS Code asks it about every file in the person's workspace on every repaint;
this is a correctness requirement with a test, not an optimisation.

The Search row is painted the same way, with a second synthetic scheme: `credssearch:/row`. The
same `DepDecorationProvider` answers it first (`searchRowDecoration` in `searchAccent.ts`), by the
same scheme comparison, with the theme colour `credSshManager.searchAccent` — one provider widened
rather than a second one registered. The colour reaches the row's description too, not only the label:
in the owner's window on 2026-11-23, `8 found` was green beside `Search: orc`. Only that one theme and its
settings were checked (`research/PLAN_pinned_green_search.md` §7).

**The sub-tree is a place to act, not a picture.** A `dependentEntity` row carries the SAME
`contextValue` as the entity's real row, and `asElement` narrows it back to a plain `node` — so
Edit, Connect, Copy Password and the other forty commands work on it with no second code path.
Only `item.id` differs (`dep:…`), because VS Code keys expansion and selection on it and two
positions sharing one would move together. One accepted gap: `handleDrag` filters raw elements
for `kind === 'node'` without going through `asElement`, so a drag begun on a shadow row is
inert. Dragging the real row still works.

`getParent` was written here, for the first time in this provider — `TreeView.reveal` cannot
walk to a row without one, which is why Quick Open opens the viewer instead of selecting. The
"go to the original folder" button clears the filter before revealing: a filtered-out row cannot
be revealed, and a button whose whole job is "take me there" silently doing nothing is the worst
available outcome.

Three deliberate refusals, each a test: a dangling target is **not** swept (the target may be a
sync away from returning, so the id stays and the tooltip says so); a stored id whose target is
gone opens as a **missing row** rather than being dropped (dropping it would delete the
relationship on the next unrelated Save); and colour borrowing is **one hop, never transitive**
— in a vault where everything eventually reaches one VPN, following the chain would paint every
entry the same colour and stop saying anything. `dependsOn` and `depColor` are stripped on share
(`shareableDetails`): they name ids in the sender's vault and claim a relationship with entries
that are not being sent.

The line budget shaped the module split, not taste: `treeDataProvider.ts` had six lines of
headroom against `eslint`'s 800, so `treeIcons.ts`, `depTreeItems.ts` and `entityContextValue`
(into `treeRowText.ts`) came out first as pure moves, proved by the existing suite passing
unedited. `depPickerScript.ts` came out of `entityFormScript.ts` for the same reason.

That file has since answered the same question twice more, and the answer is always a row builder:
`revisionRowItem.ts` when remembering open rows pushed it to 815, and `searchRowItem.ts` when the
bridge's `:bridged` / `:nobridge` pair pushed it to 810. A row builder is the cheapest thing in
there to give its own file, because it reads nothing off the provider that cannot be handed to it.
The alternative each time was to shorten a comment until the file fit, which buys a green lint by
deleting the reason the code is the way it is.

### Folder colours — a folder's terminals and its row (1.22.0)

> Design record: [PLAN_folder_colors.md](PLAN_folder_colors.md) and its two epic files, [PLAN_folder_colors_E1.md](PLAN_folder_colors_E1.md) (the colour is picked for the person) and
> [PLAN_folder_colors_E2.md](PLAN_folder_colors_E2.md) (the person chooses it in the folder form, and the documents). Both epics are built; the deviations are § 9 of the first.

**The field.** `TreeNode.folderColor` (`types.ts`) is a key of the dependency palette (`depColors.ts`), on a folder
only. It is typed `string`, not `DepColorKey`, and the node guard checks only that it is a string, so a key minted by
a newer build survives a sync or an import byte for byte. It is PAINTED only when this build knows it:
`folderColorKeyOf` (`folderColors.ts`, no `vscode`) answers a key for a folder that is not the trash and whose value
passes `isDepColorKey`, else `undefined`, and every painter goes through it. Entries' `details.depColor` is another
meaning of the same palette and is never read for a folder.

**The auto-pick.** `ensureFolderColor(storage, accountId, entryId, onWrote?)` gives the entry's DIRECT parent folder a colour,
once. It runs BEFORE a folder-named terminal is found or created, on each of five roads (they reach the five
`createTerminal` sites of the next paragraph): the arrow and Run Script in `entryAt` (`commands/runCommands.ts`), the folder run in `colourRows`
(`commands/folderRunCommand.ts`, once per row to type, in row order, before the first preparation), the VPN
launcher in `runWithLauncher` (`vpnLauncherRun.ts`, the launcher's own folder, after the `stop` return), and SSH
Connect first in `connectEntity` (`sshConnect.ts`, before `prepareSshSession`). None of these runs adds an `await` where
a document forbids one: SSH Connect's open half after prepare, the launcher's `configFor` to its send, and the folder
run's last preparation to its last send stay synchronous. At the root, in the trash (any depth), for a dangling parent
or a missing entry it writes nothing. A folder that holds ANY string, an unknown key included, is left byte-identical.
Otherwise one `updateNodeFields` call with a FUNCTION patch does the fresh read, the tally (`pickFolderColor`: the
first key no folder wears, then the least worn in palette order), the choice and the write, inside the write queue and
the cross-window lease. The check that skips the call for a folder already holding a string sits OUTSIDE the lease,
because every `updateNodeFields` stamps the version vector. A call that loses a race (two calls for one folder in
one window, or two windows) changes no field and still stamps the folder once: three memento writes and one sync
upload, accepted. A failed write rejects that call only; each caller catches it, writes ONE line to the diagnostic log
(source `folderColors`, `describeError`'s text, no folder or entry name; `noteColourFailure`) and goes on. No toast: the
colour is cosmetic, the terminal opens without it, and the next open tries again because no string was stored.
The save fires no event (`StorageManager.touch` only counts), so the folder row would keep its old colour until something else
repainted the tree: the call that actually WROTE a colour (its patch chose one; not a folder that already wore one, not a
call that lost a race, not a rejected write) calls `onWrote` once, after the save. Each road passes its host's tree repaint,
required in its dependency object like `log`: `RunCommandsHost.onMutated` (the arrow, Run Script and the folder run),
`ConnectOptions.onMutated` (SSH Connect; `SshUseDeps.onMutated` for the agent's terminal), and `VpnRunContext.onMutated`
(`runVpn`'s eighth argument); `extension.ts` wires all of them to `mutated`. `folderColors.ts` keeps no state and imports no `vscode`.
The launcher also reads `requestGone(ctx.startGate)` after its colour await, before any trust question, chain or line; SSH
Connect needs no read of its own because `prepareSshSession` opens with one.

**Where it shows.** (1) The terminal's icon, at the five `createTerminal` sites that spread `folderColorOption`:
`terminalManager.ts` (`openSshTerminal`, :61, the key session; the colour rides in `SshTerminalPlace.color`),
`sshConnect.ts` (the password terminal, :152), and `pinnedTerminal.ts` (`pinnedTerminal`, :86, with `PinnedOptions.color`;
`openEntryTerminal`, :160; `openSshEntryTerminal`, :182). The roads that reach them: SSH Connect reaches the first two (the key
session or the password terminal, by credential); the arrow, a history row, the folder run's local rows and the VPN launcher
reach `openEntryTerminal` (through `sendGuarded` / `typeIntoNew` in `terminalGuard.ts`); a linked SSH line and the folder
run's linked rows reach `openSshEntryTerminal` (through the SSH road, `sshRoad.ts`); Run Script reaches `pinnedTerminal`.
The colour travels in `EntryTerminalKey.folderColor`, which
`entryTerminalKey` sets from the folder and leaves out when there is none, so it never changes a title; the one spread
is `folderColorOption` (`terminalColor.ts`, its own module so the tests that replace `pinnedTerminal` still find it).
(2) The folder row: `folderIcon(type, key)` (`treeIcons.ts`) wears the folder's colour in place of `FOLDER_COLOR`,
`treeDataProvider.ts` passing `folderColorKeyOf(node)`; the trash row keeps its own colour. The glyph never changes.
`folderColorScan.test.ts` holds both: a module that builds a terminal key must call `ensureFolderColor(`, and every
`createTerminal(` for a folder title spreads `folderColorOption(` (X1 checks a module, not the order inside a function:
a new road in a module that already colours passes it uncoloured).

**The choice in the form.** *Edit* on a folder shows a **Colour** row (`folderFormPage.ts`, `colourFieldset`) with the twelve
swatches of the dependency picker, not a copy of them: `folderSwatchScript.ts` paints the same palette JSON (`paletteJson`,
exported from `depPickerScript.ts`) with the same classes `depSwatches` / `depSwatch` / `depSwatchOn`, and `DEP_SWATCH_STYLES`
(`entityFormStyles.ts`) is the one set of rules both forms load. There is no "no colour" swatch: the way back does not exist.
Only a CLICK is a choice (the edit intent). The stored colour is marked when the row first paints, but `folderChosen` stays
undefined until a click, and the page posts only `folderChosen`; so a Save in which no swatch was clicked sends no `folderColor`.
A click on the marked swatch is a choice too, and the host then writes nothing for it. `readValues` (`folderFormPanel.ts`) keeps
the field only when `isDepColorKey` accepts it, because the webview is untrusted input; anything else becomes `undefined`.
The save is ONE `updateNodeFields` call with a FUNCTION patch (`editFolder`, `entityEditCommands.ts`), run inside the
cross-window lease: `{ name, mcp, ...folderColorChange(now, chosen) }`. `folderColorChange` (`folderColors.ts`) sets
`folderColor` only on a folder outside the trash (any depth) and only for a chosen key that differs from the node AS IT IS THEN
(`now`), never from the copy read when the form opened. So a rename keeps a colour that the auto-pick or another window wrote
while the form was open, and an explicit choice wins over the auto-pick in either order. That holds as far as the write is visible in the saving window: the patch sees this window's
copy of the node list, and a write from another window that has not arrived by broadcast is not seen (the residual named below).
A folder outside the trash holding no string shows the suggestion line (`folderFormColour`,
`suggestedColor = pickFolderColor(nodes)`): *No colour yet. The first terminal opened from this folder gets the least-used colour at that moment (now: <label>; this can change before
then). Choose one to set it now.* It is a preview, not a promise, because the auto-pick runs at the first terminal and another folder
can take the colour before then. A folder holding a string this build does not know (`depColor99`) gets neither a mark nor the line,
because the auto-pick never writes over a string. A folder in the trash gets no Colour row, like the access switches: the trash is
never painted, and nothing inside it (any depth) is GIVEN a colour, by the auto-pick or by a Save; a colour a folder wore before
it went in keeps showing. A Save still stamps the folder once, as before this feature: `editFolder` writes `name` and `mcp` on every Save and `updateNodeFields` stamps on every call, so the colour adds no field and no second write for an
equal key, and a Save that changes nothing and so writes nothing stays out of scope.

**The limit.** VS Code fixes a terminal's colour when the terminal is CREATED. A terminal that is found (a second arrow,
Connect twice) keeps the colour it was made with, and the folder's colour changing later (the form above) never repaints
a terminal that is already open.

**No colour.** `Creds: before …` (the dependency chain), `Creds run: …` (the masked run), `Creds VPN: …` (the built-in
VPN) and `env check: …` name no folder, so they get none. The trash itself is never painted; a folder inside the trash is
never given a colour, and one it had before it went in keeps showing, on its row and on its entries' terminals. An entry
at the root has no folder. A key this build does not know paints nothing and counts for nothing.

**Residuals, named on purpose.** (P1) The lease serializes the windows; it does not make a window's `globalState` copy
fresh. A window that takes the lease before another's write has arrived by broadcast can pick the same key for a
second folder (cosmetic; the folder form repairs it), and `saveNodes` writes the WHOLE node list from that stale copy, so it
can drop the other window's write made within the broadcast delay: the first folder's colour, or any other node edit.
That is true of every leased write in this extension (`windowLock.ts`; `PLAN_cross_window_write_coordination.md`
§2026-09-03), not new here; this feature adds one more such write per folder, once, and a lost colour is picked again
at the next terminal. (P2) The empty stamp above. (P3) The first open from an uncoloured folder waits for the lease with
no bound and no timer of its own: a dead holder is broken after 15 s, a live one is waited for. (F4) `entryAt` also
serves Run with Secrets, whose terminal gets no colour, and it runs before the trust question; so such a run, or a
cancelled trust question, still gives the folder its colour. One auto-pick write per folder, ever. (F5) *Export / Share
Externally…* and *Import from External…* do not carry the colour: an imported folder is rebuilt from name, type and the PIN
preference, and gets its colour again at its first terminal; *Import / Restore*, sync and backup move whole nodes and keep it.
The stale-copy write has a plan of its own, a stub:
[PLAN_node_writes_refuse_stale_base.md](../todo/PLAN_node_writes_refuse_stale_base.md).

### The form is three modules, not one file (audit A1's tail)

`entityFormPanel.ts` was 1,433 lines and carried an `eslint-disable max-lines` header saying
"do not grow this file further". It is now three, each with one job:

| module | job | lines |
|---|---|---|
| `entityFormPanel.ts` | the webview lifecycle, the message plumbing, `toValues` | 358 |
| `entityFormPage.ts` | options → markup and CSS; never learns what a message means | 504 |
| `entityFormScript.ts` | the inline page script the browser runs | 624 |

The first cut (page out of panel) still left the page at 1,088 lines, because markup and
behaviour are two things; the second cut separated them. Both disables are gone from the panel;
`formPageScript` keeps ONE documented `max-lines-per-function` disable, because it is a single
template literal and slicing a browser program that reads top-to-bottom into fragments joined by
string concatenation would be worse to read and worse to parse in the test that parses it.

**It was verified as a pure move, not asserted to be one.** The page was rendered from the
pre-split module and from the post-split modules with identical options and compared byte for
byte: identical once the one intended difference is undone (see the escaper below). That check
is worth more than the suite here, because a template-string move is exactly the kind of change
that stays green while quietly dropping a fieldset.

**JSON embedded in a page script is escaped separately, and for a different reason.** The three
lists the entity form starts from — command arguments, script variables, port forwards — are
interpolated into its inline `<script>` as JSON. `JSON.stringify` handles quotes and backslashes
and leaves `<` alone, but an HTML parser ends a script element at `</script>` wherever that
sequence appears, inside a string literal included: a stored value carrying it closed the script
early and the remainder of the form's own code was parsed as markup. The values come from a
SYNCED vault, so "our user typed it" was never the argument.

`jsonForScript` (in `webviewHtml.ts`, beside `escapeHtml`) escapes every `<` as `\u003c` —
still valid JSON to `JSON.parse`, and it closes `<!--` too. It sits in the shared module for
exactly the reason that module's own note gives about `escapeHtml`: there are **three**
interpolation sites and the escape existed at ONE of them. `webauthnPrf.ts` did it inline; the
entity form did not, which was the live defect; and `entityViewPanel.ts` was safe only because
the value it passes is a constant SVG nobody has yet made dynamic — safe by CONTENT, not by
construction, and one ordinary edit ("let the icon vary by kind") from being the same bug. All
three now go through the one function. Pinned by `webviewHtml.test.ts` and by
`entityFormScript.test.ts`, which fails against the unfixed code.

**The escape is now enforced by a scan, because it was written wrong three times.**
`webauthnPrf.ts` knew the trap and escaped by hand; `entityFormScript.ts` did not, which was a
live defect; and `depPickerScript.ts` reintroduced it in NEW code — in a fragment interpolated
into the very file that had just been fixed and already imported the escaper. Three hands, three
times, each caught by a person looking. `scriptInterpolation.test.ts` now scans every shipped
source file and fails, naming the file and line, on any `${JSON.stringify(…)}` inside a template
literal, with a short allowlist of named exceptions (an exception message, a hash key) that a
second test proves has not gone stale. A fourth site now means arguing with a list rather than
remembering a rule nobody wrote down.

`webviewHtml.ts` is the one HTML escaper the three webview renderers share. It existed three
times as byte-identical private copies — the worst shape for a security helper, since each file
looks self-consistent and hardening one leaves the others silently behind. It now also escapes
the single quote, which none of the copies did: no template interpolates into a single-quoted
attribute today, and "none of them does today" is precisely the assumption a later edit breaks
without a sound.

### Two groups, two columns, and a colour per section (0.63.0)

The form was one tall column that got taller with every feature, and on a wide screen it used a
third of the width. It is now **Main** — what the entry IS: name and type, what it connects to,
its secret, its notes, its dates — and **Additional**, holding lifetime, the advanced connection
settings, dependencies, the one-time code and attachments. Each group flows into two columns
above 1000px and collapses to one below it, Main above Additional.

**Two sections were cut in half** to make that true rather than approximately true: `Lifetime`
came out of `General`, and the jump host, tags, agent forwarding, pinned host key and port
forwards came out of `Connection` into a new `Advanced connection`. Moving whole fieldsets would
have been a third of the work and would have left lifetime sitting in the main group and a jump
host beside a hostname.

**`formSections.ts` is the catalog, and it exists because the alternative already failed here.** A
section used to be two facts in two files that agreed by habit — markup in `entityFormPage.ts`,
a show/hide rule in the page script — which is the same shape that shipped `script` as a kind
nobody could select. Adding a group and a colour would have made it four. So id, legend, group,
colour and visibility live in one list, and:

- `openSection(id)` builds every fieldset's opening tag from it, so an id the switch does not
  know cannot be rendered;
- `formVisibilityScript.ts` **generates** `updateVisibility()` from it, so a section that exists
  has a rule by construction — the hand-written ladder is gone;
- the CSS rules for the border colours are generated from it too;
- `webviewHtml.test.ts` walks it rather than a list typed out by hand. That test previously named
  eight ids and would not have noticed a ninth section at all.

**Fifteen sections share eleven colours.** The rule is not that every section differs — it is that
no two VISIBLE AT ONCE may. `VPN`, `Database`, `Terminal command` and `Script` are chosen by the
kind and can never appear beside one another, so they reuse the three colours the SSH sections
need. `colorCollisionsForKind` makes that a checked property: a test walks every entity kind and
fails naming both sections and the colour. An SSH connection is the worst case at eleven sections,
which is where the palette size came from. Verified by giving `General` and `Notes` one colour and
watching it name both, for every kind.

Two decisions in the rendering worth stating. **Two columns are a flow (`column-count`), not a
grid**: the sections have wildly different heights, and grid rows leave a tall `Connection` beside
a short `Notes` with a hole under it. **Only the border carries the colour** — the legend keeps
the theme's foreground, because fifteen coloured captions identify nothing.

`Dates` is the one section allowed to be absent (a new entry has no dates, and "unknown" plus an
em dash is noise at the moment it means least). It carries `optional: true` so the
rendered-exactly-once check can stay a hard equality for the other fourteen instead of being
softened for all of them.

The eleventh palette colour is shared with the dependency tints by design rather than copied:
adding it gave the dependency auto-pick eleven slots instead of ten, and the test that asserted
"all ten taken" is now derived from `DEP_COLOR_KEYS` — it had gone red for a palette change while
the behaviour it described had not moved.

### The entity form's chrome (0.56.0)

Save / Cancel and the validation line live in a `position: sticky` bar above the `<h2>`; long
forms had them below the fold. Inputs are themed by exclusion
(`input:not([type=checkbox]):not([type=radio]):not([type=file])`) because an attribute selector
does not match an input with no `type`, and the browser default for one is a white box — how the
Dates fields shipped. `webviewHtml.test.ts` parses the page script for every kind, so the
template-string-inside-CSS-comment trap (a backtick in a comment ends the template) is a red
test, not a shipped form.

**The ± text zoom is one script in two halves (2026-09-12, #2).** `zoomControl.ts` exports
`zoomButtonsScript()` — the click, posting `{type:'zoom', delta}` — and `zoomApplyScript()` — the
`uiScale` listener that writes `document.body.style.fontSize` and the `#zoomOffset` label — and
`zoomScript()` returns exactly their concatenation, so the viewer and the help page are unchanged.
The form carried a hand-written copy of the FIRST half and no listener at all. It is rendered once
(`mountForm`), so `zoomStyle(uiScale)` fixed its size at render time: `pushUiScaleTo` delivered
every press to a page where nothing was listening, an open Create or Edit form never changed size,
and opening a NEW one made the buttons look as though they worked. The form now takes both halves
from `zoomControl.ts`. Inlining `zoomScript()` on top of its own wiring was the shortcut that looks
right and is not — it would bind `button[data-zoom]` twice and post two presses per click, which is
why the split exists rather than a second call site. The wire is one spelling too: the form used to
post `zoomDelta` while `entityViewPanel.ts` and `helpPanel.ts` read `delta`, so `FormMessage.delta`
is now the only name and `zoomDelta` appears nowhere. What the apply half DOES is asserted, not
merely that it exists — `zoomControl.test.ts` pins the DOM write and `entityFormScript.test.ts`
asserts the form's script contains that fragment verbatim, so a listener that fires and repaints
nothing is a red test.

**One chrome and one header, for both forms (2026-09-12, #53 #54).** `pageChrome.ts` is pure and
`vscode`-free and exports two things: `pageChromeCss(uiScale)` — body (font, colours,
`PAGE_MAX_WIDTH_PX`, `zoomStyle`), headings, the kind chip, fieldsets, the themed-by-exclusion field
rule, `ZOOM_CSS`, the sticky `.topBar` with its buttons and error line, and the row primitives below
— and `formHeaderHtml({ heading, chip?, uiScale })`, the bar itself plus the `<h2>`. **The three
element ids are a contract**: it emits `id="save"`, `id="cancel"` and `id="error"`, the ids both
page scripts bind and write into, and both page tests assert all three — a header that renders
beautifully and posts nothing on Save is precisely the regression a builder invites. It escapes the
heading and the chip **once**, so callers hand over raw values (the entity page used to escape at
its call site; escaping in both places is how an ampersand becomes `&amp;amp;` on screen).

**The folder form joins T28 with it.** `folderFormPage.ts` had a private stylesheet and a private
header, and the copy had drifted on every point that could drift: 760px against the form's 1280, a
`.bar` with no border or bottom margin, 4px buttons with no radius and an unbordered Cancel, no
text-size control at all, and a heading reading *Edit folder:* where the other reads *Edit:* with
the kind beside it. It now renders `pageChromeCss` plus `formHeaderHtml({heading: 'Edit: …',
chip: 'folder'})` and keeps only its own MCP rules (`.mcpWhy`, `.mcpBar`, `.mcpSeg`, `.mcpSegOn`,
`.sec`, `mcpSwitchStyles()`); its inline script takes `zoomButtonsScript()` + `zoomApplyScript()`;
`FolderFormOptions.uiScale` is filled in by `folderFormPanel.ts`, which now renders with
`currentUiScale()` and hooks `pushUiScaleTo` disposed with the panel — the shape `mountForm` has in
`entityFormHost.ts`, so no caller of `showFolderForm` changed. `FolderFormMessage.type` widened to
`'save' | 'cancel' | 'zoom'`, handled by `answeredZoom` ahead of the other two: a press that fell
through to them would have CLOSED a form somebody was filling in. `applyZoomDelta` now ignores a
non-finite delta — `Math.sign(NaN)` is NaN and `clampScale(NaN)` is 0, so a malformed `{type:'zoom'}`
from ANY page used to write the base size and undo five deliberate presses; one guard in the shared
host half covers both forms, the viewer and the help page. It takes `unknown` and covers a message
with **no delta at all** on the same terms (code round, 2026-09-12): both panels used to pass
`message.delta ?? 0`, which turned a press that named nothing into a real write of the size already
stored — and that write raises `onDidChangeConfiguration`, pushing `uiScale` to every open page for
nothing.

**The row primitives, and the lint that keeps them used.** The viewer has had `.line` since it was
written (`entityViewStyles.ts`); the form had fields at `width: 100%`, `button` with no margin and
no `.line` rule at all, so a button after a field touched it and a `class="line"` written in a form
page was dead markup — which is why the phrase form's Generate button sat flush under a full-width
select. `pageChromeCss` now carries `.line` (flex row, 8px gap) with a child rule that makes a field
inside one give up its 100 % width, `.genRow` (with `.genRow > select { flex: 1 1 12em; min-width: 0 }`,
without which the select eats the row and pushes its button onto the next line), and `.actions` for a
lone button under a field. The markup was wrapped at every bare pair — `#genKey` into the Type
`.genRow`, and `.actions` around `#addForward`, `#totpPasteQr`, `#addArg`/`#splitCmd`, `#addScriptVar`,
`#splitAddress` and `#mixExpand`. `entityFormPage.test.ts` carries the structural lint that stops the
twelfth site appearing: over the create AND edit render of every kind in `ENTITY_KINDS` and over the
folder page, no `<button>` may follow a `</select>`, `</textarea>` or non-checkbox `<input>` unless
the pair sits in a `.line`, `.genRow`, `.actions` or `.buttons` wrapper. Closing tags, `</label>`,
inline helper text and self-closing tags are transparent — `</select></div><button>` reads as
structured markup and renders flush, which is exactly what the SSH key form did — while a block
element or a line of prose between the two ends the pair. The scan has the companion every scan owes
(`testing.md`, *a structural test that matches nothing passes forever*): *the cramped-button scanner
still finds a button nobody wrapped* feeds it three known-cramped pairs and asserts each is reported,
then the same three inside every spacing wrapper and asserts none is. Without it, replacing the
scanner's body with `return []` leaves the prohibition green forever — observed, that one line turns
the canary red and changes nothing else in the file.

### Clone

`cloneNode` copies a folder or entity's settings and deliberately **not** its secrets. Duplicating
a password would double it on disk and in every backup and snapshot, and the reason to clone is
almost always a near-identical entry that needs its own credential anyway.

### Sync readiness

`syncReadiness.ts` answers, per account, "can this actually sync, and if not what is missing" —
once, `vscode`-free, for two surfaces that must never disagree: the colour of the account icon and
the report `Sync Now` prints. Locked is reported ahead of every "you are missing something"
verdict, because telling somebody to set a PIN they already set, seconds after they pressed Lock,
is how a status line stops being believed. A registered security key with no stored PIN is
**not** green: a timer cannot touch a key, so unattended sync would keep stopping to ask.

Its `isLocked` fix label comes from `LOCKED_BUTTON_LABELS.unlock` rather than a literal of its
own — the auto-sync popup repeated the same decision separately and got it wrong (see *One
notification for locked vaults*), which is what a shared constant now prevents.

Readiness needs `SecretStorage`, which a `getTreeItem` call cannot await — so it is cached on the
provider and recomputed at the moments it can change: startup, a sync cycle, a PIN being set, a
lock.

### What the code round changed here

Three of its findings were about the same seam and are worth carrying: a refresh that **cannot throw**
gives a caller no way to learn it failed, so it reports an outcome instead — the role command uses it
to say "the role changed, this window is behind" rather than staying silent about a stale row; a
cached answer now remembers **which server** it came from, because an account repointed at another
corporate server keeps its id, and the old server's role would otherwise survive a failed first read
against the new one; and whether a policy is the server's own or this build's fallback is an explicit
flag rather than an identity check against the fallback object, so the page can tell a person "the
company decided this" from "this build and this server disagree about a shape".

## Cryptography

### The envelope

Four versions, all AES-256-GCM with a fresh 16-byte salt and 12-byte IV per encryption:

- **v1** — payload sealed directly under `scrypt(accountId + PIN)`. The salt is fresh per write, so
  the derived key cannot be cached and scrypt (~1 s) runs on every read AND write. **Read-only now:**
  nothing writes v1 any more (see *No v1 is written* below); a v1 file still decrypts forever.
- **v2 / v3** — payload sealed under a random 256-bit **master key**; the master key is itself wrapped
  once per unlock method (`KeyWrap[]`). A LUKS-style key-slot design: adding or removing a YubiKey
  rewrites one small wrap record, never the payload. v3 moved the payload key to **HKDF** (so a cached
  master key makes reads/writes cheap — scrypt runs once, at unlock, to unwrap) and grew the MAC to
  cover the sealed blob.
- **v4** — v3 plus the header bound to the payload as **AEAD associated data** (audit A5). A wrapped
  write is always v4.

#### The developer binding — a wrap key the server holds a factor of (2026-09-06)

On a corporate server a person may be a **developer**, and a developer's vault must be dead without a
live login. The mechanism is one function, `bindWithLoginKey` in `cryptoUtils.ts`:

```
wrap key = HKDF-SHA256(ikm = <the key this wrap would have used> ‖ S,
                       info = "cred-ssh-manager/dev-login-key-bind", 32 bytes)
```

where **S** is the 32-byte login key `GET /api/org/login-key` serves to an active developer.

**At the derived key, not at the passphrase**, for two reasons. Feeding S into scrypt beside the PIN
would spend the KDF's cost on material that is already 32 random bytes; and a security-key wrap has no
scrypt at all — its key comes from a WebAuthn PRF secret — so binding after the derivation is what lets
ONE primitive bind both kinds. `sealBlob`/`openBlob` (and their async twins) take one optional
`loginKey`; `prfWrappingKey`'s output is bound the same way.

**The wrap carries a flag, not a new kind.** `KeyWrap` gains `serverBound?: boolean` and
`loginKeyFingerprint?: string`, following `rpId`'s precedent. New kinds would fork every dispatch site
— `hasPinWrap`, `removeWrap(wraps, 'webauthn', id)`, `hasVaultKeyedWrap` — into parallel branches
somebody keeps in step by hand, and the first one forgotten is a wrap silently dropped. **A vault
written without a login key is byte-identical to before**: no new keys appear in its JSON, so an older
build reads it exactly as it always did.

**`server-key-required` is decided before any decryption.** A bound wrap attempted with no key throws
that `BackupError` from a pre-decryption guard; only after it passes can a tag failure mean what it
always meant. Without the guard both arrive as one AES-GCM failure, and the person whose company
restored an older backup is told their own PIN is wrong — so they type it again.

**Who decides what a write should bind** is `devLoginKeyOps.ts`, pure, shaped like `orgEscrowOps.ts`:
`unchanged` / `bind` / `unbind` / **`refuse`**. Two rules carry it. *Not knowing changes nothing* — a
cycle that could not reach the server leaves the wraps alone, or a flaky network would strip a binding.
And *not knowing must never downgrade*: a bound vault whose key cannot be produced is a `refuse`, so no
path rewrites bound wraps as unbound ones. An ordinary sync write CARRIES the existing wraps, so it is
safe either way; the paths that REBUILD a wrap refuse loudly — `rekeyUnderPin` throws
`server-key-required` on a PIN change, and `securityKeyOps` answers `'server-bound'` rather than adding
an unbound door.

**Two doors close when a vault becomes a developer's**, and the person is told once, because both fail
silently otherwise: the **printed recovery code** (it opens the file with no PIN and no server) and any
**unbound security-key wrap** (it opens the file offline with the key in their pocket). Never the last
way in, though: if dropping them would leave no usable wrap, nothing is dropped.

**Binding needs the PIN, so it happens when the PIN is at hand** — from `SecretStorage`, or an unlock
that just asked. A background cycle holds the master key and not the PIN, and must not prompt; it
therefore defers, which is why a developer's vault binds on the first write after their next unlock
rather than at the exact moment the role is granted.

**The held key is revalidated every five minutes** (`LOGIN_KEY_REVALIDATE_MS`). This is what decides
how long a deactivated developer keeps working in a window they had already opened: without a bound,
the key is cached and every later call is served from memory, so the `blocked` answer that evicts the
master key and locks the vault is never fetched at all. Five minutes is short enough that an
administrator sees a block take effect while they are still watching, and long enough that an ordinary
sync cycle does not become one request per write. A server that cannot answer keeps the key it had —
dropping it over one flaky request would lock somebody out of their own vault on a train — and only
`blocked` throws it away. Story 4's offline lease is the same question over a longer horizon and for
the whole account; the two are deliberately independent.

**A changed server key is reported as itself, before anything is decrypted.** The fingerprint travels
with the key through the unlock path, and `requireBinding` compares it against what the wrap was
sealed to: a vault bound to key A met by a server now issuing key B — an older backup restored on the
server — produces *"your organisation server's login key has CHANGED"*, not a wrong-password the
person answers by retyping a correct PIN. `bindWithLoginKey` also refuses a key that is not 32 bytes,
because a key of the wrong size derives a perfectly valid AES key that opens nothing.

**Three paths rebuild a wrap, and all three refuse to rebuild a bound one without the key**:
`rekeyUnderPin` (a rotation), `securityKeyOps.addAroundTheSameMaster` (adding a key or a recovery
code), and `SyncManager.rekeyToNewPin` (the Set Sync PIN command). The third was found by the
`/security-review` pass AFTER the guard had been added to the two the plan listed — the same "applied
at some of the sites that need it" shape this repository keeps meeting — so `refuseToUnbind` is
exported rather than private, and a test fails if that call site ever rebuilds the wrap without a
binding again. It mattered: a developer changing their sync PIN wrote a vault that opens with the file
and the PIN alone, and withholding the login key — the only revocation this design has — revokes
nothing for a copy like that.

**The session hands out copies of the key, never its own buffer.** `forget` zeroes what it holds, which
is the point; but a caller already sealing a wrap with that same `Buffer` would have written the vault
under `HKDF(base ‖ 0^32)`, which nothing can open. Thirty-two bytes per call removes the possibility.

**What this does not promise.** A copy taken *before* the binding still opens with the PIN — nothing
can reach into a file somebody already has. The guarantee is about versions written while bound, and
that is what makes deactivation effective going forward rather than retroactively.

#### The offline lease and the exits a developer may not use (2026-09-06)

The client half of the same epic, and deliberately the cheap half: every decision is a pure predicate
over a policy the server already derives (`corpLease.ts`, `corpExits.ts`).

**The lease** (`offlineLeaseHours`, admin-settable, `0` is the legal "strictly online") says how long
a window keeps working for a corporate account without hearing from its server. Four rows, and the
last two are the ones that matter:

| what the window holds | verdict |
|---|---|
| a personal account | never expires — a corporate rule must not reach an account that is not subject to one |
| a corporate document | expired when the last successful read is older than the lease |
| **no document, but a persisted heartbeat** | expired on the strictest window — otherwise clearing a cache buys unlimited offline use |
| no document and no heartbeat | nothing to expire: this window has never spoken to a corporate server |

`0` hours cannot honestly mean "expired one millisecond after the fetch" — the readiness loop
refreshes on a cadence, and a predicate that expired between two refreshes would lock somebody out
while they were online. It means **`STRICT_ONLINE_GRACE_MS`, five minutes**, the same horizon the
login key is revalidated on so the two do not disagree about what recent means.

**What expiry does**: `VaultKeys.standingOf` is consulted at the TOP of every unlock, so a
deactivated or expired account is refused by every route — including a person typing their PIN, which
is what makes it a lease rather than a suggestion. **Nothing is deleted**: the vault, the wraps and
the stored PIN are untouched, one successful sync restores everything, and the sentence says so and
names the command to run. Deactivation outranks the lease in the wording, because telling a blocked
person to reconnect sends them to fix the wrong thing.

**The three exits** — export, back up to disk, clone into another account — are one permission on the
server (`PolicyDoc.export`), and are refused in the HANDLER rather than by hiding a button. A VS Code
context key is window-global and cannot be true for a personal account and false for a corporate one
at the same time, which this window may hold both of; and a button that quietly disappears reads as a
broken feature rather than as a policy. Scheduled backups take the same gate, checked at run time
rather than at scheduling time because the role can change in between, and the skip line names the
policy so an operator can tell it from a missing folder.

**Cloning inside your own vault is not an export** and is not gated: the permission says "clone into
ANOTHER account", and duplicating an entry to edit it is neither an export nor a copy that leaves.

**Honest-client, and the Boundaries table says so.** Somebody who runs their own build or reads their
own keychain is outside all of this. What it provides is that the product does not hand a person a
button that breaks their company's policy, and that pressing one anyway is refused with a reason.

#### What v4 binds, and what it deliberately does not

The header is plaintext and was protected only by the envelope MAC — a check a caller has to
REMEMBER to run, and the MAC-healing defect of 2026-08-25 is what forgetting it looks like
(decrypt, merge, re-sign, and the tamper is now legitimately signed). `headerAad` binds
`format`, `version`, `account` and `kdf` through the same length-prefixed `canonicalBytes` the MAC
uses, so a forged owner fails inside `decipher.final()` — a property rather than a branch. The MAC
stays, because it detects tampering without unwrapping the master key.

**The question to ask before binding anything: does this field change without the payload
changing?** If it can, it cannot be AAD — a MAC is the tool for mutable metadata, because a MAC
can be re-signed when the change is legitimate and an AEAD tag cannot. AAD binds metadata to ONE
sealing, so only fields that are immutable for a given ciphertext may go in it. Two are not, and both were found the honest way — by an existing test failing:

- **`wraps`** — add/remove Security Key rewrites the wraps around the SAME master key and must never
  re-encrypt the payload; that is the whole point of the wrap layer. Binding them made
  *"removing one key leaves the others working and the payload untouched"* fail immediately. Wrap
  tampering stays the MAC's job — the right tool for mutable metadata, because a MAC can be re-signed
  when the change is legitimate and AAD cannot.
- **`shares`** — colleagues legitimately append them to a folder envelope; binding them would make
  every incoming share indistinguishable from tampering.

`envelopeAad.test.ts` pins all of it, including a **frozen real v3 envelope**: nothing in the tree can
write v3 any more, so every other v3 case in the suite silently became a v4 case the day the writer
changed, and the "reading v3 works forever" promise would otherwise have had no test at all.

**No v1 is written (every vault is v3, PIN-only included).** `VaultKeys.encrypt` upgrades a v1 key on
the spot — `keyWrap.wrapPinVault` mints a master key, seals it in a **pin-wrap**, and writes v3 — so a
legacy PIN-only vault migrates on its next write and a brand-new PIN-only vault is v3 from the first.
`SyncManager.syncProfile` forces that write once for a v1 file it just decrypted (never before a good
decrypt, so a wrong PIN can't overwrite an unreadable file); `rekeyToNewPin` migrates on a PIN change
too. See [PLAN_v1_vault_migration.md](PLAN_v1_vault_migration.md). The unlock path already opens a
pin-only v3 file (a `pin`-wrap with no key-wrap → `silentPin` → `unwrapWithPin`).

| Parameter | Value |
|---|---|
| KDF | scrypt, `N=2^17`, `r=8`, `p=1` (legacy blobs: `N=2^15`) — and an open accepts **only those two tuples**, see below |
| Cipher | AES-256-GCM, 128-bit tag |
| WebAuthn wrap | HKDF over the PRF secret, `info="cred-ssh-manager/webauthn"` |
| Recovery-code wrap | HKDF over the printed code's 30-symbol core, `info="cred-ssh-manager/recovery-code"` |
| Org-escrow wrap | X25519-ECDH to the org recovery public key → HKDF, `info="creds-for-devs/org-escrow-wrap"` |
| Envelope MAC | HMAC-SHA256, `info="cred-ssh-manager/envelope-mac"`, compared with `timingSafeEqual` |

**The masker is consulted BEFORE the action, and fails closed** (`tableOrFail`, `runAndDeliver` in
`brokerResponse.ts`). A response body carries the child's stdout, so the masker is the only thing
between a command that prints its own password and the agent that composed it — and it used to catch
every error and send the original body. A missing ENTITY produced the same silence with no exception
at all, which is why `maskEntriesFor` throws `MaskSourceUnavailable` rather than answering an empty
list; an entity that exists and holds no secrets still runs normally.

The order is the fix: the table is read first, and a read that will not answer refuses the call while
there is still nothing to undo. (Just before it, the `releaseWaiting` hook stores a rotated value waiting beside the
grant's unprotected entry, so the table holds the value the action will use — `PLAN_waiting_rotation_visible`, the
security review's fix 1.) Then `run` → re-read → mask → log → answer → burn. The re-read happens
only for an action that declares `mutatesSecrets` — a ROTATION writes its new value *during* the run,
so no earlier table can hold it, and a failed re-read there WITHHOLDS rather than falling back to a
table that would mask the old credential and send the fresh one in the clear. The same rule covers the
error path: a rotation that threw after writing does not put its reason in the journal unless it can
be redacted. A withheld answer carries `actionRan: true`, so an agent does not rotate twice. Record:
[PLAN_mask_fail_closed.md](PLAN_mask_fail_closed.md).

**The broker refuses browsers at the door** (`brokerOrigin.ts`). It is a loopback HTTP server, and a
web page in the person's own browser is also on loopback — and nothing looked at `Origin` or `Host`.
The **alias door needs no token** (its authorisation is a rate limit and the consent modal, by
design — and on the MCP door, where a consent policy may stand in for the modal, a separate ceiling
of sixty silent calls a minute stands in for the rate limit, #95), and a cross-origin `fetch` with
`Content-Type: text/plain` is a *simple* request — no preflight, and the body is parsed as JSON
whatever it claims to be — so a page the person merely visited could raise the consent dialog in
their editor for any alias it could name. And the **read
routes authenticate nothing**, so under DNS rebinding a page could read the alias and entry lists.

Which check does which job is the part to keep straight, and the review gate caught the plan for this
getting it backwards. **`Origin` closes the cross-origin POST; it cannot close rebinding** — a browser
omits `Origin` on a same-origin GET, and after a rebind the page *is* same-origin. **`Host` closes
rebinding**: the browser sends the name the page was loaded from, which is the attacker's, and the
port it connected to, so both must name this listener exactly. `Sec-Fetch-Site` refuses every value
but `none`; its *absence* admits, because no command-line client sends fetch metadata at all.

`doorsFor` builds a wrapper per listener around one router, so "every listener is covered" is true by
construction rather than by every listener happening to route through one method. A refusal is `403`
with a sentence, sets `Connection: close` (the body was never read), and is said to the person **once
per window** — once across both doors, which is why they are built together rather than separately.

**There are two doors because only one listener has a port**, and getting that wrong shipped. The
second listener is a unix socket (a named pipe on Windows) — what Remote-SSH forwards and what the
WSL bridge relays into — and it shared the port's door, so it inherited the `Host` check. A caller
reaching the broker that way was never told a port, so the URL it composes cannot name ours, and
every call by NAME over the socket answered `403`. `NOT_ON_THE_NETWORK` is that listener's facing:
the `Host` check is skipped, the browser-header checks are not. Not a hole — `Host` exists to stop
DNS rebinding, that is a browser attack, and no page can open a socket or a pipe.

**What guards that transport is worth stating exactly, because "the token" is not the whole answer**
and the two listeners share one router, so every route's own authorisation is the same on both.
The TRANSPORT is guarded by the operating system: mode 0600 on POSIX, so another user is refused
before a byte of ours runs — the one real boundary the loopback port never had. On Windows the pipe
takes the default DACL, which `brokerListeners.ts` documents as a convenience rather than a
boundary. Behind that, each route authorises as it always did: the token door requires a grant
token; the **alias door requires none** — its authorisation is the dialog rate (`TokenlessCeilings`) plus the consent
modal, and it mints its own grant; the MCP door, the other tokenless one, answers to the same modal
budget when it prompts and to a separate ceiling of sixty silent calls a minute when a policy has
answered for the modal (#95) — and the **read routes authenticate nothing**, which is why the
browser-header checks stay on this listener even though no browser can reach it. This change moved
none of that; it removed a precondition that could never hold.

It reached `main` because the only thing exercising the path was a POSIX-only case in the CLI
integration suite. `brokerOriginDoor.test.ts` now drives the real second listener on **both**
platforms, which is also the first unit test that ever opened it. Record:
[PLAN_broker_origin_guard.md](PLAN_broker_origin_guard.md).

**A third door, for a Remote Bridge listener, that needs a key** (E1.2 of the scoped remote bridge,
[PLAN_remote_bridge_scoped_E1_S2_spec.md](PLAN_remote_bridge_scoped_E1_S2_spec.md); *nothing in
the extension calls it yet* — `openBridgeListener` has no caller until E2.2, and a test reads
every non-test source but the broker's own to keep it so). `BridgeListeners` (`brokerBridgeListeners.ts`) opens one
loopback listener per open bridge, each with its own port and a key of 32 random bytes minted at that open,
and `doorsFor(...).forBridge(port, key, context)` is the only way to a door for it. The door decides in this
order: a browser mark, then **no `X-Creds-Bridge` header** (`BRIDGE_NO_KEY`), then **a key that differs**
(`BRIDGE_WRONG_KEY`), then `Host`. The key is compared as `timingSafeEqual` over two SHA-256 digests, so a key
of another length neither throws nor returns early, and a repeated or non-string header is a wrong key. The key
is decided before `Host` so an old `creds` (no key, `Host: 127.0.0.1:1`) is told to update and not that it
looks like a browser; every answer is a `403 forbidden` carrying one fixed sentence, and the key refusal has its
own note, once per window, because the browser note says "browser-shaped". The router receives a frozen
`BridgeContext` from the door (`bridgeContext.ts`) as a third argument, `undefined` on the port and the socket
and written at each call site; nothing in a request can set it, and the key is not in it. Behind the door the
bridge serves an allow-list (`bridgeAllowList.ts`; E1.2 shipped it with one route, `GET /v1/health`, and E1.3
filled it, below); everything else is `404 not_supported` with `Connection: close`, before any body is read. Opens for one `bridgeId` are chained, so a
reconnect cannot leave the earlier port and key usable, `close()` ends kept-alive connections too, and
`dispose()` closes every bridge listener and refuses later opens, before the broker starts anything for them.

**The allow-list, the note schema and the scope wall of a Remote Bridge** (E1.3 of the scoped remote bridge,
[PLAN_remote_bridge_scoped_E1_S3_spec.md](PLAN_remote_bridge_scoped_E1_S3_spec.md); *still nothing in the
extension opens a bridge* — `extension.ts` passes no `bridgeWall`, and without one `openBridgeListener` rejects, so
a door with no wall cannot exist). Three things stand behind the third door.

*Purity is transitive.* R2 of `bridgeBoundary.test.ts` walks `import … from './x'` (not `import type`) from the bridge's modules
(`bridgeContext`, `bridgeNote`, `bridgeAllowList`, `bridgeScope`, `brokerBridgeToken`, `brokerBridgeListeners`, `brokerOrigin`,
`grantWords`) and fails naming the chain when any module they load imports `vscode`; `expiredMessage` therefore lives in the pure
`grantWords.ts`, not in `grantLimits.ts`, which reads a setting.

*What it serves.* `BRIDGE_ROUTES` (`bridgeAllowList.ts`) names every route of `contract/broker-v1.json` and
`/v1/alias/<action>`, served or refused with its reason, and a request is looked up by method and pathname exactly,
so a route that is in neither table is refused at run time and turns `bridgeAllowList.test.ts` red until somebody
decides about it. Served: the reads (`health`, `kinds`, `kind-help` as they are; `aliases`, `entries`,
`config-snippet`, `folders` through the wall), and `exec` and `query` on the token, alias and MCP prefixes. Refused
`403 denied` with the export sentence: `exportEnv`. Refused `404 not_supported` with `BRIDGE_NOT_SERVED` (*A person can do it in the VS Code window.*, kept for the rows that exist): `run`
(E3 decided: a stored command runs from the person's machine only, `bridgeAllowList.ts`), `terminal`, `up`, `down`, `rotate`, delete, create, the folder verbs
and the config read. A path the table does not know at all (an unlisted method and path, `rotate` on the token or alias prefix, a route added later)
answers `404 not_supported` with `BRIDGE_UNKNOWN_PATH`, *A Remote Bridge does not serve this request.*, which promises nothing: there is no
row for a person to do it from. The note a bridge publishes (`bridgeNote.ts`) is six fields, and `contract/broker-v1.json`
carries them (`bridge.noteFields`) with the header and the directory, and the alias prefix (`aliasPrefix`), all
additive, `version` still 1.

*Which entries it reaches.* `BridgeScopes` (`bridgeScopeStore.ts`, re-exported by `bridgeScope.ts`) keeps, per account and
server entry, the ids a server's agent may reach and whether it is asked each time, **in a file per record**,
`<globalStorageUri>/bridges/scopes/<sha256 of the key>.json`, never in the vault and (epoch 3 of the plan) **not in
`globalState`**: each window holds its own copy of that and the last write wins, so a narrow made in one window could
fail to reach the window that owns the bridge, and a stale write could bring back what the owner removed. The file is read
fresh and synchronously on every check; it carries `v`, `accountId`, `serverEntityId`, the ids, the switch, a `revision` and
`at`, and a file that is absent, unparseable, not that shape, or names another account or server than the one asked for is an
empty scope at the revision `NO_SCOPE` (`'absent'`). **The revision is a fresh random id (`crypto.randomUUID()`) at every
write, never a counter** (Amendment 2, B.5): a counter that starts again at 1 after a Close lets a picker holding a copy from
before the Close save over the scope picked after it. `NO_SCOPE` is never written to a file (a file that carries it is not a
scope), and a `set` that expects it lands only while the file is still absent. A write goes through the cross-window lock (`writes`, a `LeasedQueue` over a `WindowLock` at
`bridges/scopes.lock`; E2.2 builds it), re-reads inside it, is refused with `SCOPE_STALE` when the revision it was made from
is no longer the file's, and is written temp-and-rename (the rename retried 3 times on EPERM/EBUSY, as on Windows when a
reader holds the file); 64 files at most, the oldest `at` pruned inside the lock, and `forget` removes one on Close.
`doorView(bridge, wall)` wraps every way the router looks
something up, so an entry out of scope answers through the route's own not-found function exactly as an entry that is
not there: the alias and entry listings drop it (and `can` is narrowed to `use`, `dependsOn` to names that are listed, after the placeholder of the local row, `HIDDEN_DEPENDENCY`, is dropped: the filter by name never serves it, X1 of [PLAN_agent_list_fields_hidden_n1_n4_n6.md](PLAN_agent_list_fields_hidden_n1_n4_n6.md)),
the snippet and the folders say nothing of it, the MCP lookup runs for every id narrowed to the context's account and
the scope decides afterwards (so the time it takes is not an answer), and a token out of scope is unknown whether it is
live or expired. **The listing and the snippet are per account**: `McpEntry` carries no account and an envelope may repeat
an id across accounts, so a wall by id alone over the whole vault's listing would also list the other account's row. The
bridged view reads them from `wall.listEntriesOf(accountId)` and `wall.visibleConfigOf(accountId, id)` (the real
`visibleMcpEntries` / `visibleConfigDetails` over `accountOnlyVault(storage, accountId)`, in `mcpAccountVault.ts`, a carrier in
`pinReaderBoundary.test.ts`: it hands the secret getters on and reads nothing). **Those four suppliers of the vault side of
the wall (`storedTexts`, `listEntriesOf`, `visibleConfigOf`, `entryRefusal`) are one production function,
`wallSuppliersOf(vault)` in `bridgeWallSource.ts`** (Amendment 2, B.6): E2 wires `{ scopes, refSource, ...wallSuppliersOf(storage) }`
and the scenarios' wall world builds its wall from the same function, spying on it and defining none of the four, so a scenario
about the listing or the snippet runs through what production runs. It reads the scope AFTER the
listing's `await`, so a narrow that lands while the rows are being read is the scope they are cut by. The existing doors get
`OPEN_VIEW`, which hands back the functions it was given. A token on a bridge
only authenticates (`brokerBridgeToken.ts`): the call is minted as a grant of its own and asked every time, a Deny
refuses that call and not the token, and the token's use count moves at the action boundary, before the call grant's.
The token's status is read **after** the body (`bridgedTokenCall` is handed `() => status`, not a snapshot), so a Deny that
lands between the token's lookup and the body's arrival is seen at once and not only at the launch gate. **That check runs
inside the slot, after `admit`** (Amendment 3, C.5): a token the person denied is an asking call like any other, so a loop of
posts with it is counted (sixty a minute answer `403 denied` with a line each, the rest `429` with one line per window, and
`busy` while another dialog is open) and not one journal line and one queued append per request with nothing counting them. A
token that is gone by then (evicted, or run out by idle time or call count while its body arrived; `status()` is `tokenStatusNow`, which
is `undefined` for it) is answered `401 unauthorized` with the unknown-token sentence and no line, instead of being asked about and refused at `spentToken`. Neither mints a grant.

*What using an entry reaches, and what a bridge is told.* An ssh entry's linked key and jump chain are part of using it,
not scope targets (`sshkey` can never be opened to MCP, the value stays on the laptop, the edit verbs are off the list), so
they work through a bridge; a `creds://` reference puts a value into a command and stays strictly scoped. But the sentences
of `sshExecAuth.ts` and `sshOptions.ts` name the key entry or the jump host, and `Could not write the stored key` and `Could
not run ssh` carry a path or argv, so on a bridge (`ctx.bridge` set) `sshUseActions.ts` answers them through
`bridgedRefusal`: the code of the refusal it replaces and `BRIDGE_USE_REFUSED(name)` as the body, the real sentence to the
agent journal. `ssh`'s own stderr is returned as it is and may carry a jump host's address (the plan's decision). An entry
with `agentForward` is refused on a bridge, twice with one sentence (`AGENT_FORWARD_REFUSED`): before the dialog through
`wall.entryRefusal` (inside `referenceRefusal`, so it is also the launch gate's word), and in the action against the live
entity, before a key is written to disk. **A bridged call is ONE fresh connection that carries the command and nothing else**, whatever the entry or the laptop's own
`ssh_config` says (Amendment 2, B.3; Amendment 3, C.1-C.2): the action passes `bridged` to `buildSshExecArgv`, which hands the
composer the entry with its `-A` and its port forwards taken away (ssh lets `-A` win over `-o ForwardAgent=no` in either order, so the
flag is removed, not out-voted) and pushes `BRIDGED_SSH_OPTIONS` after it: `ForwardAgent=no`, `ControlPath=none`,
`ControlMaster=no`, `ClearAllForwardings=yes`, `ForwardX11=no`, `Tunnel=no`. `ForwardAgent=no` alone was not enough: with
`Host * / ForwardAgent yes` and `ControlMaster auto` in the laptop's config the person's own Connect is the master, a bridged exec to
the same `user@host:port` joined it as a second session, and OpenSSH exports the connection's forwarded agent socket to every session of
the connection while authenticating nothing for the mux client (the pinned key, `StrictHostKeyChecking=yes` and the pinned
`UserKnownHostsFile` are not applied, and the port it was given is not the one it reaches). An in-scope entry's `portForwards`
are stripped rather than refused (an exec needs no forward, and a forward is a road from the server through the laptop); **plan
change 3.1**. `-J` (the jump chain) is not a forwarding and stays as the wall decided. `SSH_AUTH_SOCK` is not cleared from the
child's environment, because that would also change how the in-scope entry authenticates; what is removed is the server's view of
it. `ProxyCommand`, `LocalCommand` and `SendEnv` in the laptop's config are the person's own words for every connection they make
and stay. The agent is told nothing per call (the strip is unconditional, and a sentence would disclose the shape of the entry); the
sentence belongs in the E4 help ("a bridged command runs on one fresh connection that forwards nothing"). Off a bridge the argv was
byte for byte what it was, until G2 (2026-11-17) added the two `NO_CONNECTION_SHARING` options to every run: a bridged argv still holds the six, unchanged and in the same place, and a non-bridged one holds exactly those two words more, after the composer's words and `ForwardAgent=no` of `ownAgentWords`, before `-i`, `-p` and `--` (the paragraph *The bridge's `ssh` and no connection sharing (G2)*). The argv is pinned by tests; that it really stops forwarding and joining is measured by section 8 of
`scripts/ssh-agent-itest.cjs` (`itestForwardAgent.cjs`: the agent legs, and a mux pair, two `sshd -d`, a master on one and the
production argv aimed at the other) on a runner with `sshd`, and on Windows OpenSSH it is the owner's M8. A reference refusal echoes nothing of the stored text: `REFERENCE_REFUSED(name)`
takes no reference. A throw out of the credential read (`prepareAuth`) gives the exec slot back (it used to leak it), and so does a
key file that cannot be removed (Amendment 3, C.6: `removeKeyFile` catches the `EPERM`/`EBUSY` a Windows lock gives, writes
`ssh:exec — the key file could not be removed: …` to the journal, and the exec slot comes back in the same `finally`; the finished
result stands, and the leftover file is the person's own, in a folder only they can read).

**The bridged `ssh:exec` road (E1.6 of the scoped remote bridge; spec `research/PLAN_remote_bridge_scoped_E1_S6_spec.md`).** A bridged call no longer runs
under the laptop's `ssh_config`: it runs under ONE file written for the call, with an environment built new, and what each leg offers and to whom is
decided by the code before the spawn. Nothing here is reachable by a user while `test/bridgeBoundary.test.ts` R1 keeps every bridge door closed (E4.1
flips it). The pieces, in the order a call meets them:

- *The walk.* `ssh:exec` resolves its chain with `resolveJumpHops` (`sshOptions.ts`), which answers the hop ENTRIES in the order of the `-J` text beside
  the same value `resolveJumpChain` always answered (one private walk, two views; `resolveJumpChain` answers the same object, key for key). A chain with a `-J`
  text and no entries on a bridge is refused (`internal`, R9): the hop blocks could not be written.
- *The writer* (`bridgedSshCall.ts`, with its pass 1 in `bridgedSshRefusals.ts` and the sentences in `bridgedSshSentences.ts`). `sshDepsFor` wires
  `bridgedSshConfigWriter`; a deps with no writer is still refused before any slot (`unguardedBridge`, reason `no per-call ssh_config for this call`).
  `writeBridgedCall(base, input)` has two passes. **Pass 1 writes nothing** and refuses, in this order: a user (the destination's or a hop's) that fails
  `unsafeBridgedUser` (`isSafeSshUser` and no `$` and no backslash: a `-J` user reaches a shell on some builds, so a Windows login `CORP\alice` is refused on a
  bridge), a host that fails `bridgedHostWord` (a name, or an IPv6 address: brackets for a hop, with or without them for the destination; `gw:2201` and `[gw]` are
  refused; a zone id fails `isSafeSshHost`; a HOP named `none`, in any letter case, has no word either, because `-J none` drops the jump: R6, the host sentence, which says
  `is the word "none"`; a destination named `none` is an ordinary word), two legs with one `Host` word (compared in lower case, brackets off: R4), an entry whose `hostKey` is not
  empty after a trim and does not parse with `parseHostKey` (R11: it is never run as an unpinned leg; a known_hosts line typed whole is one such value; a password destination with such a pin
  hears R11, not R5), a hop credential that is a password, nothing, a value the opener stopped or a sealed key (R1-R3; the sealed check is `sealedKeyRefusal`, shared with
  `byStoredKey`), a password destination with no pin (R5), and a path that fails its rule. A path the FILE carries (a hop's key path, typed or written for the call, the pin files, the sentinel,
  both known-hosts paths) is asked `unsafeBridgedFileValue`: empty, a quote, a control character, `${`, two backslashes in a row, a backslash before an apostrophe, or a last backslash
  (R6). A path that goes to the argv alone, the destination's typed `-i` path, is asked `unsafeSshConfigValue` (unchanged, so a typed `\\fs\keys\id` is let through and `-i` carries it as
  typed); both kinds of typed path are refused for `%` (R10: `ssh` expands it, X2). Where the path at fault is one this extension made (the keys folder, the call's own key file, a pin
  file, the sentinel, `bridges/known_hosts`), the sentence is R14, which names the storage folder and asks nothing of the person that they cannot do; R10 stays for a typed path and R6's
  known-hosts sentence for the person's own `known_hosts`. **Pass 2 writes**, and a failure in it removes what it wrote and answers `internal` (R7): the keys folder (0700); each stored hop key with
  `materializeCallKey` (a random name, no id: change 9.1); one pin file for each pinned leg, `call-<uuid>.known_hosts`, holding `knownHostsLine(<the Host word in lower case>, port, key)`
  (never `materializeKnownHosts`); `bridges/` (0700) and, when a leg is first contact, `bridges/known_hosts` **opened for append** (an `accept-new` that cannot write goes on and
  records nothing); the call's folder `keys/<pid>/<call name>/` (0700, `bridgedCallFolder`) and `c.conf` (0600). Its answer carries `cwd`, `configFile` (`c.conf`), `pinned`,
  `jump` (the `-J` text built with `hopOf` from the entries it CHECKED), `afterRun()` and `remove()`. A hop credential's `warning` goes to the journal first. A call whose legs are ALL pinned has no first contact: it reads neither `bridges/known_hosts` nor the person's `known_hosts`, before the run or after it, and its `afterRun()` answers an empty list (W17).
- *The file* (`bridgedSshConfig.ts`, pure). In this order: one `Host <word>` block for each hop with exactly three keywords (`IdentityFile`, `StrictHostKeyChecking`,
  `UserKnownHostsFile`: the pin file, or for `accept-new` the first-contact file and the person's own `known_hosts`), a destination block of two keywords only when the entry pins a
  host key, then `Host *` from `BRIDGED_LOCKDOWN` (seventeen lines) plus the sentinel `IdentityFile "<keys>/no-default-identity"` (a file never made: it makes the identity list not empty,
  so `ssh` adds no default file), which is followed at once by `PubkeyAcceptedAlgorithms -sk-*` (asked for, in `Host *` alone, once: the algorithms of a security key are left out of what
  `ssh` may offer; that no PIN is then asked is the itest's leg (o) to observe, and until it has run only the line is pinned), and `UserKnownHostsFile "<storageDir>/bridges/known_hosts" "<home>/.ssh/known_hosts"`. A caller hands in no keyword. Our own paths are quoted with
  each `%` written `%%`; a typed key path is written as typed; backslashes are written once. The `Host` word keeps its letter case (a pattern is compared with the host as typed).
  `bridgedConfigText` asks every rule again and refuses two legs with one word itself, so no caller can get a file in which two legs are one block.
- *The spawn* (`bridgedSpawn`). `buildSshExecArgv` on a bridge takes `configFile` and `pinned`: `-o StrictHostKeyChecking=yes|accept-new` and **no** `UserKnownHostsFile` word,
  `BRIDGED_SSH_OPTIONS`, for a password destination `BRIDGED_ASKPASS_OPTIONS` (`BatchMode=no`, `PasswordAuthentication=yes`, `KbdInteractiveAuthentication=yes`; they bind the outer leg
  only), `-F c.conf` (relative: `-F` is handed to the nested `-J` command unquoted), `-i`, `-p`, `--` and the destination as `user@<Host word>`. It answers `undefined` for a call with no file,
  with a known-hosts file, or whose user, host or key path fails its rule: the second line (R8, `no_credential`). The `cwd` is the call's folder, which holds `c.conf` and nothing else.
  The environment ASKED FOR is `bridgedSshEnv(process.env, platform, extra)`: `PATH` and `HOME` (POSIX); on Windows the seven of `BRIDGED_ENV_WINDOWS` (`PATH`, `SYSTEMROOT`, `USERPROFILE`, `HOMEDRIVE`, `HOMEPATH`, `TEMP`, `PROGRAMDATA`, with the source's values: Win32-OpenSSH answers 255 and prints nothing without `PROGRAMDATA`, M9)
  and the three of `BRIDGED_ENV_BLANKED_WINDOWS` (`USERNAME`, `USERDOMAIN`, `LOGONSERVER`) as `''`; for a password destination only the four askpass names (`SSH_ASKPASS`, `SSH_ASKPASS_REQUIRE`, `CREDS_SSH_PASSWORD`, `DISPLAY`);
  never `SSH_AUTH_SOCK` or a `CREDS_REF_` name; it throws on an `extra` name that is not on its list (`BRIDGED_ENV_EXTRA`). **What a child RECEIVES is a second fact.** On Windows Node's libuv adds eleven names of its own to a child whose block lacks them
  (`BRIDGED_ENV_RUNTIME_ADDED_WINDOWS`: the seven that are there, plus `SYSTEMDRIVE`, `WINDIR` and the three identity names); the module writes none of them, and it asks for the three identity names as empty strings so the runtime does not fill them
  with the account's name, domain and logon server (the owner's Q14, 2026-11-16; PW3 saw the empty values arrive). No comment claims what a child receives: it is observed in a child, by (b) 4 of `bridged-ssh-itest.cjs` on Linux and by WN3 of `bridgedEnvWindows.test.ts` through `runBounded` on `windows-latest`.
- *The road* (`execOverSsh`, with `bridgedSshRoad.ts` for the bridged half). Off a bridge the lines are the ones it always ran. On a bridge: the writer, `bridgedSpawn`, and `runSshExec`
  with that argv, environment and `cwd`; in the `finally`, the sentences of `files.afterRun()` go to the journal, then the destination's key file is removed as before, then `files.remove()`
  (each file in its own try; a failure is one note, `ssh:exec — a file of the call could not be removed: …`). Every refusal is before the spawn, goes to the journal as
  `<entry>: <sentence> (a Remote Bridge was told only that it could not be used)`, and answers the agent `BRIDGE_USE_REFUSED(<entry>)` with code `no_credential` (R7 and R9: `internal`).
- *The client check, and the floor* (§S6.14 Y3; `bridgedSshClient.ts`, no `vscode`). A bridged `ssh` is first asked for its version. `clientVerdict(exit, stdout, stderr, platform)` reads what
  `ssh -V` answered: the token is `^OpenSSH_(for_Windows_)?(\d+)\.(\d+)` at the very start of **stderr** (a word later in a line, or on stdout, is not a version), major and minor are compared as
  numbers, and on `win32` the token must be the `for_Windows_` one. R12 (`sentences.clientNoVersion`) when the exit is not 0 or there is no token, with the exit code and nothing of the output; R13
  (`clientBelowFloor`) when the version is below the floor or, on `win32`, the build is another, with the matched token and the floor. Both name no entry: they are true of the computer, and
  they reach the journal only, as every refusal does (the agent reads `BRIDGE_USE_REFUSED`). The floor is the one constant `BRIDGED_SSH_FLOOR` (`{ other, win32 }`): **OpenSSH 8.9, and Win32-OpenSSH 9.5 on Windows** (the owner's Q12, 2026-11-16; probe PV1 ran the whole bridged itest on `ubuntu-22.04`, OpenSSH 8.9p1, and `ubuntu-24.04`, 9.6p1, green on both, on 2026-11-16: `module_tests.md`). 8.9 is accepted and 8.8 is R13 on a POSIX build; on `win32` 9.5p2 is accepted and 8.1p1 is R13, and the portable `OpenSSH_9.9p1` is R13 whatever its number. The verdict can be asked under another
  floor (`clientVerdictUnder`), so a test says which floor it is about. **Where:** `bridgedSshClientCheck({ storageDir, … })` is the dep `SshUseDeps.bridgedClient`, as `bridgedSshConfig` is for the writer;
  a bridged call with none is refused before any slot (`unguardedBridge`, reason `no client check for this call`). The road gives the writer a `beforeFiles` hook; the real writer calls it after pass 1 has
  refused nothing and before pass 2 writes a file, so a call that pass 1 refuses spends no `-V` spawn, and R1-R11 are said before R12 and R13 (`beforeFiles` is required in the writer's request, and `bridgedLaunch` records whether the check ran and passed: a writer that answers ok without it has its files removed and the call is refused `internal`, with the journal sentence `writtenUnchecked`, "The files of this call were written without the client check having passed."). The spawn is `runSshExec(['-V'], …)` with the program of `sshSpawnLaunch` (the one the call then runs), the environment `bridgedSshEnv(process.env, process.platform)`, a fresh
  call folder under `keys/<pid>/` (`bridgedCallFolder`) that holds nothing and is removed afterwards (a failed removal is one journal note and does not hide the verdict), the window's and the request's guards,
  and a 10 s timeout (`CLIENT_CHECK_TIMEOUT_MS`); `runBounded` ends a child that outlives it with SIGTERM, then SIGKILL, and the verdict is R12 (no exit code). A runner that cannot start `ssh` at all is R12 too; a request
  that ended is not an answer, and its error goes on. **A good verdict is kept per program for the life of the check** (one check per `sshDepsFor`, so per window); a bad one is not kept, and the next call asks
  again. Tests: `bridgedSshClient.test.ts` (CV1-CV7, the spawn's program, argv, environment, folder and bound, the keeping, a real stand-in program killed at the bound), `bridgeLinks.test.ts` (L15-L18, G3, and G2 for
  the wiring).
- *First contact.* A leg whose entry pins no host key is first contact: `accept-new`, recorded in `bridges/known_hosts`, which lives outside the keys folder so the record survives a purge.
  After the run the journal gets J1 for each line added to that file (`first contact through a Remote Bridge: <name> <algorithm> <fingerprint> was added to bridges/known_hosts`) and J2 for
  each first-contact leg whose name is in neither that file nor the person's own (so the next call would accept any key). The person's own `known_hosts` is read, never written. What is
  promised is *opened before, reported after*: a write that fails later in the call is not prevented, because `ssh` itself goes on after it.
  A storage folder on a UNC path (`\\server\share\…`, for example a roaming profile) is the case that used to be open on Windows (`ssh` 8.7+ reads the `\\` inside the quoted value as
  one `\`, so a first contact would not be recorded, measured with `-G` on 10.2p1, not yet on Windows). It is refused before the spawn now: the keys folder and `bridges/known_hosts`
  are values of the file, so R14 is said, and so it is for a profile folder with `%` and a stored key. The person's own `known_hosts` on a UNC path is refused with R6's known-hosts
  sentence. What is pinned is the refusal, in unit tests; nothing here claims how a Windows `ssh` reads such a path. Lifting the refusal is a todo (E4.3).
- *The database client on a bridge* (`bridgedDbProfile.ts`, `bridgedDbSentences.ts`, `dbCliLauncher.ts`, `agentUseActions.ts`; the E1.6 spec §S6.15, Z1-Z3). A bridged `query` is a local
  subprocess under agent-written input, and what the client can log in as is what it is handed, so a bridged client is **never handed the stored connection**: it is handed one this extension builds from the entry's own
  fields, and only for a client and system whose behaviour was measured. In the order `dbQueryAction.run` asks:
  1. *The gate.* `BRIDGED_DB_PROFILES` (`bridgedDbProfile.ts`) has a row for each of `psql`, `mysql` and `sqlcmd` on `linux`, `win32` and `darwin`, and **no row is served**: until E1.7 turns one to served in the
     commit that records its probe runs, every bridged `query` is refused. It is asked once the entry's `dbType` is known and **before the stored connection is read**; a pair with no row (another platform, `mongodb`)
     is not served either. The refusal writes DR1 to the agent journal in the form of `bridgedRefusal` (`<entry>: <sentence> (a Remote Bridge was told only that it could not be used)`), answers
     `not_supported` with `BRIDGE_USE_REFUSED`, and nothing is spawned. The table is a dependency of `dbQueryAction` that defaults to the production one, so a test names another. A call through the main port is
     not asked: its launch is byte for byte what it was.
  2. *The stored value's own refusals*, as before (no connection, a withheld one). The profile's check (3) is asked **before** the postgres "not a plain postgres:// URL" sentence, so on a bridge a postgres entry that is not a plain URL earns `BRIDGE_USE_REFUSED` and the detail (DR6 for the connection) goes to the journal, where the detailed sentence would have told the agent on the server what the entry holds; off a bridge that sentence is unchanged (DG4b).
  3. *The connection is built* (`bridgedDbConnection(dbType, stored, entryName)`). A postgres entry is a URI whose scheme is `postgres:` or `postgresql:`; a mysql or mssql entry a URI or a key-value string, as
     `parseDbConnectionString` tells them apart. A URI's query is read from the raw text, split at `&` and at each first `=`, key and value percent-decoded once; a part with no `=`, an empty part or key, a
     decoding that fails, a fragment and a key given twice are refused, and keys are compared after decoding, exactly (PQ2 saw `%70assfile` leak and libpq take the last of a keyword written twice). A postgres URI takes three
     keys: `sslmode` (one of libpq's six words, in lower case), `connect_timeout` (one to four digits) and `application_name` (1 to 63 of letters, digits, space, `_`, `.`, `-`); every other key is refused, `passfile`,
     `service`, `sslcert`, `host` and `options` among them; a mysql or mssql URI takes none, and a key-value string only the spellings the parser reads (`server`, `host`, `data source`; `port`; `database`, `initial catalog`;
     `user id`, `uid`, `user`, `username`; `password`, `pwd`), one key to a field; a key-value value that begins with a quote (`Password="a"`, as an ADO string writes one) is refused, because the profile builds from the value as written and a kept quote would be the password's first character (DP16). Then: the host (required for every client; for `psql` and `mysql` one network host name or address, so an empty host, a socket
     folder, a Windows path and a list of hosts are refused; for `sqlcmd` one host name of the same alphabet and no IPv6 address yet: once the key-value split has taken a port, `Server=::1` would be host `:` and port `1`, so a host with a colon, a comma or a bracket is refused, and so is one beginning with `-`, which `sqlcmd` would read as the next option after `-S` (DP17); a `host\instance` name is refused for the same reason, until E1.7 measures how `sqlcmd` reads it), the port (digits, 1 to 65535), the user and the password (both stored and not empty,
     for every client: an entry with none is refused, since a client then logs in with something that is not the entry's), the database (for every client one that does not begin with `-`, since a client reads it as an option after `-d` or `-D`; for `psql` also not a name libpq would read as a connection string: one holding `=` or
     beginning `postgres://` or `postgresql://`), and no control character in any field. The rules are asked in that order, and a test pins it.
  4. *The sentences* (DR2-DR6) are for the journal only; the agent reads `BRIDGE_USE_REFUSED`. They name the entry and, for a setting, a key from a fixed list of the client's own setting names kept in
     `bridgedDbSentences.ts` (otherwise the words `an unknown setting`); none holds a value or any other text of the stored connection, and a test puts a sentinel in every value of every refused case. DR6, the sentence for a
     field outside its shape, ends with the constraint the field did not meet, in fixed words (`it must be a whole number from 1 to 65535` for a port, and so on per field and client; DP15), and a value with a quote in a key-value
     string has its own ending (`in a key=value string it must not begin with a quote`). *In the code* a refusal is a value: every parsing and validation helper of `bridgedDbProfile.ts` returns its result or a refusal value, and the one
     door answers the first as `{ ok: false }`; no helper throws, and none writes into an object it was given (a scan test holds both, `bridgedDbProfileStyle.test.ts`).
  5. *The query*, `refuseQuery`, as before.
  6. *The launch* (`buildDbQueryLaunch(..., { bridged: true, absentFile })`, which calls the same builder and answers `undefined` on a refusal). `psql` gets `-X`, `-c`, the query with its one leading space, `--`
     and one libpq keyword string: `host`, `port`, `dbname`, `user`, the settings, then `passfile`, `sslcert` and `sslkey` at `absentFile`, written last because libpq takes the last value of a keyword written twice;
     each value in single quotes, a backslash before every backslash and quote, an IPv6 host without its brackets, and **no password keyword**. `mysql` gets `--no-defaults` first (an option file's
     `load-data-local-dir` survives `--local-infile=0`) and `--protocol=TCP` straight after it (both clients take it there, PM1), `-h` always named so that `localhost` means TCP and never the socket file, `-P`,
     `-u`, `-D`, the three pins and `-e`. `sqlcmd` gets today's arguments, `SQLCMDUSER` always. The password rides the client's own variable. The environment is `bridgedSshEnv`: `PATH`, `HOME`, the password
     variable and, since §S6.14 Y6, the names that close the files the client would read under `HOME` (`MYSQL_TEST_LOGIN_FILE`; `PGPASSFILE`, `PGSSLCERT`, `PGSSLKEY`), each at `absentFile`, a path from
     `materializedKeyPath(storageDir, 'no-client-file')` that nothing ever writes. A bridged `psql` or `mysql` launch with no `absentFile` is refused (`undefined`).
  Those variables, `-X` and `--no-defaults` are **defences inside the profile, not the lock**: PQ1 and PQ2 saw a stored URI's `?passfile=` and `?service=` outrank the variables and send the person's own password, and a URI-named
  certificate offered, which is why the stored string is never handed over. Off a bridge nothing changes: `buildDbQueryLaunch` without `bridged` answers byte for byte what it answered before, for every input, the refused ones
  included, and a unit test compares 122 connections with a record of that. **What this did not do (E1.6; E1.7 adds the controls and the check in the next item):** it served no pair, so no bridged query ran anywhere; it writes no authentication control (`require_auth`,
  `gssencmode`, a plugin rule, a `sqlcmd` flag), sets no client floor and checks no client's version, and a client that logs in with something other than the entry's password (GSSAPI, SSPI, a plugin) is E1.7's, with
  its probes. No door reaches a bridge in production (R1, then the switch of parent §4.5).
- *The database client on a bridge, E1.7 (V3-V5; the E1.7 spec §S7.5, §S7.6 and §S7.8, `bridgedDbClient.ts`, `bridgedDbQuery.ts`, `bridgeWallSource.ts`).* **One pair is served** (V8, 2026-11-24): the ODBC `sqlcmd` on Linux, item 5; every other pair stays refused (item 6). What follows is what a served pair is built from, pinned by tests under a table the tests hand in.
  1. *The authentication controls* (V3). `buildDbQueryLaunch(..., { bridged: true, absentFile, verdict })` takes the verdict of the client check and writes the controls of the client's vendor, and only that vendor's. `psql`: `gssencmode='disable'`, `sslcertmode='disable'` and
     `require_auth='password,md5,scram-sha-256'` stand LAST in the keyword string, after `sslkey` (libpq takes the last of a keyword written twice, PQ2); `require_auth` names password methods and never `gss`, `sspi` or `none`; and `host`, `port` (5432 when the entry
     names none) and `dbname` (libpq's default, the user name) are written EVERY time, because Debian's and Ubuntu's `pg_wrapper` reads `~/.postgresqlrc` and fills any of the three the string leaves out (PA1-i, 4 of 4; never one it names). An older libpq (14, 15) refuses
     the keywords it does not know before it connects: it fails closed. Oracle's `mysql`: `--plugin-dir=<absent file>` and `--skip-enable-cleartext-plugin`, straight after `--protocol=TCP`; MariaDB's client: `--plugin-dir` alone, because it knows neither
     `--restricted-auth` nor the cleartext flag and a flag a client does not know ends it (PA1-d); go-sqlcmd: `--authentication-method=SqlPassword`, last (PS1 saw it known; it does **not** stop the NTLM sign-in of a user written `DOMAIN\\user`, so go-sqlcmd stays unserved); the ODBC `sqlcmd`: none. A
     bridged launch with no good verdict of its own client's vendor is `undefined`, and its program is the verdict's file, never the bare word. Off a bridge nothing moves (Q11, Q11b).
  2. *The client check* (V4, `bridgedDbClient.ts`, no `vscode`). `dbClientVerdict(rows, client, platform, exit, stdout)` reads the version line (`psql --version`, `mysql --version`, `sqlcmd -?`) on stdout only, anchored at the start of the answer or of a line, into a vendor, a version and a
     build tag (what follows the version on its line, as the PA1-a leg records it), and serves it only when the row of that client and system lists that exact build (DR8 otherwise: a version below, above or between recorded ones, and a recorded version with another tag, are all refused; DR7 for an exit that is not 0 or a line no reader reads).
     `resolveDbProgram` walks the bridged `PATH` (absolute folders only; `<word>.exe` on Windows) to the first file, with the identity of the file behind a link (real path, size, modification time, and whether it begins with `#!`). `bridgedDbClientCheck` asks that file's path
     for its version: under `bridgedSshEnv` and no name of its own, bounded at 10 s, in a folder of its own that holds nothing (`inEmptyFolder`: a fresh random name under the window's keys folder, removed in a `finally`); it takes **no exec slot**; two calls for one file before an answer share one spawn, which only
     the window's end and the bound can end, so one caller's ended request goes on as ended and the others still get the answer; a **good verdict is kept per file, bound to its identity** (another size, time, real path or first file on `PATH` asks again) and never for a launcher; a bad one is handed to those who waited and kept for nobody. A table that serves nothing for the client starts nothing. `dbQueryAction` builds
     one check per window with its own table, so a window cannot be wired without it.
  3. *The bridged order* (V4, `bridgedDbQuery.ts`; `agentUseActions.ts` hands a bridged call over in one statement and keeps the off-bridge road, which now reads the stored connection through the same `storedConnectionOf`): the gate (DR1), the stored connection, Z2's refusals (DR2-DR6), `refuseQuery`, the client on `PATH` (`tool_missing`), the client check (DR7, DR8), the build with the verdict (DR9, code `internal`, when it answers nothing: the main port's sentence about a client that is never launched would
     be false there), the exec slot, and the spawn of the file the check asked, from another folder that holds nothing, removed after a good run, a runner that threw and a request that ended. No step before the check starts a process, so a refused entry or query spends no version spawn. The journal sentences are DR7-DR9 (`bridgedDbSentences.ts`): the client's name, the exit code or `unknown`, the token the pattern matched, the system and the recorded builds, and no path and no value of the entry.
  4. *The refusal before the dialog* (V5). `wallSuppliersOf(vault, { profiles, platform })` (both required, so a wiring that forgets them does not compile) answers the agent-forwarding refusal first and then, for a database entry whose client has no served row on this system, `{ code: 'not_supported', message: BRIDGE_USE_REFUSED(name), detail: DR1 }`, reading the entry's details and never the stored connection.
     `Refusal` has an optional `detail`, `usable` hands it to `respondError`, and the journal holds DR1 for the agent's generic body; the grant of the call is dropped and nobody is asked. The gate in `run` stays (asked twice). **No production code wires a wall yet** (E2.2 wires it, through this function, with the production table and `process.platform`); the scenarios' wall is built by the same function. *Observed, not as the spec's §S7.8 reads:* a bridged token call rides a grant of its own, so the token lives on and a second call with it is refused the same way before the dialog; it is not answered as an unknown token.
     Tests: `dbCliLauncher.test.ts` (Q1-Q3, Q11b, Q12, Q12b, Q13), `bridgedDbProfile.test.ts` (DP14, DP14b, DP18, DP18b, DP19), `bridgedDbClient.test.ts` (DC1-DC13), `bridgedDbDoors.test.ts` (DG5-DG11, DC13, DG2b) over `bridgedDbQueryWorld.ts`, `bridgeWallSource.test.ts` (BW3).
  5. *What is served* (V8, `BRIDGED_DB_PROFILES` in `bridgedDbProfile.ts`). The row `sqlcmd`/`linux` serves the ODBC client (`odbc-sqlcmd`) at three recorded builds, each with the driver its legs ran on:
     `17.12.0001.1` `Linux` with the driver 17.12.1.1 (the record: CI run 47119036568 at 9064e8c7, the owner's decision of 2026-12-03: the ubuntu-22.04 image 20261129.378.1 ships it and no 17.11, so it replaces the build 17.11.0001.1 with 17.11.1.1 of run 45390171118), and `18.7.0001.1` `Linux` with 18.7.1.1 (the record: CI run 45390171118 at 35d59423; the production run 45397047469 on the turning commit), and
     `18.7.0001.1` `Linux` with 18.7.2.1 (the record: CI run 46769962967 at 6fec3c19, the owner's decision of 2026-12-02, after Microsoft's repository moved the driver; since then the ubuntu-24.04 job installs
     18.7.1.1 by its package version, `ODBC_DRIVER_PIN`, and ubuntu-latest takes the repository's driver, so that each served build has its job in the lock, DP22). The ODBC
     client's authentication lives in its driver library, which its version line does not name (L11), so the check also reads the `Driver=` path of *ODBC Driver 17/18 for SQL Server* from the ODBC configuration
     the bridged environment gives it (`/etc/odbcinst.ini`), binds the driver file's real path, size and modification time beside the executable's, and reads the driver's version from the file's name
     (`libmsodbcsql-18.7.so.1.1` is 18.7.1.1). A driver it cannot find or read is DR7; a kept verdict is dropped when its driver changes. On Windows no `sqlcmd` row is served, so a bridged query is refused by the gate first (DR1) and the check is never asked; were a row served there, the driver lookup would find no file to bind (the drivers are in the registry) and the ODBC client would be DR7.
     The launch is today's `-S`, `-d`, `-Q`, `-b`, `-x` with the user and password in `SQLCMDUSER` and `SQLCMDPASSWORD` and no other flag; `Encrypt` and `TrustServerCertificate` stay refused (DR2) until a CI leg
     shows what each does to a connection (§S7.9), as every other key outside the profile.
  6. *What stays refused, and why* (the E1.7 spec §S7.15, §S7.20). `psql` on Linux: every road's control was shown and held on 14.25, 16.16 and 18.7, but on Debian and Ubuntu `psql` is `pg_wrapper`, which
     started the newest major whatever a home file named, so the control of PA1-i is not shown and the owner kept the pair refused (L10, 2026-11-24); a check that follows the wrapper to the real binary is a later
     story. go-sqlcmd: `SqlPassword` does not stop the NTLM sign-in of a `DOMAIN\\user` name (PS1-8-flag). MariaDB's client on Linux: no login at MySQL's default plugin under `--plugin-dir` (PE1-6). Oracle's
     `mysql`: LDAP SASL and the security key unmeasured (PK1-m2, m4); the distributions' builds lack the plugins; on Windows its built-in Windows authentication is offered (m6). `psql` on Windows: no realm (w4).
     The ODBC client on Windows: its driver is not bound (above). Every client on macOS: no runner.

*What fails at `ssh` and is not refused:* a typed key path that is relative (read against the call's folder), an encrypted key (no passphrase under `BatchMode yes`), a host that is a `~/.ssh/config`
alias. *Known limits:* `ssh` may print the keys folder's path (the sentinel) or the expanded `~` of a typed path in stderr, which comes back as it is; a FIDO key on a hop and its PIN (the hop leg has the askpass
names in its environment for a password destination; `PubkeyAcceptedAlgorithms -sk-*` is asked for in `Host *` so that no security key is offered, and leg (o) of the itest is what observes whether a client then asks for none); the Windows list was shortened by M9 and PW2 to the seven (`TMP` and `COMSPEC` are not asked for). Tests: `bridgedSshConfig.test.ts` (F1-F11, and the Y5 cases of the host word and the file's value rule),
`bridgedSshEnv.test.ts` (N1-N6a, N2a, N3a), `bridgedSshCall.test.ts` (W1-W16 and the Y5 cases: `none`, R11 and its order, the doubled backslash, R14, real files), `bridgedSshClient.test.ts` (CV1-CV7 and the check), `sshExecCommand.test.ts` (A1-A9), `sshOptions.test.ts` (J1, J2), `materializedKeys.test.ts` (P1), `bridgeLinks.test.ts` (L1-L14, G1, G2 and the Y5 cases, over the
real writer and a real broker) and `bridgeLinksClient.test.ts` (L15-L18, G3), `dbCliLauncher.test.ts` (Q1-Q3, Q5-Q11), `bridgedDbProfile.test.ts` (DP1-DP14) with its cases in `bridgedDbCases.ts` and the record of today's launches in `bridgedDbOffBridgeGolden.ts`, and `bridgeRunSites.test.ts` (Q4a, Q4b, DG1-DG4), `sshExecAuth.test.ts` (K1), `agentNamesOnlyViewable.test.ts` (V1); the live legs are
`scripts/bridged-ssh-itest.cjs` (`npm run itest:bridged-ssh`), `scripts/bridged-mysql-itest.cjs` (`npm run itest:bridged-mysql`) and `scripts/bridged-psql-itest.cjs` (`npm run itest:bridged-psql`), catalogued in `module_tests.md`.

*When it is decided.* Once at the door, and again at the last synchronous step before an action starts
(`brokerCall.answer`: the client is still there, then the scope and the references are read fresh, then the token and
the call grant are reserved, then the action starts), because a modal can be open for a minute while the person narrows
the scope or edits the line. **And once more before anything an Allow triggers**: `prepared` builds the gate
(`launchGate`) once and asks it (`stopped`) before `releaseWaiting`, so a narrow made during the modal promotes no waiting
rotation onto an entry the scope no longer admits; the same closure is handed to `performCall`. It also reads the status of
the token a bridged token call spends, so a token the person denied while its call waited is refused `403 denied` at that
point and spends nothing. A stored command or script that names a `creds://` reference the scope does not serve is
refused `403 denied` with one sentence for every failure (no such account, no such entity, ambiguous, out of scope),
before any dialog and again at launch. `scopedRefSource` is the seam an executor must resolve through (E3.3); nothing
uses it yet.

*Prompts per bridge.* Each bridge has its own sliding windows, keyed by its `bridgeId` in `TokenlessCeilings`
(`aliasThrottle.ts`: `SlidingWindow` the count, `OneInFlight` the single dialog, the coordinator the doors); the local door is
the key `local`. Per door: five **dialogs** a minute, sixty silent calls a minute, and (Amendment 2, B.1) sixty **asking
calls** a minute, **calls refused for their content or by the wall included** (a call is counted once it is admitted; an unknown alias, a missing field or a `busy` answer comes before that and is not). The dialog window counts dialogs raised, stamped by the consent
gate (`prompted`, called in `ConsentGate.ask` immediately before the dialog is shown), not calls admitted: a call refused before
its dialog spends no dialog. The asking window is the other half: such a call used to be admitted every time (a grant minted,
two journal lines, no bound at all), so it is stamped at admission and at every refusal for the count (`a refusal is a call`;
a `busy` answer, which did nothing, is not), refused with `Too many requests: <who> may ask at most 60 times a minute, calls
refused before any dialog included.` (`<who>` is `a caller without a token` on the local door, `this Remote Bridge` on a
bridge), written to the journal once a window per door without naming a door, and a window keeps its newest sixty stamps only,
which decides everything it can. **What the local alias and MCP doors gain, exactly:** the same sixty-asking-calls bound
(legitimate use is a person in a terminal or an agent that thinks between calls), and a call they refuse before its dialog no
longer leaves a pending call grant in the registry (`credsAgentServer.usable` drops it: `GrantRegistry.drop` deletes a
`'call'` grant that is still `pending`, and nothing else). Below the ceiling no call is answered differently, with two
exceptions about who hears *busy* (the place belongs to the dialog, below): a client that leaves during its dialog, and a dialog
nobody answers within the call's five minutes, now leave the place taken until the person clicks or dismisses the dialog, so the next call is
*busy* where `main` raised a second modal; and a running `query`, `run` or
`exec` on an entry that does not forward the agent, or while the agent socket is down at the Allow, no longer makes the next call *busy*, where `main` answered it so. Above the ceiling a `too_many_requests` appears
where the call used to reach `usable`. The registry's cap evicts in the order
of `EVICTION_ORDER`: **denied calls** (the person refused them), **allowed calls that ran** (`uses > 0`: silent MCP use), **Allows not
yet reserved** (`allowed`, `uses 0`: live while the call waits in the one-use lane, `remember`, `releaseWaiting` or the mask read, and
dead for good when a pre-consented call was refused in `usable` or abandoned before it was reserved, because `drop` deletes pending
grants only), and last of the calls **pending ones** (a dialog is open now, or the client left during it; Amendment 3, C.4 and
Amendment 6, D.5: a loop of dead pre-consented calls used to reach the pending call first), denied tombstones, a token whose first dialog is open, and the oldest token last,
so an idle shared token, a tombstone or a token with an open dialog is never evicted while a call grant exists (today each of them
could be), and a quiet loop at sixty calls a minute can no longer evict the call grant of a dialog on screen (it used to at the 256th
mint, inside the dialog's five minutes: the person's answer was lost and the journal said `ALLOWED` for a grant that no longer existed). **One dialog at a time stays global** because the person is one person with
one screen, and **the place belongs to the dialog, not to the call**: `OneInFlight` hands out a `Holding` per admission; once a
dialog of a throttled door is on screen (`prompted`) the call ending frees nothing, and the place is freed when the dialog
closes — when the dialog's own promise resolves, the person's click or Escape (`ConsentGate.ask` calls `dialogClosed` then), and **never at the
call's timeout** (E1.5): the five minutes of `CONSENT_TIMEOUT_MS` only answer the CALL, `consent_timeout` (504) with a sentence that says the question
is still on screen and, for a call counted on the place, that the place is the dialog's until it is answered (`CONSENT_TIMED_OUT_ON_PLACE`; a local
token call, counted on no door, hears the shorter `CONSENT_TIMED_OUT`; `create` and `delete` on the MCP door are counted and hear the first). VS Code
cannot take the modal down, so the standing dialog keeps the place; whatever ends it later (`ConsentGate.lateAnswer`) frees it with `keep` false and
decides nothing: for an Allow or a Deny it writes one `ignored` line, `"Allow" answered after its call had ended; the answer changed nothing`, and shows a
notice (`LATE_ANSWER_NOTICE`, *That request had already ended, so this answer changed nothing.*: the speaker knows the call had ended and that the
answer decided nothing, and says no more — not what ran before, not what the next call will do), the same road for a click after every waiter left; an Escape frees the place and says nothing. An Escape is its own
outcome, `dismissed`, and is answered as it always was, 504 with the door's own sentence: `The human did not allow this grant.` on the alias, MCP use and token doors, `The human did not allow this.` on `create` and the folder verbs, `The human did not allow this deletion.` on `delete`. A client that hangs up during its dialog,
and a call that timed out, therefore do not let the next call raise a second modal on top of the standing one, and a long action does not make
every other door `busy`. The `busy` sentence is `BUSY_PLACE` and names what may hold the place (every clause a *may*, so it is true whichever holder stands): a standing
dialog, a prompt the request raised after its consent, asked or not (a PIN box, an install offer, a trust modal, a VPN question: on the never-ask road a call raises it with no Allow), a running dependency step, a request that may prompt again and still runs with nothing on screen yet (the D.3
quiet caller), and the window that owns it; it says what the person can do, not what the next call will do, and its last step is the remedy for a modal VS Code hid without resolving its promise: reloading that window frees the place (the place is one broker's in-memory state; nothing persists it). A bridged dialog shows Deny first (`BRIDGED_BUTTONS`); a local one is unchanged. A stale release or close (a different holding) frees nothing
of a later holder's place. **The one exception is the call that may ask again** (Amendment 3, C.3): an Allow keeps the place, past
the dialog's close, until the call's own `release` when the call declares that it may put a prompt of its own on screen after the
Allow — `UseAction.asksAfterConsent`: `terminal`, `up` and `down` of the VPN (the install offer), `rotate` (the PIN and copy prompts of
`rotationStore.ts`), and `exec` **per entity**, a function `(target) => boolean` true for an entry with `agentForward` while the agent
socket is up (the signing modal arrives through the socket, `sshSignPrompt.ts`, by no static path; `asksAfter` in `useActions.ts` reads
either form, when the dialog closes on an Allow), and `create` at the door (the folder PIN box and the "count taken" modal) — so a second modal cannot open over that prompt and be answered by the Enter that was meant for it. `ConsentQuestion.followUp`
carries it, `ConsentGate.answered` passes `keep = Allow && followUp` to `dialogClosed` (read after `stillWanted()`: an Allow nobody waits for never keeps the place) — a `followUp` that is a function (`exec`'s) is asked THERE, when the dialog closes on an Allow, not before it opens (change 6.1: a socket that comes up while the dialog is on screen is seen; one that went down is too) — and `OneInFlight` remembers (`endedId`) a holding
whose call ended while its dialog was up, so a kept place dies with its call. A Deny, an Escape, a dialog nobody waits for any
more, and every Allow of an action without the flag (`query`, `run`, and an `exec` on an entry that does not forward the agent, or
while the socket is down; a bridge serves `exec` and `query` and refuses a forwarding entry, so no bridged action keeps one) free the
place at the dialog's close as above. A local token call raises dialogs that are not counted, held or closed, as it was never throttled; on
a bridge a token call is bridged and counted on its bridge, with the bridge's sentence
(`Too many requests: this Remote Bridge may prompt at most 5 times a minute.`). `forget(door)` is for E2 on Close.

**A quiet call that may prompt again holds the place too** (E1.5, D.3): a local MCP call whose entry's policy already answered raises no dialog, but
when its action declares `asksAfterConsent` for THIS target (`asksAfter(action, target)`, read before admission through `BrokerDoor.asksAfter`) it is
admitted with `admit(…, followUp)`, takes the place with `admitSilentPlace` (the place first, then the silent window, which gives it back when it refuses)
and holds it until its slot is released: the prompt it may raise next opens over nothing, and an asking call, or a second such quiet call, that arrives
meanwhile is answered *busy* (`BUSY_PLACE`). No modal stamp, no asking stamp.

**An agent's `up`: the request ends with its client, and a standing question keeps the place** (E1.5, D14 and the epoch-8 fix-forward F1): on an agent call
(`startGate` set) the OpenVPN Connect import question (`vpnRun.ts`) and the dependency chain's *Continue* question (`dependencyRunHost.ts`) are modals,
raced against the request with `untilGone` (`requestLife.ts`: it removes its abort listener when either side settles, and drops a throw from `onLate`).
Before the race, each is handed to `ctx.standingPrompt`, the seam `performCall` builds and `vpnAction` hands down (`vpnAction` → `agentVpnOpener` → `runVpn` →
`VpnRunContext` → `vpnDependencies` → `DependencyRunRequest`), which calls `TokenlessCeilings.followUpStands`: the throttle marks the holder's dialog as on
screen, and when the question's promise settles, by any road (a click, an Escape, a rejection), the dialog is closed with `keep = true`. So a client that leaves
ends the request at once (its `ABANDONED` line, nothing more typed or written), while the place stays the question's until a person settles it, with no timer;
a call still running keeps the place by its flag, a call that has ended frees it. A click that lands after the client left writes the late-answer line
through `ctx.lateAnswer` (`performCall`, from the broker's `log`) and writes no profile and types nothing. `executed` (the running step) calls no seam: no
question is up, and the place frees at the call's end; it also finishes on the gate and disposes its listeners, and reads the gate before it types
(`'untyped'`: a request that has gone gets nothing typed and the journal does not claim a step), so a stale execution that ends later reaches no question
and no next step. The person's own Start is unchanged (a toast, no gate, no seam), and so is the install offer (`toolEnsure.ts`), which frees at the click,
not when the client leaves.

**The partial-E1 closing commit** (E1.3's last, `88befcd`, and its fix commit `a04ca33`; Amendment 6 of the E1.3 spec). What it
builds, and what a person can and cannot reach with it today.

*Reachable now, on the local doors* (no bridge needed): the four-tier eviction order above; **a throw inside a handler is answered
`500 internal`** with `UNANSWERED_FAILURE` (its own sentence: the journal records that the request failed and where, with the kind of error but never its message;
`INTERNAL_FAILURE` stays for the handlers that do journal a reason) on every door, where the request used to hang until the client
gave up (`unanswered`, `brokerRequests.ts`: it reads `res.headersSent` first, **answers first** if nothing has gone out, and then
writes its one journal line inside a `try`, so a journal that throws on every line still answers. **The line is a classification, never
the error:** the built-in class name, a code only when it is a system errno name of the platform (`os.constants.errno`; an `ERR_` word is not named, since a request can fill that shape with its own text), the route's name from `BRIDGE_ROUTES` or
`other` (`routeNameOf`, `bridgeAllowList.ts`, handed in as an argument because `brokerRequests` cannot import the table) and whether the
headers had gone out; no message, since a `JSON.parse` message quotes its input. **That line has no ceiling** — one per throwing request — until E2.2b's failure reporter bounds it); **a request target `new URL`
cannot parse** (`//`, `///`, `http://[`, `/\`; `example.com` parses, as a path) is read as a path no route matches
(`requestUrl`, `brokerRequests.ts`) and is answered `not_found` on the main port and `not_supported` on a bridge, with no 500 and
no journal line, where before D.8 it threw before any route or throttle; **a key file whose removal fails and whose journal note
then throws** no longer replaces a finished exec's `200` or leaks the exec slot (`removeKeyFile`, `sshUseActions.ts`, an inner
`try` around the note); **a keychain read that throws** during an exec (`prepareAuth`) is answered `500 internal` with the reason in
the journal and gives the exec slot back (`main` kept it); and **an agent's `up` or `down` is not a person's act** (`notePersonsAct`, `vpnRun.ts`): only a call with
no start gate, which is the person's own Start or Stop, tells the vault a person is at the keyboard, so an agent's `up` or
`down` no longer postpones auto-lock (an Allow or Deny click, and the other commands that already counted, still do).

*Built, and reachable only through a bridge door, which no production code opens until E2* (R1, R4): the **read shape**. A
bridged listing row is a `BridgeEntry` built field by field by `narrowed` (`bridgeScope.ts`), never a spread of the stored row:
`connectionString` and `command` become the booleans `hasConnectionString` and `hasCommand`, `folder` is `''`, `can` is `use` as
resolved and `false` for the rest, and `dependsOn` names listed rows only. The type, `BRIDGE_ENTRY_FIELDS` and the literal must
agree, and `BRIDGE_READ_SHAPES` (every key at every depth of every walled read) and `BRIDGE_BYTE_EQUAL_READS` (the three reads
that carry the product's own text) together must name exactly the served GET routes, which `bridgeReadShape.test.ts` walks over
the served JSON. The alias listing is built by `aliasesIn`: the scope is read **once per listing** and each row is `{ name, kind }`
only. The local doors keep `visibleMcpEntries` and `OPEN_VIEW` as they were. **The `exec` guard** (`unguardedBridge`,
`sshUseActions.ts`): a bridged `exec` with no `bridgedSshConfig` writer is refused `403 denied` with `BRIDGE_USE_REFUSED` and the
journal reason `no per-call ssh_config yet: E1.6`, before any slot, key or spawn; production's `sshDepsFor` sets no writer, so every
bridged exec is refused until E1.6 removes the guard in the commit that writes the file. **(Superseded by E1.6, 2026-11-13: `sshDepsFor` now wires `bridgedSshConfigWriter`; the guard stays for a deps with no writer, with the reason `no per-call ssh_config for this call`; see *The bridged `ssh:exec` road*.)** **`tokenStatusNow`**
(`brokerBridgeToken.ts`) runs on the bridged branch of the token route alone: a token that ran out between its header and its
body is answered `401 unauthorized` with the unknown-token sentence and no line (D22), while the header-time `lookup` still names
which expiry it was; the main port is unchanged. D.7 is therefore unreachable before E2, and so is every bridged-only item
above: none of them has a release note before the flip entry of E4.1.

*Also built in the epoch 6 fix-forward, reachable only through a bridge door* (R1, R4): the scope store reads **strictly in `set`
alone** (`bridgeScopeStore.ts`): only ENOENT is an absent file, a read that fails (EACCES, EIO) or a file that exists and is not this
server's record is refused with `SCOPE_UNREADABLE` and zero writes, so a record that was not read is never written over, and *Close*
(`forget`) is the road that removes such a file; public `read` keeps its catch and answers no scope (a check fails closed), and `prune`
skips a neighbour it cannot read instead of ranking it first for removal. `BridgeListeners.turns` drops an id's chain entry when its
last turn settles (it kept one per distinct bridge id for ever); a newer open of the same id keeps the entry it owns.

*The prompt ledger.* `src/test/promptSiteLedger.ts` classes every place the extension can ask a person something (172 sites, found
by a syntactic scan, `file#TopSymbol#kind#ordinal`), `promptSites.test.ts` holds it exact in both directions, fails a `person-only` row
that a reference walk from the broker's roots (derived from `extension.ts`) can reach, and requires every action an `after-allow` row
names to carry the follow-up flag on its real factory. It proves that a new site gets classed, not that its class is right: the walk
sees no IPC (the signing modal arrives through the agent socket), no `executeCommand` by string and no timer or event hop.

*Known gap, local and older than this work.* `POST /v1/config/read` writes one journal line per refused request, with no
authentication and no ceiling (`brokerConfigRoute.ts` notes `unknown key` for any bearer, the empty one included, and
`credsAgentServer.ts` logs every outcome). Found by the re-review by reading, and confirmed by a probe: 50 requests, 50 lines. A
bridge refuses the route. The plan records it as a todo (§8 of the scoped remote bridge plan), not as part of E1.

*What silences a prompt on a bridge* (E1.4 of the scoped remote bridge,
[PLAN_remote_bridge_scoped_E1_S4_spec.md](PLAN_remote_bridge_scoped_E1_S4_spec.md); still nothing in the extension opens a
bridge). **A call through a bridge asks every time unless that server's `quiet` switch is on, and the switch speaks for the MCP door
only.** `quiet` is a field of the server's scope file (`bridgeScopeStore.ts`), read from a fresh `Scope` by `DoorView.resolveUse`
(`bridgeScope.ts`, `usableIn`) at the lookup and copied onto the grant by `grantFor()` at mint for the dialog's coverage line;
nothing in a body, a header or a query can set it. With it **off** the lookup is answered `preConsented: false, rungs: ''`: the real lookup may read a
stamp first, but `usableIn` discards its answer, so no stamp counts, and none can be written, because `answeredHere` refuses an empty fingerprint, so an answer given while it was off cannot
reach forward when it is turned on. With it **on** the answer is the real lookup's: the entry's own policy (`never`, `every12h`,
`always`) decided against a stamp under **this server's key**, and the real `rungs` a stamp is recorded under. The alias and token
routes never read a consent policy and ask every call whatever `quiet` says; a quiet call is pre-allowed at the door (the
`allowed without a prompt` line, written as built) and takes the bridge's own silent window, sixty a minute per bridge, whose
sixty-first answers the bridge's silent sentence.

*The key.* `stampKey(accountId, entityId, serverEntityId?)` (`mcpConsentPolicy.ts`): without a server it is the two-segment string it
always was (`<n>:<account>:<entity>`, byte for byte, so nobody is asked again on upgrade); with one it is
`s<n>:<account>:<m>:<entity>:<server>`. A local key always starts with a digit and a server key with `s`, so a local entry whose id
arrives by sync as `<m>:<entity>:<server>` cannot make the same key, and the entity is length-prefixed so a server key is injective too.
An empty server id throws. Server stamps share the one map and `MAX_STAMPS` with the local ones, `forgetAll` clears both and its
tombstone drops a late write of either, and a downgrade ignores `s…` keys, which expire by arithmetic. The id reaches
`preConsentedFor` from the lookup's `server` argument (E1.3's) and `rememberMcpConsent` from `grant.bridge?.context.serverEntityId`
through `recordConsent`'s record and the hook's fourth parameter, and from nowhere in a request. So an answer given through server A
silences A's later calls on that entry and neither server B's nor local use; a local answer silences no bridge; a Deny, a timeout and
an abandoned dialog write nothing. **The write happens behind the launch gate** (`prepared` takes it as `remember()` and runs it
after `stopped` answers false, and the gate is asked **again** right after the write, before `releaseWaiting`, since the write is an
await): an Allow given while the scope was being narrowed, or the line edited, persists no stamp for an entry the gate then refuses,
and a client that leaves, or a scope narrowed or a token denied while the stamp is being written, promotes no waiting rotation and runs
nothing (the second check reads `after consent`, as the one check of `main` did; `launchGate` refuses only a `denied` token today, and E2.2b makes it refuse a gone one).
The stamp is already written when the second check refuses: a stamp written during a narrow stays under the server key, inert while the entry is out of scope, and it speaks again if the entry
is put back within twelve hours with `quiet` on. `quiet` is read once per bridged MCP call: the lookup carries the switch it read and the grant is snapshotted from it, so the coverage line
and what an Allow writes cannot come from two reads. A stamp given with quiet on survives quiet being turned off, inert (the view
forces `preConsented: false`), and speaks again if it is turned on inside the twelve hours: the answer was given through that very
server with it on.

*What the person reads and what the journal says.* On a bridged grant the dialog has one more line, directly after the request time,
and **it is true for the action** (`bridgeRunSite(action)`, `bridgeModalLine`, `bridgeConsentText.ts`, pure). For an `exec`:
`Through the Remote Bridge of "<server>". The connection starts on this computer; the command runs on "<entry>", and its output goes back to that server.`
For a `query` (since change 6.2): `Through the Remote Bridge of "<server>". The database client runs on this computer, using the connection stored in "<entry>". Its output goes back to the agent on that server.`
The saved first draft said *It runs on this computer, and only its output goes to that server.* for both actions: false for an `exec`, whose command runs on the entry's host, and for a `query`,
where only the database client runs here and the SQL runs on the database the stored connection names (which may be the bridge's own server, so "only" is false too). The sentences are keyed by
action and site (`SENTENCES` in `bridgeConsentText.ts`: `exec:destination`, `query:laptop`, E3's `run:server`), and each is tested beside the launch it describes (`bridgeRunSites.test.ts`: the
database client spawned here with the entry's connection, the body its output alone; ssh spawned here for the entry's host, the output going back as the body). A `run` sentence is E3's, chosen from each
`decideRunSite` result and never from the action's name: `It runs on that server.`, is for E3.1, and an action with no site (nothing but `exec` and `query` reaches a bridge's
dialog) names the bridge and claims no place. The dialog's last paragraph is `main`'s per door off a bridge (the token sentence on the token
door, *this call only, not any later one* on the alias door and on an MCP door whose entry asks every time, the 12-hour window sentence on an MCP door whose
entry asks once every twelve hours; `coverage`, `brokerConsent.ts`). **On a bridged grant it is the bridge's coverage line whatever `coverage` says**: `Allowing covers this call only.`, or,
with `quiet` on and only on the MCP door, `Allowing follows this entry's own consent setting, for this server only: not for another server, and not for this computer.`
The window sentence says *any agent* and *this machine*, and a server-keyed stamp is neither. `coverage` still gates the WRITE for a bridged call (`opensWindow`: a stamp is
written only from a dialog that was asked and opened the window), and with `quiet` off the lookup says `remembers: false`. Off a bridge the dialog is byte for byte what `main` says for its door; a test
spells out the local text for each of the four cases and the bridged one as its two differences (`bridgeConsent.test.ts`, C11). The server's name is the context's and the entry's is the grant's, both through the sanitiser of a caller
label with every `"` made `'` (`bridgeQuotedName`), in the bridge line and, on a bridged grant, in the dialog's first line too, so a name cannot paint a line of its own or close its quotes; a local dialog shows the entry's name as it always did; the caller's label stays a label. `GrantRegistry.describe` appends ` bridge=<name>` inside the line's
grant group, where `bridgeAuditName` (`bridgeContext.ts`) has taken out whitespace, parentheses, `→` and control and format
characters (one `_` for a run, forty code points at most), so every line about a bridged call says which server it was for and
`LINE`, `formatAuditLine` and `parseAuditLine` are unchanged; the two lines written with no grant, the `too_many_requests` of a
ceiling that means a loop (`asking` and `silent`; a `busy` answer and the dialog budget write no line) and the handler-failure line of
`unanswered`, read `— bridge=<name>` from `auditGrantMark(bridge)` with the context the door handed `handle` (the one that keys the
window the first was refused in), and `—` off a bridge; the handler-failure line's classification does not move.

**The 72-hour slice of the scoped Remote Bridge (change 11.1, 2026-11-25 to 11-27; PR #392; plan `todo/PLAN_remote_bridge_scoped.md`,
*The 72-hour slice*).** Built for one setup (one Windows laptop, one Ubuntu login, one bridge), and **off in every build that ships**:

- *The switch* (`bridgeFlowSwitch.ts`, §4.5). `BRIDGE_FLOW_ENABLED = false`. `registerAgentCommands` reads `host.bridgeFlow ??
  BRIDGE_FLOW_ENABLED`; production hands no `bridgeFlow`, the person-roads world hands `true`. Off: *Open Remote Bridge…* is
  `legacyBridgeOpen.ts` (the released road: a token minted, `ssh -R` to the MAIN broker port, the setup block offered), *Close* is
  `bridges.stop`, nothing is restored, and the context key `credSshManager.bridgeFlow` keeps *Prepare Database Container* out of the
  palette. `bridgeFlowSwitch.test.ts` holds the constant `false` and `package.json` without `activationEvents` (D19); E4.1 flips both.
  The release gate's row rigs (`itestPinnedRoads.cjs` `openLeg`) open the road that ships (`bridgeFlow: false`).
- *S1, the open* (`scopedBridgeOpen.ts`). `connectScoped` opens a listener of the bridge's own (`agentServer.openBridgeListener`, a
  port and a 32-byte key, behind E1's wall), forwards a fresh socket path to THAT listener, and `bridgeNoteWriter.ts` writes the note
  (`{socket, port, brokerPort, key, serverName, openedAt}`) with a one-shot `ssh` (`buildNoteArgv`, the note on stdin, never in argv)
  into `~/.creds-for-devs/bridge/<id>.json`: `umask 077`, a hidden temp file, then `mv`, and only when the forwarded socket is the
  login's own with mode 600 (`noteWriteCommand`). The person picks the scope first (`pickScope`, every bridgeable entry of the account).
- *S2, the session* (`bridgeSession.ts`, `bridgeSessions.ts`, `bridgeOptIns.ts`). One session per bridge, owned by one window
  (`windowLock.ts`): a fresh socket and key per connection, reconnect with backoff, the note published only if the window still owns
  the bridge and the vault is unlocked at that moment. Lock revokes, Close cancels and removes the opt-in, and a held reconnect publishes
  nothing after either. The opt-ins come back at activation and at every unlock (`restoreScopedBridges`). A socket check that finds the
  socket missing, or a host that refused the saved key (`HostKeyTold.refused`), closes the session.
- *S3, database clients in a container* (`containerDb.ts`, `containerDbQuery.ts`, `commands/dbContainerCommand.ts`). On Windows a
  bridged query runs its client with `wslc run --rm --pull never --cap-drop ALL --user 65534:65534`; the password is in a 0600 env file
  in `storageDir/db-env`, removed in `finally` and swept at activation (`dbContainerAtActivation`). The image is
  `creds-db-sqlcmd:<sha256(recipe)[0:16]>`, built by *Prepare Database Container* from `containers/db-sqlcmd.Containerfile`. The
  profile table (`bridgedDbProfile.ts`) has the container as a platform; the ODBC `sqlcmd` row on it is served by CI job
  `bridged-db-container` (the lock: `scripts/lib/dbServedJobs.cjs`, fail-closed per platform).
- *S4, stored commands and scripts* (`runSite.ts`, `bridgedRun.ts`, `storedRun.ts`). `decideRunSite`: *Runs on* `windows` runs on this
  computer, with the `creds://` values in the child's environment and masked output; unset or `linux` runs on the server over the
  bridge's own SSH entry, a script's body on stdin into `~/.creds-for-devs/run/r.XXXX`, removed on exit. Refused: references or injected
  variables that would go to the server, macOS, an entry with an SSH link. The site is checked again at the run (`SITE_CHANGED`), and
  command trust comes before any run.

**The bridge board: every window sees every open bridge (F-M7-8; plan `research/PLAN_bridge_every_window.md`).** The owner lock of a bridge
belongs to one window, so before this change only that window knew the bridge was up: the other window showed the row as closed and
offered *Open Remote Bridge…*. Now the windows of one PC share what the bridge is doing through files, beside the lock. It works where
sessions work: with the new flow on (§4.5). With the flow off there is no board, no Bridges section and no dot: no window reads or
writes the board, and a row offers Close only for the old road's bridge of its own window.

| module | what it owns |
|---|---|
| `bridgeBoard.ts` | the files of the board, the read of them, the close request, `closeElsewhere`, and `BoardWatch` (no `vscode`) |
| `bridgeSessions.ts` | `windowOwnership`: at each state change and at each beat the holder writes its state; at each beat it reads the close request |
| `bridgeCloseAnywhere.ts` | the person's Close from any window: this window's own, or the request to the holder (no `vscode`) |
| `bridgesSection.ts` | the Bridges root and its rows, and the dot (`withBridgeDot`) |
| `bridgeBoardWiring.ts` | the watch of a window, the row's questions (`isBridgedAnywhere`, `bridgeStateAnywhere`), the checkbox, the words after a Close |

*The files.* One folder per bridge, `<globalStorage>/bridge-owners/<sha256(key)[0:32]>/` (`key` is `<accountId>:<nodeId>`). It holds
`holder.json` (the lock: `{ id, at }`, beaten every 4 s), `state.json` (`{ id, accountId, nodeId, state, at }`) and, for a moment,
`close-request.json` (`{ id, at }`). Each file names the lock's acquisition `id`. A file is written whole, then renamed. No secret is in
them. The release of the lock removes the folder, and the files with it.

*Who writes, who reads.* Only the holder writes `state.json`: at each change of the session's state, and again at each beat (so one write that failed does not
hide the bridge for good), one write at a time and in order.
Every window, the holder too, reads the board every 4 s (`BoardWatch`) and repaints when it changed. A window believes an entry only
while `holder.json` is fresh (15 s, the lock's own limit) and `state.json` names the same `id` and a live state. So a holder that
crashed leaves nothing a window believes, and a new holder never inherits the state of an old one. A missing, empty or broken file is "no
entry", never an error.

*The row and the dot.* A row is `:bridged` (and offers *Close Remote Bridge*) when this window holds the bridge, or the old road does,
or the board has an entry. With the flow on, a green dot stands right of the entry's name while the state is `open`; `connecting`, `waiting` and `locked`
are not up, so they have none. This window's own state wins over the board's, because it is current.

*The Bridges section.* A root above the Search row, collapsed until the person opens it, whose description counts them (`N held, M
open`, with the dot in front when one is open), with a row for each held bridge: the entry's
name (the key when this window does not know the entry), the state, `this window` or `another window`, and a checkbox that is set. With
no bridge, one inert row says so. Clearing a checkbox runs the same Close as the entry's menu; while it runs (up to 10 s), the row
says `closing…` with its checkbox clear, and a second clear asks nothing. A Close that fails is written to the log and the person is told. The view keeps its checkboxes by hand
(`manageCheckboxStateManually`), so a click on the root cannot clear its rows. After the Close the tree is drawn again from the board,
so a bridge that is still open shows its checkbox set again.

*Close from any window.* A bridge this window holds closes as before. For one another window holds, this window writes
`close-request.json` with the `id` it read from the board. The holder reads the file at its next beat, and obeys it only when the `id` is
its own: it closes the session, so its lock and its files go, and it deletes the request. The asking window waits up to 10 s. It says
"closed" only when the lock has no live holder: the owner folder is gone, or `holder.json` names another `id` that went stale. A
folder that is there without `holder.json` is a take in progress, so it is "unknown". A lock another
acquisition holds now (a reloaded window restored the bridge) is not closed: that acquisition is asked once too. A file it cannot read
is "unknown", not success; with no board entry, a lock it cannot read (a folder without `holder.json`, an empty or broken one) closes nothing and keeps the restore
record. After 10 s, or for such a lock, it says the close could not be confirmed and the bridge may still be open; it does not claim
another window holds it. With no board entry but a fresh lock, the
request goes to that lock's `id`. The restore record of the bridge is dropped by the holder when it obeys a request, and by the asking
window only after "closed", so a bridge that stays open is still restored. A lock release that fails while the holder obeys a request
(a folder a scanner holds) still drops the record, because the session is already gone, and rejects nothing into the extension host; until that lock goes stale
(15 s) every window still shows the entry as open, and the asker says the close could not be confirmed. A stop that throws leaves the
session held with its connection, so a second Close stops it again before the lock goes, and the record stays. A heartbeat that
finishes after `release()` never makes the lock ours again, so it writes no state into a folder the same window took anew, and a
close request it read before the release is not passed on (the callback closes by key, so it could end a new bridge of that key). A request is dated at the start of the asker's wait (a second
one, to a new acquisition, too), and one 10 s old or older is deleted by the holder that reads it (one left for a crashed holder stays until the next take breaks the stale
folder): a holder never obeys a request after its
asker said "still open", and a request for a holder that is gone cannot close a later bridge.

```mermaid
sequenceDiagram
    participant A as Window A (holds the bridge)
    participant F as Owner folder (bridge-owners/key)
    participant B as Window B (any other window)
    A->>F: take the lock, write holder.json (id)
    loop every 4 s
        A->>F: beat holder.json
        B->>F: read holder.json and state.json
    end
    A->>F: state changes to open: write state.json (id, open)
    B->>B: id equal and holder fresh: row is bridged, green dot
    Note over B: person closes the bridge (menu or checkbox)
    B->>F: write close-request.json (id)
    A->>F: next beat: read close-request.json
    alt the request names the id of A
        A->>A: close the session, drop the restore record
        A->>F: delete the request, release the lock (folder removed)
        B->>F: read holder.json: no live holder
        B->>B: say closed, drop the restore record
    else no answer within 10 s
        B->>B: say the close could not be confirmed, keep the restore record
    end
```

*What it does not cover.* Another VS Code profile or another PC has another storage folder, so its bridges are not on this board. The old
road (the switch of §4.5 off) stays per window: it has no dot and no section, and no other window sees it.

**A signed envelope without its signature is tampered, not legacy** (`verifyEnvelopeMac`,
`requireIntactEnvelope`). The envelope MAC exists for one threat, named where it is computed: on a
shared-folder transport a write-capable attacker can forge the owner account or **delete unlock
wraps** to lock the owner out. `headerAad` deliberately does not bind `wraps` — adding a security key
rewrites them without re-sealing the payload — so the MAC is the only thing authenticating the list
of ways into a vault.

Two holes, both closed 2026-09-11 (audit finding #2):

- **An absent `mac` read as `missing` at every version, and `missing` does not stop a sync.** So the
  signature could simply be deleted along with a wrap. `missing` now means only `UNSIGNED_VERSIONS` —
  exactly 1 and 2, an allow-list of integers rather than a range, because `version: "3"` fails a
  `typeof`-guarded `>=` test and a v3 payload is sealed without AAD, so a mutated version still
  decrypts. Everything else without a string `mac` is `bad`.
- **The check ran after the cache.** `VaultKeys.unlock` remembered the key together with whatever
  wraps the file carried, and `syncManager` verified afterwards — so a tampered list was trusted by
  the time it was detected, and the next save re-signed it into a file that verifies. Verification now
  lives inside `VaultKeys.remember`, the one place all four unlock routes pass through, and runs
  before the cache is written. The same gate is on the backup import and on the officer-quorum
  recovery (`openEscrowedVault` in `keyWrap.ts`, extracted there because `recoveryCommands.ts` imports
  `vscode` and the refusal had to be testable).

The failure has its own kind, `tampered`, separate from `corrupted` and `wrong-password`: told the
file is damaged a person restores a backup, told the PIN is wrong they retype it, and neither is the
action the situation calls for. The silent-PIN route re-throws it rather than folding it into its
wrong-PIN branch — the wrap's own GCM tag has already proved the PIN was right. `envelopeWithWraps`,
which copied an old MAC over new wraps and was called by nothing, was deleted; every production
rewrite goes through `resignEnvelopeWraps`. Record: [PLAN_envelope_mac_required.md](PLAN_envelope_mac_required.md).

**The recorded KDF cost is an allow-list, not a hint** (`checkedParams`, `scryptParams.ts`). Each sealed
blob carries the `kdfN`/`kdfR`/`kdfP` it was made with, so raising the cost never orphans an older file.
Read without a bound, those fields are equally an instruction from whoever can write the file: `maxmem`
caps the memory term `N·r`, and **nothing caps `p`**, which multiplies time at constant memory —
`kdfP: 128` measured at 40 s per open, reached by background sync with a stored PIN and no human in the
loop. The envelope MAC does cover all three, but verifying it needs the master key that the derivation
produces, so the check can never come first.

`openBlob` and `openBlobAsync` therefore accept exactly two tuples — `{2^15, 8, 1}` and `{2^17, 8, 1}`,
the only ones this build has written — and throw `corrupted` before deriving anything otherwise. All
three fields absent means a pre-migration blob (`N=2^15`); a *partial* set is refused, since `withKdf`
has always written all three. **Raising the cost is a format event:** add the tuple to `ACCEPTED_SCRYPT`
in the release that starts writing it and bump the envelope version with it, so an older build refuses
the file through `SUPPORTED_VERSIONS` as *newer* rather than as corrupt. Audit 2026-09-09, finding #6;
pinned by `kdfParams.test.ts`, which asserts scrypt was never called for every refused shape — and, for
the worry five reviewers raised, that a newer-versioned file is reported as *newer* rather than as
corrupt, because every envelope path calls `parseEnvelope` before it reaches this. Full record:
[PLAN_kdf_params_bounded.md](PLAN_kdf_params_bounded.md).

**The third wrap kind — the printed recovery code** (`recoveryCode.ts`, roadmap D9). A vault has two
ways in that both live with one person: the PIN in a head, the security key in a pocket. The code is
the third, deliberately offline: `RC1-XXXXX-…-CCCC`, 30 symbols of Crockford Base32 (`I L O U`
excluded) drawn with `crypto.randomInt` — **150 bits exactly**, reported unrounded — plus a
deterministic 4-symbol checksum so a mistyped character is named locally instead of arriving as
"wrong code". Parsing is case-insensitive, ignores separators, and maps the confusables back
(`O→0`, `I/L→1`), because the input is a person reading paper.

HKDF rather than scrypt, for the reason `prfWrappingKey` already gives: a slow KDF protects a
low-entropy human choice, and this is not one. The slot's id is the constant `'recovery'`, so
`upsertWrap` keeps exactly one and regenerating retires its predecessor with no separate revocation
step — asserted by `securityKeyOps.test.ts` ("the OLD code opens nothing").

`envelopeWithRecoveryCode` shares its two regimes with `envelopeWithAddedKey` through one
`envelopeWithAddedWrap`: around the same master for a wrapped vault, through the v1 upgrade
otherwise — and that upgrade **requires the PIN**, so a vault openable by a piece of paper alone is
a shape the code cannot create. `envelopeWithoutRecoveryCode` drops the slot and re-signs; it does
not re-key, and the caller says out loud that an older copy stays openable by that printout — the
same honesty `removeSecurityKey` practises.

**A wrap this build cannot USE is still a wrap it must CARRY.** `isKeyWrap` was an allowlist of
kinds, and *every* site that rewrites the wrap array filters through it — so the day a later build
introduced a kind, an older build doing anything at all to its own wraps would delete somebody's
opener and re-sign the envelope so the file looked healthy. `KeyWrap.kind` is therefore a plain
`string`, the guard is **structural**, and routing goes through `isKnownWrapKind` or an explicit
comparison, never through the type. Carrying the unknown is not carrying the broken: a value
missing the sealed-blob fields, or with an empty kind, is still rejected — that is a damaged file
rather than a newer one. Pinned end-to-end: registering a security key on a vault holding a
`quantum-yubikey-2031` wrap must return it byte for byte.

**The fourth kind — `org-escrow`** (`orgEscrowCrypto.ts`, `shamir.ts`;
[PLAN_org_recovery.md](PLAN_org_recovery.md)). The master key sealed to an organisation's
recovery *public* key: X25519 + HKDF + AES-256-GCM, a fresh ephemeral keypair per seal, at most one
slot, carrying the fingerprint of the org key generation it was sealed to so a client can tell
"current" from "stale" without holding either half.

It is the only wrap **nobody can open at the moment it is written** — the private half exists only
as Shamir shares in the officers' own vaults — and therefore the only one that must never become an
unlock option. `UnlockFacts` has no field for it, asserted structurally by a test, because the
failure mode is somebody helpfully adding one: a picker offering it would advertise a way in that
needs two colleagues and a ceremony.

Two properties of the pure halves worth carrying in the head. The **raw-key route is DER, not JWK**
— measured before the module was written: exporting works either way, but importing a private JWK
is refused (`Invalid JWK OKP key`) without the public member, which a bare share holder does not
have. And **classic Shamir is not authenticated**: too few shares return a well-formed *wrong*
secret rather than an error, so `mintShareSet`/`verifyRecombined` carry an HKDF-HMAC tag bound to
the roster shape, and that tag — never a server-side count — is what separates a real quorum from a
bad share. The field multiply is branchless (a table indexed by secret-derived data is what a
cache-timing attack reads) and checked against an independent log/antilog implementation over all
65 536 pairs.

**The corporate-recovery client side**, in the order a person meets it. `orgRecoveryClient.ts`
talks to the server's `/api/org-recovery/*` — a separate client from `ServerTransport` because that
one implements `VaultTransport`, which a folder and a git remote also implement, and widening it
with methods those two must stub would make them carry a concept they cannot mean.
`orgRecoveryPinning.ts` is `senderPinning` one level up, pinning **two** fingerprints because the
key changing (a new ceremony, or a swap) and the roster changing (the operator editing who may
recover) mean different things and need different words. `orgEscrowOps.ts` decides what a write
does about the wrap; `orgRecoveryPanel.ts` is the read-only page that exists because enrolment is
automatic and unconsented. `breakGlass.ts` is the recovery arithmetic, `orgShareEnvelope.ts` the
one-time-PIN envelope an invite travels in, and an officer's own share lives in **SecretStorage**
(`storageManager.getOrgEscrowShare`) rather than the vault payload — a share that synced would sit
beside the very escrow wraps it exists to open.

Three properties of the client half worth carrying in the head:

- **Not knowing changes nothing.** An unreachable server, an older one, or an offline laptop is
  "we could not ask", and `escrowAction` answers `unchanged`. Treating it as "recovery is off"
  would strip a wrap the company relies on, once per flaky network.
- **An untrusted key REMOVES an existing wrap** rather than merely declining to add one: a wrap
  sealed to a key somebody may have substituted keeps paying out on every version written before
  the swap was noticed.
- **The recovery combines SUBSETS, not the first `threshold` blobs that arrived.** Interpolation
  over a wrong subset does not fail — it returns a well-formed key that is simply not the right
  one — so each candidate is checked against the integrity tag, and a contribution that will not
  even decrypt is dropped rather than fatal. One officer resealing to a stale session must not
  stop the others from finishing.
- **The relay chooses the order, the count and the labels of what it hands back**, so the search
  is hardened against all three. `combineShares` THROWS on a duplicated x or one outside 1..255 —
  x=0 IS the secret — and `combinations` walks subsets in list order, so a poisoned pair placed
  first was reached before any valid subset and took the whole recovery with it. Contributions are
  now filtered to one per index, in-field, **first wins** so a genuine officer cannot be displaced
  by a later duplicate; the interpolation itself is wrapped so one bad combination costs that
  combination and not the recovery. Filtering also bounds the search: `combinations` materialises
  every C(n, t) subset before the first is tried, and n was whatever the server chose to post.

**Who sees the corporate commands is decided per ACCOUNT, on the tree row.** All five were first
contributed against `viewItem == account` — every account, every transport — so a vault syncing to
a folder, or to a server with no roster, offered five entries whose only outcome was a refusal, and
an ordinary employee was shown three actions that are not theirs to run. `orgRecoveryAccess` answers
`none` / `enrolled` / `officer` and the row's `contextValue` carries it: the disclosure page needs
`account-corp` (anyone enrolled — it is what tells a person their vault is recoverable by the people
it names), the four actions need `account-corpOfficer`. Since epic 1 the registry role folds into the
same value — `account-corpAdmin`, `account-corpDev` — through `orgAccessWithRole`, with the officer
staying highest; see *Corporate roles* below.

Per account rather than a global `setContext`, because one person may hold an account on a corporate
server and another on a plain folder and a global flag would light both rows or neither. Ordinary
accounts keep the exact string `account`, since every other entry on that row is contributed against
it — changing it would silently empty the menu, which is its own test. The gate is a **configured**
roster, not a finished ceremony: accepting a share is how an unfinished one closes, so gating on
`setupComplete` would hide the commands that complete it.

**The session key is checked by a spoken code, because nothing else can check it.** An officer
takes the break-glass session's public key from the server on trust — it is not signed, and there
is nothing already shared between the initiator and the contributors to sign it with. A relay that
substitutes its own key harvests every share the quorum posts, each sealed to a key the attacker
holds, and reconstructs the organisation's private key permanently; the real initiator sees only
`noValidQuorum`, which reads as a glitch and invites a retry. So the initiator's window prints a
short fingerprint beside the session id and tells them to read it aloud, and the contributor's
consent modal shows the fingerprint of the key the server actually served them, with the
instruction to stop if the two differ. It is deliberately shorter than the organisation key's
print: this one is read over a phone call during an incident, once, and a fingerprint people skip
is worth less than a shorter one they finish.

**Both halves of the feature are wired in `activate()`, and a test scans for it.** Corporate
recovery shipped with two controls that existed in source and were never called: `pinOrgRecovery`
had no caller, so the TOFU pin was never written and `judgeOrgRecovery` answered `firstContact`
forever — a substituted organisation key would have been re-sealed to with a reassuring message;
and `SyncManager.resolveEscrow` was never assigned, so no vault gained an escrow wrap at all. Both
suites were green throughout, because the unit tests supply those dependencies themselves. A
control that exists and is never called is worse than a missing one: the code reads correctly and
the review that finds it has to be looking for *absence*. `orgRecoveryWiring.test.ts` now scans the
production sources the way `commandsRegistered` scans the manifest.

**Pinning is a person's act, not a side effect of opening the page.** "Somebody viewed this once"
is not the claim the pin makes; the claim is "a human compared this fingerprint with an officer".
So the panel shows the fingerprint and a modal beside it asks for that confirmation, and declining
leaves the verdict where it was.

**A recovery checks that the ciphertext it was handed is the target's.** Every vault on a server
is sealed to the *same* organisation key, so the reconstructed key opens all of them — a quorum
convened for one person is, cryptographically, a quorum able to open anybody, and
`recoveredVaultIsTheTarget` is the only thing separating the two. Without it a server can answer a
legitimate recovery of A with B's blob: the officers decrypt B's secrets under an authorisation
for A, the audit line names A, and the re-keyed result is written back to A's path, so A is later
handed a vault full of B's plaintext. Neither half is something the server could do alone. The
comparison is against the envelope's plaintext `account` header, which the v4 AAD and the envelope
MAC bind — so it is meaningful rather than hopeful — and anything unreadable is refused, because
absence is not a reason to proceed on trust.

**The sealed payload is the authority on a share's shape.** `shareIndex`, `threshold` and
`totalShares` live inside the GCM-authenticated invite blob, and the server relays an
unauthenticated plaintext copy of each beside it. Accepting a share takes all three from the
sealed copy: a server that alters the plaintext ones would otherwise seal a mislabelled share
into that officer's own vault, under their own PIN, invisibly — and it would surface years later
at the break-glass as "the contributions do not rebuild this key". No confidentiality is at stake
there, which is exactly why it is easy to miss: what it destroys is recoverability, silently.

**Recovered key material is zeroed on every path, not only the happy one.** `recoverOrgKey` wipes
the opened shares in a `finally` — `threshold` of them ARE the organisation's private key, they are
copies it decrypted itself, and on the `noValidQuorum` path there is not even a key handed back for
a caller to be responsible for. `endRecoverySession` exists as a named operation rather than a
`wipe` call at each site because the sites were the problem: removing a session from its map is a
dropped reference, which the field's own doc comment always said was not enough. The three sites in
`extension.ts` that hold key material across an `await` — the recovery itself, the re-key, and an
officer's contribution — each wrap it in `try/finally`, because a failed unwrap or a network error
was the likeliest way to reach the end of those functions and the only way that skipped the wipe.

The break-glass session keypair lives in **memory only**, in the window that started the recovery.
Writing it anywhere would put the means to decrypt a quorum's worth of key material on disk beside
them; closing the window abandons the recovery, which is the correct trade because starting another
costs a click.

**Rotation lives in one place — `vaultRekey.rekeyUnderPin`.** It is the only operation that
actually *revokes* an opener: a fresh master, the payload re-encrypted, a new wrap set.
Everything else edits `wraps[]` around a master that stays put, which is why removing one of
several security keys leaves that key opening every copy already on disk (said out loud in the
toast, not hidden). The arithmetic used to be inlined and duplicated in two branches — the v1
upgrade and the last-key removal — that had already drifted in what they carried over; both now
call the extracted function, and a third caller is what the corporate break-glass tier will need
([PLAN_org_recovery.md](PLAN_org_recovery.md)).

The PIN is the anchor and cannot be optional: a rotation must leave a vault its owner can still
open, and the PIN is the only factor available without a physical gesture. `extraWraps` is how a
caller that *can* prove another factor right now adds it, and it is handed the **fresh** master —
a caller that captured the old one would mint a slot that opens nothing, a failure visible only
on the next machine to try that factor.

**A recovery code cannot survive a rotation**, and that is arithmetic rather than an oversight:
re-wrapping the new master under the code needs the code, which exists only on paper. So
`RekeyResult.recoveryCodeRetired` reports the loss and the callers act on it — *Remove Security
Key* now warns **before** the destructive step when the removal will re-key a vault holding a
code, and offers to mint a replacement immediately afterwards. The silence was the defect: the
vault stays perfectly openable, so nothing fails, and what breaks is only the owner's belief that
the page in their drawer still works. Caught by test, red first, while building the tier above.

`hasVaultKeyedWrap` exists because of what the third kind broke on arrival: `backupWriteMode`
routed by "has a webauthn wrap", so a PIN + recovery-code vault read as a self-contained PIN backup
whose write path replaces the wraps wholesale — silently destroying the printed code's slot. The
question is now "is there any NON-pin wrap", so a kind added later fails safe without anyone
remembering the function exists.

**KDF parameters are recorded in the blob**, so raising the cost never orphans an old vault, and
`kdfMigration.test.ts` proves both that the round-trip works and that a mismatched recorded `N`
fails through the auth tag rather than silently producing garbage.

The v2 envelope carries an HMAC over its own plaintext metadata (`format`, `version`, `account`,
`wraps`) — the fields the GCM tag does not cover. `shares` is deliberately excluded, because other
users legitimately append to it; that exclusion is the root of finding 3 in
[SECURITY_REVIEW_2026-08-23.md](SECURITY_REVIEW_2026-08-23.md).

### Unlocking

`VaultKeys.unlock()` tries, in order: the in-memory cache → a stored PIN wrap → a security-key
touch (interactive only) → an explicit PIN prompt. The master key is then cached until an eviction:
`Lock Vaults`, or the idle auto-lock.

**Two gates, and they answer different questions.** `LockState.allowsSilentUnlock()` decides whether
a caller that *cannot* ask — the sync timer, the post-edit debounce — may open the vault from a
secret already on the machine. `LockState.requiresPresence()` decides the same for a caller that
*can*.

The second gate exists because the first was not enough, and the gap was visible in use: *Unlock
Vault* announced `Vault of … unlocked.` without asking for anything. It could have asked, so it
counted as deliberate — but the stored Sync PIN opened the vault at step 2, long before the
security-key branch at step 3 was reached. Anyone at an unattended machine clicked Unlock and was
in, which is the one situation Lock exists for. While the lock stands, the cache and the stored PIN
are both skipped, on v1 vaults as well as v2, so opening it costs a key touch or the PIN typed.

Only the LOCK demands a gesture. Reading a password from an unlocked vault does not — and no
credential-read path calls `unlock()` at all, because credentials live in the OS keychain and are
not protected by the vault key. Every caller of `unlock()` is a vault-management act: sync, register
or remove a security key, re-key.

**The recovery code is not in that cascade, on purpose.** `unlockPlan` learns the fact
(`hasRecoveryWrap`) but never routes to it beside the PIN and the key — a picker that lists the
piece of paper next to the daily factors teaches people to reach for the paper. It appears in
exactly two places: as a named hint when the degenerate vault (a recovery wrap and nothing else)
meets a person, and as its own command, `Unlock Vault (Recovery Code)…`. The command is the real
path, because in the case the feature exists for the vault still *has* a PIN wrap and key wraps —
it is their holder who no longer has the PIN or the key, so no automatic branch would ever reach
the code. A background caller is never told about it: nobody is there to read paper.

`VaultKeys.unlockWithRecoveryCode` goes through the same private `remember()` as every other
unlock, which is what makes the follow-up free: the command then offers to set a new PIN, and
`SyncManager.setPin` → `rekeyToNewPin` finds the master key already cached and needs no second
gesture from a person who, by definition, has no other factor to offer. The offer is a modal, not a
refusal to continue — a hard block would strand an already-stressed owner mid-emergency.

The code is displayed by `recoveryCodeView.ts` exactly once and stored nowhere: not in
`SecretStorage`, not in a log, only as its HKDF-wrapped form inside the vault file. That panel has
a Print button and **no way to copy** — the one deliberate exception to this extension's
copy-button-everywhere habit, because a clipboard is read by managers, sync tools and screenshot
pipelines, and this is the factor for the day the laptop is gone.

## Sync

Per-account cycle in `syncManager.ts`: read remote → unlock → decrypt → `mergeProfiles` → write back
what changed. Debounced 5 s after any mutation, plus on startup and every
`autoSyncIntervalMinutes` (default 5). A single-cycle guard prevents overlap.

**Conflict resolution is causal.** Each node carries a version vector `{deviceId: seq}`:

- a vector that **dominates** wins outright;
- genuinely **concurrent** edits fall back to `updatedAt`, then to the lexicographically greatest
  `deviceId` — deterministic on every machine, which matters more than being right;
- a per-profile **horizon** (the element-wise maximum ever seen) lets 90-day-old tombstones be hard
  deleted without a stale backup resurrecting the entry it deleted.

That last point is the subtle one, and `syncMerge.test.ts` covers it explicitly: *"a >90-day-old
backup cannot resurrect a deleted entry after tombstone GC"* and *"a genuinely new offline node
(beyond the horizon) is NOT rejected as a phantom"*.

### What a manual Sync Now says when there is nothing to do (#160)

An entry's agent access (`details.mcp`) is vault data: it lives on the node, the node is in the
snapshot, and `mergeProfiles` fingerprints the whole node, so unticking a switch in the entry form is a
change like any other and is synced. The consent *stamp* — whether a person has answered the prompt — is
the only machine-local part (`PLAN_agent_consent_policy.md`, D3/D4). The report was *"I unticked it, Sync
Now says nothing to sync"*; the cause was never a missed change. With `autoSync` on, every save arms the
5 s debounce and the cycle that follows pushes the edit without a message, so the click that comes later
finds both sides equal and printed two zeros.

- **`syncSummary.ts` (pure, no `vscode`)** builds the end-of-cycle sentence: work done keeps the old
  sentence, which names its units; nothing to do says `Already in sync — nothing to pull or push.` and,
  when a push is on record, when the last recorded push was (`wallTime`, the offset a number), how long ago and what made it
  (`by Sync Now`, `by background sync`, or `while <command>`: adding an account, changing the Sync PIN,
  removing a project folder). A cycle where an account failed or stopped before comparing (locked,
  tampered, an unreadable local tree, no sync location) never says *Already in sync*: all of them
  failing prints nothing beyond their own messages, some of them prints `Sync finished with errors`.
- **The record** is one small object per account, `syncReminder.lastPush.<accountId>` in `globalState`,
  beside `syncReminder.lastOk.*` and shared by every window of the profile. `pushLogOver` (in
  `syncReminder.ts`) validates what it reads; the manager takes it as its eighth constructor argument and
  writes it after the writes of the sync cycle, `pushAccount` and the PIN re-key (`notePush`) — not after every write of a
  vault: adding or removing a security key, recovery codes and *Backup to NAS* write without it — awaiting the
  store: a refused write is logged and the push still counts. The instant and the zone are read before the write queue is entered; inside the queue (the road the
  account's removal runs in) only the check that the account is still listed and the save remain, so a push that ends after
  the account's removal leaves no record behind. Any failure of the record, the queue's own included, is logged and swallowed:
  it never aborts a push or the Set Sync PIN change. Inside the queue only the later record is kept: "later" is the order this window's pushes ended in (a counter, `PushNotes`,
  taken before the queue), never the clock, so a clock set back cannot make a newer push lose, and an earlier push that reaches
  the queue second never replaces it. The sentence says *the last push recorded for this vault*, because the record is shared by
  every window and the last record written wins; an account whose newest push could not be recorded here is remembered by this
  window, and its sentence then leaves the clause out instead of naming an older record. A manual run also shows the paused-sync
  notice (a local tree that cannot be read), the tamper warning, the locked-vault offer and an administrator's refusal
  (`VaultKeys.refusedByStanding`, `always` = an interactive unlock) again; the background dedupe stays. The record holds the
  UTC offset of the push (`offsetMinutes`), and the sentence tells the time in it; a record from before that field uses the
  zone's offset at that instant, and a stored value `wallTime` cannot print reads as no record. A manual Sync Now shows a
  failure even when background sync already warned about it. The trigger is passed explicitly at each entry
  point and never inferred from `verbose`. The clock is a settable field (`SyncManager.clock`, a `SyncClock`),
  so a test pins the instant, and the push time is told in the zone's offset at the push, not at the click.
- **Not done yet — [PLAN_sync_one_gate_queue.md](../todo/PLAN_sync_one_gate_queue.md):** the one-gate queue so a
  click during a running cycle is not lost and `pushAccount` cannot overlap another cycle (§3.1, 3.2, 3.4),
  the quiet status-bar line (O3), the removal of the other `syncReminder.*` keys with their account (§7; the
  last-push key is removed through `stateKeys.lastPushKey`, in the list `wipeAccountData` already walks), the
  measurements M1-M3. Until the queue lands, a click while a cycle runs still returns without an answer.

## Transports

`isServerLocation(location)` — `/^https?:\/\//` — is the entire routing rule. A URL means the
server; anything else is a folder path.

| | `ServerTransport` | `FolderTransport` |
|---|---|---|
| Reaches | `https://vault.company.com` | `Z:\Backups`, `/mnt/nas`, `\\NAS\Vault` |
| Auth | Bearer token per request | folder ACLs |
| Shares | server-side inbox, sender stamped | a plaintext array inside the recipient's envelope |
| Sender identity | **unforgeable** | claimed, forgeable by anyone who can write |
| Timeout | **60 s** per request | filesystem |

### The server transport's timeout

`fetch` has no timeout of its own. Until 2026-08-23 a server that accepted the connection and then
stopped answering left the request pending for the life of the window — and because the sync cycle
awaits it under a one-at-a-time guard, nothing synced again. Every request now carries
`AbortSignal.timeout(60_000)`, and a timeout is reported differently from a refused connection
because they are different operational problems.

### Conditional writes

`ServerTransport` keeps, per account, **what it last learned about the vault on the server** — and
that is four states rather than "an ETag or nothing", because the two states that are not an ETag
are preconditions of their own:

| state | what the next write sends | why |
|---|---|---|
| a version string | `If-Match: <etag>` | we read a vault; write only if it is still that one |
| `ABSENT` | `If-None-Match: *` | we read and there was NO vault; write only if that is still true |
| `MUST_REREAD` | **nothing is sent at all** — the write is refused locally | the server refused our last write, so there is no precondition we can honestly state |
| not in the map | no precondition | we have never looked; this is what every client did before the server understood them, and it stays correct |

**`ABSENT` is audit finding #5.** `If-Match` covers every write except the one that CREATES the
vault, and that is the write a new account makes. An absent vault was stored as "no entry", which is
also how "we never looked" is stored, so the create went out unconditional: two of one person's
machines signing in on the same afternoon both read `404`, both wrote, and the second silently
replaced the first — everything only in the losing vault gone, no error anywhere, and nothing to
merge from because the losing copy was never uploaded. The server has understood `If-None-Match: *`
since conditional writes landed (`VaultPrecondition.RequireAbsent`, tested in `ConcurrencyTests`);
the client simply never sent it.

**`MUST_REREAD` is the hole in "drop the stale version", which is what a `412` used to do.**
Forgetting the version is not enough, because *nothing known* means *write unconditionally* — so a
caller that retried the write without re-reading sent a bare `PUT` and overwrote exactly the work
the refusal had just protected. The refusal now says what to do (`re-read it before writing;
nothing was sent`) instead of quietly becoming the overwrite.

A read that answers **without** an ETag — an older server, a proxy that strips the header — forgets
whatever was held rather than keeping it. Keeping a version would refuse every later write; keeping
an earlier `ABSENT` would refuse them for the opposite reason. A successful `DELETE` (or a `404`
from one) records `ABSENT`, because the one thing we then know is that there is nothing there.

Record: [PLAN_first_write_conditional.md](PLAN_first_write_conditional.md).

### Tokens

`transportFactory.tokenFor` resolves per provider: Microsoft gives `session.accessToken` from the
built-in provider; Google gives the **id token**, because a Google access token is opaque and the
server could not validate it.

**Which scope Microsoft is asked for** decides whether the token is usable at all. Ask for
`user.read` and Entra mints a **Graph** token, which Microsoft deliberately makes unverifiable by
third parties — no server can accept one. So the extension asks for the operator's own API scope,
resolved by `resolveMicrosoftScope(configured, advertised)`:

1. `credSshManager.microsoftApiScope`, when the user set it — a person who typed a value is never
   silently overridden by a machine, and it is the escape hatch for a server advertising the wrong
   one.
2. otherwise whatever the server publishes on `GET /api/client-config`, fetched and cached per
   location by `ClientConfigCache` (`clientConfig.ts`) — including the **negative** answer, since a
   server that does not publish it will not start mid-session and a round trip on every sync would
   land on the path that is already the slow one.

Discovery is best-effort with a 5 s deadline: an older server, an unreachable one or a malformed
answer leaves the caller exactly where it was, on the configured setting. Breaking sign-in over a
discovery step would be a worse failure than the one it exists to fix.

## Sharing

The moving parts split four ways (audit A1, plus the PIN's own file): `shareFormat.ts` is the pure
crypto, `sharingManager.ts` is the data source (team lists, the inbox files), `sharePin.ts` +
`transitPinPrompt.ts` are the transit PIN and everything said about it, and `ShareInbox`
(`shareInbox.ts`, explicit-deps constructor after the `SyncManager` pattern) is the rest of the
CONVERSATION — recipient picking, delivery and its error report, the sender check, the accept
round-robin — and, through `shareImport.landShare` (extracted 2026-10-03), the landing in the tree (fresh
local id; same-sender update recorded as a revision first; a folder that asks for a PIN asked first — *A
share or an import into a folder that asks*). The `activate()` handlers only resolve what was clicked.
`shareInbox.test.ts` drives the accept paths through the REAL seal/open crypto.

### An arriving entry must NAME ITSELF, or it arrives empty

`TreeNode.id` and `TreeNode.details.id` are two spellings of one fact, and nothing in the product
reads them as two. A `TreeElement` carries `details`, so every READ of a secret is keyed on
`details.id` — the viewer (`entityViewerCommands.ts`), the tree's copy commands
(`commands/entityCommands.ts`), the env binder (`envApply.ts`), the agent surfaces — while every
WRITE is keyed on `node.id`. Let the two disagree and the entry still lists, still has its name and
its dates, and has **nothing behind it**: no password, no login, no URL, no one-time code. The values
are on disk the whole time, under the id nobody reads.

Which is exactly what an accepted share did until 2026-09-16. The import mints a FRESH local id — a
sender must never be able to address an entry in our vault — and spread `details` unchanged beside
it, so the arriving copy pointed at the SENDER's id forever. Reported as *"I shared a password with
its one-time code and only the name arrived"*; the seed had travelled and been written correctly, and
the checkbox that decides whether it travels was never involved.

`nodeOwnId.ts` holds the one function, `withOwnId`, and it is applied at BOTH ends:

- **`shareInbox.importShared`**, on all three branches (fresh entry, *Keep both*, *Update it*), so the
  mismatch cannot be created. It was the third site that re-ids a node and the only one that forgot —
  `commands/treeMutationCommands.ts` (clone) and `importFormats.ts` (file import) fix the id by hand,
  and `idQuarantine.remapDetails` does it for restore and sync.
- **`storageManager.nodeEntry`**, the single door every node read passes through, which makes this a
  REPAIR and not only a guard: a vault already holding entries broken by an older build is corrected
  as it loads, and they become readable again with nothing to re-share. Deliberately a read-time
  normalisation rather than a migration write — rewriting every node would bump the version vectors
  and push a sync of records whose stored bytes need no change. It is re-exported through `types.ts`
  because `storageManager.ts` is under the size ratchet, where an import line is growth.

**Why the suite could not see it.** Every existing accept test read the arriving secret back through
`node.id` — the one id the product never uses for a secret read — so an entry that arrives empty
passed all of them. `shareArrivalReadable.test.ts` reads the way the product reads, and its first
assertion is that the two ids agree: the sharing harness gives sender and recipient one account, so a
stale `details.id` still names the SENDER's entry, whose secrets answer every read and turn the test
green against a vault the recipient cannot open.

### The batch accept is the same decision, asked once per item

`acceptMany` imported each opened payload RAW, so it spent no `pinAskOnImport`: an entry its sender
had protected with a PIN of their own landed unprotected, and the instruction that travels with such
an entry was honoured on `acceptOne` alone. Clearing an inbox in one go is the ordinary way to
accept, so this was the common route past the protection, not a corner. Both paths now go through
`sealedForRecipient`; a declined or failed wrap consumes nothing, and is COUNTED as still pending —
an item neither imported nor still locked is counted nowhere and vanishes from the tally. Since
2026-10-03 that step is asked INSIDE the landing and only where the destination folder asks no PIN: in a
folder that asks, the folder's PIN is the one question and spends the instruction (one question, not
two). A dismissed *Update it / Keep both* is `left` too — no longer announced or counted as accepted.

### The transit PIN is drawn before it is asked for, and lands on the clipboard

The share PIN is the one secret the sender has to carry to the recipient by hand, and on the server
transport it is the ENTIRE secret — `recipientKeyId` there is a public email. Asking a person to
invent it, type it twice and then retype it into a chat is therefore both the weakest link and the
most tedious step, so the box **opens with one already drawn**:
`generatePassphrase(DEFAULT_PASSPHRASE)` — six four-letter words, 48 exact bits — is in the field
before `show()` is called, and the line under it reads *"Generated, and copied to your clipboard.
Type over it to use your own."*

**Drawn synchronously, copied asynchronously**, and the distinction is worth stating precisely
because both halves matter. `startDraw` generates and assigns `box.value` before the box is shown,
so the field is never rendered empty; the clipboard write is queued on `drawn.pending` and lands a
moment later, which is when the advisory line appears. A person fast enough to paste in that gap
gets whatever was on their clipboard before — the notification at the end of the flow re-copies for
exactly this class of reason. A **sparkle** button redraws, and an **eye** button
unmasks it for reading aloud. A passphrase rather than a password because the PIN's job is to cross
a chat, survive being read aloud, and be retyped by the recipient; 200 draws are asserted against
`validatePin` in `sharePin.test.ts`, because the generator and the PIN policy had never met.

**It was drawn on a BUTTON for one day**, and that is the part worth keeping. The button shipped in
extension 1.3.0, worked, was tested, and was not found: VS Code renders `InputBox.buttons` as small
dimmed glyphs in the box's TITLE row, and the operator opened the released build, photographed the
box with both buttons in frame, and asked where the feature was. Nothing was broken — the only
place the button was described was the help article, which nobody reads while a box is asking them
for a PIN. For a discoverability feature, an affordance nobody sees is the same as no feature.

`SharePin { value, generated }` is threaded through `deliverBatch`/`deliver` rather than a bare
string, because the message that can honestly say "go paste this" is raised where the share is known
to have LANDED, which is far from where the PIN was chosen.

**`Export / Share Externally…` asks through the same box**, which is why the module is called
`transitPinPrompt.ts` and not `sharePinPrompt.ts`: a transit secret is one that crosses to another
person, out-of-band, once, and there are two of them. `chooseSharePin()` and
`chooseExportPassword()` are two `Wording` presets — a title and a prompt — over one
`chooseTransitPin`; everything else is identical by construction rather than by resemblance. The
export password gained the generator, the eye, the strength floor, and the thing it had been missing
since long before any of this: **confirmation of a typed value**. It was the only transit-secret box
here without one, for the sole key to a file that outlives the session, so a typo was discovered by
the recipient who could not open it, long after the plaintext was gone.

That path's cancellation point is nowhere near the box — `showSaveDialog` is a native dialog raised
after the password is chosen, and a person can sit in it for minutes. So `ExportFile` carries the
`SharePin`, `save` announces through `announceHandover` only after the write actually happened, and a
cancelled dialog or a failed write calls `discardTransitPin`: no file exists, so its password is a
secret for nothing. `announceWritten` tests `pin !== undefined` rather than truthiness, so the
plain-JSON form — which has no password and never did — can never be offered a `Copy again` with
nothing to copy.

The export also **writes through `writeFileAtomically`** now, which it should have been doing all
along. `fs.writeFile` truncates and then writes, so a failure partway through leaves a truncated
file under the name the person chose — and an encrypted export is AES-GCM over the whole payload, so
no password opens that file. It is an artefact that looks like an export, is named like one, and is
not one, sitting next to a failure path that discards the password on the reasoning that no file
exists. The review gate raised it against this story's plan and the answer was already in the tree:
that helper exists because two writers of the vault file needed a temp-sibling-and-rename and, as its
own comment records, one of them did not have it. The export is the third.

The temp path itself took two more findings, and both were about a line that looked obvious.
`vscode.Uri.file()` FORCES the scheme back to `file:`, so an export to a remote or virtual workspace
would have written its temp onto local disk and then renamed across two filesystems — atomic writing
broken exactly where the workspace is not local; `target.with({ path })` keeps the scheme and the
authority. And a fixed `.tmp` is the same path for every export of the same name, so two started
together trade ciphertext and the file that lands can be paired with the password the OTHER export
announced; the sibling carries a `StorageManager.newId()`. A failed write now also says so in its own
words rather than throwing out of the command handler, where the person meets VS Code's generic
"running the contributed command failed" or nothing at all.

Four decisions worth keeping, each of which was a defect first — three of them found by the review
gate before a line was written, and watched failing before they were fixed:

- **`createInputBox` does not block Enter.** `InputBoxOptions.validateInput` refuses an Error
  severity for free; `InputBox.validationMessage` promises nothing of the kind. The naive port
  sealed `1234`, so the refusal is re-checked in `onDidAccept`.
- **`generated` is DERIVED, not latched.** The field stays editable after the extension writes into
  it and it is masked, so a keystroke afterwards changes what gets SEALED and nothing else,
  invisibly — the recipient's paste then simply fails. The rule is "the value still equals the drawn
  string"; a flag would have to be remembered on every path that can change the text (a keystroke, a
  paste, an IME commit, our own assignment, which itself raises `onDidChangeValue`), and a
  comparison cannot be forgotten. An edited value is a TYPED value and takes the whole typed path,
  confirmation included.
- **The notification never carries the PIN.** It is retained in the Notification Center until it is
  dismissed, which is why `withheldNote` two methods away puts field NAMES there and nothing else.
  `Show PIN` is a **modal** — transient, gone when dismissed — and that is what makes offering the
  reveal at all defensible.
- **The clipboard is written twice, and the second copy CANCELS the first wipe.** The 45 s window
  starts at the copy and an unbounded amount of time passes before the share lands, so
  `announceShared` re-copies immediately before showing the message. Both writes are the same
  string, which is what made the first version wrong: the earlier timer still found its own value
  and wiped at the earlier deadline, so the window was silently shorter than the sentence claimed.
  `copySecret` therefore clears the wipe it supersedes — free in the other direction, since a
  superseded timer whose value is gone was already a no-op. A rejected `writeText` is caught at
  EVERY site and said out loud: the announcement runs after the share has already been delivered,
  so an escaping rejection would replace a success with a generic command failure and take the
  `Show PIN` offer down with it — the same trap `deliverBatch` warns about for `withheldNote`.

- **A drawn value never outlives what it was drawn for.** This is what the pre-fill OWES, and the
  button version did not: under a button every copy was the person's own act, so its consequences
  were theirs; a copy nobody asked for is ours. `onDidHide` therefore discards the drawn value
  through `clearIfUnchanged` unless it is exactly what was accepted — one rule covering Escape, an
  accepted value the person typed over the draw, and a mismatched or cancelled repeat box, because
  `accepted` hides BEFORE `confirmTyped` runs. The middle case is the only silent defect this
  feature has ever had, and it was found by the review gate rather than by a test: type over the
  drawn PIN, accept, and the clipboard still holds the DRAWN value while the item is sealed with
  the TYPED one — the recipient is sent a PIN that looks right, opens nothing, and reports no error
  anywhere. `clearIfUnchanged` is what keeps the wipe from over-reaching: it touches the clipboard
  only while it still holds exactly what we wrote, so work the person copied themselves while the
  box was open is never destroyed, and that is its own test.

- **A draw is TRACKED, because a fire-and-forget one outlives its box.** All three vendors' code
  reviewers found this independently, from three different angles, and it is the reason `Drawn`
  carries a `pending` promise and a `closed` flag. Escape while the clipboard write is in flight and
  the wipe runs *before* the copy: `clearIfUnchanged` reads a clipboard that does not hold the PIN
  yet, correctly declines to touch it, and the copy then lands — a transit secret for a share that
  was cancelled, written on behalf of a box that has been disposed (which is also where the
  `validationMessage` assignment would have thrown). So the cancel path awaits `pending` before
  wiping, and the copy half checks `closed` and discards its own write instead of speaking. The
  draw is deliberately **split in two**: generating the value and putting it in the field is
  synchronous and happens before `show()`, so the box is never rendered empty; only the copy is
  queued. Chaining that queue also serialises rapid redraws — two presses are two ordered draws
  rather than two writes whose landing order nobody controls — and a copy that has been superseded
  stays silent rather than describing a value the masked field no longer holds. The neighbouring
  case, a REdraw whose copy fails, discards the PIN it replaced: without that the clipboard keeps
  the old value while the box seals with the new one.

- **A PARTIAL failure still hands over the PIN.** When some recipients received the entry and
  others did not, the sender used to get a bare error: no re-copy, no reveal. Those recipients hold
  a sealed entry, the PIN is stored nowhere, and the window opened when it was drawn may have closed
  while delivery ran — so withholding it there leaves them with something nobody alive can open.
  Both terminal messages now go through the same offer; when NOTHING was delivered there is nobody
  to give it to and the offer is suppressed.

The end-to-end assertion is the one that matters and the only one that could catch all of the above:
`shareInbox.test.ts` opens the DELIVERED share using the clipboard's contents. Sabotaged with one
extra character on the sealed PIN it fails with the error the recipient would actually meet —
*"Decryption failed: wrong master PIN/password."*

`sealShare()` encrypts a `SharePayload` under `scrypt(recipientKeyId + PIN)`, where `recipientKeyId`
is the recipient's `accountId` for folder transport and their **email** for the server. The
recipient tries every PIN they know against every pending item (`resolveShares`), which is what
makes "Accept all" work without a key exchange.

The payload is authenticated by GCM. The surrounding metadata — `fromEmail`, `entityName`,
`entityKind`, `createdAt` — is not covered by that GCM tag, which was finding 3 of the security
review and a real spoofing surface on the folder transport, where nobody stamps the sender.

It is now covered by an **Ed25519 signature** over a length-prefixed transcript binding the share id,
both emails, the timestamp, the sender's public key, the KDF parameters, the ciphertext and the tag
(`shareSignature.ts`; see [PLAN_nas_sender_pki.md](PLAN_nas_sender_pki.md)). `judgeSender` pins the
key on first contact and returns `verified` · `firstContact` · `mismatch` · `downgraded` ·
`unsigned` · `badSignature`; the last three are refused rather than shown, because a signature that
disappeared from a sender who had one is what stripping a signature looks like. A share from an
older build is `unsigned` and shown as such — the gap that only a fingerprint comparison closes, so
*Show Signing Fingerprint…* exists on the account row.

## The agent broker — using a credential without handing it over

An AI coding agent needs to reach a host whose password lives here. The two ways it could get one
before this existed were typing the password into a chat and exporting it to a file; both put the
plaintext in a transcript. The vault already knew how to *use* a password without showing it — the
askpass mechanism above — so what was missing was a way for something other than a click to trigger
that use.

**Share with Claude Code…** (`credSshManager.shareWithAgent`, on any `:ssh` entity) mints a grant and
copies a paste-ready snippet. The agent runs the CLI in the snippet; the CLI asks this window to do
the work.

```mermaid
sequenceDiagram
    participant H as Human (VS Code)
    participant B as credsAgentServer<br/>(extension host)
    participant C as agentCli.js<br/>(plain node)
    participant A as Coding agent
    participant S as ssh child

    H->>B: Share with Claude Code…
    B->>B: listen(0,'127.0.0.1'), mint grant
    B-->>H: clipboard: instructions + <port>.<secret>
    H-->>A: pastes the snippet
    A->>C: node agentCli.js ssh <token> -- uname -a
    C->>B: GET /v1/health (no token yet)
    B-->>C: {service}
    C->>B: POST /v1/use/exec  Bearer <secret>
    B->>H: modal: Allow / Deny (first use, shows the command)
    H-->>B: Allow
    B->>S: spawn ssh (password in ITS env, argv array)
    S-->>B: stdout / stderr / exit
    B-->>C: {exitCode, stdout, stderr, …}
    C-->>A: prints them, exits with the remote code
```

**The token is `<port>.<secret>`.** The port is the broker's own loopback port, so the CLI dials the
exact window that minted the token — there is no discovery file to go stale and no ambiguity when two
windows are open, which is the whole reason the family's `services/<name>.json` convention is *not*
used here (it names one file per service, and this service is legitimately one per window). The
secret half is a 256-bit bearer credential; the port half never authorizes anything.

**Health is unauthenticated on purpose.** A closed window frees its port and the OS hands the number
out again, so the CLI confirms the port still answers as `creds-for-devs-agent` *before* it sends the
token anywhere.

**The HTTP contract** (loopback only, 64 KB body cap, `Authorization: Bearer <secret>`):

| Route | Body | 200 |
|---|---|---|
| `GET /v1/health` | — | `{ok, service}` |
| `POST /v1/use/exec` | `{command, timeoutMs?, caller?}` | `{exitCode, stdout, stderr, stdoutTruncated, stderrTruncated, timedOut, durationMs}` |
| `POST /v1/use/terminal` | `{caller?}` | `{opened}` |

**`caller?`** — on every body that performs something (token, alias, MCP use/delete/create, the folder
verbs): `{agent, session, sessionName, cwd, tabTitle}`, who is asking *as the client reports it* — the
product and version (`Claude Code 2.1.268`, `creds CLI`), the first eight characters of the agent's
own session id, the session's name from `~/.claude/sessions/<pid>.json`, the BASENAME of its working
folder, and — since 2026-09-24, issue #136 — the title on the caller's Claude Code TAB. The contract's
`caller` block declares both shapes the window reads — the nested object and the flat `callerAgent` /
`callerSession` / `callerSessionName` / `callerCwd` / `callerTabTitle` fallback — with
`maxFieldChars: 80`; the fifth field is additive (wire `version` stays 1: an older window ignores it,
an older sender omits it and the window reads `''`).

**Where the tab title comes from** ([PLAN_consent_shows_the_tab_title.md](PLAN_consent_shows_the_tab_title.md)).
The tab's text is the session's summary, found by the Claude Code extension in the last 64 KB of the
session's transcript `~/.claude/projects/<cwd, every non-[a-zA-Z0-9] as '-'>/<sessionId>.jsonl`.
`SessionTitle` (`src_broker_client`) reads the same window by `Seek` and takes, in the tab's own
order, the last `custom-title` line, then `<sessionId>/custom-title.json` (≤1 KB), then the last
`ai-title` line — and STOPS there: the tab's lower rungs (the last prompt, the first prompt) are the
text of the conversation and are never read. Only a line that STARTS with `{"type":"custom-title"` or
`{"type":"ai-title"` is parsed at all, its root `type` is checked again, and one string is taken from
it; a first line the 64 KB cut began inside is dropped. `CallerIdentity.TabTitle` opens nothing unless
the answering rung is `CLAUDE_CODE_SESSION_ID`, **no other agent's variable** (`CODEX_SESSION_ID`,
`CODEX_THREAD_ID`, `GEMINI_CLI`) is present — measured: a shell Codex runs inside a Claude Code
terminal carries both agents' variables — and the registry entry names a folder; the transcript is
keyed by the entry's own `sessionId`. It is read **per call**: `creds-mcp` asks a provider in
`CallerSource` on every tool call (a tab is renamed while its server runs), `creds` once per run.
Under the WSL bridge there is no title: the forwarded record is computed once at start and the Windows
half gets no provider. Any failure is an empty title, which is the sentence the modal said before. **The window is the guard**: `callerFrom` in `brokerCaller.ts` (a `vscode`-free
module, so the sanitiser is a unit test) drops any field that is not a string, replaces every Unicode
control and format character — `\n`, `\r`, `\t`, a zero-width space, a terminal escape — and the
audit separator `→` with a space, collapses whitespace runs, trims, caps each field at 80 code points
and the composed line at 160, and reads an all-blank record as absent, so a hostile label cannot
append a paragraph to the modal or break the audit line's round trip. It is a label: no switch,
route, throttle, grant lookup or permission reads it.

Errors are `{error:{code,message}}`: `invalid_request` 400 · `unauthorized` 401 · `denied` 403 ·
`not_found`/`not_supported` 404 · `no_credential` 409 · `payload_too_large` 413 ·
`too_many_requests` 429 · `internal` 500 · `consent_timeout` 504. The CLI maps them onto a reserved
exit band (90–98) and passes a **remote** exit code through untouched, so `&&` and `$?` behave as
they would around a real `ssh`.

**No response type has a field a secret could travel in.** That is the structural half of the
promise, and it is why `brokerProtocol.ts` holds the shapes: an agent cannot obtain plaintext by
asking cleverly, because there is nothing for it to arrive in.

**Consent.** The first call on a token opens a modal showing the command about to run — and, since
2026-09-12, **who is asking**: its first sentence is *`Claude Code 2.1.268 · session coffeebar-d6
(98bf9f23) · in CoffeeBar` wants to run a command on "prod"…*, composed by `brokerCaller.ts` from
the `caller` the body reports, each segment omitted when its field is empty, and **`An agent`** when
nothing was reported — never a product name by default. Until then every caller was announced as
Claude Code (issue #61): Codex, Gemini, the `creds` CLI in a plain terminal and any other MCP
client produced the identical sentence, and nine side-by-side Claude Code sessions could not be told
apart while Allow covers every later call on the grant. The name is a **label, not a check**, and the
modal says so in its own sentence (*Identity as reported by the caller — a label, not a check.*);
nothing reads the label but that sentence and the audit line. `consent()` and `perform()` take it as
a REQUIRED parameter — `undefined` must be written, never omitted — so every door that reaches the
funnel says who is asking or does not compile; the `BrokerDoor.consent` hook the MCP and folder
doors call carries the same requirement.

**When it was asked (issue #131).** The line under the head sentence is *Requested 2026-09-23
14:05:12 (UTC+03:00).* — `requestTime.localRequestTimeLine(new Date())`, taken as `ask()` builds the
modal: the machine's local time with the offset in force at that instant. The arithmetic
(`requestTimeLine(epochMs, offsetMinutes)`) takes the offset as a number, so its tests do not depend
on the zone of the machine running them; the sign flip of `getTimezoneOffset` is the one trap and has
its own test. The text is built once and never re-rendered, so a dialog keeps the time it was
raised, and a second call joining the open dialog through `SharedPrompts` changes nothing on it (only
the token route shares a grant across calls; the alias, MCP and folder doors mint one per call).
After `CONSENT_TIMEOUT_MS` the broker has refused the call as `consent_timeout`, but VS Code cannot
close a modal from code, so the time is the one sign on screen that the dialog is stale. The SSH
agent's signing prompt (`sshAgentManager.confirm`) carries the same line, from the same formatter —
there it mattered more, because until the timeout below that prompt never expired. Its clock is a constructor argument
(`clock`, default `new Date()`), so its test freezes it and asserts the exact line
([PLAN_ssh_sign_prompt_time.md](PLAN_ssh_sign_prompt_time.md)). Tests: `requestTime.test.ts`, `brokerConsentTime.test.ts` (the
real broker). Design record: [PLAN_consent_shows_request_time.md](PLAN_consent_shows_request_time.md).

**A request that is gone can authorise nothing (E4.S1 of
[PLAN_wsl_bridge_outlives_its_client.md](PLAN_wsl_bridge_outlives_its_client.md) §2.3, §5.7).** Until
2026-10-09 nothing in the broker observed a caller leaving: an MCP client closed while its modal was open
left the modal behind, and a person who clicked **Allow** on it later allowed the grant and RAN the action
for a request nobody was waiting for. Now:

```mermaid
sequenceDiagram
    participant C as client (creds-mcp / CLI)
    participant R as router (handle)
    participant G as ConsentGate + SharedPrompts
    participant P as perform → brokerCall
    participant A as UseAction.run
    C->>R: POST /v1/…/use
    R->>R: signal = abandonedWhenClosed(res)
    R->>G: consent(question, signal)
    G-->>G: join the grant's prompt (modal stays on screen)
    C--xR: connection closed, response unfinished
    R-->>G: signal fires → this waiter detaches
    G-->>P: abandoned → one ABANDONED line, no answer
    Note over G: a later Allow: stillWanted() is false →<br/>one "ignored" line, grant untouched
    P->>P: checks after every await
    P->>A: check + reserve + start in ONE synchronous step, ctx.signal
    C--xA: leaving after the start fires ctx.signal (child killed)
```

- **The signal** (`requestLife.ts`, no `vscode`): `res` `close` with `writableFinished` false. Made at the top
  of `handle()` before anything awaits; a finished response — keep-alive reuse included — never fires it, and a
  raw half-close does (Node does not keep half-open HTTP sockets). `requestLife.test.ts` measures all four
  shapes over the port AND the socket/pipe listener.
- **The modal is defused, not removed** (owner, 2026-10-09 — VS Code cannot close a modal from code).
  `brokerConsent.ts` (`ConsentGate`, moved out of `credsAgentServer.ts` with its wording unchanged) asks
  through `sharedPrompt.ts`: every waiter joins a grant's prompt with its own signal and detaches the moment
  it fires; the answer is applied — `grants.allow`/`deny`, presence, the ALLOWED/DENIED line — only while a
  live waiter is still attached. A token grant shared by two calls therefore still answers the one that
  stayed. A prompt every waiter has left takes no new waiters: it still shows the request that left, so the
  next request on the token raises its own prompt with its own details (code round 2). `ConsentOutcome` gained
  `abandoned`.
- **Every door**: the token and alias routes pass the signal to `perform`; the MCP and folder routes get it on
  the per-request `BrokerDoor` (`doorFor(signal)` — `door.signal`, `door.abandon`), whose handlers check it
  before the move to the Trash, after the create's folder-PIN step (which the signal also closes — a box left
  open would still count wrong PINs for nobody), and before a folder change.
- **The path after consent**: nothing is remembered for an abandoned call, and `prepared()` checks after the
  consent memory write, the waiting-rotation release and the mask read; `brokerCall.ts` checks, counts the use
  (`GrantRegistry.reserve`) and starts the action in ONE synchronous step at the boundary — a one-use call
  arrives there after the lane's queue, the longest wait on the path, so a call abandoned while it waited spends
  no use of its grant (the count used to come before the queue).
- **The action itself**: `UseActionContext.signal` is required. `useActions.launchGuards(window, ctx)` gives the
  four spawning actions (ssh exec, stored script, stored terminal command, db query) a `startGate` and a LIST of kill
  signals — never an `AbortSignal.any` composite, which Node 20 keeps referenced from the window's long-lived signal,
  one per call — and `runBounded` now refuses to spawn when any has already fired; it used to spawn first and
  subscribe to the abort after. A rotation sets `finishOnceStarted`: the request's end may stop its statement's
  launch but never a running statement, whose new value is stored only once it succeeds. The agent's SSH terminal
  passes `startGate` into `connectEntity`, which checks it after its last await before any terminal opens (a
  terminal already open stays: it is the person's). An action that throws after its client left is journalled as
  `ABANDONED`, not `internal` — and so, since E4.S3, is an SSH terminal its gate refused (`notOpened` throws
  `requestLife.notStarted()` for a gone request), and the SSH install offer carries the same gate.
- **Tests**: `brokerAbandoned.test.ts` (the real broker over real HTTP, every door; each test watched red on
  the unfixed code), `sharedPrompt.test.ts`, `requestLife.test.ts`, the launch refusals in
  `sshExecRunner.test.ts`, `useActions.test.ts`, `rotateAction.test.ts` and `agentCreatePin.test.ts`; and
  level 8 of `creds-mcp-itest.cjs`, which kills the REAL binary mid-consent and then answers Allow. Not covered
  until Epic E2: a client that only closes `creds-mcp`'s stdin — the binary does not yet cancel its in-flight
  broker call on EOF, so the window cannot see that client leave.

**A gone request starts no VPN (E4.S3 of the same plan, §5.7).** The E4.S1 tail: an agent's `creds_vpn_up` /
`creds_vpn_down` reached `runVpn` with no signal, and `runVpn` awaits before it types anything — the dependency
chain (its modal, its terminal's shell integration, every step and *Continue* question), the config read and the
entry's PIN door, a custom launcher's trust modal, OpenVPN Connect's import question, the install offer. A client
gone in any of them still got its config written to a private file, its installers run, a launcher typed with no
administrator prompt of its own, a profile imported, or the tunnel started (a WireGuard tunnel service outlives
VS Code; `wg-quick up` stays until stopped). Now the request's signal is the start's gate:

```mermaid
flowchart LR
    A["vpnAction.run(ctx)"] -->|"open(…, ctx.signal)"| O["extension open"]
    O -->|"runVpn(…, startGate)"| V["runVpn → VpnRunContext.startGate"]
    V --> D["runDependenciesFirst<br/>DependencyRunRequest.startGate"]
    V --> L["runWithLauncher → configFor"]
    V --> B["runBuiltIn → sendToVpnTerminal"]
    V --> I["offerToInstall(tool, startGate)"]
    D --> W["writeVpnConfig → storedConfig"]
    L --> W
    B --> W
    A -->|"nothing started + gate fired"| X["throw notStarted() → brokerCall: ABANDONED"]
```

- **The one reading**: `requestLife.requestGone(startGate)` — `false` when there is no gate, which is the person's
  own Start and Stop (`entityCommands.ts`), unchanged.
- **Where it is read**: at `runVpn`'s entry (a request already gone is asked nothing); in the chain before its
  modal, after it, and before each step (`runStep`); in `storedConfig` before the entry's door and again before
  the config is materialised; in the custom launcher's `configFor`, immediately before its line; in
  `sendToVpnTerminal`, immediately before the built-in start/stop line or OpenVPN Connect's import line; in
  `offerToInstall` before the modal and before the recipe is sent. A fired gate answers `false` with no warning.
- **The config is written last**: the built-in start finds its launcher first and writes the config only for a
  line it will send (`startLine`; after *Import profile* for OpenVPN Connect; never for a missing launcher), with no
  await between the write and the send — so neither a gone request nor a declined import leaves it on disk.
- **The agent's opener** is `vpnRun.agentVpnOpener(storage, storageDir, vaultKeys, trust)` — what `extension.ts`
  registers as `open` — so the gate's hand-off to `runVpn` is held by a test, not only by activation code. A chain
  step that finishes after its request has gone ends the chain without a *Continue* question.
- **The exit**: `vpnAction`'s `vpnOutcome` throws `notStarted()` (moved from `sshExecRunner.ts` to
  `requestLife.ts`, shared) when nothing started and the gate fired, so `brokerCall` journals the request's
  `ABANDONED` ("it was not launched") and answers nobody. A line already typed is the shell's: a sent command
  and a tunnel already up are not revoked (plan §5.7, open tail).
- **Tests**: `vpnGoneRequest.test.ts` (each await held open, the gate fired, then released — built-in start,
  chain modal and steps, install offer, custom launcher, OpenVPN Connect, stop, live and ungated starts),
  `toolEnsure.test.ts`, the VPN cases of `agentUseActions.test.ts`, the real-broker case in
  `brokerAbandoned.test.ts`, and the SSH install offer and terminal cases in `sshConnect.test.ts` /
  `sshUseActions.test.ts`. The VPN world is shared with `dependencyChain.test.ts` as `vpnWorld.ts`. Every gate
  check was watched red with its line removed.

**A gone request reaches no SSH prompt (E4.S4 of the same plan, §5.7).** E4.S3's open tail: `connectEntity`
(`sshConnect.ts`) read its `startGate` only after the relay probe, immediately before a terminal opens — so a
terminal never opened for a gone request, but every prompt before it still did. The credential lookup (the entry's
PIN box), the host-key conversation (`connectionOptions` → `settleHostKey` → `confirmHostKey`'s modal, then
`persistPin` onto the entity and `materializeKnownHosts`) and a window's refusal (`refuseAndOfferTheFix`: the modal,
its remedy — relay setup, *Add Key to Agent* — and the retry) all awaited before that check. A client gone during
the PIN box still got the host-key question raised for it, and *Trust and connect* then wrote the pin onto the
entity (synced metadata); a client gone while a refusal's modal was open still got its remedy run and the retry
asked the PIN and the host key again.

```mermaid
flowchart LR
    T["sshTerminalAction.run(ctx)"] -->|"startGate: ctx.signal"| C["connectEntity — gate at the ENTRY"]
    C --> L["resolveSshCredential (PIN box)"] -->|"gate after the await"| R{remoteRoute}
    R -->|refuse| F["refuseAndOfferTheFix<br/>gate before the modal, gate after it → actOnRefusal"]
    R -->|route| O["connectionOptions(…, startGate)<br/>settleHostKey: gate before the scan; trusted(): gate after the question"]
    O --> P["translate / relay probe → the E4.S1 gates → terminal"]
    F -. "a gone request: no remedy, no copy, no retry" .-> X["false, quietly"]
    O -. "a gone request: no persistPin, no known_hosts" .-> X
```

- **Where the gate is read**: `connectEntity`'s entry (a request already gone is asked nothing — not even its PIN;
  this also ends a remedy's retry); after the credential lookup, before the warning, the route and the host key;
  inside `connectionOptions` before the host-key scan (which the same signal cancels), again after the scan and
  before the question (a killed `ssh-keyscan` can still answer a key it had printed, and a first-contact key is
  what raises the modal — the own review), again after the question, before the pin is written — a trust
  answer given to a dialog nobody waits for decides nothing, the next live connect asks again — and once more
  after the awaited pin write, before the known_hosts file (the pin itself, given to a live request, stands: a
  write already started is finished, E4.S1's rule for a consent remembered — code round 3); inside
  `refuseAndOfferTheFix` before its modal and again after it, before the remedy, the clipboard copy and the retry.
  `connectionOptions` and `refuseAndOfferTheFix` take the gate as a REQUIRED `AbortSignal | undefined` (the `runVpn`
  precedent), `undefined` for the person's own Connect, which is unchanged.
- **The journal tells the truth about a typed step**: `brokerCall.failedOrAbandoned` used to write *as the action
  was starting — it was not launched* for every non-rotating action, chosen by `Delivery.mutatesSecrets` — true of a
  VPN whose chain had typed nothing, false once a *run first* step was handed to the shell. `RequestEndedError`
  carries a `stage` (`requestLife.ts`: `notStarted()` keeps `NOT_LAUNCHED`; `endedAfter(what)` names what the shell
  has; `endedStage(error)` reads it through a `Symbol.for` BRAND — never `instanceof`, since the broker and the action
  can come from two module graphs, and never the error's shape, since a foreign `AbortError` with a `stage` of its
  own must not put unmasked words into the journal). The dependency chain throws
  `endedAfter('a dependency step had been typed')` from `settle` (before any *Continue* question) and after each step
  in `runAll` (a *Continue* answered after the client left) and from `stopped` when a chain that had typed a step
  stops for a gone request (a *Stop* answered after the client left — code round 2); a chain that ran to its end
  answers a `ChainEnd` (`ready`, `typed`), and `vpnLauncherRun.afterTheChain` throws the same end when nothing
  started, the chain had typed, and the request has gone since — a client gone during the config read AFTER a
  live step (code round 1).
  `brokerResponse.failed` hands the stage to `Delivery.fail(reason, actionRan, ended?)`, and the journal line reads
  *the client left after a dependency step had been typed — it is the shell's and is not taken back; nothing more was
  started*. Before any step was typed the chain answers `ready: false` as before, the person's own chain (no gate)
  never throws, and `runCommands` reads `.ready`.
- **Tests**: `sshConnect.test.ts` (the entry, the lookup, the gate hand-off to the host-key conversation, a refusal's
  button after the client left, a late refusal shown no modal), `connectionOptions.test.ts` (already gone: no
  question; gone during the question: no pin, no file; gone during the scan: the scan is cancelled, nothing asked or
  written; the person's click unchanged), `brokerAbandoned.test.ts` (the real `sshTerminalAction` behind the real
  broker over real HTTP, the client hung up during the lookup — no host-key question; the real `vpnAction` whose
  chain had typed a step — the journal names it), `vpnGoneRequest.test.ts` (the chain's gone-after-typing cases
  assert the stage; a *Continue* answered after the client left). Every check was watched red with its line removed.
  The `deps()` fixture of `sshUseActions.test.ts` is typed: the real `StorageManager` over memory
  (`pinWorld.memoryStorage`), seeded with the entry — narrowing `SshUseDeps.storage` was refused, because the
  credential, PIN and rotation modules behind it each take the whole manager.

**Whose session registry, and the rule the code round added.** The session NAME comes from
`~/.claude/sessions/<CLAUDE_PID>.json`, which is one product's file — and `CLAUDE_PID` is inherited
by everything Claude Code spawns, a terminal and any other vendor's CLI started inside one included.
Reading it whenever ANY rung of the ladder answered therefore put a Claude Code session's name and
folder onto a Codex or Gemini call, in the label a person reads before allowing a credential; two
reviewers found it independently. `CallerIdentity.SessionSourceFrom` now returns WHICH variable
answered, and the registry is opened only for `CLAUDE_CODE_SESSION_ID` — not even for the generic
`CREDS_CALLER_SESSION` override, which says which id to use and nothing about whose registry to read.
A session with no registry of its own keeps its short id and loses only the name, which is what
§12 of the plan already predicted for Codex and Gemini. Allow covers every later call on that token; Deny is sticky
for its life. A *dismissed* dialog refuses only that call and is deliberately not recorded — a
mis-click must not lock an agent out until the window closes. Every call, allowed or refused, writes
one line to the **CredsForDevs: Agent Access** output channel, with ` by <label>` between the door
and the outcome when a caller was reported (`agentAuditLog.ts`; the group is optional, so every
line written before it existed still parses); an unknown token is answered but never logged, since
the CLI legitimately probes. **The tab title is shown in the modal and never written to that line**
(since 2026-09-24): the modal reads *`Claude Code 2.1.281 · session "creds old issues" (52d1b29a) ·
in CoffeeBar` wants to…* — the quoted title REPLACING the derived registry name, in full up to the
80-character field cap so the tab's own cut is always a prefix of it, with any `"` inside it shown as
`'` and any `·` as `-` so it stays visibly ONE value (an AI title is steerable by text the agent read,
and `prod" (deadbeef) · session "x` would otherwise render as two sessions) — and `callerForAudit`
renders the SAME label for the Agent Access journal, title included. That is the owner's decision of
2026-09-24 (#136, D4), reversing what 1.10.0 shipped as an assumption (the title kept out, because an
AI title summarises a private conversation and the journal is durable): the journal is where "which
session did this" is asked afterwards, and the tab title is the name the person knows it by.

**The dialog's last paragraph is chosen per door, because an Allow does not reach as far on every door.** The
sentence *Allowing covers every later call on this token* was once fixed text, and it is true on the token door
only. `ConsentQuestion` now carries a REQUIRED `coverage` (`token`, `call` or `every12h`), so a door added later does
not compile until it says what its Allow covers, and `brokerConsent.ts` picks the tail from it. `token` is the old
sentence, byte for byte. `call` is *Allowing covers this call only, not any later one.* — the alias route, the MCP
delete, create and folder routes, and an MCP use call under *Ask every time*, where each request is its own `'call'`
grant and nothing is written. It does not promise that the next call asks, because under *Never ask* the next USE call
is quiet by policy and not by this Allow. `every12h` is *Allowing covers this call. For up to 12 hours on this
machine, later MCP calls from any agent to <the entry's verbs> "<entry>" may also skip asking because of this Allow —
only while this entry is set to "Ask once every 12 hours" and its agent switches are as they are now. Deleting still
asks.* The 12 is `ASK_WINDOW_MS / 3_600_000`, never typed, and `consentCoverage.test.ts` case C8 pins it to the switch
label. The choice is `coverageOf(grant.scope, remembers)`: a token grant is always `token`, and a call grant is
`every12h` only when `remembers` is true. `remembers` rides beside `preConsented` from the MCP lookup
(`mcpUseLookup`, from `remembersFor(access)` — the expression `worthRemembering` writes a stamp by — and false when
the lookup has no stamp store), through `readMcpUse` and `BrokerDoor.perform` to `perform`; a lookup that does not say
reads as `call`, the narrower sentence.

Each clause of the window sentence is a fact of the code. A stamp is read by the MCP lookup alone (`preConsentedFor`),
so it quiets *MCP calls*, never an alias or token call. It is per entry and per store, not per caller, so *from any
agent*. It is per ENTRY, not per action — `preConsentedFor` takes no action and `mayBeQuiet` excludes delete alone —
so one Allow on *run a command* also quiets `rotate` and `exportEnv`, and the sentence lists every verb the kind
offers (the same `verbsOf` list the token tail shows, which over-lists in the safe direction when a switch would
refuse one). *May … because of this Allow*: the write can still refuse at the click, and under *Never ask* a call is
quiet by policy and not by this answer. *Only while*: `consentDue` and `covers` read the CURRENT policy and ladder, and
nothing clears a stamp when they change — a policy or switch change suspends the window and changing back resumes it
inside the twelve hours. *Up to*: the window is never longer than `ASK_WINDOW_MS`, and the Forget command or a clock
set back make it shorter; that is the clause's job, not *only while*'s. *On this machine*: the stamp lives in
`globalState`, per profile and per host, so the words over-claim in the safe direction and agree with the setting's
own text.

The stamp write is gated on the sentence that was shown. `opensWindow(question, asked)` is `asked && coverage ===
'every12h'`, and `perform` hands it to `remember`: a dialog that said *this call only* writes nothing whatever the
policy says at the click (the reverse race: the policy turned to `every12h` while the modal was open, and the `ask`
policy is not in the ladder fingerprint, so the rungs check saw no change), and a call that raised no dialog writes
nothing, so a quiet call cannot slide the window. The forward race stays covered by the write's own re-read of the
policy and ladder. This is the one behaviour change of the fix; admission, minting, the stamp's shape and reading,
and the policies are as they were. The tests stand each tail beside the fact it states — whether the next call
asked, whether a stamp was written, in both races, with and without a store, and across two stores.

**The entry's ask policy does not reach this door, and that is a decision** (issue #95, owner
decision D1). The cadence an entry carries — *ask every time*, *ask once every 12 hours*, *never
ask* — governs `/v1/mcp/use/*` and nothing else, because `preConsent` is wired into `mcpDoor` and
into no other route. The two doors it does not reach already answer the question themselves, in
opposite directions, which is why neither needed a cadence. On the **token** door the grant is the
token rather than the call — `grantForToken` finds the same grant for every request carrying that
Authorization header — so one Allow already covers every later call for the token's life, and a
window measured in hours could only make a wider grant look narrower than it is. On the **alias**
route `handleAlias` mints a *fresh* grant per call and hands it to `perform`, so nothing has marked
it allowed and `consent` asks — every time, for every entry, whatever its policy says. A never-ask
entry is therefore still asked on `creds ssh <alias>`, which is exactly what the doors footer's CLI
row now says, sitting as it does under a row telling the same person an agent may use this entry
without being asked. The alias dialog says so
in its own words: *Allowing covers this call only, not any later one.*

**Auto-lock sees the human, not the agent.** Only the Allow click calls `noteUserActivity()`. A long
unattended run of agent calls is exactly what the idle window exists to catch, so agent traffic must
not postpone it — the same reasoning that stopped background sync from counting as presence.

**`BatchMode` is conditional, and the reason is a claim that did not survive checking.** An
unattended exec must not hang, and `BatchMode=yes` is the usual way to say so — but BatchMode has
historically also meant "never ask for a password", by zeroing `NumberOfPasswordPrompts`, which is
precisely the prompt askpass answers. The evidence is ambiguous (`ssh -G -o BatchMode=yes` on
OpenSSH 10.3 still reports `numberofpasswordprompts 3`, and that dump is not the authentication
code), and it cannot be settled without a live SSH server. So the password branch takes the options
the human path already proves in production and adds `NumberOfPasswordPrompts=1` — a wrong stored
password then fails once instead of asking our script for the same wrong password three times. The
key branch keeps `BatchMode=yes`, where nothing supplies a passphrase and failing fast is right.

**Ceilings**, all enforced rather than hoped for: 256 KB per stream, capped while streaming and the
child killed once past it; 30 s default wall-clock, caller-raisable to 120 s, SIGTERM then SIGKILL;
8 concurrent execs, refused with 429 rather than queued. `dispose()` aborts every child, so no `ssh`
outlives the window.

**Growth seam.** `useActions.ts` is a `(kind, action) → {validate, summarize, run}` registry; the
broker resolves the pair from the *grant*, never from the URL. A `db` or `vpn` capability registers
two functions and needs no change to the HTTP layer. Duplicate registration throws at startup — a
shadowed capability is one that quietly stops being the one that was audited.

### Sealed metadata at rest (0.57.0, B8)

`metadataCipher.ts` (pure): AES-256-GCM over the JSON of a node slot, keyed by a per-device
32-byte key in SecretStorage (`credSshManager.metadataKey`), with the slot name
(`credSshManager.nodes.{accountId}`) bound as **AAD** — a blob moved between accounts refuses to
open. `StorageManager.init()` (awaited by `activate` before any tree read) loads or mints the key
and seals legacy plaintext slots in place; `saveNodes` seals every later write; `openNodesSlot`
turns an unopenable slot into an empty tree plus `metadataFault` — one sentence `activate`
surfaces — and migration never writes over a slot it could not read. Deliberately a DEVICE key,
not PIN-derived: the tree stays visible while the OS session is unlocked (the same boundary every
other secret already relies on), and a lost keychain loses only a cache the next sync rebuilds.
Tombstones/horizon stay plaintext — ids and version vectors, no topology.

### Fail closed on an unreadable cache (0.58.1)

`SyncManager.syncProfile` stops before the merge when `storage.metadataFault` is set. The reason is
specific: a sealed slot that will not open yields an EMPTY node list while the tombstone and horizon
slots — unsealed — survive, and `mergeProfiles` then drops every remote node through the
phantom-rollback guard (no local node, no local tombstone, covered by the local horizon). The merge
result is empty, `remoteChanged` is true, and the cycle would push that over the good copy; the
pushed horizon would then empty every other machine. `syncFailClosed.test.ts` pins all three shapes,
including that an honestly-new machine (empty tree, EMPTY horizon) must still adopt the remote —
which is why "the tree is empty" cannot itself be the signal. `StorageManager.init` probes each
sealed slot so the fault is known at activation instead of on first read.

`grantExpiry` checks status before the clock: a denied grant is terminal and never expires. Nothing
uses a refused token, so nothing touches it, and an idle clock measured from minting swept the
refusal about an hour after Deny — after which the broker answered "unknown" and an agent would
reasonably ask for a fresh token, reopening the dialog just refused. An allowed grant still expires;
the precedence lives in the one function every lookup passes through.

### Short-lived entries — the engine (0.58.1)

`entityExpiry.ts` is pure and answer-only: `isExpired`, `burnsOnAgentUse`, `burnsOnClose`,
`expiredNodes`, `describeRemaining`. It deliberately cannot delete anything, because expiry MUST go
through `deleteNodeRecursive` — the only path that writes a causal tombstone and removes all eight
SecretStorage keys including the revision history. A "burned" flag would leave the old password in
history, in the next backup, and — with no tombstone and no version bump — would be restored by the
next machine that synced. `expiresAt`/`burnPolicy` are on `EntityMetadata` and in
`isEntityMetadata`; without the validator line they are stripped on every sync, import and sealed
read. The sweep, the broker burn hook and the form are not built yet (they need `extension.ts`).
### Connection-manager fields, and the end of a silent first contact (audit D7 + B10)

An SSH entity now carries what every dedicated connection manager carries: a **jump host**, **port
forwards**, **agent forwarding**, a **pinned host key**, and **tags**. `sshOptions.ts` is the pure
half — validation and composition — and it is shared by BOTH command builders, `buildSshCommand`
for the human terminal and `buildSshExecArgv` for the agent, for the reason `sshCredential.ts`
exists: two renderings of "which bastion, which key" drift, and the first time they do, one surface
reaches a host the other cannot.

**Every field is untrusted, and each is refused rather than escaped.** Entities arrive by sync and
by Accept Share, so a writer of a shared vault chooses these strings — and each is a fresh path into
ssh's own argv parser, where a leading `-` is a flag and `-oProxyCommand=…` runs a local command
before authenticating anything. A jump host is therefore a **typed reference to another entity**,
never a string anybody typed; a forward's host goes through the same `isSafeSshHost` the destination
does; a tag is letters, digits and `-_. `; and the jump walk is cycle-bounded and depth-capped
because `jumpHostEntityId` is data, exactly as `parentId` is.

**B10 — the host key.** Both paths used to pass `StrictHostKeyChecking=accept-new`, which does what
it says: the first key a host offers is accepted, recorded and never mentioned. That is the one
moment interception is cheap. Now `ssh-keyscan` runs first, the fingerprint is shown as the
`SHA256:…` string the server itself prints, and a person says yes; afterwards the pin is enforced
with `StrictHostKeyChecking=yes` against a known_hosts file built from exactly that key, so a
changed key **fails the connection** instead of printing a warning nobody reads.

The three-way split matters more than it looks. `pinVerdict` answers `first-contact`, `match`,
`mismatch` or `unreachable`, and the last is the interesting one: a host that is down is **not** a
host that changed its key, and reporting one as the other is how people learn to click through the
alarm that matters. `mismatch` refuses by default and offers a *different* button — "I rebuilt it" —
because a changed key is also what a reinstalled server looks like.

And the two paths are deliberately **not** the same, which the first implementation got wrong and a
test caught: a human terminal is left ssh's own default (`ask`, which prompts the person who is
sitting there), while an agent's exec — which has nobody to ask — keeps `accept-new` and never pins.
Forcing `accept-new` on the human path would have removed the very question B10 was about. A pin
that already exists is enforced on both.

**The words of a pinned call (G1, E1.S1).** A call that the extension starts with no terminal says its host-key check with words
from ONE function, `hostKeyWords` in `hostKeyPin.ts`, off a bridge; both argv builders call it (`buildSshExecArgv` for a call that
is not bridged, `buildBridgeArgv`). A bridged exec call (E1.6) is the other design: its argv carries one word of strictness, and its
`-F` file holds the pin and `GlobalKnownHostsFile none` (`bridgedSshConfig.ts`). With no
pin file it answers `-o StrictHostKeyChecking=accept-new`. With a pin file it answers strict checking and that file as
`UserKnownHostsFile` AND as `GlobalKnownHostsFile`, because the first replaces only the person's own files and `ssh` read the
system-wide ones beside the pin. Measured by hand against a real `sshd` (OpenSSH 10.2p1, loopback, 2026-11-17): the conditions and
the results are in the docblock of the function. The line of a Connect terminal (`sshCommand.ts`) is not among them: it names the pin
as the person's file only (candidate C4 of the plan), and keeps asking a `KnownHostsCommand` and a `VerifyHostKeyDNS` of the config.
E2 completes the words, and changes how the path is written: the next paragraph.

**The complete words of a pinned call (G1, E2.S1 and E2.S2).** `hostKeyWords` takes one CHECKED value, `CheckedPin`
(`hostKeyPin.ts`; the brand is not exported, so only `checkedPin(file, client)` makes one, and a raw path, a refused path or an
unread client cannot reach the words). Its words: strict checking and the pin file as `UserKnownHostsFile` and `GlobalKnownHostsFile`
(E1), then `VerifyHostKeyDNS=no`, `KnownHostsCommand=none` and `LogLevel=ERROR`: six pairs, or five for a client below OpenSSH 8.5,
which has no `KnownHostsCommand` and ends at the word. They stand before every word of the entry and of a caller's `extra`, and
`ssh` takes the FIRST value of an option, so a caller cannot turn one back on. Measured 2026-11-18, OpenSSH 10.2p1, `ssh -G`, the client
alone (tests G1 to G3 of `pinWords.test.ts` ask it on every run): under a config with `KnownHostsCommand /bin/echo x`,
`VerifyHostKeyDNS yes` and `LogLevel QUIET` these words resolve to `verifyhostkeydns false`, `loglevel ERROR` and no
`knownhostscommand` line; without the `KnownHostsCommand` word that line stays. Asked, not observed against a server: that a login with
another key is refused under them, that a config's command is not run and that no DNS record is trusted (the plan's E3). The sources of
host keys in the manual (`man ssh_config`, read for E2): `UserKnownHostsFile`, `GlobalKnownHostsFile`, `KnownHostsCommand`,
`VerifyHostKeyDNS`; `UpdateHostKeys`, `CheckHostIP` and `HostKeyAlias` are no source of trust. `LogLevel=ERROR` keeps the refusal
line the roads read and drops what `ssh` prints only at `INFO` (a server's banner before the login: read, not measured).

*The client.* `pinClient.ts` asks the `ssh` program that the call will start for its version (`ssh -V`, exit code 0, the token at the very
start of stderr, read by the bridged road's one parser `versionTokenOf`) and reads one of three answers: `knows` (8.5 or newer),
`older` (below 8.5, a success of its own) and `unreadable` (no version). It is asked of the same program word, folder and `PATH` as the
call: the three roads of the person ask the bare `ssh` with the credential's environment, the agent's exec the program and environment of
its launch, *Run with Secrets* the program and folder of `spawnLaunch` with `process.env`. Only the newer answer is kept (per program
word, folder and `PATH`); an `older` and an `unreadable` answer are asked again by the next call, so a client replaced by a newer one is
read as newer and never left without the word.

*The rule of the path.* The pin file's path is written as it is (byte for byte, as before), or in double quotes when it holds white space, an
apostrophe or an equals sign (OpenSSH 8.4 splits an unquoted known-hosts value at `=`, read in its source; 10.2p1 resolves the bare and the quoted
spelling alike, measured 2026-11-23), or it is REFUSED with its kind, because `ssh` would read another file, two files or none from it (`ssh -G`, both options,
OpenSSH 10.2p1): a control character (a tab splits a bare word; every control character is refused, as the bridged file's rule does),
a double quote (`invalid quotes`), two backslashes in a row (read as one: a network path names another path), a backslash before an
apostrophe (dropped), a backslash at its end (`invalid quotes` in double quotes), a percent sign (`%h` names two files, `%Z` ends the
client), the characters `${` (expanded in the person's list only), a tilde at its start (expanded in the person's list only). The kinds are
asked in this order and the first is the answer. No file stands in for a refused path any more (E1's `/dev/null` and `oneFileWord` are gone).
A client older than 8.7 reads a value with another tokenizer, and Windows' `ssh.exe` was not run: not measured.

*Sentences.* E: `The saved host key of "<name>" cannot be handed to ssh, so nothing was sent to that host. The folder where this editor
keeps the files of CredsForDevs has a path with <kind>, and ssh does not read a file under such a path as the one file it is. This is
about this computer, not about the host or the saved key.` F: `CredsForDevs could not read the version of the ssh program on this computer
(exit code <n>), so it did not start a connection that has to check the saved host key of "<name>". Nothing was sent to that host. The
reason is the ssh program here, not the host.` (with `it did not start, or did not end in time` in the brackets when there is no exit code).
Neither echoes a path or any output of the program but the exit code. On the three roads they stand behind the opening a road already
writes (`Cannot reach "<name>": `, `Cannot bridge to "<name>": `, `socket check did not run: `); the agent's exec answers them as
`409 no_credential`; *Run with Secrets* shows them as its warning.

*The order of one decision* (`decidePinOfCall`, `pinOfCall.ts`): no saved host key, nothing is asked and the call is unpinned (`accept-new`,
today's argv); then the rule of the WHOLE planned path (`knownHostsPath`, exported from `hostKeyTrust.ts`); then the client; and only then the
write by `materializeKnownHosts`, unchanged, with the value made from the path that was written. So an entry whose saved key cannot be
used and whose `ssh` cannot be read gets sentence F first, and sentence A (unusable) when the client can be read: both refuse, nothing is
sent. Where it stands: the three roads (`writePersonPin`, asynchronous, in `writtenKey.ts`'s two guards: ONE `await` each, inside the `try`,
before `run` and `start`; the bridge's handoff from `start` to `handed = true` has no `await`) and the agent's exec (`localPin` in
`sshUseActions.ts`, before the pin file; the optional `SshUseDeps.pinClient`, and deps that name none refuse a pinned call as one whose
client cannot be read) refuse BEFORE a pin file is written. *Run with Secrets* does not: Connect's options write its pin file before
`secretsLaunch`, so there the file exists when the call is refused, no connection starts (at most the local `ssh -V`), and the owner's cleanup deletes the file
(`checkExistingPin`; a pinned session whose client was not asked is refused as unreadable). The agent's exec still reads an unusable saved
key as no pin and runs with `accept-new` (candidate C3), with one corner: such an entry in a storage folder that the rule refuses, or with
an `ssh` that cannot be read, is now refused where it ran unchecked. Connect's terminal line has none of this (C4).

**The three roads of the person (G1, E1.S3).** The bridge socket check, *Install creds on host* and *Open Remote Bridge…*
(`commands/agentCommands.ts`) hand `ssh` the pin file of their call: each of their four argv calls names `knownHostsFile`,
read from the ONE value that the guard hands the road (`CallAuth`, `writtenKey.ts`). An entry with no saved host key runs as
on the agent's exec: `accept-new`, no file. An entry with one gets strict checking against a file of this call alone,
`known_hosts-<entry id>-<uuid>`: both runs of the socket check read one file, the probe and the install run read one file,
the tunnel reads its own until its `ssh` has ended. What a person is told when a pinned call ended with `ssh`'s line `Host key verification failed.` is decided by one function,
`hostKeyTold` in `hostKeyPin.ts` (G1, E2.S3).
**The exit code of the run is its first question (G1, E3.S1; C19).** Each of its two callers hands it the exit code of the SAME
run whose stderr it hands, as a required parameter: the socket check the runner's own (`number | null`), the install the one of
`runRemote`, which is -1 for a run with no code. A missing code is never 0. A run that ended with 0 is told nothing, whatever
its text holds, sentence C included: `ssh` ends with 255 when it refuses a host's key (measured), and with the exit code of the
remote command when that command ran (read in `ssh(1)`), so a run that ended with 0 was not refused, and a verification line in
its text is the remote side's (a profile of the login, or the command). The install then goes on to its question, and the socket
check goes on and reads the socket's mode. A run that ended with another code, or that has none, is asked as follows.
**Sentence C** (`refusedHostKeySentence`: the entry's host did not present its
saved key) is shown only on evidence: `ssh`'s own line `Offending <type> key in <file>:<n>`, with the pin file of THIS call as
the whole name. Only the `ssh` that was handed that file reads it, and its name ends with a uuid of this call alone; the nested
`ssh` of a jump host names the files of the person's own config, and a remote command never learns the name. `ssh` prints a
name otherwise than it is (a path in double quotes with none, a backslash as two, a byte outside printable ASCII as a backslash
and three octal digits), so the function is handed the path, not the word, and reads the printed name back. **Sentence D**
(`unnamedHostKeySentence`) is shown for the verification line without that evidence: a jump host's refused key, an `ssh` config
that gives the host another name or port, a remote text in a run that did not end with 0. It names no host as the cause and tells the person not to replace a
saved key. It does not send the person to *Connect SSH* (the code gate of G1 E2, 2026-11-19; sentence C lost the same advice in the gate's second change, below): Connect's own line still accepts the
person's other trust sources (C4: the system-wide known_hosts, `VerifyHostKeyDNS`, `KnownHostsCommand`), and sentence D is shown exactly
when the call's `ssh` did not judge the saved key, so Connect could reach another host and send a password with the saved key never
checked. It says what the person does outside the extension: check the host's key fingerprint with the server's owner, and check the
own ssh config for a `HostName` or `Port` that renames the host and for a jump host. **Sentence C does not name *Connect SSH* either**
(the code gate of G1 E2, second change, 2026-11-19, SECURITY). Connect's scan (`ssh-keyscan` of the entry's own host and port) can
answer nothing, and then, for an entry that signs in with a password, Connect goes on without showing any fingerprint; and its own
line still accepts the person's other trust sources (C4). Following the advice could send a password to another host. Sentence C says
that the host did not present its saved key and that CredsForDevs did not connect, that nothing was sent to that host, that the saved
key is not to be replaced because of this message, and, for a rebuilt server, to get its key fingerprint from the server's owner; it
names no way in the product that could connect unchecked (the tests assert that it holds no *Connect*). The install shows either sentence for its probe, as an error in place of "the host did not answer the probe". The
socket check shows it for the bridge, as an error message, and writes it to the log, because the tunnel's `ssh` has no stdio:
`The bridge to "<name>" is not open: ` with sentence C, `The bridge to "<name>" could not be checked: ` with sentence D (the
tunnel can be up). A host that is down, a host that does not answer, a refused login, a run with no text and every run of an
entry with no saved host key keep the sentences of before. What was measured, and what the function cannot tell, is in its
docblock. The text of `ssh.exe` was measured for the client alone; no login was made on Windows.

Full record, deviations included: [PLAN_connection_manager.md](PLAN_connection_manager.md).

### Agent forwarding was a flag with nothing behind it (0.65.0)

`-A` had been composed into both builders since D7, with a per-entity checkbox and a line in the
viewer. On Windows it forwarded **nothing**, and could not have. Two independent reasons, neither
of which produces an error:

- **The wrong client.** The extension spawned a bare `ssh`, resolved from `PATH`. Wherever Git for
  Windows is installed — which is everywhere this extension is useful — that is an MSYS build, and
  an MSYS binary cannot open a named pipe: it answers `Bad file descriptor`. The agent
  (`sshAgentServer.ts`) listens on a named pipe on Windows. Only
  `C:/Windows/System32/OpenSSH/ssh.exe` reaches it.
- **The variable never arrived.** `SSH_AUTH_SOCK` is published through VS Code's
  `EnvironmentVariableCollection`, which by contract reaches **terminals**. A child spawned by the
  extension host inherits `process.env`, where it was never set.

An `ssh` that cannot find an agent does not fail — it authenticates some other way and forwards
nothing. That is how this survived: there was no error to notice, and the unit test asserting `-A`
is in the argv was green throughout. It proved the flag was **sent**; whether anything received it
is a fact about a different process.

`sshProgram.ts` now owns both halves, and **applies both only when the entity asks for
forwarding** — that is the only case where either is load-bearing, and both cost something
elsewhere: the built-in client is not the one a person's own `~/.ssh/config` was written against,
and exporting `SSH_AUTH_SOCK` makes this agent the **authentication** agent for that connection,
which means a consent dialog for a key nobody chose. A Windows install without the built-in falls
back to `PATH` rather than failing to spawn: forwarding nothing is bad, not connecting at all is
worse. Asked for with no key loaded, the audit channel says so instead of going quiet.

**Two answers, because the string that is SHOWN and the string that is SPAWNED are not the same
question.** `openSshProgram` gives the viewer the bare word whenever the PATH already resolves `ssh`
to the built-in (T20), so the command on screen is one a person could have typed. `openSshBinary`
gives `sshUseActions.ts` the file's full path whenever the built-in is the one that must run,
because that string goes to `spawn(…, { shell: false })` — and on Windows a relative name is
resolved the way `CreateProcess` resolves one, with the **current directory searched before
`PATH`**. An `ssh.exe` left in the extension host's working directory would otherwise be the client
launched with `-A` and `SSH_AUTH_SOCK`, which is the one connection where the client is handed keys
(CWE-426, raised on the pull request). It also removes a smaller gap needing no attacker: the PATH
is read when the probe runs and again when the process starts.

The decision lives inside `buildSshCommand` rather than at its five call sites, so the command
**shown** in the viewer is the command that runs — three of those callers only display it, and a
displayed line that differs from the executed one is the same class of defect one layer up.

The check that has teeth is in `scripts/ssh-agent-itest.cjs`: it drives the production resolver and
the production environment builder against the real agent and asks whether the key comes back, and
it asserts the negative half — that the MSYS client `PATH` would have given **cannot**. Reverting
either half turns it red with the real symptom (`Could not open a connection to your authentication
agent`). Shared rule: *A measure you have not OBSERVED working is a comment*.

**The checkbox's hint tells what forwarding gives the remote host** (#259). It lives in `entityFormPage.ts`, under
*Forward the SSH agent (-A)*: anyone with root on that host can ask the agent to sign while the person is connected;
each request asks, except inside an allow window, where it signs without asking. The window lengths in the sentence
are read from `ALLOW_WINDOW_MS` and `MAX_WINDOW_MS.login`, so the text follows the agent. Since #271 the agent reads
the mark OpenSSH sends for agent forwarding, and the hint says what follows: a 10-minute window covers a forwarded
request, a longer window does not cover one that OpenSSH 8.9 or newer on this computer marked as forwarded
(`SESSION_BIND_SINCE`, read from the code). **The hint promises no more than the mark gives:** it names what sends no
mark — an older `ssh` or another client, an agent socket passed on with `ssh -R`, a container mount or `socat` — and
says a longer window still covers it. Three tests in `entityFormPage.test.ts` pin the sentences. The mark itself is
the row *A long login window never covers a request marked as forwarded* in the SSH agent's table below.


### The git transport (0.58.0)

`gitRemote.ts` is the pure half — argv builders, remote recognition, and the classification of
git's stderr into `rejected` / `empty` / `auth` / `unreachable` / `other`, which is what decides
whether the caller retries or tells the person their network is down. `gitTransport.ts` is the
`VaultTransport` over it: a clone under `<globalStorage>/git/<remote-hash>/` treated strictly as
a cache (fetch + `reset --hard FETCH_HEAD` on every read), `vault_*.enc` files exactly as the
folder transport lays them out, and `embedsShares = true` so shares ride inside the envelope with
no inbox to keep.

Recognition is deliberately narrow and comes FIRST in `TransportFactory.build`: only `ssh://`,
`git@host:path`, a `git+` prefix or a `.git` suffix. `https://host/path` stays a server URL,
because guessing wrong would point an account at the wrong backend and sync it nowhere quietly.

`GIT_BASE_ARGS` forces `core.autocrlf=false` and `core.eol=lf` on every invocation, and
`initLocally` commits a `.gitattributes` marking `*.enc` binary. Both exist because of a real
failure the integration test caught on the first run against a real repository: git rewrote line
endings on checkout, so a vault written on one machine read back as different bytes on another.
Our own `-c` options bind only us; the attributes file binds every other client.

Two kinds of collision, and only one of them was covered. A **rejected push** is this
transport’s `412` — someone else’s clone wrote in between; it is reported, never forced, and
the next cycle re-reads and lets `syncMerge.ts` reconcile. That contract sees collisions
*between* clones and is blind to collisions *inside* one: `TransportFactory` caches ONE
`GitTransport` per location, a dozen call sites use it independently (the sync cycle, *Share
with team*, accepting a share, *Add/Remove Security Key*, the backup scheduler), and only the
sync cycle guarded against itself. Since every read hard-resets the shared working directory, a
read that began while a write sat between its `writeFileSync` and its `commit` **discarded that
write** — and the write then saw a clean `git status`, concluded there was nothing to commit,
and reported success. Silent data loss, found by review in 0.58.3. Every operation that touches
the clone now runs through one `SerialQueue` (`serialQueue.ts`): public methods queue, and the
private `*Inner` forms they share do not, because a queued operation awaiting a queued
operation is a deadlock. This serializes within one instance only — other windows and other
people remain the rejected-push contract’s job.

`scripts/git-transport-itest.cjs` drives all of it against `git init --bare` in a temp directory
— no network, no account, genuinely git — and runs in CI. The rejected-push path is covered by
unit tests instead: forcing a non-fast-forward through the public API would mean racing two
pushes inside a millisecond, which is a flaky test for a path already pinned exactly.

### Short-lived entries (0.59.0)

Design record: [PLAN_ephemeral_secrets.md](PLAN_ephemeral_secrets.md) — including why the
close-handler was rejected for a lease. The unbuilt tail (the `Burn Now…` command, the lifetime in
the viewer, and the cross-machine burn test) is [../todo/PLAN_ephemeral_secrets_tail.md](PLAN_ephemeral_secrets_tail.md).

`entityExpiry.ts` is the pure rule — `isExpired`, `burnsOnClose`, `burnsOnAgentUse`,
`describeRemaining`, and the preset table the form renders. It answers *whether*, never *does*:
the deleting goes through `StorageManager.deleteNodeRecursive`, the one path that writes a causal
tombstone and removes all eight SecretStorage keys **including the revision history**. A "burned"
marker that left the node in place was considered and rejected — it leaves the old password
retrievable from history, present in the next backup, and with no tombstone and no version bump it
is silently resurrected by the next machine to sync.

Two mechanisms, deliberately unalike. A `ttl` entry carries `expiresAt` in its own metadata,
written once and never touched, so it syncs like any other field and expires identically
everywhere. An `onClose` entry carries no clock at all: its life is a **lease** in machine-local
`globalState` (`ephemeralLease.ts`), renewed by `EphemeralSweeper` once a minute.

The lease is the design decision worth recording. A close handler cannot deliver the promise — a
window that crashes, is killed, or loses power never runs one, and the entry it was to destroy
then lives forever holding a working secret, which is the single direction this feature must not
fail in. It would also need to know WHICH window owns an entry, and no window identity exists
here; inventing one would put a machine-local concept into a record that syncs. With a lease,
nobody has to run any code for the entry to die. Two consequences are stated rather than hidden:
every window on the machine renews, so the honest label is "until VS Code closes" rather than
"this window"; and the lease never rides on the entity, because `stampVector` bumps a node’s
causal version on every write and a lease in the record would republish it to the sync location
every minute forever. An entry with no local lease is **adopted**, never swept — that is what an
entry synced from another machine looks like, and sweeping it would destroy the other laptop’s
live entry on arrival.

**One call at a time, for a one-use entry** (`oneUseLane.ts`, `brokerCall.ts`). The burn below runs
AFTER the answer is on the wire, deliberately — a storage failure while burning must not cost an
agent a result it already earned — and the consequence was that two concurrent calls both ran before
either burned (audit finding #3). "Until an agent uses it once" is an option in the entry form, so
that is a promise the interface makes to everyone. `OneUseLane` gives such an entry a queue (the per-key chain is `keyedQueue.ts`, shared with the SSH agent's consent turns) and
refuses the second caller **before** `run`: letting it through and relying on the action's own "no
longer exists" lookup is still an invocation, and a handler that does anything ahead of that lookup
would do it twice. The queue is keyed by the **entity**, not by the token — the MCP door mints a
grant per call, so "one token, one use" would be no guarantee at all — and the chain advances on a
rejection as well as a success (`.then(next, next)`), or one call's failure would fail everything
behind it with somebody else's error. Nothing else queues: two parallel queries against an ordinary
`prod-db` still run at once, which `oneUseAndCap.test.ts` asserts by measuring OVERLAP rather than
call count, since a queue that ran both in turn leaves the identical record.

**The call cap is the other half of the same finding.** `agentGrantMaxCalls` was checked by `lookup`
before the request body was read and before anybody was asked, and counted by `touch` after both —
and the broker SHARES one consent dialog between concurrent first calls on purpose, so under
`maxCalls: 1` two requests both passed at `uses: 0`, both waited for the same Allow, and both ran
(reproduced as `configuredMaxCalls=1; executed=2; dialogs=1`). `GrantRegistry.reserve` is now one
synchronous read-compare-write, which Node cannot interleave; `touch` is gone. Record:
[PLAN_one_use_serialized.md](PLAN_one_use_serialized.md).

`burnOnUse.ts` is the one-use half, called by `CredsAgentServer` after a successful call and only
a successful one: an agent mistyping a command must not destroy a working credential. The broker
takes it as an injected callback rather than reading `burnPolicy` itself — it holds a grant, not a
stored record, and should no more read that field than it reads a password. `oneUse` is refused
for `sshkey` at three layers (hidden in the form, dropped by `stampKind` on write, re-checked in
`burnIfOneUse`) because the broker never serves a key pair: nothing could ever fire the burn, so
the entry would sit in the vault forever while the UI promised it would vanish — and a temporary
key for a customer’s box is exactly what people reach for first.

The sweep stops entirely on a metadata fault, mirroring `SyncManager`’s fail-closed guard: when
the node list cannot be trusted, "this expired" and "this is unreadable" are indistinguishable,
and one of those two answers deletes data.

### A session terminal for an agent's call (plan [PLAN_open_terminal_attaches_a_session.md](../todo/PLAN_open_terminal_attaches_a_session.md), S1 to S6)

`creds_open_terminal` takes two optional arguments, `session` (a tmux session name) and `sessionMode` (`create-or-attach`, the
default, or `attach-only`). **With `session`, ssh is the terminal's own process**: `createTerminal({ name, shellPath, shellArgs,
env? })` and nothing typed, so the tab closes when ssh ends and `exitStatus.code` is the ssh code (measured, M2 to M4 of the plan: a
local Windows window and a Remote-WSL window). **Without it, the call is what it always was**: the pinned shell, the ssh line sent as
text, the answer `{ "opened": true }`, byte for byte (a test per road holds this).

```mermaid
flowchart LR
    call["creds_open_terminal<br/>entry · session · sessionMode"] --> action["sshUseActions<br/>validate → consent text → run"]
    action --> connect["connectEntity<br/>runOnePerIdentity(account, entry, session)"]
    connect --> ready["prepareSshSession<br/>key file · relaySocket · askpass env"]
    ready --> open["openSshSessionTerminal<br/>find a live terminal, else<br/>createTerminal(shellPath, shellArgs, env)"]
    open --> held["holdKeyUntilSshEnds<br/>forget the key file when THAT terminal closes"]
    action --> answer["{ opened, session, sessionMode,<br/>reused, terminal, window }"]
```

- **The name (and, since the change of 2026-12-06, each field of `start`) is the only text of the caller's that reaches the remote command**
  `sshSessionCommand.ts` (`parseSessionRequest`: 1 to 64 of ASCII letters (`\w`: A-Z, a-z), digits, `_` and `-`, no leading `-`; three fixed sentences) and
  `sessionRemoteCommand` (`tmux new-session -A -s <name>`, or `tmux attach-session -t '=<name>'`, where `=` makes the match exact and the single quotes keep zsh from expanding a word that starts with `=`; it checks the name and the mode again and throws, so no hand-built request reaches the remote shell). The
  argv is `buildSshArgv` (`sshCommand.ts`) with `remote = { command, tty: true }` and no quote added, and its program comes from
  `spawnableSshProgram` (`sshProgram.ts`), so a program is absolute or refused: a spawn on Windows never searches the current folder.
  `creds-mcp` writes the same rule a second time (`SessionRule.cs`), because the two binaries ship on their own clocks; the window
  checks it again before any dialog.
- **`start` says what a NEW session runs** (owner-confirmed change of 2026-12-06, plan §16; `sshSessionStart.ts`). Optional, an object, accepted only
  with `session` and only with `create-or-attach`. `program` is the one word `claude`; `resume` is an id of 8-4-4-4-12 hexadecimal digits (upper case
  becomes lower case); `folder` is an absolute path of ASCII letters, digits, spaces and `/ . _ - + @`, 1 to 1024 characters. Nothing of it is escaped: the
  alphabet leaves out every character a shell, tmux or an option reads (`#` is a tmux format in `-c`; `'`, `"`, `$`, a backtick and a backslash are shell
  syntax), so a login shell of any kind reads the words the same way. Since 2026-12-28 (plan [PLAN_session_start_login_shell.md](PLAN_session_start_login_shell.md))
  `claude` runs **through the account's login shell**, because an ssh remote command and a tmux pane are not login shells and read no `~/.profile`,
  where the default install of Claude Code puts itself on `PATH`: the command is
  `tmux new-session -A -s <name> [-c '<folder>'] -- /bin/sh -c 's=${SHELL:-sh}; case $s in *csh) s=sh;; esac; exec $s -l -c '\''exec claude …'\'''`
  (`loginShellUnderSh` of `remoteLaunch.ts`, the one quoting road; `/bin/sh` so that the words do not depend on the account's own shell; a csh
  or tcsh account logs in through `sh`, because those shells take `-l` only as their sole flag). `start` also takes `name`
  (`--name`, the alphabet of a session name, with or without `resume`), `sessionId` (`--session-id`, never with `resume`) and `resumeIfSaved: true`
  (only with `sessionId`: `claude --resume <id> || exec claude --session-id <id>`; `--resume` fails for an id never saved and `--session-id` refuses a
  saved one, so only a conversation that does not exist is ever created). ssh sends the command as one argument and the host's sshd gives that text to
  the account's shell (`$SHELL -c`), which splits it; the text has no `"`, so the Windows command-line refusal never meets it. With `-A` on a session
  that exists tmux attaches and runs nothing (the fake `claude` of `itest:session-terminal` starts once for two opens). `sessionRemoteCommand` checks
  `start` again and throws for a hand-built one. The consent text says that a new session starts Claude Code (with the ids, the name and the folder);
  the answer echoes `start`, which is how
  `creds-mcp` knows the window is new enough. A tab that is already open is shown and nothing is started. The person's consent setting for the entry covers a
  start as it covers a session name: `start` adds no gate.
- **A terminal's identity is (account, entry, session)** (`sshTerminalOwners.ts`). A plain Connect never finds a session terminal and a
  session call never finds a Connect terminal; the password road never closes one. A terminal with an exit status is never reused. The
  lookup and the creation of one identity are one turn (`runOnePerIdentity`), so two overlapping calls make one terminal. The title is
  `Creds SSH: <entry> [<session>]`, without the folder since 2026-12-28 (`terminalTitles.ts`, `sshTerminalTitle(key, session)`); a plain Connect
  tab keeps `Creds SSH: [<folder> / ]<entry>`. The answer carries the last part.
- **The key file is written before the terminal and is forgotten at once in three cases**: when a live terminal was reused, when none was
  made, and when the open throws. Otherwise it is forgotten when THAT terminal closes (`holdKeyUntilSshEnds`, `whenSshEnds`); a close with
  an exit code that is not 0 says so in one notice (a tab the person closed has no code and says nothing) (`sessionEndedSentence`). Every road of the call keeps what it had: the WSL relay route
  passes `SSH_AUTH_SOCK` as the terminal's `env` (`ReadySsh.relaySocket`), the password route passes the askpass environment and
  `StrictHostKeyChecking=accept-new`.
- **The action** (`sshUseActions.ts`, `sshTerminalAction`): `validate` refuses a bad name or mode before any dialog and before any key file;
  `summarize` is the consent text, `open an interactive SSH terminal in VS Code and attach the tmux session "<s>" (created if it is not
  there)` or `(only if it exists)`; `run` answers `{ opened, session, sessionMode, start?, reused, terminal: "<entry> [<session>]", window: { pid,
  remote } }`. It names no workspace, no path of the extension and no secret; the only path in it is the `start.folder` the caller sent, which `start` repeats as it was checked. A session call whose terminal could not be named is an `internal` failure, not
  `opened`. `opened: true` means the editor created the terminal; it does not say that ssh started or connected or that tmux attached, and a launch failure shows in that terminal (owner, 2026-12-10). No gate changed: the entry's switches, the consent memory (keyed by account, entry and rungs, **not by session**, so inside a
  "once every 12 hours" window a second session name on the same entry is not asked again) and the refusal of `terminal` on a Remote Bridge by
  route path (`bridgeAllowList.ts`) stand.
- **Ending a session** (`creds_end_session`, action `endSession`; `sshEndSession.ts`, `sshEndSessionAction` in `sshUseActions.ts`; plan
  [PLAN_session_start_login_shell.md](PLAN_session_start_login_shell.md)). It runs `tmux kill-session -t '=<name>'` over the same road and slot as
  `creds_exec` (no terminal, 30 s), with the same switch, consent memory and Remote Bridge refusal as the rest of the entry's use; the dialog says that
  every program of the session stops. The answer is `{ session, outcome, exitCode, reason? }`: `ended`; `not_there` only on tmux's own line for a
  missing session or server, the last of the error output; `unreachable` for ssh's own failure (`exitCode` 255) and for no answer in time (`exitCode`
  null, and the session may or may not have ended);
  `failed` otherwise (tmux not on the host: 127). It is a tool and an action of its own, not a `sessionMode`, so that a window older than it cannot
  read the call as an open. `creds-mcp` adds `declined` for a consent that was not given. A call that also carries `start` or `sessionMode` is
  refused on both sides, and nothing is ended. The call forwards nothing of the person's (`noForwarding`: no `-A`, `-o ForwardAgent=no` over a
  config's yes, no port forward of the entry).
- **What VS Code may do with the terminal, and where it starts** (security review of 2026-12-06, F2, F4, F5). The terminal is created with
  `isTransient: true`: without it VS Code saves the launch config and the environment in the workspace storage when it closes (the askpass
  password of a password entry in plain text) and runs ssh again at the next start, without a dialog. The same flag is on every other
  `createTerminal` that carries an `env` (`openPasswordTerminal`, `openSshEntryTerminal`, `pinnedTerminal`); `terminalSecretEnvScan.test.ts`
  reads every source file as a syntax tree and fails on a new one without it. The terminal starts in a folder the workspace does not control
  (`sessionTerminalCwd`: home, and `/` for a WSL terminal of a Windows host), because a bare `ssh` with no folder is looked up in the workspace folder first.
  A live tab is reused only for the target it was opened with (`openedForTarget`: login, host and port, compared as `sshTargetKey`, a JSON array of the three, and not as `describeSshTarget`, the text people read, in which `host 2001:db8::1` with port 2222 and `host 2001:db8::1:2222` look the same), so an edited entry gets a new tab.
- **A double quote and a Windows ssh client** (F1). A terminal whose own process is a Windows ssh client gets one command-line text that the platform builds
  from the words (node-pty's `argsToCommandLine`, or WSL interop), and the client splits it again at its quotes: a key path of `"a" -oProxyCommand=x -i "`
  would become options, and ProxyCommand runs a local file. `buildSshArgv` refuses a double quote in any word on win32, for an `.exe` and for a program under
  `/mnt/`; `buildSshCommand` refuses it in the key path, the jump, the pin file and the destination for the same clients (the remote command of a typed
  line has its own PowerShell 5.1 check in `remoteLaunch.typedLine`). `whyNoLine` gives the person the true sentence. The roads that were read for it:
  every `createTerminal` (the argv road and the typed-line roads), every `sendText` of a composed line, every `spawn` or `execFile` of ssh and of a helper
  (`sshExecRunner` and `bridgeSpawner` hand an argv to node, whose Windows quoting escapes inner quotes; `wslProcess` and `wslRelayManager` pass no entry field),
  and every use of `sshKeyPath` (the form, the import, the agent's create, the sync). The method was a grep of the call sites and of the field, then a read of each.
- **The window that asked** (S6, `windowVariable.ts`, called from `wireSshAgent`): the extension puts `CREDS_WINDOW=<its pid>` into the
  environment collection it already holds, so its window's terminals, and an agent started in one, carry the number of the window's
  announcement (measured in a local and in a Remote-WSL window, M5). `creds-mcp` asks that window first for a session call only. The value
  is a hint and no permission; a window that does not hold the entry answers `not_found` and the walk goes on. `remoteConnectHost.ts` is
  where `windowInfoOf` reads `vscode.env.remoteName` (a parity test allows no other file to).
- **Old windows** (D5): a window older than this feature ignores `session`, opens a plain shell and answers 200 with no `session` in the
  answer. A new `creds-mcp` turns that into a failure sentence instead of telling the agent that a tmux session is open.

Pinned by `sshSessionCommand.test.ts`, `terminalManagerSession.test.ts`, `sshConnectSession.test.ts`, `sshTerminalOwners.test.ts`,
`sshUseActions.test.ts`, `bridgeAllowList.test.ts`, `brokerConsentMemory.test.ts`, `windowVariable.test.ts`, `sessionTerminalHelp.test.ts`
and the road scans (`terminalTitleScan.test.ts`, `shellQuotingRoadScan.test.ts`); see `module_tests.md`.

### Reaching the broker from a terminal (0.60.0–0.61.0)

Three pieces, each with a boundary worth stating exactly.

**A second listener** (`brokerListeners.ts`) sits beside the loopback port: a unix socket on
POSIX, a named pipe on Windows, the same request handler. `loopbackServer.ts` is deliberately
untouched — it is shared with the OAuth redirect catcher, which a browser must reach and which
therefore genuinely needs TCP. On POSIX the socket is `0600`, so the OS refuses another user
before a byte of ours runs; the port never had that. On Windows the pipe carries the default
DACL, which we neither set nor can set through Node (`icacls` in `fileAcl.ts` takes a file path,
and a pipe is not one) — so there it is a convenience, not a boundary. **The grant token is
still required on both.**

**An announcement per window** (`cliEndpoint.ts`) in `<globalStorage>/endpoints/window-<pid>.json`,
holding a port, a pipe and a pid. Nothing secret, and nothing a local process could not
enumerate anyway — which is what makes it safe to write. A crashed window cannot delete its own
note, so staleness is normal and nothing trusts the file: the unauthenticated health probe
decides, because the OS reissues freed port numbers.

**Stale announcements cost nothing any more** (2026-10-11,
[PLAN_stale_endpoint_files_slow_every_refusal.md](PLAN_stale_endpoint_files_slow_every_refusal.md)). Measured on
the machine that reported it: 35 files, 34 of closed windows, and `creds config -` with an unknown key took 68 s to
refuse — on Windows and through WSL alike — because a .NET connect to a closed loopback port on Windows waits out the
SYN retransmissions, about 2 s per file (Node's libuv opts out and is refused in a millisecond). Three changes, each
leaving the probe as the deciding check:

- **The extension sweeps at activation** — `sweepStaleEndpoints(storageDir, process.pid)`, called from the
  `CredsAgentServer` constructor, which `activate` runs once (the class that writes and removes the window's own
  announcement; `extension.ts` itself is held by a size ratchet). It removes only files whose pid is provably gone:
  `pidIsAlive` reads `process.kill(pid, 0)`, and only `ESRCH` is death — `EPERM` (a live process of another session, or
  a reused pid held by a protected one, which the measurement found) and every other error keep the file. A file is
  removed only while it still holds the announcement judged stale, so a new window that took the dead pid and announced
  in between keeps its file. Never its own file; never throws. Until the next activation of any window, a file per
  crash still accumulates — harmless, because of the next two.
- **The clients skip a provably-dead pid** — `Endpoints.Live` / `Endpoints.ReadLive` in `src_broker_client`: the
  CLI's three walks and the MCP server's two dial nothing whose pid is gone (`Process.GetProcessById` throws). A client
  never deletes a file: the folder is the extension's.
- **A refused loopback connect is refused at once** — `LoopbackConnect.ConnectAsync`, the `ConnectCallback` every
  port-transport `BrokerClient` uses (its constructor is private, so `BrokerClient.Create` is the only way to build one),
  sets `SIO_TCP_INITIAL_RTO` with no SYN retransmissions on a Windows loopback
  connect, as libuv does. A reused pid whose port is closed now costs milliseconds too.

When `credSshManager.wslAgentRelay` is on, the same callback also raises **`WslRelayManager`**
(`wslRelayManager.ts`) — `creds relay` inside the distribution, started with the agent and killed
with it. The socket path is read from the relay's own first line rather than re-derived here, and
both settings that reach the login shell are refused rather than escaped (`isSafeShellWord` — a syntax guard that
accepts a path, so it is not what keeps a repository out). **What does is the manifest:** `wslAgentRelay`,
`wslRelayCommand` and `wslRelayDistros`, and the grant bounds `agentGrantIdleMinutes` / `agentGrantMaxCalls`, are
declared `"scope": "machine"` + `"restricted": true`, so VS Code reads them from User settings only and a repository's
`.vscode/settings.json` or folder settings are ignored (before 2026-10-22 a trusted repository could switch the relay on and
name `/mnt/d/<repo>/tool` as the command, or loosen a grant; `manifest.test.ts` pins the list). The export a WSL shell
needs stays in that shell's rc, written once by `CredsForDevs: Set Up the WSL Agent Relay`: VS
Code has one environment namespace per window, and a Windows terminal needs the pipe where a WSL
one needs the socket.

The announcement also carries **`agentSocket`** (0.65.0) — where the SSH agent listens, when one
is running. Written by `CredsAgentServer.setAgentAddress`, which `SshAgentManager` calls on both
edges of the agent's life: it starts on the first key loaded and stops on the last, so an address
published once at activation would be a lie for most of a session. It is what lets `creds relay`
inside WSL find the agent without being told a pid — see
[PLAN_wsl_agent_relay.md](PLAN_wsl_agent_relay.md). Like everything else in the file it is not a
secret: the address is derived from the pid.

**Aliases** (`cliAliases.ts`, route `POST /v1/alias/<action>`) let `creds ssh prod-db` name an
entry. The registry holds `name → (accountId, entityId, kind)` and nothing else: no token, no
secret, nothing replayable. The trade is real and is written down rather than glossed — before
aliases, using a credential required a secret the human had copied; now it requires knowing a
name, and names are not secret. The consent modal becomes load-bearing, which is why an alias is
opt-in per entry, why the modal names the entry and the action, and why the route **returns no
token**: the caller gets the action, never a capability it could pass on. An unknown name and a
name that exists but is not enabled get the same 404, so the route cannot be used to enumerate
what a vault holds. The modal's RATE is load-bearing for the same reason — `aliasThrottle.ts`: five
dialogs a minute, one in flight — and where the MCP door lets a consent policy answer for the modal
(#95), the same file's second window, a ceiling of sixty silent calls a minute with no
in-flight rule, is what bounds the path in the modal's absence.

Alias calls join the token path at `perform()` — capability check, validation, consent, masking,
audit, one-use burn. That extraction is the point: a second copy of that tail is how consent or
masking ends up applying to one caller and not the other, and it is always the newer path that
loses a step.

### Masking the broker's output (0.57.3)

Design record: [PLAN_ai_context_masking.md](PLAN_ai_context_masking.md) — including the clipboard
watcher recorded as refuted rather than deferred, so the proposal does not return unexamined.

`secretMasker.ts` (pure) prepares a table of exact needles — the value, its percent-encoded and
base64 forms, and a PEM key's body lines — longest first, so a short secret cannot cut a longer
one in half. `maskEntries.ts` builds that table from ONE entity: the one the grant points at,
five keychain reads at most, only when a grant is used. `CredsAgentServer.masked()` applies it
in `handle()` immediately before `respond()` — the single action-agnostic choke point, so
`ssh:exec`, `db:query`, `script:run` and anything added later are covered without touching an
action. It fails OPEN: an unbuildable table means the call still answers, because masking is a
second line behind the structural guarantee, and trading a possible leak for a certain outage is
the wrong way round. The audit line carries a count, never a value.

A connection string is also mined for the password *inside* it, because the bare value is what a
client actually prints. Both dialects, since 0.58.3: URL form and MSSQL’s
`Server=…;Password=…` key-value form, which is what the entity form builds and what people paste
out of Azure and SSMS. Parsing only URLs meant the MSSQL password never entered the table at all
— masked as part of the whole string, never on its own, which is the form `SQLCMDPASSWORD` puts
in the environment of the very process being masked. Both now go through the one
`parseDbConnectionString` the launcher uses, so the two cannot disagree about what the
credential is.

`secretScan.ts` is the same matching used the other way: which vault secrets appear in a text,
by label and line, never printing the value. It exists because the clipboard *watcher* that was
originally asked for cannot be built — VS Code exposes no clipboard-change event, and Windows
Clipboard History captures at copy time, which `secretClipboard.ts` already documents for its
own TTL clearing. On-demand scanning is the honest version; its commands are not contributed
yet, pending handler registration.

### Refusals are remembered (0.57.2)

`GrantRegistry.prune()` used to delete every `denied` grant before minting the next one, on the
reasoning that an unknown token is refused just the same. It is not the same answer: the broker maps
denied to 403 and unknown to 401, the CLI to exits 92 and 91, and an agent told "unknown" will
sensibly ask for a fresh token — reopening the dialog the person just refused. Refusals are kept as
tombstones bounded by `MAX_DENIED_TOMBSTONES` (64, oldest dropped first), which also makes them the
cheapest thing the 256-grant cap can reclaim.

**The cap gained a middle tier when silent calls arrived** (#95, and the defect was reported on the
pull request rather than found here). `MAX_GRANTS` was written as a backstop — its own docblock said
"in practice only the denied-grant sweep ever fires" — because grants accumulated one per SHARE. The
MCP door mints one per CALL, and a pre-consented call marks it `allowed` immediately, at up to sixty
a minute: the map fills with allowed grants in about four minutes of unattended agent work,
`oldestEvictable` runs out of pending victims, and the oldest allowed grant is a token an
integration is still holding — because map order is insertion order and USING a token does not move
it. A live capability revoked by a rate nobody was watching, with no event anywhere. So a grant now
carries `scope`: a **token** is handed out and looked up again, a **call** grant is one request's
capability whose secret appears in no response body. Eviction takes the oldest non-allowed, then the
oldest allowed CALL grant, then — only when neither exists, which is the case the cap was written
for — the oldest allowed token. The default is `'token'`, so a new door that forgets to declare
itself gets the protected kind rather than the disposable one.

`scripts/agent-broker-itest.cjs` now runs in `ci-extension.yml`. Its `keyFiles()` helper had read
`keys/` without recursing while materialized keys live in `keys/<pid>/` — so it always returned an
empty list, which made one assertion impossible to pass and the two around it impossible to fail.
`itest:server` stays manual: it needs a Cred Vault Server started by hand.

### The block-B fixes (0.57.0)

- **KDF off the UI thread.** `cryptoUtils.sealBlobAsync/openBlobAsync/decryptJsonAsync` and
  `keyWrap.wrapWithPinAsync/unwrapWithPinAsync/wrapPinVaultAsync` are the async twins of the
  scrypt paths — same bytes, same errors, `crypto.scrypt` on the libuv pool. `VaultKeys.unlock`,
  `VaultKeys.encrypt/decrypt` (now async), `SyncManager.rekeyToNewPin`, the security-key
  handlers and `backupManager` restore use them. The sync forms stay for pure callers and tests;
  `shareFormat` still seals/opens shares synchronously (a follow-up).
- **Grant lifetime.** `GrantRegistry.lookup(secret, now, limits)` returns live / expired(why) /
  unknown and deletes an expired grant on the way out; `touch` bumps `uses` and `lastUsedAt`
  only after consent. Limits come from `agentGrantIdleMinutes` / `agentGrantMaxCalls` (machine-scoped and
  restricted, so a repository's workspace settings cannot loosen them), read per
  request. `UseActionRegistry.actionsFor(kind)` feeds the consent dialog the full list of what
  an Allow buys.
- **One viewer.** `dialogs.showEntityDetails` (SSH-only QuickPick) is deleted; `viewDetails`
  routes to `openEntityViewer`.
- **Keyboard/a11y in the webviews**: `autofocus` on Name, Esc → cancel/close, Ctrl/Cmd+S → save,
  `role="alert"` on the error line; `webviewHtml.test.ts` asserts each.
- `addSecurityKey`/`removeSecurityKey` call `refreshReadiness()`; `handleDrag` warns about rows
  it dropped from another profile.

### A form survives being hidden, and a lock reaches it

**The symptom.** Press `+`, type a name, go and open a file to look up the password you were about
to paste, come back — and every field is empty. It reads as the form wiping itself whenever focus
moves, which is how it was reported.

**The cause was not a handler.** Nothing in this codebase ran. A webview panel created without
`retainContextWhenHidden` has its context DESTROYED by VS Code the moment its tab goes to the
background of its editor group, and `webview.html` is re-assigned on the way back — so the page is
rebuilt from the `options` it was opened with, and everything typed since is gone. Both forms were
created that way; so is the read-only viewer, where it costs a scroll position rather than work.

**Why not `getState`/`setState`.** The webview state API is the other way to survive a reload, and
it is the wrong one HERE: VS Code persists that state to workspace storage on disk, and this form's
inputs hold plaintext passwords, private keys, VPN configs and notes. A product whose central claim
is that the server never sees plaintext does not write plaintext to disk to keep a form tidy.

**What shipped.** `formPanels.ts` — free of `vscode`, so its rules are unit tests:

| export | job |
|---|---|
| `FORM_WEBVIEW_OPTIONS` | the one options object both forms are created with, `retainContextWhenHidden` included — one constant so the two cannot drift apart on it |
| `createFormPanelRegistry()` | a registry of open forms; state in a closure, the shape `idempotentStart.ts` uses |
| `formPanels` | the one shared instance the two panels fill and the lock empties |
| `lockNotice(notice, closed)` | the lock message, with the closed forms named |

**The trade this made, and its counterweight.** A password typed into a hidden form used to die
with the page. It now lives in the webview's memory until the tab closes — a lifetime nobody chose,
which was a side effect of the defect. So locking the vaults closes the open forms: `lockState.ts`
defines a lock as "refuse the stored secret until a person says otherwise", and a filled-in form
alive behind the editor tab is the one place that would not have been true. `lockNow.ts`
(`makeLockNow({ vaultKeys, openForms, say })`, built once in `extension.ts`) is the single `lockNow(notice)` helper;
the idle timer and *Lock Vaults* go through it. It does not close the forms: `closeFormsOnLock(vaultKeys, formPanels)`
(`lockNow.ts`, subscribed once in `extension.ts`) hangs `formPanels.closeAll()` on `VaultKeys.onDidLock`, so every road
to a lock closes them — the idle timer, *Lock Vaults* and corporate deactivation (`evictAndLock`), which calls
`vaultKeys.lock()` directly and skips `lockNow` (#258; until then it left the forms on screen). The close, like the SSH
windows (#197 E2.1, the row *Every lock ends every window* in the SSH agent table below), the row repaint and the
entry-PIN grants (`forgetPinsOnLockOrSignOut`, #446; the `pinSession.ts` row of the entry-PIN modules), hangs on the
event, not on `lockNow`. `lockNow` only asks `openForms()` for the count BEFORE it locks, because the event closes
the forms inside `lock()` and a count taken afterwards would always be 0 — the notice below would lose the sentence about
the typed input. The tests: `lockClosesForms.test.ts` (a real `VaultKeys`: the deactivation road, a bare `lock()`, the
count in the notice, and a read of `extension.ts` for the subscription), `lockNow.test.ts`.

**The notice says so.** Auto-lock measures idle time against VAULT activity, and typing into a
webview is not vault activity — a filled-in form can sit beside an hour of other work and be closed
by the timer. `lockNotice` appends *"An open form was closed — anything typed into it was not
saved."* Losing typed input without being told is the complaint this whole change began as.

**Two things were measured rather than assumed.** `closeAll` snapshots and clears before disposing,
and the comment used to claim this was because a `Set` mutated mid-iteration skips elements — it is
not; a JS `Set` iterator copes with the element it is on being deleted, and the naive version passed
the test written to catch it. The assertion that actually separates the two implementations is a
`dispose()` that THROWS.

### Configs: the kind an application reads

The full record is [PLAN_config_entities.md](PLAN_config_entities.md); this is the shape as it stands.

**The body is a SECRET.** It lives in SecretStorage beside the notes, and there is no field on
`EntityMetadata` it could sit in — `configEntity.test.ts` asserts there is none, under any spelling.
A script body is what a person typed at a shell; a config body holds connection strings with
passwords in them, and notes were moved out of plaintext metadata in 0.20 for exactly this reason.
It rides every path a secret must survive: export, backup bundle, sync snapshot, causal merge,
restore, deletion, and — found while fixing the viewer — `RevisionSecrets`, so an edit that breaks a
config is undoable.

**Its own kind, not a switch on `script`.** `creds script <token>` means "run the saved script",
which on an appsettings.json is nonsense. `kindIcon` ends in `assertNever`, so adding the kind named
every switch that had not been taught about it — four of them.

| Module | Job |
|---|---|
| `configFormat.ts` | The six formats, and `describeConfigProblem`. JSON and `.env` are exact; YAML, XML, TOML and INI are hand-written structural checks whose limits are recorded as tests, because the extension ships no runtime dependencies |
| `configFields.ts` | The Fields view: path to value to **span**, and `fieldsOutcome`'s three answers |
| `configDiff.ts` | What changed between two versions, by key. Values never reach the description |
| `configFile.ts` | The file name, the git verdicts, the tracked-copy warning |
| `configKey.ts` | The long-lived key: minted, hashed, matched, labelled |
| `configSnippet.ts` + `configSnippetBodies.ts` | Twenty languages of "read this from code" |
| `brokerConfigRoute.ts` | `POST /v1/config/read`, apart from `brokerReadRoutes.ts` because it authenticates |

**The key reaches `creds` on stdin, never as an argument (2026-10-09).** A command line is readable
by every user inside WSL and by every process of the same user on Windows; a config key lives for a
year. So every snippet starts `creds config -` and writes the key and a newline to its stdin (C++ and
Elixir, whose standard libraries cannot, put it in the child's `CREDSFORDEVS_KEY` and run
`creds config`), and the CLI refuses `creds config <key>` with a constant sentence that never echoes
the argument. `configSnippet.test.ts` pins the launch and the stdin write per language, and a
positive control proves its detector still catches every argument shape the snippets used to ship.
Plan: [PLAN_config_key_off_the_command_line.md](PLAN_config_key_off_the_command_line.md).

**Two snippets run in the tests, not only read (2026-10-10).** The PowerShell body wrote its file with
`Set-Content -NoNewline` over the ARRAY of lines PowerShell makes of a native command's output — which
concatenates them with nothing between, so a multi-line config lost every newline on disk (destructive for
a config with `//` comments). It writes the lines as lines now, and `configSnippet.test.ts` runs the real
body under a real `pwsh` against a fake `creds` first on PATH, asserting a three-line document round-trips
(skipped where no `pwsh` exists; every GitHub-hosted runner has one). The C++ body, POSIX only until then,
carries an `#ifdef _WIN32` branch — `_putenv_s`, `_popen`, `_pclose`, the key taken back out of the
environment right after the launch exactly as the POSIX branch does; a structural test holds both
branches, and a compile-and-run test builds whichever branch the host compiles (`g++`/`clang++`/`c++`,
skipped without one — Ubuntu CI builds the POSIX branch; the Windows branch is verified by structure
until a Windows host with a compiler runs the suite). Both branches refuse to launch when the key could not
be set — `creds` would otherwise read whatever key was there before — and stop, closing the pipe, when the
key could not be taken back out of the environment, which every later child would inherit (the code rounds).
The viewer's *CLI
access* row of a config entry (`cliCommandText.ts`) shows `creds config -`, the stdin form, instead of
`creds config <alias>` — a line that never worked, since `creds config` has no alias route and refuses any
argument; the rows show each DISTINCT command once (`distinctCliCommands` — a config entry's names collapse to
one row, a kind whose command carries the name keeps a row per name), and *Enable in
CLI* says what a config's name is for through `cliAliasNote` (it lists the config in `creds ls`; it does not
read it), so the box and the message no longer imply a name unlocks a config (the own review); both branch on
one verb decision, `cliVerbFor`. **Two limits the gate named and this change does not take** (both the shipped
design of #202, not this change's): the PowerShell body under Windows PowerShell 5.1 writes the system code page
— and 5.1 also DECODES a native command's output through it — so a config with non-ASCII text wants pwsh 7
(said in the snippet), and a fix spans the CLI's own console encoding, to be measured on 5.1 before it is
written; and the C++ body launches `creds` through `popen`, the one way standard C++ has, with no timeout — a
bounded, cancellable child in portable C++ is platform code, not a paste-ready example. Where every snippet
FINDS `creds` (a bare name on the PATH, which `CreateProcess` and `cmd` resolve through the current directory
first on Windows) is [PLAN_creds_cli_reachable_from_every_caller.md](../todo/PLAN_creds_cli_reachable_from_every_caller.md)'s
subject.

**The Fields tab is a VIEW over the raw text.** Parse-edit-serialise cannot keep a document —
`JSON.parse` then `JSON.stringify` loses the indentation somebody chose, the blank lines and the
trailing newline; for `.env` it loses every comment. So a field records WHERE its value sits and an
edit is spliced into that span. An untouched body comes back byte-identical because nothing
reassembled it. Edits apply from the END backwards, since a splice shifts every offset after it.

**Validity is recomputed, never stored.** A body changes without this window editing it — a
colleague's sync, an accepted share, a restore — and a verdict written at save time would describe a
document that is no longer there. The flag walk computes it, and touches the keychain only for
entries that are configs.

**The key is not a grant.** Grants die with the window and carry its TCP port in their own text; a
key pasted into a `Program.cs` has to work in a year. Only a SHA-256 is kept, so losing it means
minting a new one — which is what makes a leaked vault file useless for reaching a config. No slow
KDF, deliberately: the input is 256 bits from the OS, and there is nothing to guess.

**Reading raises no consent modal**, and that is the trade. An application starting cannot answer a
dialog, and one appearing on every `dotnet run` would be clicked through blind inside a day. What
stands in its place: opt-in per entry, revocable, one entry per key, and every attempt in the audit
log through `via: 'config'` — the fourth door, added to `AuditDoor` for this.

**Both refusals are identical from outside.** A wrong key and a real key whose body is gone answer
the same 401 with the same sentence, so the route cannot be probed for which keys are real. The
audit line tells them apart, because the person reading that is the owner.

**There is no NuGet package, and the reason is worth keeping.** .NET already ships the half one
would wrap: `AddJsonStream` takes a stream, so what was missing is ten lines. The viewer's second
column answers "how do I read this from code?" in twenty languages instead, and states its own
depth — three plug into their platform's configuration system, seventeen hand you a parsed
document. No snippet contains a key and none could; a test walks all twenty-two.

**Sharing carries the document.** The body travels sealed beside the password and the notes, and
`shareableDetails` strips `configKeyHash` as its sixth field — a key is minted by ONE window for ONE
vault, so a recipient holding that hash would have an entry claiming a key they were never given,
cannot use, and cannot revoke. They enable code access themselves and get their own. (A seventh field joined the list later, and
it is the only conditional one — see *Sharing a seed is a separate decision*.)

**A config holds no password, and that is enforced on write.** `keepsPassword(kind)` scrubs a stored
one when an entity becomes a config — the rule TOTP already follows. It matters more than it looks:
`setPassword(undefined)` means "keep what is stored", so a converted credential kept an invisible
password, and `isShareable` returned true for anything with one. Such a config was shareable before
any of this, and would have delivered the password with the document left behind. `isShareable` now
names the kind explicitly, so the two cannot disagree again. Record:
[PLAN_config_sharing.md](PLAN_config_sharing.md).

### The per-entity flag caches, and the three rules that keep them honest

`entityFlags.ts` (pure) owns the walk that fills the tree's two per-entity caches — does this
entry keep previous versions, does it have a stored password — and `entityKey(accountId,
entityId)` is the key for BOTH. Three rules, each a test in `entityFlags.test.ts`, each written
after a review found the code without it:

- **Keyed by account as well as entity.** The keychain key is, so the caches must be: a restore
  puts the same ids into two profiles, and an id-only key let one profile's revisions render
  under the other's row — with its dates and a twisty that resolved to nothing.
- **Runs are serialized and coalesced.** A walk is hundreds of sequential keychain reads and
  every mutation starts one; two in flight raced to swap their results, and the winner was
  whichever finished LAST — so a slow walk begun before an edit could republish pre-edit flags,
  and the entry that had just been given a password lost its *Copy Password*. A request during a
  walk now sets a rerun flag instead of starting a second walk, which also collapses a burst of
  mutations into one extra pass.
- **Another window's write reaches this one.** Both caches mirror the keychain, so `activate()`
  subscribes to `secrets.onDidChange` (debounced) — before that, a password saved in a second
  window of the same profile left this window's menu wrong until an unrelated local mutation.

The provider disposes as well as the view: `CredTreeDataProvider` owns the filter debounce timer
and its emitter, and disposing a `TreeView` does not dispose its provider.

### Performance: caches instead of per-row and per-cycle work (0.57.0–0.57.1, audit §3.C)

Four costs the 2026-08-25 audit measured and removed. All numbers are from
`scripts/tree-perf-bench.cjs` (1,000 entities, 300 in one folder), which runs the real compiled
`StorageManager` and `CredTreeDataProvider` over counting fakes; `BENCH_OUT=<dir>` points it at
any other build for a before/after.

| cost | before | after |
|---|---|---|
| expand a 300-entity folder | 300 keychain reads | **0** (`passwordIds` cache) |
| five filter keystrokes | 5 tree repaints | **1** (50 ms debounce) |
| 100× `getNodes`+`getChildren`, no write | 13.9 ms | **0.08 ms** (identity cache) |
| idle sync cycle | 7,000 keychain reads + 3 canonical serializations | **0** (skipped) |
| cold module load (0.57.1) | 49 ms, 98 files | **23 ms**, one bundle |

- **C1 — `passwordIds`.** `getTreeItem` used to await `storage.getPassword` per row to decide
  whether `:pwd`/`:shareable` belong in the context menu. The answer is now a `Set` on the
  provider keyed `accountId:entityId` (a restore can put one id into two profiles), filled in
  the same walk that refreshes `historyById` — on startup, `mutated()`, restore, accepted
  share, and now also on a pulled sync. Both caches are swapped at the end of the walk, not
  cleared at the start, so a repaint mid-walk never shows a tree with every flag off.
  `getTreeItem` is synchronous now. Since issue #104 the same walk fills `urlIds` (`:url`, *Open Site
  in Browser*) — one more keychain read per CREDENTIAL, the only kind whose save writes a URL; since
  issue #242 the same read also fills `loginIds` (`:login`, *Copy Login*); the sets are swapped in
  together (`FLAG_SETS`).
- **C2 — debounce + `FilterMemo`.** `setSearchQuery` applies the term synchronously (so
  Escape-restore cannot be overtaken by a late keystroke) and coalesces the repaint by 50 ms.
  Within a render, `FilterMemo` (in `treeSearch.ts`, pure) remembers per-term subtree verdicts
  and filtered child lists: the root's answer is reused when the account row opens, and a kept
  folder opens from the verdicts the root walk left. It is tuned to one term (a new term drops
  it) and cleared by `provider.refresh()`, where every mutation arrives.
- **C3 — the storage read cache.** `StorageManager` caches the validated node array and each
  parent's sorted children per account, validated by the IDENTITY of the memento's stored
  value: `ExtHostMemento` hands back the same object until something writes the key — this
  window via `update` (a JSON clone) or another window via the change broadcast — so there are
  no invalidation hooks to forget and no cross-window staleness. Returned arrays are frozen:
  an in-place edit throws instead of corrupting the shared cache. (B8's sealing wraps the slot
  read/write around this cache; the sealed envelope is a fresh object per write, so identity
  validation still holds.)
- **C4 — the idle-cycle skip.** `StorageManager.changeToken` (per-account mutation counter +
  memento-identity check + a SecretStorage change-event epoch) changes whenever the local
  snapshot may have; `syncIdle.ts` (pure) holds the decision: a cycle that ends with nothing
  applied and nothing written leaves a mark naming the token and the remote-bytes hash it saw,
  and the next cycle skips `getSnapshot` (seven keychain reads per entity) and `mergeProfiles`
  exactly when both still match. The token is read BEFORE the snapshot so a write landing
  mid-cycle is never marked as synced. `mergeProfiles` also fingerprints the merged snapshot
  once instead of twice.
- **C5 — the bundle (0.57.1).** `vscode:prepublish` bundles `out/extension.js` and
  `out/agentCli.js` with esbuild into `dist/` — deliberately from the compiled output the
  tests just ran against, not from the TypeScript sources, so the shipped file is a
  concatenation of exactly what was tested. `main` points at `dist/`; `out/**` no longer
  ships. F5 development needs `npm run bundle` once (or use the packaged vsix).

### Client meta-commands are a shell escape (0.56.1)

`refuseQuery(dbType, query)` in `dbCliLauncher.ts` is the gate between the agent's text and a
process holding the password. The invariant "no response field a secret could travel in" is true
of the wire shapes and was false of `stdout`: psql's `\!`, mysql's `\!`/`system`, sqlcmd's `:!!`
spawn a shell that inherits `PGPASSWORD`/`MYSQL_PWD`/`SQLCMDPASSWORD`, and consent is per grant,
so after one Allow the query `\! echo $PGPASSWORD` ran silently. The rules are shape rules —
postgres: no line starts with `\`; mysql: no backslash anywhere (the client executes `\!`
mid-line) and no client word at a statement start; mssql: no line starts with `:`/`!!`, and the
launch passes `-x` because sqlcmd resolves `$(NAME)` from the environment. `buildDbQueryLaunch`
re-checks, so nothing that builds a launch can bypass the action's refusal.

**The gate was open to the client's own commands (found 2026-11-06, fixed in the release after 1.17.0).** The shape
rules above missed five roads, measured on 2026-11-06 with real clients (mysql 8.4.11, mariadb 11.8.6 client 15.2,
psql 18.6; Linux) against a fake server on loopback; Windows and sqlcmd were not run, and what is said about them is a
source read:

- **D1** mysql `connect <db> <host>` was not in the word list. mysql 8.4.11 connected to the host the query named, on the
  entry's port, accepted a `caching_sha2_password` full-authentication request and sent the stored password in plaintext.
- **D2** `ssl_session_data_print <path>` (writes a laptop file): the word match `[a-z]+` stops at an underscore.
- **D3** a word hidden by a comment: the split on `;` and newline ran before anything looked at comments, so
  `/* ; */ connect …` or a comment holding a newline left the word in a fragment that began with `/*`, and `connect/*x*/ …`
  defeated the "word then whitespace" test. Oracle (default options) connected on the first two shapes; MariaDB connected
  on `connect/*x*/ …` and ran `system/*x*/ …`; Oracle with `skip-comments` in `my.cnf` ran `system/*x*/ id` too.
- **D4** a bare CR is not a line break to `split(/\r?\n/)`, and sqlcmd's `ed` opens the editor the environment names. go-sqlcmd
  matches `(?im)^[\t ]*?:?ED(?:[ \t]+(.*$)|$)` after stripping a trailing comment (`pkg/sqlcmd/commands.go`, read, not run).
- **D5** `LOAD DATA LOCAL INFILE '<laptop file>'`: mariadb 11.8.6 with no option file shipped the file to a server that
  asked for it, though its `--help` prints `local-infile FALSE`; Oracle's default refused, and both shipped under
  `local-infile=1`.

*The rules now.* mysql refuses ten client words (`system`, `edit`, `pager`, `nopager`, `source`, `tee`, `notee`,
`ssl_session_data_print`, `connect`, `delimiter`): the ones that run a program, read or write a laptop file, open a
connection, or move the statement boundary. `charset`, `clear`, `ego`, `exit`, `go`, `nowarning`, `print`, `prompt`,
`query_attributes`, `quit`, `rehash`, `resetconnection`, `status`, `warnings`, `use` and `help` are left alone on
purpose: they run nothing, open nothing and read no file, and the gate cannot tell a statement start from a line inside
a statement, so refusing `status` would refuse `select *` NL `from jobs` NL `where` NL `  status = 3`. The query is split into
fragments on `/;|\r\n|\r|\n|\*\//` (the delimiter, every line break, the end of a block comment) and each fragment's
first word, lower-cased and left-trimmed, is matched with `/^([a-z_]+)(?=\s|$|\/\*|#|--)/`. There is deliberately no
comment-skipping helper: skipping comments inside a fragment is what D3 got through, because the split had already cut
the comment in two. Over-refusals, accepted: the split ignores quotes (`select 'a; system b'` is refused), and a refused
word alone on its own line inside a statement is refused, and so is one first on a line inside a multi-line block
comment (`/*` NL `system maintenance notes` NL `*/` NL `select 1`; both real clients would only run the comment and the
select). The mysql and mssql sentences end with the way forward (a name inside SQL stays on the same line as the SQL
before it). A `dbType` the gate has no case for is refused with a generic sentence, so a SQL client added later fails
closed; `mongodb` stays silent there and `buildDbQueryLaunch` refuses it. postgres and mssql split lines on `/\r\n|\r|\n|\*\//`; mssql also
refuses a line `ed` (`/^ed(?:\s|$)/i`). Every check runs a second time on `query.normalize('NFKC')`, so `ｓｙｓｔｅｍ`, `＼`
and `：` are refused as what they fold to; no code point is refused as such. That second pass is margin, not coverage: it
helps against a client that folds its narrow `argv` and recognises what it folded to, none of which was run, and best-fit
folds characters NFKC leaves alone (U+2216, `¥` under code page 932).

*The launch.* psql's `-c` string gets one leading space: psql reads a `-c` string as a meta-command only when its first
character is a backslash (`startup.c`), and on 18.6 `\!`, `;` NL `\!`, `\copy … to program`, `\g` and a CR or tab first all
reached the server as text behind the space. mysql gets `--skip-named-commands`, `--delimiter=;` and `--local-infile=0`
after the connection flags and before `-e`: explicit options beat the person's `my.cnf` (`named-commands` and
`delimiter=//` in it ran a command without the pins, not with them, on both clients) and keep the settings that
`--no-defaults` would drop (`ssl-ca`, `ssl-mode`, socket, `login-path`). `--local-infile=0` changes the shipped local
contract: a query that relied on `LOAD DATA LOCAL INFILE` from the laptop no longer works, because the mariadb default
decides it. mssql's argv is unchanged; `-X` is not added, because on go-sqlcmd any `-X` makes `SQLCMDPASSWORD` and
`SQLCMDUSER` unread from the environment (`cmd/sqlcmd/sqlcmd.go:92-93`, `:748-749`, read, not run), which would stop the
launch authenticating.

*The record and its limits.* Before the fix, a reviewer's harness (2,900 runs across both clients and four `my.cnf`
variants: none, `skip-comments`, `comments`, `named-commands`; inputs built from comment shapes, delimiters, line
breaks, a BOM and quotes around `system` and `connect`) found about 187 runs that executed a command or logged in at a
second loopback address, and a gate that skipped comments per fragment missed 50 of them. On the finished tree the
same generator was re-run (seed 7, 2,900 runs, mysql 8.4.11 and mariadb 11.8.6, the three pinned options on): 179 runs
executed a command or logged in at the second address, and the compiled `refuseQuery` refused all 179; the pre-fix
function, as a control, let 98 of the same 179 through. That is evidence, not proof: a sampled space, one version of
each client, Linux, the generator's own shapes (`system` and `connect` only). Unit tests (`dbCliLauncher.test.ts`)
prove the gate's answer per input and the argv; what a client does with a string is proved only by the live record
above, for those versions, on Linux. Not run: Windows (every client), sqlcmd of any version, psql.exe.

*Two named residues.* (1) On Oracle's client, `load-data-local-dir` in an option file still lets a file under that
folder ship under `--local-infile=0` (measured); `--no-defaults` would close it but would drop the person's TLS and
socket settings, so it is left open. Not measured, a candidate for a later change: `--loose-load-data-local-dir=<a path
that does not exist>`, which should override the option file on Oracle's client and only warn on MariaDB's. (2) A narrow-`argv` client this extension does not install (the ODBC `sqlcmd.exe`,
MariaDB before 10.6, anything installed another way) was not observed; the NFKC pass is margin there.

## The SSH agent — a key that is used without existing as a file (0.57.0)

Until this, using a stored key meant writing it out: `materializePrivateKey` puts it in
`keys/<pid>/` at `0600` with an owner-only ACL, and deletes it when the terminal closes or the
agent's exec finishes. That is a real protection and it was never the one people compare
managers by; every major one now *serves* the key instead, and asks before each use.

`sshAgentManager.ts` holds the loaded keys **in memory only** and owns the gate; the modal itself is
`sshSignPrompt.ts` (`askSigning`, moved out of the manager in #197 E3.1) and the window book's holder is
`SigningWindows` in `sshAgentWindows.ts` (`vscode`-free, same move);
`sshAgentServer.ts` (`vscode`-free) is the socket and the protocol; `sshAgentProtocol.ts`,
`sshKeyParse.ts`, `sshKeyOpenSsh.ts` (the reader of the format `ssh-keygen` writes, #440) and
`sshAgentSign.ts` are pure and carry the parts that can be wrong silently.

| Decision | Why |
|---|---|
| **Our own socket**, not `ssh-add` into a running agent | `ssh-add -c` delegates the confirmation to an askpass program the Windows service agent cannot display — and loading a key into another agent means writing it out first, which is the thing being removed. The owner's §7.5 decision; "load into an existing agent" is the recorded open tail |
| **One socket per window** — `keys/<pid>/agent.sock`, or `\\.\pipe\creds-for-devs-agent-<pid>` | The same reasoning as `keys/<pid>/`: two windows must not fight over one agent, and a crashed window leaves a dead file the existing purge removes |
| **The dialog names what is being signed** | `describeSignRequest(data, signingKeyBlob)` reads the blob. An RFC 4252 userauth request is an SSH login (with the user and service) **only when it is complete**: session id (20, 32, 48 or 64 bytes — a key-exchange hash), `50`, user, the service `ssh-connection`, the method — `publickey` or OpenSSH 8.9+'s `publickey-hostbound-v00@openssh.com` (`PROTOCOL` §3.1) — `has_signature = TRUE`, the algorithm — which must **fit the key that signs** (the key's own type, or `rsa-sha2-256` / `rsa-sha2-512` for an `ssh-rsa` key, RFC 8332; an empty algorithm or one that belongs to another key type is `unknown`, #197 E3.2 / C-b: a `login` is an authorisation input for hours, so a request whose own words do not fit its key is not guessed at), the public key blob, and for the host-bound method the server host key blob, with **nothing after the last field**. The key blob must equal the key being signed with (the server passes `request.publicBlob`), or be an OpenSSH user certificate of that key (below); otherwise the request is `unknown`, the honest sentence for what this build cannot name (so a login that names key A sent as a sign request for key B, a `has_signature = FALSE` probe, a cut-short request and one with a tail are not logins). For the host-bound method the purpose carries the server host key's `SHA256:` fingerprint and its type from a closed table (`hostKey` and `hostKeyType`, both omitted for plain `publickey`; a type the table lacks reads `UNKNOWN`, never the client's text), and the dialog has a line of its own — *This login is for the server whose host key is ED25519 SHA256:…* (`describeServerLine`). It says only that the signature is for that host key: sshd compares the host key in the packet with its own and rebuilds the signed data with its own, so only the server holding that key accepts it. The agent does **not** verify the server. The **user name is untrusted text** (a forwarded agent serves a remote `ssh`): the prompt shows it with control and format characters replaced by `?`, a quote escaped and a cut at 64 characters (`…`); in the log the user name appears JSON-quoted, with control and format characters replaced by `?` like any log line (`describePurposeForLog`). **A certificate login is a login of the key it was made for** (#279): OpenSSH asks the agent to sign with the PLAIN key and names an OpenSSH user certificate in the data (measured on OpenSSH 10.2, 2026-12-06), so the key blob may also be a certificate whose type is the signing key's type with the `-cert-v01` suffix (only the five types the agent can hold — no DSA, no `sk-`), whose embedded key fields (Ed25519 `pk`; RSA `e`, `n`; ECDSA curve, point) rebuild a blob byte-equal to the signing key's, whose `type` field is 1 (a USER certificate — a host certificate, type 2, is `unknown`), parsed to its exact end, with an algorithm that is a fitting algorithm with the same suffix (a plain name over a certificate, or a certificate name over a plain key, is `unknown`). The CA, its signature, the principals and the dates are not read — the server checks them. The purpose carries `certificate: true`, and the prompt and the log say *an SSH login as "git" (ssh-connection) with an OpenSSH certificate*; a long window covers it as it covers a plain-key login of the same key, and an RSA certificate login is subject to the same flags rule below. The contract is written on `describeSignRequest`, including what it does not see: the request's flags. The classifier reads the data's `alg`; the signature actually written is decided by the flags alone (`rsaVariant`), and the two can disagree, so a long window asks `signsWithSha1(keyType, flags)` instead (E3.3 sub-step (i), written in E3.2's review): for an `ssh-rsa` key `alg` `ssh-rsa` + flags 0/1 → `sha1-login` (no long window; a 10-minute one still covers it) · `rsa-sha2-*` + flags 2/4/6 → `login` · `rsa-sha2-*` + flags 0 → `sha1-login` (the flags win, fail closed) · `ssh-rsa` + flags 2/4 → `login` (the signature IS SHA-2; OpenSSH never sends this pair). This strictness is what a later long window for logins is granted on (#197). An `SSHSIG` blob names its namespace — `git` for a commit. "A key is being used" is not a decision anyone can make |
| **Allow once / Allow for 10 minutes / Allow longer… / Deny** | A `git push` signs and authenticates in one breath; a strictly-per-use modal would have taught people to click through it. The window is per key, in memory, and stated in the dialog. The ten minutes start at the click, not at the request — `SshAgentManager` reads one `clock` for both, and the prompt says when it was asked (*Requested … (UTC±HH:MM).*, #131). **The prompt names its window (#284 fix 1):** every VS Code window runs its own agent and shows its own prompts, and a process outside VS Code (a WSL relay, a script, an AI agent) can reach any window's agent, so a prompt may open in a window the person is not looking at, with a vault and allow-windows that are not the ones in front of them. The third line of the modal is therefore *VS Code window: <name>* (`signingText` in `sshAgentTexts.ts`, moved there from `sshSignPrompt.ts` so the whole text is pure and its tests read strings). `sshSignPrompt.ts` reads `vscode.workspace.name` each time a dialog opens (a folder name, or the `.code-workspace` name of a multi-root window; the name changes when a folder is opened or added) and hands it to `windowLabel`, the one cleaning step: a folder name is outside data, so it goes through `displayText` like the key's name (control, format and line-separator characters become `?`, a quote or backslash is escaped, the result is cut at `MAX_DISPLAY` = 64 characters with `…`), and cannot start a line of its own. An absent or blank name (a window with no folder open) reads *VS Code window: (no folder open)*. The length list repeats it in its title (*How long may "prod" log in without asking? (VS Code window: <name>)*), because the list is the second step of the same prompt; the placeholder does not. Fix 2 of the issue (a notice in the active window) is not built. Tests: `sshSigningWindow.test.ts`. Unanswered, the prompt refuses after `CONSENT_TIMEOUT_MS` (five minutes, `agentConsent.ts` — one constant for this prompt and the broker's modal) — timed by `ConsentTurns` from the request's ARRIVAL (E2.3, the row below); a late click comes back to the prompt's own continuation, which signs nothing and says so. `ssh-agent-itest.cjs` drives that path with the real manager and the real `ssh-keygen` ([PLAN_ssh_sign_prompt_timeout.md](PLAN_ssh_sign_prompt_timeout.md)). **What an answer MEANS is decided in pure code since #197 E3.2 (`agentConsent.ts`), and the manager applies it since E3.3 (the fourth button, below):** `answerFromModal` (the buttons: once · deny · `Allow for 10 minutes` = `all`, click + 10 min · `Allow longer…` = `pick-longer`, **never an answer by itself** · a dismissal = `unanswered` · an unrecognised label = allow once, arm nothing), `answerFromPick` (a length from `LONGER_WINDOWS_MS` = 1, 4, 8, 12 h = a `login` window from the pick · Escape = `declined-longer` · a length the list never offered = `declined-longer`, refused with presence like Escape — a value the list never held is a driver, not a person; E3.3 Fable F4), and `decideSigning(answer, now)` → `{ allow, present, window? }` — a dismissal or the bound running out is `present: false`; Deny and Escape on the list are `present: true`. Both are a `Map` of small functions (complexity ≤ 4). **What may be OFFERED** — `longWindowClaim(purpose, sha1, origin)` → `login` / `sha1-login` / `forwarded-login` / `unreadable-login` / `not-login` (the list is `LONG_WINDOW_CLAIMS`; the origin and the last two login claims since #271 — a login whose origin is not one a long window covers is `forwarded-login` or `unreadable-login` whatever its digest, and whether it names a plain key or, since #279, a certificate: the row *A long login window never covers a request marked as forwarded* below), and `longerOffer(claim, locked, autoLockMinutes, overdue)` with the first applicable `why`, in this order: logins only (**every claim that is not `login`, `sha1-login`, `forwarded-login` or `unreadable-login` is refused here** — `LOGIN_CLAIMS`, a closed set, so a claim nobody foresaw is not offered; E3.2 review M2) · not marked as forwarded (*Longer windows never cover a request that ssh marked as forwarded*, #271) · no unreadable mark (*Longer windows never cover a request whose connection sent a session mark that could not be read*, #271) · SHA-2 needed · vault unlocked · idle auto-lock on (`autoLockIsOn`, the one reading shared with `scopesFor` and the settings listener: on only for a positive finite NUMBER — `0`, a negative one, `NaN`, `Infinity` and anything that is not a number, a hand-edited string `"60"` included, are off) · auto-lock not overdue (E3.3 review F2). **SHA-1 RSA is never given a long window** (the owner's decision of 2026-10-21; a 10-minute window still covers it, SHA-1 stays signable): `signsWithSha1(keyType, flags)` in `sshAgentSign.ts` asks the signer's own `rsaVariant`, so the exclusion cannot drift from the algorithm `signForAgent` writes (a test compares against the blob's head for every `flags` 0–7). **It decides from a closed set and fails closed** (E3.2 review M1): `ssh-ed25519` and the three `ecdsa-sha2-nistp*` types are never SHA-1, `ssh-rsa` asks `rsaVariant`, and anything else — an unreadable type (`undefined`), an unknown one such as `ssh-dss`, an empty string — IS treated as SHA-1, so an unreadable key type can never reach a 12-hour window. The answers shared by every prompt (`ONCE`, `UNANSWERED`) are `Object.freeze`d. The texts (`sshAgentTexts.ts`): `durationText` reads whole hours (*1 hour*, *12 hours*), `longerItems(now, offsetMinutes, autoLockMinutes)`, `pickRefusedNotice` (*{why}. This signature was allowed once; no window was opened.* — one sentence, E3.2 review L3), `loginWindowsEndedNotice`, `noListLine`, `pickRefusedLine` (both lower-case the reason after *but*: *… but longer windows need …*). **Four answers since E3.3 (#197, O1/O2/O5/O6/O9–O12):** `SIGNING_BUTTONS` is *Allow once · Allow for 10 minutes · Allow longer… · Deny*; the prompt leaves *Allow longer…* out when `longerOffer` says no and puts the `why` in its place (*Longer windows cover SSH logins only.* …). **The claim is made once, at arrival** (`arrivalOf`): `longWindowClaim(purpose, signsWithSha1(keyTypeOf(<the manager's OWN loaded key>.identity.publicBlob), flags))` — the key type is never read from the `AgentKey` argument, and the request's `flags` reach the gate as a fifth `confirm` argument (`SshAgentServer` passes `request.flags`, the manager's forwarding lambda passes it on; `sshAgentManagerFlags.test.ts` crosses both through a real socket). **Eligibility is asked three times, all with `longerOffer(claim, lockedNow(), autoLockMinutes(), autoLockOverdue())`:** when the modal is built (is the button there?), when *Allow longer…* comes back (the middle check — a "no" **allows this one signature, opens no list and says why**; a deviation from the parent's O1, which would have refused: the person clicked an *Allow*), and at an affirmative pick (a "no" allows once, opens no window, tells and logs). **The list** (`pickLength` in `sshSignPrompt.ts`) is the SAME turn's second dialog under the same slot, bound and fences: a `CancellationTokenSource` made for it and cancelled only by THIS turn's signal, disposed and unhooked in `finally`, never opened for an aborted turn; its title names the key through `displayText`, its items read *4 hours — from your pick, about 14:40, or until the vault locks in this VS Code window (idle auto-lock: 60 min)* (the end is taken when the list opens and the window starts at the pick, hence "about"; the row shows the true end), its placeholder says the time the TURN has left (`deadline - monotonic()` when it opens, the deadline fixed when the turn started — what the modal already spent is not given back, L19b), `ignoreFocusOut: true`; the length is read from the **item** the list returns, never from its label; a **rejected** list is `failed` — logged, refused, **no presence** (Escape, or VS Code closing it for another list, is `escaped` — refused, presence). The bound ending the turn while the list is up does NOT orphan the slot (#280): the list is the one step the work declares closable (`whileClosable`), so `ConsentTurns.end()` aborts it — which cancels the list's token — and queued requests wait for the list's promise to settle and are asked next, with no notice; a list that has not settled after `CLOSE_GRACE_MS` is orphaned like a modal (see the slot row below). **After the list — the order, with NO `await` before the grant (R4):** (1) `turn.aborted` → stale (an item → the message, Escape or a failed list → silent, no presence); (2) `answerFromList`; (3) only a *window* answer reaches the re-check; (4) `settle` reads the clock once, at the pick, and `decideSigning` → `openWindow(scope)`; the crossing log is `crossedLine(outcome, ALLOW_LONGER, ms)`. `consentFromChoice` is deleted — its guarantees are `answerFromModal` + `decideSigning`. **The hooks fail closed:** `lockedNow = () => true`, `autoLockOverdue = () => true`, `autoLockMinutes = () => 0` (fields, like `onWindowsChanged`), so a manager nobody wired offers no longer window and honours none; `connectAgentToSettings` sets them (below). Tests: `sshAgentManagerLonger.test.ts` (L1–L4b, L7–L9b, L11–L16, L19, L19b, L21, L21b, W5, the whole-text modal snapshots; the review added L8c, L13b/L13c — a waiting Git signature or SHA-1 login is never covered by the login window the prompt ahead of it opened — and the overdue row of L9), `sshAgentManagerLongerTurns.test.ts` (L5, L6, L6b, L17 R4 on the pick path, L20 the pick races, L20c, L22), `sshAgentManagerFlags.test.ts` (L10), the rig `sshAgentLongerRig.ts` |
| **An answer is about the key object it was asked about** (#197 E1.2, I1) | The prompt can stay open for minutes and a modal cannot be closed, so the person may remove or re-load the key meanwhile. Two checks, both by OBJECT (never by public bytes, so a key re-loaded with identical bytes is refused too): `SshAgentServer.confirmAndSign` signs only when `options.keys().includes(key)` after the `await` — otherwise it logs `REFUSED a signature with "<name>" — the key was removed or replaced while its prompt was open` and answers `FAILURE`; and every `LoadedKey` carries `revoke()` — `serve()` over a loaded id revokes the earlier object first, `unload()` revokes before it deletes, `dispose()` revokes every key before it clears — after which its `sign` logs `refused to sign with "<name>": the key was removed or replaced` and returns `undefined` (the revoked handle also lets go of the parsed key). The server's own *could not sign … (unsupported request)* cannot carry that meaning: `signForAgent` also returns `undefined` for a key or flags it cannot sign. **A memory limit, stated (no wipe is attempted):** after unload, replace or dispose the key object cannot sign and drops its reference to the parsed key; but the parsed key (a Node `KeyObject`) and the PEM text read from SecretStorage stay in the heap until the garbage collector runs — a `KeyObject` cannot be zeroed and a JS string cannot be overwritten — which is weaker than `vaultKeys.lock()` (it wipes a Buffer the extension owns) and is so by construction. The window book is the next row (E1.3); the lock (E2.1) and the row button (E2.2) are the two rows after that, and have shipped |
| **A window belongs to one generation of one key — the window book** (#197 E1.3, I2/I3/I4/I8/I10) | `allowWindows.ts` (pure, no `vscode`) replaced the bare `allowedUntil` map. It is an **immutable value** — every function returns a new book, or the SAME object when nothing changed. **Its holder is `SigningWindows`** (`sshAgentWindows.ts`, no `vscode`; #197 E3.1): the book, the two clocks (`moment()`), `live(key, scopes, at)`, `set(next, at?)` — the one place the book is replaced — and the expiry timer; the manager builds it in its constructor body and reaches it as `windows.current` / `windows.set(…)`. `LoadedKey.generation` is `++generations` on every `serve()`; `serve()` also calls `forgetKey`, so a key loaded again starts with **no window** (D1) however it got there; `unload()` forgets too. The gate (`confirm`) reads three facts **before its first `await`** — the request time, the key's generation from the manager's OWN map (never from the `AgentKey` argument) and the monotonic clock — covered → log and allow; else it takes an `AskTicket` (generation + the key's fence + the lock epoch) and prompts. `settle` applies the answer; `openWindow` is **the manager's one DECISION point on a moved generation**: `grantWindow` returns `stale-key` when the key was unloaded or re-loaded meanwhile → `false`, log *"name": answered after the key was removed or replaced — no window was opened* (D2/I2). The other two crossings are logged the same way since the E2 review (`crossedLine(outcome, answer, ms?)` in `sshAgentTexts.ts` — E3.1 moved the table, E3.2 made it name the answer given; E3.3 passes `ALLOW_LONGER` and the length for a login grant, `ALLOW_WINDOW` for the 10-minute one): *"name": answered "Allow for 10 minutes" after the vaults were locked — allowed once, no window was opened* (`fenced-lock`) and *… after Ask for Every Use Again — allowed once, no window was opened* (`fenced-key`). The BOOK checks the generation in three places — `crossing` (the grant), `covers` (a silent signature) and `liveAndLater` (whether an earlier window is kept) — but only `crossing`'s `stale-key` is acted on by the manager. The manager's two refusal lines (this one and *"name": the key is not loaded*) are REASONS, not verdicts: the server writes the verdict (`REFUSED a signature with "name"`) once, so a refusal reads as reason + verdict, and both paths say *removed or replaced* (never *re-added*). An *Allow once* across the same event is refused by the server's object check (E1.2). A request for a key that is not loaded is refused with no dialog. **Rules of the book:** a grant is clamped to `MAX_WINDOW_MS[scope]` (`all`: ten minutes, whatever it is handed; `login`: 12 h, pinned equal to `ASK_WINDOW_MS`) and a later deadline of the same scope is kept (`kept-later`, the same book — I8) **only while that window is of the same generation and still live on both clocks** — a dead or older window never blocks a grant; a window covers only its own generation; **two clocks, both must permit** — wall `grantedAt <= now < until` AND monotonic `0 <= nowMono - grantedAtMono < until - grantedAt` (injected as the constructor's last, optional, no-default parameter; production `performance.now()`, libuv's `uv_hrtime`, `QueryPerformanceCounter` on Windows, documented as counting through standby — where it pauses, the wall clock still ends the window); fences are compared with `!==` and read `0` when never moved. Crossings are reported in this order: `stale-key` → `fenced-key` → `fenced-lock`. Every silent signature logs *allowed without asking: <10-minute | login> window of "name" until <t> (granted <t>) for <purpose>* (I10). **What is wired and what is NOT:** wired in E1 — `NO_WINDOWS`, `askTicket`, `grantWindow` (scope `all`), `windowCovers` with `ALL_ONLY`, `forgetKey`. **Wired in E2.1** — `endAllWindows` (any lock: `lockEpoch + 1`). **Wired in E2.2** — `endWindows` (the row button: that key's fence + 1), `windowsFor`, `withoutExpired`, `nextExpiry(book, now, nowMono)` (the earlier end of the two clocks) and `withEndOnBothClocks` (the row's end, review L1). **Wired in E3.3** — `endLoginWindows`, `scopesFor` and `MAX_WINDOW_MS.login`; **`coveringWindow(book, key, scopes, now, nowMono)`** (E3.2) returns the first of `scopes`, in the order asked, whose window covers, together with WHICH scope — `windowCovers` is now `coveringWindow(…)?.window`, behaviour identical — so the gate can name the scope in the log. **Since E2.1 a vault lock ends every window and since E2.2 the row button does (the next rows): both crossings, `fenced-lock` and `fenced-key`, have a road** — an answer given across either reads as "allow this one signature, no window" (the information messages that say so shipped in E2.3, `CROSSING_NOTICE`). **The login scope is live since E3.3** ([PLAN_ssh_allow_longer_windows.md](PLAN_ssh_allow_longer_windows.md), E3): `coveringWindow` names the scope that covers (first in the order asked; `windowCovers` is its window) and the gate asks it `scopesFor(claim === 'login' && loginLive(), autoLockMinutes())` — **at EVERY check** (arrival and after a wait; the hooks are never cached). So a login window counts only for a `login` claim (never a Git signature, an unrecognised request or SHA-1 RSA), only while the vault is **unlocked and auto-lock is not overdue** (`loginLive()`; the idle timer ticks every 60 s, so without it a laptop waking with auto-lock overdue would sign silently for up to a minute — review M1) and only while auto-lock is on. **The offer asks the same question** (E3.3 review F2): `longerOffer` also takes `autoLockOverdue()` and treats it like a lock, so a prompt that arrives in the overdue gap offers no *Allow longer…* and says why (*… idle auto-lock is about to lock it*). The commit message of E3.3 (297be558) said "never while … auto-lock is overdue" before that was true — the button was offered in the gap and the gate then honoured nothing; with this fix it is true of all three eligibility questions. **D3 with two lengths is unreachable at the manager** (one prompt per key; a covered request never prompts; the requests a login window does not cover never reach a login grant; every road that ends a window removes it first), so the reachable form is pinned (L12): a 10-minute answer for a Git signature given while a 12-hour login window is open never shortens it. The one road that could still reach it — a shorter pick answered while a longer login window stands (`kept-later`, e.g. the person came back after the gap hid the window) — keeps the longer window and is no longer silent: the log says *"name": answered "Allow longer…" (1 hour) — the earlier login window until <t> stands, no new window was opened* and the person is told once (*Your earlier login window until <t> still stands — the shorter length you picked was not applied.*; `keptLaterLine` / `keptLaterNotice`, `reportKeptLater`). `SigningWindows.loginHolders(keys)` counts the keys an auto-lock-off will end |
| **Every lock ends every window, through the one event every lock fires** (#197 E2.1, I3/I6/I7) | `VaultKeys` owns a private `vscode.EventEmitter<void>` and exposes `onDidLock`, **multicast on purpose** (a settable callback like `loginKeys` would let the next subsystem silently replace the agent's handler, leaving windows open after a lock). `lock()` fires it as its **last statement**, after the cache is wiped and `LockState` is locked, so every road reaches it: the idle timer and *Lock Vaults* through `lockNow` (`lockNow.ts`, built once in `extension.ts`; a test drives it over a real `VaultKeys`), corporate deactivation through `evictAndLock` (`corpBindingWiring.ts`, which calls `lock()` directly and skips `lockNow`; the open forms close on the same event, `closeFormsOnLock`, #258). `sshAgentWiring.ts` — the SSH wiring moved out of `extension.ts`, whose size baseline fell from 1025 to its new size — holds `wireSshAgent(deps)` (builds the manager, pushes it **and** the lock subscription into `context.subscriptions`, shows the startup notice) and `connectAgentToLock(vaultKeys, sshAgent, signal)`, which subscribes `endAllWindows('the vaults were locked')` and then publishes the lock to the other VS Code windows of the profile (#270, the next row). `SshAgentManager.endAllWindows(reason)` replaces the book through `allowWindows.endAllWindows` (every window gone, `lockEpoch` + 1, fences kept) and logs `every signing window ended: <reason>` **only when a key is loaded** (the epoch always moves; every lock reaches the manager, and a person who never loaded a key must not get the "CredsForDevs: SSH Agent" channel on their first lock); it **never revokes a key and never touches `keys`** — one method per meaning, so after a lock the key is still loaded and the next signature asks again. An answer given across a lock is the `fenced-lock` outcome: *this one signature is allowed, no window opens* (O3: the per-use prompt works while locked; the information message that says so shipped in E2.3, `CROSSING_NOTICE`). **The `onAddress` hazard:** `extension.ts` passes a lambda that reads `wslRelay`, a `const` declared later in `activate`; it is safe only because no address is published during construction — `load()` awaits the vault read before `ensureStarted` (a one-line comment at the call in `extension.ts` says so). `VaultKeys.dispose()` disposes the lock event and is pushed into `context.subscriptions`; a lock after it still locks and tells nobody. The test stub of `vscode.EventEmitter` isolates listener errors per listener, like VS Code's (they are kept in `StubEventEmitter.reported`), so a throwing subscriber registered BEFORE the agent's cannot hide a missing `endAllWindows`. Tests: `vaultKeysLock.test.ts` (a real `VaultKeys` and the manager `wireSshAgent` builds, in one module graph); `ssh-agent-itest.cjs` section 6 (a real `VaultKeys.lock()`, three real `ssh-keygen -Y sign`). **A lock ends every scope (E3.3):** `endAllWindows` clears EVERY scope, login windows included (W4 pins it through the real seam: after a lock and an unlock no login window comes back). Until #270 a lock ended the windows of THIS VS Code window only (owner decision Q-B at the time) and the prompt said so; since #270 a lock in any VS Code window of the profile ends them in every window — the next row. A long window never covers a request its `ssh` marked as forwarded — OpenSSH's `session-bind` `is_forwarding` is read since [#271](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/271), the row *A long login window never covers a request marked as forwarded* below; the 10-minute window that may cover such a request ends at a lock like any other. **Auto-lock turned off (E3.3):** `connectAgentToSettings(vaultKeys, sshAgent)` assigns the three hooks (`lockedNow` ← `vaultKeys.isLocked()`, `autoLockOverdue` ← `vaultKeys.dueForAutoLock(Date.now(), autoLockMinutesSetting())`, `autoLockMinutes` ← `autoLockMinutesSetting`) and returns the `onDidChangeConfiguration` subscription that calls `sshAgent.endLoginWindows('idle auto-lock was turned off')` when `credSshManager.autoLockMinutes` changes to a value `autoLockIsOn` reads as off (not a positive finite number: 0, a negative value, `NaN`, `Infinity`, a string) — it ends every `login` window (the 10-minute ones and every fence stay), logs once when a key is loaded and tells the person once (*Idle auto-lock is off, so the login windows of {n} key(s) were ended — a long window needs idle auto-lock to end it.*; reworded in #270, when a lock stopped being a thing of one window) when it ended at least one; never revokes, never unloads. `autoLockSetting.ts` is the ONE reader of the setting (`extension.ts`' idle timer, `commands/keyCommands.ts` and the wiring; default 720 — 12 hours, `AUTO_LOCK_DEFAULT_MINUTES`; it was 60 until the owner's decision of 2026-11-27) and `credSshManager.autoLockMinutes` is `"scope": "application"` — a repository's `.vscode/settings.json` must not be able to raise what bounds a long window (owner decision Q-D). **Why `application` and not `machine`:** the extension's `extensionKind` is `["ui"]`, so `machine` and `application` BOTH already ignore workspace and folder values; `application` also refuses a Remote (SSH / WSL / container) settings value; `machine` would silently stop Settings Sync of a setting people already sync; and `restricted` adds nothing once workspace values are ignored. The scope is guarded in `manifest.test.ts` by the ONE list of settings a repository must not set (`REPOSITORY_MUST_NOT_SET`, shared with the 1.15.1 relay and grant settings), which accepts either `machine` + `restricted` or `application`, and whose description test demands the same *Machine-wide: set in User settings only* clause in every listed description. Tests: `vaultKeysLock.test.ts` (W1–W4), `autoLockSetting.test.ts` (W6 the manifest default is the reader's default, W7, W7b), `manifest.test.ts` (the scope) |
| **A lock in any VS Code window of the profile ends the signing windows of every window** ([#270](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/270), plan `research/PLAN_lock_ends_every_window.md`) | VS Code runs one extension host per window, so `VaultKeys`, its `onDidLock` and the agent's book of windows exist once per window: a person who locked window A had, in window B, signing windows that stayed open up to 12 hours. **The signal is one file, on one road.** `lockSignal.ts` (no `vscode`): `<globalStorage>/lock-signal/stamp` holds one random UUID; `LockSignal.publish()` changes the stamp by the first of four steps that works (`PUBLISH_STEPS`): a new one by draft + `rename` (`replaceFile.ts`, the helper `bridgeOptIns.ts` shares; the draft is made new — `wx`, a name with 64 random bits, `0600`); the same once more; the stamp written over in place; the stamp removed, by a `rename` to `stamp.gone` beside it (`goneStampFile`) — any change is the signal, so a failed rename must not leave the others signing. `look()` reads at most 128 bytes synchronously through one descriptor (`O_NOFOLLOW | O_NONBLOCK`, a regular file only: a link or a FIFO is `'unreadable'` and cannot hang the extension host) and answers `'no'` (the MARK is the one this window last saw or wrote — the bytes and, on POSIX, the inode and the change time, so the old bytes put back are still a change), `'locked'` (it differs — remembered, so one lock is one answer; a stamp that was seen and is gone is a lock too) or `'unreadable'` (also every look while a stamp once seen stays gone: "no stamp" is never "no lock" then, and the next lock in any window writes one again). A window that never knew of a stamp reads "no stamp" as *no* only while nothing lies at `stamp.gone`: a removed stamp there is a lock that was made and removed before this window looked (a first lock, then one that could only remove — `noStamp()`; CodeRabbit on #453), `'locked'` once and from then on as for a stamp once seen; a window that STARTS where a removed stamp lies knows that one was made. Not `globalState` or `SecretStorage` (asynchronous, a foreign write arrives by broadcast with no ordering against a local read — the lesson of `windowLock.ts`), and not a file watcher as the road (it may only be late; no decision waits for one). **The writer** is `connectAgentToLock`: this window's windows end FIRST, then the stamp is published, both inside `lock()` — so every road to a lock publishes (*Lock Vaults*, the idle timer, corporate deactivation), and a publish of which every step fails leaves nothing open here and is said as an ERROR with what to do (`othersNotToldError`: the other windows may still sign — lock the vault in each, or close them), beside a log line; a lock told only by a later step is a log line alone. **The reader** is `SigningWindows` (`sshAgentWindows.ts`): EVERY read of the book goes through `looked()`, which asks the signal first and, on `'locked'`, does exactly what a lock here does — `allowWindows.endAllWindows` (every window gone, `lockEpoch` + 1, also with nothing open, so a prompt on screen is fenced: `fenced-lock`, signed once, no window). The decision follows the look with nothing of that window in between, so no signature waits for a message or a timer: a request whose look starts after the publish returned is not covered. A `LOCK_LOOK_MS` (2 s) timer, armed only while a window is open, serves the row, the log line (`every signing window ended: the vaults were locked in another VS Code window`) and the one notice (`lockedElsewhereNotice(keys)`, only when a live window ended). **The second look, the last check.** A covered request awaits between the cover and the signature; The gate's yes is an `Approval` — an object the holder makes when the request arrives (`arriving()`), never the request's bytes or buffer; `SigningWindows.covering(approval, …)` records the lock epoch the request was covered in, and `SshAgentServer` hands the very object `confirm` returned to `stillAllowed(key, approval)` → `uncrossed(approval)` as the last thing before `signed()` (`signUnlessLocked`; an approval the holder did not make, and a gate's answer that is not an object, are refused): a lock published — or made in this window — after the cover and before that check's read of the stamp began refuses the request (`REFUSED a signature with "<key>" — the vault was locked before the signature was made`). A request a person answered is not held to the epoch (O3: one signature). **What is promised, and the accepted residue:** a request is refused when its last check SEES the lock, and the check sees every lock published before its read of the stamp began; a check that had already begun (it opened the stamp as it was), and a request that passed it, may still complete — another window is another process and can publish while this one reads, or between the check and the signer. No cross-process lock is built and no time bound is claimed; a lock inside one window never stopped a signature already being made (E2.1). **Fail closed, only where something is open (Q5):** `'unreadable'` ends the open windows and warns once per episode (`lockSignalUnreadableWarning`); with nothing open it changes nothing, so a repaint cannot start a repaint. A window that could not read the stamp at start treats the first readable stamp as a lock. A missing file is "no lock yet", not an error. **B closed, crashed or busy:** windows live in memory, so a closed or crashed B has none; a busy B decides nothing until its event loop runs, and then looks first. **No false signal:** the stamp is compared, never parsed — anything that can write the folder can end windows (a nuisance, never a grant), and nothing a reader does opens one. The cost of comparing the file and not only its bytes: on POSIX a touch or a restore of the stamp ends the windows as a lock would, and the notice then names a lock nobody made. **A process that runs as the person** (the security review, 2026-12-06) can write the folder. Closed: the old bytes put back, the stamp removed, a link or a FIFO in its place. Open, accepted: Windows compares bytes only; a window that never knew of a stamp cannot tell "none yet" from "deleted, together with what a removal leaves"; the folder above the stamp can be swapped; such a process reaches the agent's socket by other roads anyway. **What it does not do (the defaults, each in one named place):** the other windows' vaults, forms and bridges are NOT locked (Q2 — the signal has one reader, wired in `connectAgentToOtherWindows`); *Ask for Every Use Again* stays per window (Q3 — `SshAgentManager.endWindows` publishes nothing, `WINDOW_RISK` says "in this VS Code window"); the reach is the VS Code profile on this computer (Q4 — `LOCK_REACH`/`LOCK_REACH_OF_PROFILE` in `sshAgentTexts.ts`; another profile, another VS Code build or a Remote host has its own `globalStorage`); a window still running a build without #270 neither publishes nor looks — the help and the CHANGELOG say *reload every VS Code window* (Q7). **Limits:** drafts older than 60 s are swept at start (`sweepDrafts`); after a publish that could only remove the stamp no window keeps a signing window until the next lock writes one — also a window started meanwhile; on a network or synced storage folder a rename may show late to every read, and the 2 s timer does not bound that delay (each look reads the same late folder); nothing of this was run on Windows. Tests: `lockSignal.test.ts` (G), `replaceFile.test.ts` (R), `sshAgentWindows.test.ts` (K1–K7, K5 = a syntax-tree scan that `this.book` is touched only at the listed SITES), `sshAgentServer.test.ts` (V1–V2), `sshAgentLastCheck.test.ts` (S1–S4: a scan of the road from the last check to `crypto.sign` for an `await`, a timer, a callback), `sshAgentLockElsewhere.test.ts` (X1–X19: two module graphs over one real storage folder, `vaultLockRig.ts`), `sshAgentLockElsewhereWire.test.ts` (through the real server — X20: a login with an OpenSSH certificate, #279, has no road of its own, so the covered one is refused at the last check and the next one asks; X21: a request marked as forwarded or unreadably, #271, never rides the login window, the 10-minute window that covers it ends at a lock elsewhere, the covered one is refused at the last check and the next one asks), `sshAgentWords.test.ts` (R-c — English texts only — and M), `sshAgentHelp.test.ts` (H3, H3b, H3c: in five languages each article holds a sentence naming the lock and the profile), `ssh-agent-itest.cjs` section 14 (two real PROCESSES, a real `ssh-keygen -Y sign`, the controlled race) |
| **A served key follows its entry: deleted, trashed or replaced, it leaves the agent** (#257) | Before #257 only the two menu commands told the agent anything, so a key whose entry was deleted, trashed or given another key kept signing from memory, with its allow window. **One road in:** `StorageManager.touch` — the function every local write of a profile ends in (`saveNodes`, `putSecret`/`dropSecret`, `removeAccount`, `wipeAccountData`, `applyBundle`) — emits `{ accountId, entityId?, whole? }` (`profileChanges.ts`, `vscode`-free; ids, never a value; a listener that throws fails no write and stops no other listener, and its failure goes to the reporter it subscribed with — the agent's own link lets every key go on a failure it did not catch), `setPrivateKey`/`deletePrivateKey` name their entry, `applyBundle` (sync, restore, import) compares only the private-key slots with the keychain (a value that did not differ is not written; every other kind is written with no read first) and names each private-key slot it wrote or dropped right after doing so (`storeSecretMaps`, `dropAbsentKinds`), and is bracketed by `apply: 'begins'` (before its first write) and `apply: 'ended'` (in a `finally`, so also after an apply that failed): a key it retires is revoked at once, but read again only at the end, with the entry's details as the apply left them — an apply that writes a key in the clear AND puts its entry under a PIN never has it served without the PIN; the brackets are this window's own, so for ANOTHER window's apply a served key also remembers whether its entry was PIN-protected when it was loaded (`LoadedKey.pinProtected`), and a tree event that finds the entry under a PIN it was not loaded under retires it and reads it again with the current details (refused for its PIN) — until this window's tree catches up, such a key may be served from plaintext already in the keychain (a known limit) — so a sync that did not change a key tells the agent nothing about it (its window stays), and one that fails still ends — `wipeAccountData` (a removal a killed window left half-done, finished by a later sweep) says `whole`, and the `SecretStorage` listener forwards every keychain write (`secretKey`), this window's own included — and the reconciler walks the keys for such a word alone only when it is the private-key slot of a served or waiting key — placed by name (`isPrivateKeySlot`), then by the agent's slot index (`SlotStamps.served`/`retired`/`serves`, fed by `serve` and `retire`), with no array of the served keys built (every other secret changes often and says nothing about a key). A bundle apply compares with the keychain only the private-key slots; every other kind is stored with no read first, and every private-key slot the bundle drops is told after its deletion has completed, whatever it held and with no read of it first (a read of the old value that began before the delete landed, or after another window stored a key the apply never saw, ends stale). `connectAgentToStorage` (`sshAgentWiring.ts`) subscribes `SshAgentManager.reconciler` (`sshAgentReconcile.ts`, `vscode`-free). **Fail closed, in order.** (1) *Before any `await`:* an entry that is gone or in the Trash (`isInTrash`) is unloaded — a trashed one also loses its `sshAgent` mark, as *Remove from SSH Agent* does, and *Restore* serves nothing; a served key whose own slot may have been written is **retired** (`SshAgentManager.retire`: revoked, out of the served list, the agent kept running), so a request that arrives while the stored key is read again is answered by no key. (2) One chain per KEY (a slow or failing key never holds another; a rejected task is logged and never breaks its chain; the chain runs in the async context the reconciler was made in, so its mark-clearing write takes its own turn instead of nesting in the lease of the writer whose event started it) reads the slot through the same `automaticOpenerFor` that `load` uses — never a prompt, no new kind of secret read, and only for a key whose own slot was named — within a named bound (`READ_TIMEOUT_MS`; on expiry the key is let go like a failed read, and unloaded so a late answer is refused): **whatever key is found there is served as a new generation with NO allow window**, the same fingerprint included — a window was a person's answer about the key that was there, and a lock or *Ask for Every Use Again* during the read must not be undone by it — and the person is told when the key differs or a window ended; **a key that cannot be served without asking** (cleared, not a key, PIN-sealed) is let go, its mark cleared, and the person told, with the reason in the log. (3) A read that throws lets that key go too: a key whose stored value cannot be verified is not served. **`load` is checked at the moment of `serve`** (no `await` between): the entry is still there and outside the Trash, and neither THIS key's slot (`SlotStamps`, per account and entry, plus whole-profile changes and unloads — writes to other keys do not count), nor the agent's window, changed since the read began — a key read before a delete, an edit or a *Remove from SSH Agent* (which also drops the waiting re-read) is never served; the refusal says `changed` and the reconciliation reads again, up to three times. A key removed while the agent's socket was still opening is not reported served: `load` compares the generation it served with the key's generation after `listen`, and refuses ("removed from the SSH agent while it was starting"); a socket that opened with no key left is closed and never published (`publish`). **A signature checks the entry too:** when it is asked AND again right before it is made (after the prompt and any queue wait), the key's entry must still be in the vault and outside the Trash, which closes a Trash move another window made without waiting for the sync poll, also one made while the prompt was open; and an answer that opens a window (*Allow for 10 minutes*, *Allow longer…*) checks the entry BEFORE the window is saved, so no window opens, not even for an instant, on a key trashed meanwhile. **An old read that times out** unloads a key only while it still owns the reconciliation AND no load served the key after that read attempt began (the attempt notes the served generation before it reads), so a key the person removed and added again, or added again while the read hung, is left alone; without a later load the timeout still unloads, which refuses the read's late answer. **The window closing is a cancellation:** `SshAgentManager.dispose` calls `KeyReconciler.stop`, which drops the waiting reads, so a read that ends afterwards (refused: the agent is closed) clears no mark and says nothing — the key is loaded again at the next start; a refusal of an UNUSABLE value is as stale as a key (the slot stamp is checked before either answer), and the write that clears a mark after a Trash move or a failed read waits in the key's chain and runs unless a key is served from the entry by then (a restored entry's mark still goes: nobody chose Add; a key added again keeps its new mark); a write that names one key's slot re-reads only that key; the notice for a key let go says *Fix the key* when its new value cannot be used, that it needs its PIN and to use *Add to SSH Agent* when the entry or the value is under an entry PIN (the refusal carries `pin`, from the automatic opener's own test, `pinFieldRefusal`), and *Try Add to SSH Agent again* when the read could not be checked. **Said once per event:** an account's removal (its keys go because the account is no longer listed) and several entries going together are told in one notice; one entry deleted in this window is silent, and one this window was not told of — another window's write found by a look (a `foreign` change), or a signature refused for it — is told too (#439). `loadMarked` skips the Trash (another machine may have trashed the entry with the mark on); its loop is `loadMarkedKeys` in `sshAgentReconcile.ts`, which says a failure once, in the log. A rename, a note, a move to another folder and the mark itself change the node but not the slot: nothing is read, nothing is unloaded. **Another window's tree write is found by looking:** a Trash move or delete made in *another* VS Code window changes only the tree, and the memento has no change event, so this window hears it when it next looks — the agent before it answers a key listing (`REQUEST_IDENTITIES`, also the lookup of a sign request: the server's `keys()` is `servedNow`) and before every vault check of a signature (`checkAgainstVault`), through `SshAgentManager.lookElsewhere`, which `connectAgentToStorage` sets and `lookOnce` runs one at a time (synchronous, so the listing never shows the key; a few memento reads when nothing moved); *Refresh* (`refreshView` in `viewRefresh.ts`, the command's whole body) and the START of every sync cycle (before a locked vault or a missing location ends an account's cycle) — all call `StorageManager.catchUpWithOtherWindows`, and `changeToken` the same for its account: a tree, tombstone or horizon value that is not the one the last look saw (`foreignTreeWrites.ts`) is `touch`ed as a `foreign` tree change, and an account a look saw before, or one a served key belongs to (the agent's look passes them), that is no longer listed is `touch`ed once as `foreign` and `whole` — another window removed it, and its keys go with the account-removal notice (the change token's look at one profile says nothing of removals); which the reconciler judges like any tree change (an unrelated write unloads and reads nothing) — the key is let go then, with its notice (#439, `sshAgentOtherWindow.test.ts`). The tree view needs no such look: it reads the memento afresh, so before #439 *Refresh* showed the Trash move while the agent still served the key. With auto-sync off and no *Refresh*, the next listing or signature request looks, so no timer is needed (the server's `keys()` is synchronous and asked before every answer); the next start never serves it either; the cross-window signal #270 built carries LOCKS only (a stamp file, the row above), no tree change; a signature asked meanwhile is refused (above) — but only while the entry is still in the Trash. If the other window trashes the entry and restores it before this window next looks, this window sees only a tree change: the key was not changed, so it is not read again and stays served with its allow window, which can then last until it ends, the vault locks or the agent restarts. Keys also stay loaded across a vault lock and a corporate deactivation, by the E2.1 decision. Tests: `sshAgentUnloadsChanged.test.ts`, `sshAgentReplacedKey.test.ts`, `sshAgentSyncKeepsKeys.test.ts` and `sshAgentEventRoads.test.ts` (the real storage and manager over `wireSshAgent`), `sshAgentReconcileChains.test.ts` (the reconciler's order, bound and context, over fakes), `profileChanges.test.ts`, and `sshAgentSlotRoads.test.ts` (the sweep, over the TypeScript syntax tree: every site in a non-test source, subdirectories included, that builds a private-key slot's key or calls the storage's slot writers is listed by its identity — the function it sits in and the call as printed — with its file's reason, so a call replaced by another in the same file is red too) |
| **A prompt budget per key — six modals in ten minutes, then a pause** (#260) | The cap above stops prompts piling up; it does not stop them coming one after another. Any process that reaches the agent — a local one, or a remote host the agent is forwarded to (a forwarded request is marked since #271, and is still asked about like any other outside a window) — could ask, get a modal, ask again, until a tired person allowed one. `sshPromptBudget.ts` (pure, no `vscode`) gives each key (`entityId`; a key, not a window or a process, because the key is the one thing a request reliably names) `SSH_PROMPT_BUDGET = 6` modals in a sliding `SSH_BUDGET_WINDOW_MS` (= `ALLOW_WINDOW_MS`, ten minutes, the answer that relieves it), counted with the same bounds as the broker's `SlidingWindow` (`aliasThrottle.ts`, which admits five per minute for its own modal). Six is what a person who never opens a window needs for a burst of their own (each `git push` signs and logs in), and a seventh in ten minutes is the moment to answer *Allow for 10 minutes* — the notice says so. **What counts** is a modal SHOWN, whatever its answer (Deny, a timeout and an orphaned modal count too; an answered prompt is the fatigue itself): `turnStarted` asks `pauses.admit` FIRST and counts `pauses.shown` right before the modal. So a request a window covers (decided at arrival or in `beforePrompt`), a request refused by the cap, the orphan slot, a gone client, a moved generation or the time floor never reaches the budget — never counted and never refused by it; a too-late waiter can neither start a pause nor restart its quiet minutes (coai plan gate, finding 1). An open window is never made worse. **Past the budget the key PAUSES:** every request that would need a modal is refused without one; the pause's FIRST refusal writes one log line (`budgetPausedLine`, *"prod": 6 signing prompts in 10 minutes — further requests are refused without a prompt until Resume Prompts is pressed or nothing asks for 10 minutes (one line for this pause)*) and offers one non-modal notice with one button, **Resume Prompts** (`budgetPausedNotice`, the name through `displayText`; `SshAgentVoice.offer`). Later refusals in the pause say nothing more; the server's own `REFUSED a signature` line still comes per request. **A pause ends** on: the notice's button, which resumes only THAT pause while it is still active — each pause has an episode id, so a notice left from a pause that ended by quiet, or from before Remove and Add, does nothing (coai plan gate, finding 0); the click counts as presence and is logged (`promptsResumedLine(…, 'pressed')`); ten minutes in which no request reached the budget — a refused request restarts them, so a process that keeps asking keeps the pause; the line is written when the next request finds it ended (`'quiet'`); `unload` (Remove, a deleted or replaced entry) — `pauses.forget`, so Remove + Add starts afresh; and `dispose` (`pauses.clear`). A lock, an *Allow* answer and the same key served again do not end it. The clock is the manager's monotonic one. **`sshAgentVoice.ts`** (#260) holds the agent's log (`log`), its information messages (`tell`), the notice with a button (`offer`: the press runs only while the window is open, a failure is logged) and the covered and unrecognised lines — moved out of the manager, which had reached its size limit. **The budget is an immutable value** (coai code round, finding 0): every `PromptBudget` operation takes the monotonic time and returns a new budget (or the same one), never changing the one it was called on; `PromptBudget.EMPTY` is the start. **`sshPromptPauses.ts`** (`PromptPauses`) is its holder: it keeps the latest value and replaces it after each call, and does what a verdict means (the line, the notice, the `quiet` line), so the manager only calls `admit`, `shown`, `forget` and `clear`. **A way back that outlives the notice** (finding 1): a closed notice must not leave a pause only quiet can end while an autofetch keeps it alive. *Resume SSH Agent Prompts* (`credSshManager.resumeAgentPrompts`, `sshPromptsCommand.ts`, registered by `wireSshAgent`) is in the Command Palette — it resumes the one paused key, offers a pick among several, says *No key in the SSH agent has its prompts paused.* when none is — and on a paused key's row (`:promptspaused`, the context menu). It ends the key's CURRENT pause (`resumeCurrent`; presence; *"prod": prompts resume — Resume SSH Agent Prompts was used*). The row says *prompts paused* in its grey description (`entityDescription`; the tree's `promptsPaused` hook, set by `connectAgentToTree` from `SshAgentManager.promptsPaused`); the holder tells `onWindowsChanged` when a pause starts or ends, and one timer (`nextQuietEnd`, the first ACTIVE pause) repaints the row when a pause ends by quiet with no request to notice it. Tests: `sshPromptBudget.test.ts` (P1–P13), `sshPromptsCommand.test.ts` (R1–R6, W1), `vaultKeysLock.test.ts` (W5, through `wireSshAgent`), `treeRowText.test.ts` and `treeProviderPasswordFlag.test.ts` (the token, the description, the menu), `sshAgentManagerBudget.test.ts` (B1–B18, through the real manager; the rig's information messages record their buttons and answer from `infoAnswers`), `sshAgentTexts.test.ts` (T1–T3), `sshAgentHelp.test.ts` (H1: every help language names *Resume Prompts* and both numbers; H2: and *Resume SSH Agent Prompts*), and the itest section *prompt budget* (`itestPromptBudget.cjs`: seven real `ssh-keygen -Y sign` requests, the seventh refused with no modal and the notice raised, its button pressed, the next request asks and signs). Plan: [PLAN_ssh_prompt_budget.md](PLAN_ssh_prompt_budget.md) |
| **A long login window never covers a request marked as forwarded** (#271) | Before #271 a login window of 1 to 12 hours covered every SSH login with the key, so a remote host the agent was forwarded to (`ssh -A`) could log in with it anywhere, unasked, for the whole window. **The mark.** An OpenSSH client 8.9 or newer (`SESSION_BIND_SINCE`) sends the agent the `session-bind` extension (message 27, OpenSSH `PROTOCOL.agent` §1: name, host key, session identifier, signature, one byte `is_forwarding`) — with the flag 0 before it uses the agent for a login of its own, and with the flag 1 as the FIRST frame of the new agent connection it opens for a forwarded channel, before it relays a byte from the remote host (`clientloop.c`, `client_request_agent`). Measured on OpenSSH 10.2 (2026-12-06) with a logging proxy in front of a real `ssh-agent`: connection 1 bind flag 0, identities, sign; connection 3 (the forwarded one) bind flag 1, then the remote `ssh`'s own bind flag 0, identities, sign. **The reader** (`readSessionBind`, `originAfter` in `sshAgentProtocol.ts`, pure): strict — the exact name, three strings, one flag byte, nothing after it; any flag that is not zero is forwarding, as OpenSSH reads it; a frame that says it is the bind (or an extension whose name cannot be read) and cannot be read to its end is `malformed`, which makes the connection `unreadable` (fail closed: refused a long window exactly like a forwarded one, but never CALLED forwarded — who sent a cut, crafted or newer-format bind is not known; the security review's Low 1). The four origins are `SIGN_ORIGINS`; a connection only moves up `unmarked` → `bound` → `unreadable` → `forwarded` (`ORIGIN_RANK`). **Nothing is verified:** the signature proves which server a key exchange was with, not who made it, and nothing is granted on a bind — a mark can only take a long window away, so a forged one only makes its sender be asked. For the same reason a bind with the flag 0 (`bound`) is NOT proof of a local program and is treated like no mark. **The connection** (`Connection.note` in `sshAgentServer.ts`): the mark is taken synchronously in `dispatch`, before the frame is handled, so a request behind a bind in the same chunk already carries it; it never comes off (the remote `ssh` adds its own flag-0 bind next); it belongs to one connection; the request is handed the origin of the moment it ARRIVED. One log line per connection for each mark it comes to carry (*a connection was marked as forwarded by its ssh client (agent forwarding)*; *a connection sent a bind that could not be read — no long window covers its requests*), written inside the async chain, so a sink that throws becomes that frame's FAILURE and cannot unmark anything. The bind is still answered FAILURE, like every extension (the client notes that at `debug2` and goes on; SUCCESS would need the signature verified — question Q3 of the plan). **The road** (one, held by `sshAgentOriginScan.test.ts`): `confirm(key, purpose, data, signal, flags, origin)` — `origin` REQUIRED, so a caller that forgot it does not compile — → `arrivalOf` → `longWindowClaim(purpose, sha1, origin)` (`agentConsent.ts`), its ONLY production caller. A login whose origin is not in `ORIGINS_A_LONG_WINDOW_COVERS` (`unmarked`, `bound` — a closed set of what IS covered, so an unforeseen origin is refused) gets the claim `forwarded-login` when its origin is `forwarded`, and `unreadable-login` otherwise (`refusedClaim`: an unreadable mark, and any origin nobody foresaw — nothing is said of them that is not known); `coveringAt` asks the login scope only for the claim `login`, so the gate, a request that waited behind a prompt (`beforePrompt`) and the offer all follow; `NO_OFFER` gives *Longer windows never cover a request that ssh marked as forwarded* in second place and *Longer windows never cover a request whose connection sent a session mark that could not be read* in third, both before SHA-1 and the lock. The prompt of a forwarded request (whatever it signs) carries a paragraph of its own, *Forwarded request: the ssh on this computer marked it as passed on from a remote host (agent forwarding, -A).* (`FORWARDED_REQUEST_LINE`; it names no host, since the host key in a bind is not verified), and every forwarded request is one log line at arrival (`SshAgentVoice.noteArrival`), covered or asked. A request of an `unreadable` connection carries, in the same place, *Unreadable session mark: this connection sent a session mark that could not be read, so it is asked like a forwarded request.* (`UNREADABLE_MARK_LINE`) and never the forwarded line, and has an arrival line of its own. **A 10-minute window still covers a forwarded request** — it is the person's own short answer, and *Allow for 10 minutes* on a forwarded prompt opens that window and no login window. **The limit, said in every text (the plan round's finding 0):** the exclusion is exactly as strong as the mark. An `ssh` older than 8.9, another client, and an agent socket passed on by other means (`ssh -R` of the socket, a container mount, `socat`) send no mark; such a request is `unmarked`, exactly like the person's own tools (`ssh-keygen -Y sign`, `ssh-add`, an older `ssh`), and a long window covers it. **Defaults with a named place:** Q1 (unmarked is covered) is `ORIGINS_A_LONG_WINDOW_COVERS`; Q3 (the bind is answered FAILURE) is the comment in `SshAgentServer.handle`; Q4 (no window pinned to one destination host) is the claim `forwarded-login`; Q5 (the prompt names no host) is `FORWARDED_REQUEST_LINE`. **Not verified:** that Win32-OpenSSH sends the bind over the named pipe (the owner's hand check), and the WSL relay with a real `ssh -A` (the relay copies bytes and was read, not run). Tests: `sshSessionBind.test.ts` (15, one fixture is a frame a real `ssh -A` sent), `sshAgentServerOrigin.test.ts` (13, a real socket), `sshAgentManagerForwarded.test.ts` (F1–F8, F6b, U1, U2), `sshAgentManagerForwardedWire.test.ts` (W1, W2: that captured frame through the REAL server into the REAL manager, on every OS the unit suite runs on — the security review's Low 2; W3: a certificate login on that road), `agentConsent.test.ts` (+8). **A certificate login (#279) follows the same rule:** the claim reads the purpose's kind, and a certificate login is an `ssh-login` (with `certificate: true`), so with the origin `forwarded` it is `forwarded-login`, with `unreadable` `unreadable-login`, and with no mark the login a long window covers — nothing in the claim reads `certificate`, and the two tests named here hold it, `sshAgentTexts.test.ts` (F1–F7), `sshAgentOriginScan.test.ts` (the road), `sshAgentHelp.test.ts` (H7–H10 and H8b, five languages), `entityFormPage.test.ts` (+2), and section 13 of `scripts/ssh-agent-itest.cjs` (a real `ssh -A` through two `sshd -d`) |
| **An open window is on the key's row, and *Ask for Every Use Again* ends it** (#197 E2.2, S8/I3) | **The manager.** Every replacement of the book goes through one method, `SigningWindows.set(next, at?)` (a private `setWindows` of the manager until E3.1): a NEW book is a change → `onWindowsChanged()` (a field with a no-op default, set by the wiring, silent after `dispose()`), and the **expiry timer** is armed again for whatever is nearest to ending — `nextExpiry(...)` clamped to `EXPIRY_LOOK_MS` (five minutes, so a wall clock that jumped is noticed within five), `unref`'d through `unrefTimer` (`withTimeout.ts`); on fire `withoutExpired`, then arm again (the same book when nothing ended: no repaint). A book that still holds a window `nextExpiry` no longer sees (a clock jump ended it) is armed with delay 0, so the entry is dropped and the row repainted at once (review L2). With no window open it reads no clock — the gate counts reads (*one reading of the clock at the click*) — and `openWindow` hands its own click reading in. `windowsFor(accountId, entityId)` answers what the GATE would honour for the loaded key with that `accountId` (else `{}`), on both clocks — never the raw `open` map and never `keyFences` — with each window's `until` replaced by where it ends on BOTH clocks (`withEndOnBothClocks`, the earlier of the wall deadline and the monotonic end), so a row never promises more than the gate honours after a wall clock set back (review L1). `endWindows(entityId)`: `had` = that is non-empty; the key's fence moves **either way** (I3: an answer being given right now opens no window, `fenced-key`); it logs `Ask for Every Use Again: …` and returns `had`. **A fence alone is not an open window** — a loaded key always has a fence entry. Like `endAllWindows` it never revokes or unloads a key. **The row** (`treeRowText.ts`): `entityContextValue(…, signWindowOpen)` adds `:signwindow` to a key row; `signWindowLabel(windows, now, offset)` → *signs without asking until 12:10* (`all`) and *logins without asking until 18:40* (`login`), joined with `  ·  `; `entityDescription(…)` owns the whole description join; `clockUntil` (`requestTime.ts`) prints the end rounded UP to the minute, with `tomorrow` across local midnight. `treeDataProvider.ts` gets one non-optional hook field with a default, so `entityItem` stays at complexity 3, and stays under 800 lines. **The wiring** (`sshAgentWiring.ts`, `connectAgentToTree`): `onWindowsChanged → provider.refresh()` and `provider.signWindowLabel`, both driven through `wireSshAgent` by `vaultKeysLock.test.ts`. **The command** `credSshManager.askEveryUseAgain` (`commands/agentCommands.ts`) resolves the SAME key row as add/remove through one helper, `keyRowOrWarn(target)` (a click that is no node is ignored; a dangling reference gets the same *no longer in the vault* warning from all three — Remove used to return silently; `detailedNode` / `KeyRow` live in `commandTargets.ts`), and tells the person *"name" asks for every use again — the key stays loaded.* or *"name" had no open window — every use already asks.*; no `mutated()`. `package.json`: `$(circle-slash)`, a row button (`inline@2`) and a menu entry (`2_actions@13`) on `viewItem =~ /:signwindow/`, and `commandPalette` `"when": "false"`. The signing prompt says what ends a window. Tests: `sshAgentManagerRow.test.ts`, `vaultKeysLock.test.ts` (+6), `treeRowText.test.ts`, `requestTime.test.ts`, `addKeyToAgentReference.test.ts` (+3), `treeProviderPasswordFlag.test.ts` (+1). **E3.3:** the row and `endWindows`' `had` ask `windowsFor` → `liveWindows` → `scopesFor(loginLive(), autoLockMinutes())` — the widest set the gate would honour for any request now, so the row shows *logins without asking until 18:40* for a login window and never one the gate would refuse; never `scopesFor(false, …)` or `ALL_ONLY` there (both are `['all']`, and the row would never show a login window). A change after `dispose()` tells the row nothing (`sshAgentManagerRow.test.ts`) |
| **One prompt per key at a time — the turn, the slot, the orphaned modal** (#197 E2.3, S6/I9/D3) | `consentTurns.ts` (pure, no `vscode`) decides WHO is shown a modal and WHEN; the manager's `turnStarted` is what happens inside. `confirm` keeps its arrival reads and its covered check before any `await`, then `turns.take(entityId, signal, work, before, queued)`. **A queued request is visible (coai code gate):** `queued` is the hook `ConsentTurns` calls once for a request that is ADMITTED behind an open turn (never the first, never a refused or already-gone one), and the manager answers it with ONE agent-log line per waiter, through `log` (so silent after `dispose()`), never an information message — *"prod": waiting behind the signing prompt already open for this key — it is asked when that one is answered (refused if it waits past 5 minutes)* (`queuedLine` in `sshAgentTexts.ts`; the bound is the fixed `durationText`, counted from arrival). **The queue** is `keyedQueue.ts` (extracted from `OneUseLane`, which now stands on it too): one job per key, advancing when the job SETTLES, on failure as on success; a key with nothing in flight starts its job synchronously, so the first prompt is on screen before `confirm` returns its promise (a lock or the row button used the instant afterwards crosses it). `beforePrompt` is the `before` hook `ConsentTurns` asks FIRST at a turn's start, with `waited` SAID by the queue (never inferred from the time left — a frozen clock leaves a waiter the whole bound): the key is still the same generation, and a window an earlier turn opened covers the request; the window book is re-read with fresh clock readings only for a request that WAITED (one that did not was checked at arrival, microseconds earlier — and the gate's *one reading of the clock at the click* test counts reads). **The cap** counts waiters only — 1 open turn + at most 3 waiting; the fifth request is `full` at once and never shown later, with one log line per open turn however many are refused — "one line per burst" means the MANAGER's reason line (`outcomeOf` writes it for the `first` refusal only); the server's per-request `REFUSED a signature` line predates E2 and still comes once per refused request. **The retention cap (#197 feature gate, 1.16.0):** a gone waiter frees its place at the waiting cap at once (C6), but its job stays chained in `KeyedQueue` until the open modal settles, so a local program that asks for a key and hangs up in a loop could grow that chain without limit for up to the 5-minute bound. Each `KeySlot` now counts `retained` — jobs that joined the queue and have not RUN yet, live waiters and ghosts alike; it rises at `enqueue` and falls when the job runs (`drained`, a no-op for a gone waiter), and a request that would take it past `MAX_RETAINED = 32` (about ten times what real use holds — ssh and git are request/response) is refused `full` at once, with the same refusal and log path as the waiting cap. The slot is `idle` only when `retained` is 0 too, so a ghost that is the last thing a key holds releases the key when it drains (C16, C22); `retained(key)` is a read-only hook for tests and decides nothing. **The time left** is measured from ARRIVAL on the manager's monotonic clock (never the wall clock): the modal says `Unanswered, it is refused after {left}.`, and a request that WAITED and has less than `promptFloor(bound) = min(15 s, bound / 20)` left is refused at its turn (`too-late`) without a modal — but only AFTER `before` had its say, so a waiter that a window already covers signs silently instead of being refused for want of time (E2.3 review F5). The time is told by `timeLeftText`: rounded DOWN (30 s left never reads *1 minute*) and in seconds below two minutes (*45 seconds*); the fixed bound in the log and the stale message keeps `durationText`. **The slot (G0)**: a turn holds its key from its start until its `work` SETTLES, not until its outcome is decided — VS Code cannot close a modal, so a turn that ends first (the bound ran out, the client's connection closed) leaves an ORPHANED modal; the request is refused at once, every request already waiting for that key is refused at that moment, and every new request is refused AT ONCE (`orphaned`: one log line and ONE non-modal notice per orphaned modal, *A signing prompt for "prod" is still open from an earlier request — answer or close it.*). **The stale click (R1)**: `askSigning` (`sshSignPrompt.ts`; `askToSign` in the manager until E3.1) awaits the modal to its END, so it is the watcher — a label that comes back after the turn ended (`turn.aborted`) signs nothing, counts no presence, opens no window, and says *That signing request had already been refused …* (Escape is not a click and says nothing). **The answer is applied INSIDE the turn (R4)**: after the modal resolves, the same synchronous continuation checks `turn.aborted` and applies the decision (presence, `openWindow`) before returning, so the next turn's re-check always sees the window — by construction, not by counting promise hops. At turn start, in order: `before` (the key is still the same generation — E1.2's judgement, *removed or re-added while the request waited*, no prompt — then a window an earlier turn opened covers it), the floor, then the ticket — taken NOW, so a lock while a request waited does not fence the answer given after its prompt is shown. **Crossings** (`fenced-lock`, `fenced-key`) still allow the one signature and open no window; `tell()` — the one door for information messages, silent after `dispose()` — now says so (*The vault locked while you were choosing — …*, *Ask for Every Use Again was used while you were choosing — …*). **The server (`sshAgentServer.ts`)**: `confirm(key, purpose, data, signal, flags)` (the fifth argument since E3.3) — one `AbortController` per connection, aborted on `close`, so a program that has gone leaves the queue; frames are still DISPATCHED at once (two prompts on one socket open together) but each reply promise is caught at dispatch (`failed` → logged FAILURE, *the agent could not answer a request: …*) and the WRITES are chained in arrival order, so a client that matches replies by position gets them in order and a rejection behind a held reply is never unhandled; the chain ends in a catch that closes the connection (a log sink that throws inside `failed` gives up the connection, never an unhandled rejection). **The backlog is bounded (security judgement F1):** a connection holds at most `MAX_PIPELINED_REPLIES = 32` replies not yet written — OpenSSH is strictly request/response — and the next frame is refused with *refused a pipelined backlog and closed the connection* (once), `socket.destroy()`, which also abandons the connection's open prompts (their signal fires: `gone`); without the cap one open prompt plus a flood of 5-byte requests grew the held replies without limit. **Write-side backpressure:** `write` pauses the socket when `socket.write` reports a full buffer and `'drain'` resumes it, so a client that stops reading is not read from either. `KeyedQueue` is re-entrant on an idle key (its place is taken before the job starts), and `ConsentTurns` drops a decided request's closures (`FORGOTTEN`) so its request data is not held until the open modal settles. `dispose()` calls `turns.clear()`: every open turn and waiter resolves `gone`, nothing is logged or shown afterwards. **Reviewed and accepted (Fable security judgement, Opus review):** **F3** a second socket can learn whether a prompt is open for a key (a request for it is refused at once with FAILURE instead of waiting) — the price of the orphan cap, accepted; **F4** one orphaned modal starves its key until the user closes it — inherent (VS Code cannot close a modal), the notice is the mitigation, accepted; **L2** (whole-epic review) removing the LAST key while a prompt is open and another request waits can show the orphan notice and then the *"its program had gone"* wording of the stale-click message, and the cap's hang-up gives the same wording — it is wording only, nothing is ever signed, accepted. The `timed-out` log line (*no answer in {bound} — refused …*) quotes the BOUND, not the time the request really waited. Tests: `sshAgentManagerTurns.test.ts` (T1–T20, T12b and the three R4 variants), `consentTurns.test.ts` (C1–C22), `keyedQueue.test.ts` (K1–K7, K4b), `sshAgentServer.test.ts` (S1–S6, S4b), `sshAgentTexts.test.ts` (the two duration texts). **The slot covers the list (E3.3):** the list is the turn's second dialog, so the slot is held until `work` settles, which now includes the list; when the bound (or a gone client) ends the turn while the list is up, the turn is CLOSABLE (#280): the work declared the list with `Closing.whileClosable` (the third argument of `Work`; the flag is set for the list only and cleared in `finally`, also when the list rejects; the modal is never declared, so a turn that ends at the modal orphans as before), `ConsentTurns.end()` reads the flag BEFORE it aborts and does NOT orphan — the abort CANCELS the list's token (it asks VS Code to close the list; that VS Code does is not observed by any test), queued requests stay queued, a request arriving meanwhile is queued too, and the slot frees when the list's promise settles and `work` with it, so the next request is asked after that, with no orphan notice. The ceiling on that wait is `CLOSE_GRACE_MS` (2 s, the constructor's fourth parameter): a list whose promise has not settled by then orphans the slot as a modal does, and the waiters are refused `orphaned` with the notice at that moment; a settled turn clears the grace timer. Nothing signs on this path (the stale check in `afterPick` is untouched). Tests: `consentTurnsClosable.test.ts` (C23–C26c), L5, L5b, L5c in `sshAgentManagerLongerTurns.test.ts`. The real QuickPick's close is not proven by a test (node:test has no VS Code); the owner's hand check is recorded in the plan. The server's `confirm` takes the request's `flags` as its fifth argument |
| **The agent's log: one line per call, closed with the window** (#197 E1.2 review) | `SshAgentManager.log` is the one place every agent line goes through (the server's `log` option included). It passes the message through `withoutControlChars` — the core of `displayText` (below), in `sshAgentProtocol.ts` — so a key name (free text: imports, shares) with a line break cannot write a second line that reads as `SIGNED with …`. `dispose()` sets a `disposed` state and drops the channel: `log` is then a no-op and never makes a channel again, because a prompt that outlives the window (a late answer, a timeout, a modal that rejects) still reaches `log`, and a throw from a disposed channel would otherwise escape the prompt's continuation (since E2.3 the server catches every reply at dispatch, so it would be FAILURE, not an unhandled rejection) |
| **Somebody else's text is shown in the prompt as text** (#197 E1 review) | The prompt carries three pieces of text that a stranger wrote: the login's user, the KEY NAME (an import or a share sets it) and an SSHSIG namespace. All three go through ONE sanitiser, `displayText(raw, max)` in `sshAgentProtocol.ts` (`displayUser` is a thin use of it): `withoutControlChars` (newlines, RTL and zero-width marks → `?`), quote and backslash escaped, cut at `MAX_DISPLAY` (64) characters with `…`. Before it, a key named `x⏎This login is for the server whose host key is …` printed a second line that read as the one line people are told to trust. Tests: `sshAgentManager.test.ts` (*a key NAME cannot forge …*, plain and host-bound; line counts equal a plain name's) and `sshAgentProtocol.test.ts` (*an SSHSIG namespace is the requester's text*) |
| **Every text says what the prompt offers** (#197 E1.4, D5) | The prompt's answers are one list, `SIGNING_BUTTONS` in `agentConsent.ts` (*Allow once*, *Allow for 10 minutes*, *Allow longer…*, *Deny* since E3.3), and `askSigning` (`sshSignPrompt.ts`) spreads it — without *Allow longer…* when `longerOffer` says no — so the help test that loops it cannot drift from the dialog; inserting *Allow longer…* turned that test red until each of the five help languages named it, and the `ssh-agent` article now carries its final wording in all five (button names stay English, CLAUDE.md rule 7). The command reads plain *Add to SSH Agent* (a title that promises a question is false while a window is open); the help articles (`ssh-agent`, `wsl-relay`, `protection`), the READMEs, the walkthrough, the `wslAgentRelay` and `autoLockMinutes` descriptions, the WSL door row and the notices say *once, for 10 minutes, or for SSH logins up to 12 hours* — never "every use asks" (E3.4; `autoLockMinutes` is application-scoped, so its texts and the `protection` article say it is machine-wide and that a lock ends both kinds of window — since #270 in every VS Code window of the profile: `sshAgentWords.test.ts` R-c holds every such ENGLISH sentence to that reach, and `sshAgentHelp.test.ts` H3 shows, in each of the five languages, that each of the three articles holds a sentence naming the lock and the profile together — the four translations are not scanned sentence by sentence, so a second sentence in one of them that said "this window only" would not be seen). **The three sentences that lived inside code are exported constants** in `sshAgentTexts.ts` — `RELAY_ROW_DETAIL` (`agentDoors.ts`), `KEYS_SERVED_NOTICE(count)` (`sshAgentWiring.ts`), `AGENT_SERVED_NOTE` (`commands/agentCommands.ts`, line-neutral at 798: the import costs what the shorter message gives back) — so a test reads strings, never source text. **`sshAgentWords.test.ts` reads user-facing strings only** (help fields, README/walkthrough paragraphs split at blank lines and per table row or list item, `package.json` descriptions, the constants — never code comments): R-a (a field naming *Allow for 10 minutes* names *Allow longer…*, three articles × five languages), R-a+ (`protection` names both window answers in every language), R-b (an English unit that names the 10-minute window — `/\b10[- ]minutes?\b/`, which also catches the *10-minute* of `package.json` that the plan's `10 minutes` would have let pass vacuously — also names *Allow longer…* or *12 hours*), their companions (each scan is fed the old sentences it was written for and must see them; every scan first asserts it read something), the auto-lock texts (*machine-wide*, SSH windows), and a guard that *Allow longer* is never spelled with three ASCII dots anywhere (`src/**/*.ts`, the help, both READMEs, the walkthrough, `package.json`, the itest). While a window is open any process that can reach the agent signs with that key silently, and the WSL relay widens that to every process in the distribution (said in both help articles). **Left alone on purpose:** the CLI door row (it asks every time — a fresh grant per call) and the binary's own help text (`CommandLine.cs` in `src_cli`), which shipped on its own as `cli-v0.4.4` (#272/#273), outside the epic — `src_cli/README.md` was corrected |
| **A read-only agent** | Only `REQUEST_IDENTITIES` and `SIGN_REQUEST` are implemented; add, remove and lock are answered `FAILURE`. Nothing a client sends can change what is served |
| **One road from key text to a key, and it reads both formats** (#440) | `readPrivateKey` in `sshKeyParse.ts` is the only place stored key text becomes a `KeyObject`; every caller (`parsedKey` for the agent and the WSL relay behind it, `gitSigningKey.ts`, the form's Generate) goes through `parseSshPrivateKey`. A PEM key (PKCS#8, PKCS#1, SEC1) goes to `crypto.createPrivateKey`, as before. A text that names the OpenSSH format (`OPENSSH PRIVATE KEY`) goes to `readOpenSshPrivateKey` in `sshKeyOpenSsh.ts`, and that answer is final — the library reads that format nowhere, so a refused text is never offered to it. **What is read:** one key, stored without a passphrase, of the five types the agent serves (Ed25519, RSA, ECDSA P-256/384/521). **The reader is strict, and every rule is a refusal:** at most 64 KiB of text; exactly one armour and nothing around it; canonical base64 (the decoder is lenient, so the bytes are encoded again and compared); the magic; cipher, kdf, kdf options; a key count of exactly 1; the public blob and the private section, and then the end; a section of whole 8-byte blocks, two equal check numbers, the type's fields, the comment, padding `1, 2, 3 …` to the exact end (so at most 255 bytes: no byte holds 256). Every length is checked against what is left by `ByteReader`. Numbers are positive, canonical and at most 2049 bytes; a longer one has a sentence of its own. **In the OpenSSH format the numbers are checked in the reader, not left to the library, and before any key is built or any signature made:** ECDSA `1 ≤ d < n`. RSA, first the bounds: the modulus is 1024 to 16384 bits long (what `ssh-keygen` itself makes; a key outside it is told its length), the public exponent is odd, at least 3 and below 2^33, `d < n`, `iqmp < p`, and each prime is at most 8 bits shorter than half of the modulus; then `n = p·q`, `d·e ≡ 1` modulo `p−1` and `q−1`, `iqmp·q ≡ 1` modulo `p`. The libraries differ, measured: plain Node (OpenSSL) imports an ECDSA key with `d = 0` or `d = n` and an RSA key with a wrong CRT coefficient, with both exponents 1 (its signature is the bare padded hash, which anyone can make), with a public exponent of 34 or of thousands of bits (signing took seconds) or with `d ≥ n`; the extension host (BoringSSL) refuses all of those at import. Neither refuses an RSA key of 512 bits or one whose two primes are 1536 and 512 bits long. The reader's checks give one answer on both. **The RSA bounds are one check, shared by every format** (#443): `rsaNumbersRefusal` in `sshRsaBounds.ts`. The reader calls it on the numbers before it builds a key. On the PEM road the key is first imported by `createPrivateKey` and checked after that, before anything signs with it: `readPrivateKey` calls `rsaKeyRefusal` — the same check over the numbers of the key's own JWK (`export({ format: 'jwk' })`, so `n, e, d, p, q, dp, dq, qi` whatever the format) — on every key any reader returns: PKCS#1, PKCS#8, the OpenSSH format and any reader added later. The PEM road additionally has `dp = d mod (p−1)` and `dq = d mod (q−1)` checked, because PKCS#1 stores them. Before #443 the PEM road was `createPrivateKey` and nothing more, and on OpenSSL a PEM key with exponents of 1 (a signature anyone can forge) or of 512 bits was read and signed with. A refusal is one of four sentences, the same in every format: the length (with the bits counted), the public exponent, the primes, the numbers that do not belong together (`d ≥ n`, `iqmp ≥ p`, or a congruence that does not hold); the agent says it as `"<entry>" cannot be served: …`, so a weak key the vault already holds is refused at load with that sentence and nothing throws. What stays: on the extension host (BoringSSL) a PEM key the library refuses at import (exponents of 1, for one) is refused before the check runs, in the library's words. An `rsa-pss` key is not served at all, and its numbers cannot be exported as a JWK. The key is then built as DER (Ed25519: the fixed PKCS#8 prefix and the seed; RSA: PKCS#1 with the two CRT exponents computed; ECDSA: PKCS#8 around an `ECPrivateKey` without the public point, so the library derives it) and imported by one `createPrivateKey` call. **The public half must be the private key's own**, three ways: the public half inside the section equals the one the library derives; one signature made with the built key verifies under it; and `parseSshPrivateKey` compares the header's public blob, byte for byte, with the blob `publicBlobFor` derives — the one the agent publishes. Only the derived blob is ever published. **The key's own comment is not used:** the reader steps over it and returns nothing of it, so `ssh-add -l`, the row, the prompt and the public line say the entry's name, as for a PEM key. **A refusal is a fixed sentence that says what to do**, with no byte of the file in it: what a sentence repeats is a number the reader counted (how many keys, how many bits an RSA key has) or a type's name from a closed list of the reader (`dsa`, *security-key (FIDO)*); every other type is "such keys", and a name as the file spells it is never repeated. The reader never throws: what the library or the arithmetic throws is said as damage. The decoded bytes and the DER are overwritten before it returns; the stored text, the `KeyObject` and the big integers cannot be. `sshKeyRoadScan.test.ts` pins the road: who calls `createPrivateKey`, who imports the reader, who reads the container (`hygiene.ts` reads the cipher name of files in `~/.ssh` for the health report, with its own lines, and stays so); and (#443) that the raw readers are reached only through `readPrivateKey`, which calls `rsaKeyRefusal`, which files sign with a private key, which generate an RSA key, and that a `ParsedSshKey` is built in `sshKeyParse.ts` only |
| **A key under its own passphrase is refused with the fix, on a copy** | OpenSSH encrypts its format with `bcrypt_pbkdf`, which Node does not implement, and only a click could ask for a passphrase while the startup sweep and every re-read after a write load keys with nobody there. The reader says so as soon as the header names a cipher other than `none`: *copy the key file, then remove the passphrase from the copy: run `ssh-keygen -p -f "id_ed25519-copy"`, with the path of your copy in place of `id_ed25519-copy`, inside the quotes; enter the old passphrase, then press Enter twice to leave the new one empty. Paste the copy's text into this entry with Edit, then delete the copy*. A copy, because `ssh-keygen -p` rewrites the file it is given; a quoted example path, because a `<placeholder>` pasted into a shell is a redirection; no `-N ""`, because Windows PowerShell 5.1 drops an empty argument on the way to a program and `ssh-keygen` then ends with "Too many arguments" and its usage text (measured, `module_tests.md`) — so `ssh-keygen` asks its three questions and the sentence says what to answer. The vault encrypts the key at rest, and *Protect with a PIN…* adds a secret of its own. No sentence names `ssh-keygen -p -m PKCS8`: that command leaves an Ed25519 key in the OpenSSH format (measured with OpenSSH 10.2p1 and OpenSSH for Windows 9.5p2). An encrypted PEM key is answered by the library, as before |

**The turn at the prompt** (#197 E2.3) — what `confirm` does with one request, from arrival to answer:

```mermaid
sequenceDiagram
    participant S as SshAgentServer
    participant M as SshAgentManager.confirm
    participant T as ConsentTurns
    participant U as turnStarted (the turn)
    participant V as modal (VS Code)
    S->>M: confirm(key, purpose, data, connection signal, flags)
    M->>M: arrival reads (generation, key type, claim from purpose + flags), covered? (before any await)
    alt a window covers it
        M-->>S: true (no prompt)
    else not covered
        M->>T: take(entityId, signal, work, before, queued)
        alt request already gone, slot orphaned, or 3 already waiting
            T-->>M: gone / orphaned / full (at once)
        else joins the queue
            opt somebody is ahead of it
                T->>M: queued(): ONE agent-log line, never an information message
            end
            T->>M: before(waited) when every earlier turn SETTLED: same key generation? covered now?
            alt refused or covered
                M-->>T: false / true (answered with no prompt, before the floor)
            else waited and under the floor
                T-->>M: too-late (no prompt, and the budget never sees it)
            else the key's prompts are paused (issue 260, 6 modals shown in 10 minutes)
                T->>U: work(turn, leftMs)
                U->>U: pauses.admit at the START of the work: paused
                U-->>T: false, no modal (a pause's FIRST refusal: one log line + one notice with Resume Prompts)
            else a prompt
                T->>U: work(turn, leftMs)
                U->>U: pauses.admit: room, then pauses.shown (the modal counts, whatever its answer)
                U->>U: ticket (taken NOW), offer = longerOffer(claim, lockedNow, autoLockMinutes, autoLockOverdue)
                U->>V: showWarningMessage(... refused after timeLeftText(leftMs), 3 or 4 buttons)
                opt the bound runs out, or the client goes away, while the modal or the list is up
                    T-->>M: timed-out / gone, decided NOW (a modal: the slot is orphaned BEFORE the abort and the modal stays; the list: the turn is closable, so no orphan — the abort cancels the list's token and the slot frees when the list settles, orphaned only if it has not settled after CLOSE_GRACE_MS)
                end
                V-->>U: choice (or a late click)
                alt Allow longer…
                    alt turn.aborted
                        U->>U: stale: tell, NO list
                    else the middle check says no
                        U->>U: allowed once, no list, told why (presence)
                    else eligible
                        U->>V: showQuickPick(1, 4, 8, 12 hours, token cancelled only by this turn)
                        V-->>U: item / Escape / rejection
                        Note over U: NO await from here to the grant (R4)
                        alt turn.aborted
                            U->>U: stale (an item: told, Escape or a failure: silent, no presence)
                        else Escape
                            U->>U: refused, presence
                        else rejection
                            U->>U: refused, logged, NO presence
                        else a length, but the re-check says no
                            U->>U: allowed once, no window, told why
                        else
                            U->>U: settle: ONE clock reading at the pick, openWindow(login)
                        end
                    end
                else turn.aborted
                    U->>U: stale(choice): tell, sign nothing
                else live
                    U->>U: settle: presence, openWindow (+ crossing notice)
                end
                U-->>T: work settled, the slot frees, the next turn starts
                T-->>M: answered(value), only if no refusal was decided first
            end
        end
    end
    M-->>S: boolean
```

The bound ending a live turn does not free the slot: the outcome is decided at once (`timed-out`, `orphaned` for those
waiting), the modal stays on screen, and the slot frees only when `work` settles.

**Git commit signing** is what the agent unlocks: `gitSigningConfig.ts` emits the `gpg.format ssh`
lines with the public key inline as `user.signingkey "key::ssh-ed25519 AAAA…"`, so no file has to
exist for Git to sign. On Windows it also sets `gpg.ssh.program` to the **built-in** OpenSSH
`ssh-keygen.exe` — measured 2026-08-25: the MSYS one Git for Windows ships answers
`Bad file descriptor` to a named pipe, and without that line Git reports a signing failure with
nothing naming the cause.

**Verified against the real tools rather than reasoned about** (`scripts/ssh-agent-itest.cjs`):
`ssh-add -l` lists the key with its fingerprint, and `ssh-keygen -Y sign` — the exact mechanism
`git` uses — produces a signature `ssh-keygen -Y verify` accepts. Run on Windows (OpenSSH 9.5)
and WSL Ubuntu (9.6). Node has no SSH library here and gains none: the protocol is four messages,
and the signature encodings (Ed25519 raw, RSA per the client's flags, ECDSA as `mpint r || mpint s`
rather than Node's DER) are each verified against `crypto.verify` in `sshKeySign.test.ts`.

## `creds://` references and the masked run (0.57.0)

A script's variables already travelled in the child's environment rather than in the body — and
the README admitted the rest: the script can still print them. `detectSecretPrints` warns, once,
and cannot do more, because `vscode.window.createTerminal({ env })` hands the child straight to the
terminal renderer and the extension never sees a byte.

`maskedTerminal.ts` is the other half. An `ExtensionTerminalOptions` pseudoterminal means **we**
spawn the process and **we** decide what reaches the screen, so every chunk passes through
`SecretMasker` first.

- **`secretRef.ts`** resolves `creds://<account email>/<entity path>/<field>`. Addressing by name is
  the one part with a cost, and it is stated rather than hidden: entity names carry no uniqueness
  rule, so an ambiguous reference is **refused** naming both candidates, and a folder path
  disambiguates. Silently picking one would work until the day it chose the other.
- **`runPlan.ts`** rewrites each reference to a variable read in the right dialect — the *shell's*
  for a command line, the *language's* for a script body. A command argument becomes `"$CREDS_REF_1"`
  rather than the value, because argv is world-readable in the process list.
- **`outputMask.ts`** holds back `longest − 1` characters between chunks, so a value split across two
  `data` events is still caught. A value under four characters is not masked — the limit is a
  constant with a test, because masking `42` would shred ordinary output and hide nothing.

The broker's `script` action masks the `stdout`/`stderr` it returns, which closes the same hole on
the agent side: `brokerProtocol.ts` guarantees no response *field* can carry a secret, and `stdout`
was the exception. **The `env` verb was not retired** — the plan proposed it; what shipped makes it
the documented weaker option, because deleting a capability people use on an argument is worse than
labelling it.

**The trade, stated where it will be met:** a pseudoterminal has no PTY. A program that prompts for
a password interactively, draws a progress bar, or colours by `isatty` behaves as it does when
piped. *Run in Terminal* is unchanged and is the door for those.

## TOTP (0.57.0)

`totp.ts` is pure and dependency-free: base32, RFC 6238 over HMAC-SHA1/256/512, and the Steam
variant. The seed is stored as the canonical `otpauth://` URI in its own SecretStorage key, so the
algorithm, digit count and period travel with it and every enumeration site took one line.

The viewer shows a live code with a countdown, which is **the second deliberate exception** to "the
read-only viewer never receives a secret value", for exactly the reason the image preview was the
first: a value that must be *read* cannot round-trip through the host. What travels is the derived
code, which expires within its period; the seed never leaves the extension host. The tree's `:totp`
token comes from a plaintext `hasTotp` flag, never from a keychain read per row.

### The pair an enrolment asks for (unreleased)

Binding a virtual MFA device asks for **two consecutive codes** — Huawei Cloud, AWS, Alibaba and
Oracle all do — and one code cannot satisfy that however long you wait. Until now the second field
could only be filled by watching the row redraw and reading it again, and the failure was mute: the
console answers "codes not accepted", which reads like a wrong seed.

`EntityMetadata.totpShowNext` is the entry's own preference, a plaintext PREFERENCE beside
`hasTotp` exactly as `sshAgent` is one, so it syncs and a machine that receives the entry shows the
pair too. `totpSnapshot(uri, now, withNext)` carries `next` when it is asked for — the code at
`validUntil`, which needs no arithmetic of its own because `validUntil` is already the first
millisecond of the following period.

**This WIDENS the exception the paragraph above states, and the sentence is worth keeping exact.**
With the preference on, the page holds a code valid for up to two periods rather than one. It is
still a derived value that expires, it is still never the seed — but it is more than the viewer used
to hold, and that is why it is per entry and off by default rather than a global setting.

**The boundary is the whole difficulty, and the first design got it wrong.** Both independent
reviewers on the plan gate found the same defect: resolving the second code when the button is
pressed answers whichever pair is current *then*, so copying across a period tick produces two codes
from two different pairs — the one thing the console refuses, indistinguishable from a broken seed.
Three things close it, and none of them alone would:

- both rows come from ONE snapshot, so what is displayed is always a consecutive pair;
- **copying one half BINDS the other half to the pair it came from** — the click stamps the other
  button `totpNext|<validUntil>` / `totp|<validUntil>`, the `field|variant` shape `entityViewCopy.ts`
  already uses for `pay_…` and `snippet|…` — while the button just clicked is left unbound and keeps
  answering the live pair;
- a copy whose binding no longer matches the live pair is **refused**, with its own sentence — the
  generic "Nothing to copy — the field is empty" would send somebody hunting for a lost seed.

The binding has **two** halves, and the second was found on the pull request: `validUntil` alone
cannot tell two pairs apart when the SEED is replaced while the viewer is open, because the new
seed's snapshot lands in the same period — the old binding still matches, and one code from each
seed goes to the clipboard in silence. `TotpSnapshot.pairId` is compared with it: an HMAC of the
canonical URI under a salt drawn once per PROCESS, so it changes when the seed changes and is not a
stable fingerprint of the secret that outlives the window.

**The symmetry and the "leave the clicked one live" half are both load-bearing, and the code round
proved it.** The first version bound only the second button and latched a flag that was never
released: after one rollover that button was dead until the panel was reopened, because nothing
could re-bind it. It also left the other order — copying *next* first — unguarded, which yields the
same code twice. Binding from the CLICK, symmetrically, and leaving the clicked button live makes
every refusal recoverable by the gesture the message already asks for: copy the pair again, in
order. Nothing is re-stamped on a redraw, because a bound button must keep its pair and an unbound
one is already live.

Two consequences worth stating. A viewer **without** the preference never enters this protocol at
all — its button stays the bare `totp` it has always been, so a copy at a period boundary cannot be
refused as stale. And `isPairedCodeField` is exported for one reason: the panel has to tell an empty
field from a race, because they deserve different words.

### The seed arrives as a pasted picture (0.78.0)

The field above shipped with one input — the `otpauth://` URI or the base32 secret, as text — and
that text is the one thing a person often cannot get. **Google Authenticator exports only as a QR
image** (*Transfer accounts → Export accounts*), and Microsoft Authenticator exports nothing at all,
in any form. So the TOTP section of the form takes a **pasted image**: `Win+Shift+S`, `Ctrl+V`, and
the seed is in the field.

| File | Job |
|---|---|
| `qrSample.ts` | Pixels → modules: a per-block threshold (with a global Otsu fallback for blurred captures), the 1:1:3:1:1 finder search, the triple chosen by *geometry* rather than by vote count, the module size measured **along** the axis between finders so rotation does not inflate it, and a perspective sample pinned by the bottom-right alignment pattern |
| `qrDecode.ts` | Modules → text: format code, mask, the zigzag codeword order, the version/level block layout, Reed–Solomon over GF(256), and the numeric / alphanumeric / byte segments (UTF-8, falling back to Shift-JIS, which a great many symbols carry with no ECI header) |
| `otpMigration.ts` | Text → accounts: a plain `otpauth://`, or Google's `otpauth-migration://offline?data=` — base64 protobuf holding every exported account at once |
| `qrPaste.ts` | The seam: base64 grey pixels in, accounts out |
| `qrPasteScript.ts` | The page's half — clipboard → `createImageBitmap` → canvas → grey pixels, capped at 1600 px on the long side |

Four decisions are worth keeping:

- **The extension still has zero runtime dependencies.** `jsqr` was the alternative and was declined
  by the owner; the reader is written from ISO/IEC 18004. What makes that safe is the fixture: the
  forty symbols in `src/test/qrCorpus.ts` were encoded by a *third-party* encoder at authoring time,
  so the standard's tables are checked against somebody else's reading of the standard rather than
  against an encoder of the same author's making.
- **Decoding happens in the host, not in the page.** The page owns the only image decoder in the
  process (its canvas) and nothing else; the reader is seven hundred lines of table-driven bit work,
  and the page script is a template string no test can reach.
- **A counter-based (HOTP) entry in an export is refused by name**, because a second copy of one
  desynchronises the counter and breaks the original.
- **A bare base32 string is not accepted from a picture**, though the field still accepts one typed
  by hand: `HELLO WORLD` is valid base32, and a poster that says it must not become a credential.

Measured on the corpus: all forty symbols decode from their matrices and from rendered pictures at
2 px and 9 px per module, inverted, noisy, blurred, cropped to one module of quiet zone, and rotated
by 7°, 33° and 90°. Against 44 hand-held **photographs** from a third-party test corpus — a much
harder input than a screenshot, and not the case this feature exists for — 26 decode.

### Sharing a seed is a separate decision (0.78.0)

Found while the input above was being built: **`buildSharePayload` read every secret except the TOTP
seed**, while the accept side has always written `payload.secrets.totp` if one arrived — so sharing
an existing entry silently left its second factor behind, and `hasTotp` travelled anyway, giving the
recipient a `:totp` tree token and a *Copy One-Time Code* action on an entry that could not produce
one. The same shape of half-delivery `configKeyHash` was, in a different field. (The *Create for…*
flow was never affected: it sends the seed the sender just typed.)

The fix is not "send it too". A one-time-code seed is the sender's **second factor**, and a copy of
it produces codes for that login for as long as the seed lives — sometimes exactly the intent (a
service account nobody owns personally), sometimes the last thing meant. So `buildSharePayload` takes
`includeTotp` as a parameter rather than a default, and the share conversation asks once, as a
checkbox, **unticked**, and only when something in the selection actually has a seed — counted from
the plaintext `hasTotp` flag, so nothing is decrypted to decide whether to ask. Dismissing the list
cancels the share, like every other step. Unticked, the seed is never read from the keychain at all,
and `shareableDetails` drops `hasTotp` so the copy makes no claim it cannot keep.

`shareableDetails` therefore has a **seventh** field and its first conditional one: six are always
stripped, `hasTotp` travels exactly when the seed does.

**Two edges the first cut got wrong**, both found by asking what happens when the flag and the
keychain disagree — they can, through an older write, an import, or an edit to the metadata:

- **A missing flag made the question unaskable.** The count was taken from `hasTotp` alone, so an
  entry whose seed is stored but whose flag never got set was never asked about — and an unasked
  question is a silent *no*: that seed could not be opted in at all. The count now takes the flag
  where it vouches for a seed and asks the keychain where it does not. That read is affordable here
  and not in the tree (finding C1) for the same reason a share is not a render: it happens once, on
  an explicit action, over the rows somebody selected.
- **A stale flag became a claim.** Metadata saying `hasTotp` over an empty keychain travelled as a
  promise. `buildSharePayload` now derives the flag from **the seed it actually read**, so "the flag
  travels exactly when the seed does" is structural rather than a rule two call sites must remember.

## Generating, importing, and the health report (0.57.0)

Three features that share one property: they are the reasons somebody starts using this, or stops.

**`secretGenerator.ts`** draws passwords, passphrases and Ed25519 key pairs with `crypto.randomInt`
and reports the bits it drew. The passphrase list is **exactly 256** four-letter words so the
arithmetic is exact — eight bits per word — and a test asserts both the count and the uniqueness,
because a duplicated word would overstate every phrase generated from it. Capitalisation and a
trailing digit exist to satisfy composition rules and are deliberately **not** counted as strength.

A generated key is the interesting case: it is drawn in the extension host and saved to
SecretStorage, so it never touches disk — which `ssh-keygen` cannot do by construction. With the SSH
agent above it is then *used* without becoming a file either.

> **The one direction a secret travels INTO a webview.** The form's Generate buttons ask the host to
> draw, and the value arrives in the input. That does not break the rule the viewer keeps: the form
> is where a person types a password, so its inputs already hold secret values by design. The
> read-only viewer still receives none (its TOTP exception is a derived code, not a stored secret).

**`importFormats.ts`** reads `~/.ssh/config`, and CSV or JSON exports from Bitwarden, 1Password,
KeePass, LastPass and Termius — one CSV reader with per-tool column aliases rather than five
near-identical importers. The format is chosen by CONTENT, so a misnamed file still imports. Two
rules the tests pin down: a skipped row is always reported (with its number or its name), and every
node gets a **fresh id**, because an id from somebody else's export collides in the next sync merge.

KDBX is deliberately absent and `PLAN_import.md` records why: Argon2 is not in Node, and this
extension has no runtime dependencies. KeePass exports CSV, which the generic reader takes.

**`hygiene.ts` + `hygieneScan.ts`** are the health report: reused passwords (compared by digest,
never kept), passwords under 60 bits, unencrypted private keys in `~/.ssh`, and plaintext credentials
in a workspace `.env`. The estimator is `pinPolicy`'s own, **exported rather than reimplemented** —
two opinions about what "weak" means is how one product starts disagreeing with itself.

| Decision | Why |
|---|---|
| No finding, and no rendered report, ever contains the value that caused it | It is the first test in the file. A report is a document people paste into a chat window |
| An unencrypted `~/.ssh` key is **medium**, not high | That is the normal state of a key on a personal machine; calling it a catastrophe teaches people to ignore the whole report |
| An unparseable key file produces **no** finding | A false accusation costs the reader's trust in every other line. Deliberately the opposite direction from the agent's reader (`sshKeyOpenSsh.ts`), which refuses a key it cannot read and says what to do |
| The breach check is off, and asks anyway | It is the only thing in the product that uses the network for anything but the user's own sync location. Five hex characters of a SHA-1 travel — one bucket in 2²⁰ — and the bucket is matched locally |

## The convenience layer (0.57.0)

`quickOpen.ts` is *Go to Credential* (`Ctrl+Alt+P`): one list across every account, matched against
**`nodeHaystack`** — the tree filter's own haystack, reused rather than re-derived. A picker with its
own matcher would eventually search secrets, which is the oracle `treeSearch.ts` exists to refuse.

`lockStatus.ts` (pure) holds the status bar's wording; `statusBar.ts` holds the item. Whether the
vault is locked decides whether background sync runs at all, and until this it could only be
discovered by trying something. Plus five keybindings, a `viewsWelcome` and a four-step walkthrough —
a clean install used to show one "Search" row and nothing else.

## Secrets at rest and in flight

| Path | Handling |
|---|---|
| Clipboard | Every secret copy expires after **45 s**, and only if the clipboard still holds exactly what was copied (`secretClipboard.ts`), and a copy cancels the wipe it supersedes. A generated share PIN is copied again when the share lands, so the window starts when the person actually goes to paste |
| SSH private key on disk | Materialised only when `ssh -i` needs a path; `0600` in a `0700` directory under the extension's own storage — never the OS temp dir — and purged on activate, on deactivate, and when the terminal closes; a Connect that reuses an open terminal, or whose terminal fails to open (the open throws), deletes its file at once. The three roads of the person that write a key for a non-interactive `ssh` delete it too (N16): the bridge socket check and *Install creds on host* when they finish, on every way out (`writtenKey.ts`, `withWrittenKey`), and a bridge's file when its `ssh` has ended, whatever ended it (`withWrittenKeyUntilExit`); a started `ssh` whose stop fails keeps its file until the purge. A key file that the person named by its path is never deleted: only a credential with `materialized` is. **A key served by the SSH agent is never written at all** |
| Saved host key on disk (a pin file) | Not a secret: one known_hosts line. It matters because a stale one would speak for a host. The three roads of the person write it per call, `known_hosts-<entry id>-<uuid>`, `0600` in the window's `0700` key folder, and delete it with the call: the bridge socket check and *Install creds on host* when they finish, a bridge when its `ssh` has ended (`writtenKey.ts`, the same guards as the key file). The agent's exec and a Connect terminal write `known_hosts-<entry id>` (with a uuid when a session is isolated). All of them are purged with the key folder |
| TOTP seed | `SecretStorage`, as the canonical `otpauth://` URI. The viewer receives the derived code, never the seed |
| Terminal | `buildSshCommand` composes host/user/port/key-*path* only. No password ever reaches a command line |
| Webviews | `default-src 'none'`, nonce-based scripts, `localResourceRoots: []`, everything escaped. The read-only viewer never receives secret values at all — copy actions round-trip through the extension host |

## Build and test

```bash
cd src_vs_code
npm ci
npm run typecheck          # tsc --noEmit
npm run lint               # the four boundary rules (eslint.config.mjs); CI-enforced
npm test                   # tsc && node --import ./scripts/lower-priority.mjs scripts/run-tests.mjs "out/test/*.test.js" (node --test, min(8, CPUs - 1) workers)
npm run bundle             # tsc + esbuild out/{extension,agentCli}.js -> dist/ (what ships; F5 needs it)
npm run package            # vsce package (runs vscode:prepublish = bundle)
npm run icon               # regenerate media/icon.png
node --import ./scripts/lower-priority.mjs scripts/tree-perf-bench.cjs   # tree/storage/sync perf counters, lowered; BENCH_OUT=<dir> for another build
```

**726 tests** (2026-08-25), all `node:test`, ~13 s. Linting (audit A2): `eslint.config.mjs`
enforces exactly four rules — `max-lines: 800`, `max-lines-per-function: 50` (120 in tests,
where a body narrates one scenario), `complexity: 4`, `no-console` — deliberately not a style
linter. Pre-existing debt carries explicit `eslint-disable` markers at each site (178 inline +
3 documented file-level for `extension.ts`/`entityFormPanel.ts`/`storageManager.ts`), so a lint
failure always means a NEW violation. Two rules make that claim checkable rather than hopeful:
`reportUnusedDisableDirectives: 'error'` fails the build on a marker that has stopped being
needed (a stale file-level disable would otherwise keep exempting a file that a refactor brought
back under the limit), and a `no-restricted-syntax` ban on the inline
`x instanceof Error ? x.message : String(x)` keeps `describeError` load-bearing — the sweep that
created it had already missed two call sites by the time it landed. The ban is scoped to the
MESSAGE form; normalizing an unknown into an `Error` object is a different job and stays allowed. Note the glob in the test script: `node --test
out/test/` resolves the directory as a module on Node 22+ and exits `MODULE_NOT_FOUND` — the suite
silently ran nothing before 2026-08-23.

`scripts/server-transport-itest.cjs` is a separate integration test that drives the compiled
transport against a live server; it stubs `vscode` with a `Module._resolveFilename` patch and is not
part of `npm test`.

`scripts/agent-broker-itest.cjs` does the same for the agent broker, and needs nothing running: it
stubs `vscode` (with a modal whose answer the test chooses), starts the real broker, drives it with
the **real** `out/agentCli.js`, and spawns a real `ssh` at an address that refuses or blackholes — so
the surface, the consent gate, the CLI exit codes, the byte and time ceilings and the dispose path
are all exercised without an SSH server. `npm run itest:agent`.

### The MCP surface: two ladders, sixteen tools and a journal (0.66.0–0.86.0)

An AI agent reaches this vault through `creds-mcp`, a separate binary. What it may do is decided
by **two ladders of switches over two objects** — six over an entry, four over a folder — all off
by default, including for everything that existed before each feature. The extension gained no
runtime dependency: the MCP SDK lives in the binary.

**A second axis rides the same record, and it is not a rung** (issue #95). `McpAccess.ask` says how
often a person is asked before an agent USES an entry — `always`, `every12h` or `never` — and it
grants nothing: the ladder decides what an agent may ask for, this decides how often somebody is
asked about it. Two consequences shape every reader. **Absence means "ask the folder"**, not "ask
every time", because with inheritance in play a child under a folder set to `never` would otherwise
have no way to say *ask me anyway*; the safe answer is applied at the end of the walk instead, where
nothing answering resolves to `always`. And **an unrecognised word reads as `always` and stops the
climb** — the opposite direction from an unknown delete scope, which reads as absence, because here
absence is permission to inherit somebody else's silence. The two halves are read, stored and
inherited apart: `readMcpAccess` writes the ladder only when the message names a rung and the policy
only when it names one, so changing a folder's consent setting cannot write an all-off ladder that
closes every entry beneath it.

**The control is a four-option group on the folder form** (S3.1): *Inherit*, *ask every time*, *ask
once every 12 hours*, *never ask*, each with the sentence that says what it costs — never-ask's says
in those words that the switches above become the whole gate and that the call is still recorded.
It is `MCP_ASK_CHOICES`, deliberately NOT a member of `MCP_SWITCHES`: that list is mapped to search
predicate names by `searchPredicates.ts`, which throws at module load for an id it does not know, so
a cadence appended there would break every search in the product at startup. The catalog behind it
is a `Record<McpAskPolicy, …>`, so **a fourth policy that gains no control is a compile error** —
`askWords` has no fallback, because a fallback is exactly how a policy the door enforces and a label
the form shows come to disagree in silence. The Inherit option NAMES what it would inherit
("Projects says: never ask"), resolved from the PARENT by `inheritedAskFor` so it is true whatever
the folder says itself — that helper lives in `mcpAccess.ts` beside the resolver it calls, because
the entity form asks the same question one story later and two copies of a tree walk are how two
forms come to disagree about one ancestry. When nothing above answers, the option does not use the
word inherit at all — it says so, and stays selectable, because taking back a local answer is what
it is for.

**The entity form shows the RESOLVED cadence** (S3.2): the same group, filled by the same
`inheritedAskFor`, with Inherit checked when the entry has no answer of its own and the folder's
answer named beside it. The guard that story exists for is what it must NOT show — an entry under a
folder set to `never` showing *Ask every time*, which is the default belonging to the end of the
walk being displayed as though somebody had chosen it. **The ten switches are different and stay
local**: they are edited in place and a save posts what they show, so rendering a resolved ladder
would turn "open the form and press Save" into "adopt everything the folder granted". A radio group
can show a resolved value *with Inherit selected* and keep the difference between "no answer here"
and "this answer" both visible and saveable; ten checkboxes cannot. The sentence above the section
is per half — `mcpSetSentence(answersLadder, answersPolicy)`, four states in one line — because a
record holding only a cadence used to make it claim the switches were set here.

**Per axis on the DISPLAY side too, and the two halves are shown DIFFERENTLY.** A record of just
`{ ask: 'never' }` answers the cadence and leaves the ladder inherited — so what that record changes
is the SENTENCE above the section, not the ticks: `answersLadder(options.mcp)`, not "has an `mcp`
object", decides whether the form says the switches were set here. The ten switches keep rendering
the LOCAL value and nothing else, which is the paragraph above this one — they are saved by posting
what they show, so a resolved ladder could not be saved back without adopting it. **The resolved
value with its source named is shown for `ask` alone**, through `options.inheritedAsk`, because a
radio group can carry *Inherit* as a selectable state and ten checkboxes cannot. This paragraph used
to claim the form showed the inherited ladder, which contradicted its own predecessor; CodeRabbit
caught it on PR #106, and the tests that pin it are the `neither` and `policyOnly` cases, which
assert the switches follow the folder without displaying its ladder. And what the group shows is run through
`askPolicy`, the same reader the resolver uses: a stored word this build does not know reads as
`always` on the form because that is what the door will enforce, and a stored `null` reads as
Inherit.

**The page script tracks the two axes as two touched flags**, which is where the regression above
would actually happen. `collectMcp` emits the ladder when the ladder was touched or was already
decided here, and `ask` when the policy was, so choosing a cadence on an inheriting folder posts
`{ ask: … }` and nothing else. Inherit posts **`ask: null`**, not `undefined` — `JSON.stringify`
drops `undefined`, and a key that never arrives cannot be distinguished from one nobody touched, so
the answer would never be taken back; `readMcpAccess` turns the null back into no record at all. And
a page with **no radio group** — the entity form, until S3.2 — keeps posting the policy the record
already had: answering `null` there would clear a policy on a form that never offered to change it.

**Inheritance walks each axis on its own, and `resolveMcpInTree` is where both walks meet.** It used
to walk once — climb until a node has an `mcp` object, because *an answer stops the walk* is how a
sub-folder closes a branch its parent opened. With two axes on one record that single walk was a
permission regression waiting to be filed: a folder given only *never ask* writes an `mcp` object,
that object stops the ladder walk, and every entry beneath it that inherited its rights from higher
up closes to agents — a fatigue setting breaking permissions, wearing the face of a broken switch.
So the walk takes a predicate and runs twice, and each axis stops its own. The two predicates carry
the whole subtlety: **an empty object answers the ladder** (that is how a branch is closed on
purpose, and reading it as silence would re-open every closed branch the next time an ancestor was
widened), while an object whose only key is `ask` does not; and the policy is asked through
`askPolicy`, so a stored `null` keeps climbing while a word from a newer build stops the walk and
reads as *ask every time*. The resolved answer therefore names two folders, `folder` and `askFolder`,
because the two axes may legitimately be inherited from two different places — and a form that named
one folder for both would point at a page where half the setting is not. The three-argument
`resolveMcpAccess` was retired in the same change: it had lost its last production caller, and a
second resolver carrying the old single-axis semantics is how two screens come to disagree.

**The policy is a setting and the stamp is evidence, and only the first one syncs.** `consentDue`
in `mcpConsentPolicy.ts` answers *must this call raise a dialog*, and under `every12h` it consults a
`ConsentStamp` — `{ at, rungs }` — kept in this machine's `globalState` under
`credSshManager.mcpConsentStamps` and never anywhere else. That split is `commandTrust.ts`'s
argument unchanged: a remembered answer stored on the entity would ride sync and a share, so whoever
sends you the entity also sends the record saying you already agreed, and a trust flag the threat
controls is not a check. **`rungs` is why the stamp is a record and not a timestamp** — the dialog
grants every action of the entry's kind, so a window keyed on the entry alone would let a rung
turned on an hour later ride in on an answer given before it existed; it is compared against the
ladder resolved at the moment of the call. **Expiry is arithmetic, never presence**: a record still
in the store after thirteen hours grants nothing, and one whose `at` is in the FUTURE opens no
window at all — `globalState` is a plain file this user's processes can write, and that single
comparison also closes both directions of clock skew, since a clock set back puts every stamp in
the future. Writes go through one in-memory map and a `SerialQueue`, because `globalState.update`
rewrites the whole record and two consents settling at once would otherwise lose one; the map is
pruned expired-first and then capped at 256, so the worst case is about 30 KB. **Nothing is cached**,
and that is the design rather than an omission: a second window holding a stale map would both
suppress prompts with a stamp that had been forgotten and, on its next write, restore that stamp
over the emptied store — silent use after an explicit revocation, which is a different thing from
being asked once too often, and the reason the Forget command means anything. **That command exists
since S4.1**: `CredsForDevs: Forget Agent Consents on This Machine`, palette-only because it acts on
the machine rather than on the entry somebody right-clicked, and a destructive-sounding item on an
entry's menu would be read as being about that entry. It confirms first — this is not recoverable —
and it **awaits both writes** before telling anybody anything, because a message shown while a
tombstone is still in flight says the windows are gone when they are not; a rejected write says so
instead. It asks `consentStampsFor(context.globalState)` for the store, which is the same instance
the broker's hooks hold and therefore the same queue: that is what the memo is for. Changing an
entry's POLICY is the other half and a different thing — it takes effect on the next call, because
the policy is read fresh, but it does not take back a window already opened. **Forget also leaves a
mark**, under its own key, and every stamp at or before it is ignored for good: clearing the map
does not stop a window whose READ happened before the revocation from finishing its write
afterwards, and that is the one residue a fresh read cannot remove. The mark is written before the
map is cleared, so a crash between the two leaves the stricter half, and a consent given after it is
honoured normally — it is a line, not a wall. The *other window* is still not locked —
`leasedQueue.ts` exists for that shape — because what is left is a read that crossed a write, which
costs a dialog and cannot suppress one. The honest limit to state: a Memento is cached per window by
VS Code itself, so a revocation is immediate where it is run and reaches other windows when the
platform propagates the state; the mark is what makes it permanent once it arrives.
Two things are deliberately NOT done and are recorded so they are not rediscovered as bugs: there is
no startup sweep (expiry is arithmetic, so a stale record grants nothing and the prune only bounds
size), and reverting a policy does not invalidate a stamp — tightening an entry to every-time and
setting `every12h` again inside the window reuses the earlier answer, which is what that policy
says, and a policy generation would have to live either on the record, where it syncs, or on the
machine, where it drifts exactly like the stamp it was meant to fence.

**Folders became the second object in 0.85.0** (`PLAN_agent_folder_ops.md`). Four tools —
`creds_folders`, `creds_create_folder`, `creds_edit_folder`, `creds_delete_folder` — with the
decisions in `mcpFolders.ts` (pure: what is visible, which verb needs which switch, and whether a
move is allowed), the vault half in `mcpFolderHooks.ts`, and the http half in
`brokerFolderDoor.ts`. Two properties are worth carrying in the head. **An agent can never change
a permission, and that is the SHAPE rather than a check**: `FolderEdit` carries `name`, `parent`
and `folderType`, both sides compose the body one named field at a time, and nothing spreads a
request onto a node — so there is no request that reaches `mcp`. And **a move needs the grant at
both ends**, because a folder passes its answers to everything inside it: moving one is a
permission change for its contents. **A folder that is not open to view is absent for each verb and for a move**: `creds_create_folder`
(its `parent`), `creds_edit_folder`, `creds_delete_folder` and the destination of a move all answer as for an id that does not exist, the
Trash and a folder in the Trash included. The sentence *the Trash is not a destination; deleting is its own call* is gone (`into_the_trash`
and its helper were removed), because it told an agent that a folder it could not see was the Trash.

**The listing was wired behind the wrong verb, and the error blamed the wrong thing (0.90.0).**
`creds_folders` answered `404` from 0.85.0 to 0.89.0, so the whole folder surface was unusable: the
listing sat in `brokerMcpRoutes.answerFolderRoute`, which is reached only under POST, while
`contract/broker-v1.json` files the route under `reads` and every client therefore GETs it. Both
sides asserted they meant the same PATH and neither could assert the METHOD — the contract had no
field for it, which was fixed in 0.91.0: a read now travels as `{ method, path, authenticated }`
like `health` and `configRead` always did, and both sides assert the declaration over the whole
table rather than route by route. The extension additionally checks the classification in **both**
directions — every read is answered by `readRouteBody`, and nothing that performs anything is —
because a route filed as a read and served behind POST is dead, while a route that performs and is
served as an unauthenticated GET answers before any token or modal is reached. Nothing on the wire
moved, so the contract's own `version` stays 1; the file now says what it always meant. The listing now lives in `brokerReadRoutes.ts` beside health, aliases and entries,
and `brokerContract.test.ts` walks the contract's own `reads` table through `readRouteBody`, so a
fifth read added tomorrow is covered on the day it is added. The second half was the diagnosis:
`Windows.ReadAllAsync` treated "the window failed the health probe" and "the window passed the
probe and declined the route" as one empty answer, so a healthy window reported itself as
*"No CredsForDevs window answered"* while serving `creds_list` in the same second. `WindowRead`
now carries `RouteRefused` and `Tools.NoAnswer` says which of the two happened — the version
mismatch it really is, rather than sending somebody to reopen a window that was never shut.

**Inheritance became one rule in the same release.** `creatableFolders` used to read a folder's own
switch while `resolveMcpInTree` climbed the tree, which is why `creds_list` could hand back an entry
whose `can.create` was true and the create call would then refuse it. Both climb now; an explicit
empty object is an answer and stops the climb, which is how a branch is closed inside an open tree.

**0.86.0 let an agent shape what the window generates** (`mcpSecretOptions.ts`): length, the four
character sets, `avoidAmbiguous`, and words/separator for a passphrase, validated *before* anything
is drawn — `generatePassword` answers with an empty string when no class is selected, and an entry
holding `""` looks exactly like a working one. It says what it wants and still never learns what it
gets.

**The surface itself is now a file** (2026-08-29). MCP has no manifest: a server declares its
tools at run time in its `tools/list` reply, built by the SDK from the C# delegates — so nothing
anywhere said what the surface IS, and reviewing it meant running a process. `contract/mcp-tools-v1.json`
is emitted from the built binary by `src_vs_code/scripts/emit-mcp-tools.mjs` (`npm run contract:mcp`,
`--check` to fail on drift) and carries the instructions plus every tool's name, title, description,
input schema and behaviour hints — all of it text a model acts on, so a change to any of it is a
change to the product. The assembly version is deliberately excluded: it moves on every build, and
a file that churns is a file nobody reads the diff of.

**Three ways that file could lie, all closed in S4.3's code round** (#95), and each was observed
rather than predicted. **A stale binary**: the script's entire output is whatever the executable
answers, and `dew_flow_creds_for_devs.slnx` used to list the minimal-API server and its tests and
nothing else — so a `Program.cs` edit followed by `dotnet build dew_flow_creds_for_devs.slnx -m:4`
printed *Build succeeded, 0 Warning(s)* without rebuilding anything, regenerated the contract from
yesterday's prose, and `--check` agreed, because both had asked the same stale process. **The
solution file now carries `src_mcp/src` and `src_mcp/tests`**, which is the real repair and makes
the command in `CLAUDE.md`'s Definition of Done true; CI was never affected, because all four
workflows that touch the relay name its `.csproj` directly. The emitter keeps the belt as well as
the braces: the freshness check the integration harness already had is now shared
(`scripts/mcpBinary.cjs`, CJS so the `.cjs` harness can require it and the `.mjs` emitter can
import it) and it refuses a binary older than its newest `.cs`, whatever anyone built. **Line endings in the VALUES**: the instructions are a C# raw string literal, so
they carry the endings of the machine that built the binary; `withUnixNewlines` normalises them.
**Line endings of the FILE**: `core.autocrlf=true` and a deliberately narrow `.gitattributes` mean
every checkout hands the generated file back as CRLF, so a byte comparison answered *the MCP
surface has changed* after a rebase that changed nothing. The comparison normalises both sides —
that is the real fix, since it holds however the file arrives — and `.gitattributes` pins the two
`contract/*.json` files to LF as well, so `git diff` stays quiet for a file nobody edits by hand.

**It is not `broker-v1.json`, and the two are easy to confuse.** That one describes the HTTP routes
between `creds-mcp` and this window and contains the string `creds_` zero times; this one describes
what an AGENT is offered. Different wire, different readers.

**Two modules exist only to keep files under their ceilings**, and both are honest seams rather than
arbitrary cuts: `brokerMcpRoutes.ts` holds the dispatch that `credsAgentServer.ts` (800-line ceiling)
can no longer carry, and `wslProcess.ts` holds `runWsl`/`runWslRaw` — extracted from `extension.ts`
when the MCP install needed them, one of which carries a measured UTF-16LE rule.

**What the broker asks of the vault's side, it asks BY NAME** (`brokerHooks.ts`). `CredsAgentServer`
took fourteen positional constructor parameters, eleven of them optional callbacks of much the same
shape — so inserting one in the middle handed every argument after it to the wrong slot, and no type
could see it, because a lambda fits another lambda's hole. It happened twice, silently both times:
`visibleConfig` in August (the permission gate became the config supplier, and nineteen checks in an
integration script failed for a MONTH before anybody ran it) and `isOneUse` on 2026-09-11
(`listAliases` landed in its slot and `creds ls` answered "no entry is enabled for the CLI yet").
Five of the seven construction sites are `.cjs` integration scripts, where TypeScript never looks,
and one of those five is still not in CI.

Two required positionals now — an action registry and "somebody is here" — and one `BrokerHooks`
object for everything else, `storageDir` included. **That last one is the part worth stating**: it
was going to stay a third positional, and a reviewer pointed out that an optional positional in
front of an options object rebuilds the same trap, since `new CredsAgentServer(actions, present,
{ listAliases })` binds the object to the string and leaves every hook off.

**And the keys are checked, not trusted.** Naming them trades one failure for a quieter one:
positional got the SLOT wrong, which broke something visibly; named gets the KEY wrong, and every
hook here is optional, so `resolveAlais` is not an error but a feature switched off in silence.
`checkedHooks` refuses an unknown key at construction, naming it and listing the twelve — and it runs
in the constructor rather than only in a test, which is the form three reviewers asked for
independently. A compile-time assertion pins the name tuple to the interface, so a hook added to one
and not the other stops the build instead of every window's startup. Record:
[PLAN_broker_hooks_object.md](PLAN_broker_hooks_object.md).

**Where each piece lives.**

| Module | What it decides |
|---|---|
| `mcpAccess.ts` | the ladder, inheritance from a folder **per axis**, nothing at all inside the Trash — and the ask policy a record carries beside its rungs |
| `mcpConsentPolicy.ts` | whether a use call has to raise a dialog, this machine's record of the ones answered on it, and **the one store per `Memento`** that the broker's hooks and the Forget command must share (S2.4) |
| `mcpEntries.ts` | what an agent may SEE, field by field; which switch each action needs; and both halves of whether a use call's dialog has already been answered |
| `mcpHooks.ts` | the vault's answers to the MCP door — `mcpUseHooks` builds the read and the write over a single `ConsentStamps` it asks the policy module for (S2.4) |
| `mcpSwitches.ts` / `mcpSwitchScript.ts` | the ten switches and the four cadence choices, each with the sentence that says what it costs — and the browser half that keeps the two axes apart when a form is saved |
| `mcpCreate.ts` | which folders are open to creation, and what a request becomes |
| `agentKindFields.ts` | the ONE table of what an agent may set, per kind — the catalogue, the folder's `fields`, the kind help and every refusal read it (1.12.0) |
| `agentFieldValidation.ts` | `creds_create`'s `fields` judged against that table for the kind the folder decides — unknown, wrong type, bad enum word, a secret inside, a required one missing, a field over 64 KiB |
| `agentCreatePin.ts` | D-B: the folder's PIN, asked after Allow inside the consent step's deadline, or the sentence the agent gets instead |
| `secretRotation.ts` / `rotateAction.ts` | the placeholder, and the order a rotation happens in |
| `secretKinds.ts` | what this extension can generate — and, named one at a time, what it cannot |
| `brokerRequests.ts` / `brokerMcpDoor.ts` | the routes, the gate, the prompt, and the refusal wording |
| `mcpLogRows.ts` / `mcpLogPage.ts` | the journal, as a view over the audit file |
| `mcpSnippetRoute.ts` | how code reads one config, told to an agent (2026-08-27, tails T10) |

**Configs finally reach the agent surface (2026-08-27, tails T10).** The viewer had a
twenty-language answer to "how do I read this from code?" and the one surface built for agents
never learned configs existed. `GET /v1/mcp/config-snippet?id&language&variant` serves the SAME
catalog the viewer renders (`configSnippet.ts` — byte-identity pinned by test): no language → the
catalog, a language → the snippet, its target ("Program.cs, before builder.Build().") and the env
var the key arrives in. It answers only for entries the entries route would show — one visibility
wall, `visibleConfigDetails` beside `visibleMcpEntries` — and the refusal never distinguishes
not-found from not-visible from not-a-config. The listing gained `codeAccessEnabled` so an agent
can say "run Enable Code Access…" instead of hunting for a mint it will never have; the response
shape has no field a secret could travel in, and a test asserts the field list. On the binary:
`creds_config_snippet` (read-only, idempotent, no modal), first-window-that-recognises across
windows; the contract's `reads` gained `mcpConfigSnippet`, with the usual fallback for older
contract copies.

**Three routes, three authorization stories, told apart by their prefix** — the same reason
`/v1/alias/` was a prefix rather than a flag. `/v1/use/` carries a bearer token a human copied;
`/v1/mcp/use/<action>` carries an entry id and is gated by that entry's switch for that action;
`/v1/mcp/delete` and `/v1/mcp/create` are their own routes because neither is a use of a
credential. A test asserts no path parses as two of them.

**The switch is not consent.** It says an agent *may ask*. A call is masked by the same masker and
written to the same audit file whatever happens at the dialog, and an entry whose switch is off is
refused *before anybody is asked* — a prompt raised for something the switches already forbid is how
a person learns to click Allow without reading.

**Whether the modal is RAISED is the entry's own answer** (issue #95), and since S2.4 that is true
in a real window: `extension.ts` builds `resolveMcpUse` and `rememberMcpConsent` from one
`mcpUseHooks(storage, context.globalState)`, so the side that reads a consent and the side that
writes one mean the same store — before it, the window handed the broker a lookup with no store and
no clock, and nothing was ever pre-consented outside a test. The store is memoized per `Memento` —
in `mcpConsentPolicy.ts`, not beside the hooks, because a Forget that built its own `ConsentStamps`
would queue against a different queue from the one that writes stamps. Two `ConsentStamps` over one
`Memento` are two `SerialQueue`s, and the queue is what stops one window's concurrent writes
composing onto the map they both read before either landed; the key is the store's **identity**,
which is why a structural interface is enough. Across WINDOWS there is no such lock:
`globalState` is machine-wide and the last update wins, so two windows remembering different
entries in the same moment can cost one of them its stamp — one more dialog, never a consent that
should not have been granted, and a stale window cannot resurrect what a Forget cleared because the
tombstone goes down first. `handleMcpUse` reads
`preConsented` off the lookup — the one side holding both halves, this entry's synced policy and
this machine's record of the dialogs answered on it — and when the policy has already spoken it
settles the grant before `perform`, so `consent()`'s existing "already allowed" short-circuit skips
the modal. Nothing after that changes: the same mask, the same audit, the same one-use burn. Three
properties hold around it, and each is a test. **The throttle counts modals, not calls**: a quiet
call takes no slot, because the budget is five *prompts* a minute and spending one would refuse a
later call for a dialog nobody was going to see — and it releases none either, since releasing a
slot never taken frees another call's. Since E1.3's epoch 3 this is true of the stamp as well as the slot: the window
is stamped where a dialog is shown, not where a call is admitted. **What bounds the quiet path instead is its own ceiling**
(S2.3): sixty silent calls a minute — `SILENT_CEILING`, a second `SlidingWindow` with no in-flight rule,
because that rule protects a human from a stack of dialogs and this path has none. The two live together in `TokenlessCeilings`, and which one a call answers
to is whether it will ask — decided **once**: `admit` hands back the slot itself (`Slot`), so a
route cannot name a ceiling twice and name it differently the second time, which would leave the
modal budget holding an in-flight slot for a call that ended minutes ago. A refusal hands back a
slot that frees nothing, because a `finally` releasing whatever it was given must not free the
in-flight slot of the call it was refused *behind*. Both windows are measured with **both** bounds:
a stamp ahead of now means the host clock moved back, and a one-sided test reads that as recent, so
a full window would refuse every call until the clock caught up — an outage produced by a clock
rather than by a caller. The sixty-first
answers the existing `too_many_requests` — the wire contract is unchanged — with a refusal worded
for what was counted (*silent calls*, *60*; never *prompt* and *5*), and it leaves a line in the
journal (`request … via mcp → too_many_requests`), because `respondError` logs nothing without a
grant and a rate limit nobody can see having fired is one nobody can diagnose. The two budgets are
deliberately not one number: the modal budget protects a person's patience, the ceiling a
credential's exposure to a loop with no thinking in it.
**A quiet call proves nobody was present**: `onUserPresent`
lives inside `ask`, so the idle auto-lock is unaffected, which is the whole reason agent traffic
never postponed it. And **a quiet call does not slide the window**: `asked` is read before the
await, so only a dialog somebody answered is remembered — otherwise "once every twelve hours" would
become "once, ever". The silent path writes its own line, `allowed without a prompt`, carrying
`via: 'mcp'` so the journal can answer the first question anybody asks of this feature: which calls
ran with nobody being asked. **Deleting and creating always ask**, on both routes and by
construction rather than by discipline.

**The gate is per action, not per call.** `switchForAction` maps `rotate` to `edit` and the use
verbs to `use`, so a rotation cannot ride in on a permission granted for a read-only query; an
action the table does not know asks for the top rung, so a verb added to the broker and forgotten
there fails closed. Deleting is the one rung that is not a boolean: the narrow scope depends on
the ENTRY as well as the switch, which is what `mayDelete` is for.

**A lookup and a refusal name only what the agent may view** ([PLAN_agent_refusal_names_unlisted_entry.md](PLAN_agent_refusal_names_unlisted_entry.md), rules A and B).
When the agent may not view the node whose id a request carries, the answer is the answer of an id that does not exist: the same status, code,
message and body, no throttle slot, no grant, no dialog and no journal line. The rule is applied in four places and nowhere else, so every door
and every tool gets it: `verdictFor` (`mcpEntries.ts`, behind `findUsableEntry`) asks `shown` before it reads the rung of the action, and a node
that is not shown answers `undefined`; `findFolder` (`mcpFolders.ts`) asks `isOpenFolder` first, and for a folder that is not open the search
goes on to the next account, as for an id that this account does not hold; `visibleConfigDetails` (`mcpEntries.ts`, the supplier of `creds_config_snippet`) goes on to the next account
too: it asks each account for the node, gives the first config that the agent may view, and answers `undefined` only when no account has one, so a node with the id in an earlier
account that is hidden (no `view`, a PIN of its own, the Trash) or that is visible and not a config (D1 of [PLAN_agent_small_truths_n8_n9_n2.md](PLAN_agent_small_truths_n8_n9_n2.md)) answers as an id that the account does not hold, and the
answer never depends on what an earlier account holds under the id (it stopped at the first account that held a node with the id until this change); a Remote Bridge reads one account only
(`accountOnlyVault`), before and after; `moveRefusal` gives a destination that is missing, is not a folder or
is not open to view the one answer `no_such_destination`. `closed` is left for a node that the agent MAY view and may not use or change, and
its sentence keeps the name and the switch, because that sentence is what a person can act on. A usable node always has `view` (`climb` turns it on
for each rung), so no usable verdict is lost. `agentMayView(source, accountId, entityId)` is the same question for one id in ONE account; the
lookups do not call it, and a refusal that would name a SECOND entry (a linked key, a jump host) asks it (rule B, below). Through `creds-mcp` the
answer to a hidden entry is `not_found`, which the binary reads as *this window does not have it* and goes on to the next window, so an
older window that still holds the entry answers under its own switches and consent policy; a `denied` for a node that the agent may view still
stops the walk. **A lookup refusal writes no journal line**, for a node that exists and for one that does not: the lookup is before the throttle, so
the count of lines would have no limit; a line for a node that exists would be an effect that a missing id does not have; and the journal is a
plain file, so the line would write the hidden name where a local process can read it. **The two list answers follow the same wall, field by field**
([PLAN_agent_list_fields_hidden_n1_n4_n6.md](PLAN_agent_list_fields_hidden_n1_n4_n6.md); F7 had left four fields open as N1, N4, N5 and N6 and the owner closed them on
2026-11-27). *A field of a list answer names a node, or gives its id, only when the agent may view that node.* Three functions decide it and the plan adds no fourth:
`shown` (`mcpEntries.ts`; for one id in one account `agentMayView`) for an entry, `isOpenFolder` (`mcpFolders.ts`, exported and unchanged) for a folder, and, for the
text of a command, the product's own locator `locateRef` (`secretRef.ts`) over the pure `vaultRefLocator` (`vaultRefLocator.ts`, the two members of the window's `RefSource` that hold
no secret, moved out of `extension.ts` so that the run and the list find one entry by one function). In each other case the field holds ONE fixed value, the same for a hidden
node and for an id that points to nothing (rule A):

| Field | The agent may not view the node, or the id points to nothing | Where |
|---|---|---|
| `creds_list` → `dependsOn` | the names of the dependencies that are `shown`, then ONE `HIDDEN_DEPENDENCY` (`agentNaming.ts`) at the end, for any number, for a folder id and for an id that no node has (before: the name, and a missing id dropped) | `dependencyNames` |
| `creds_list` → `folder` | `''`; the name only when `isOpenFolder` is true for the folder that answered the switches (which can be a folder above the entry's own, `answeringFolder`) | `folderNameOf` |
| `creds_list` → `command` | each `creds://` token that the scan finds, in any letter case of the scheme, is decided by its CANDIDATES (§2.4 of the plan, one rule since epoch 2): the entries of EACH account that has the token's address (the letter case ignored) that the agent may view, whose own name is the last part of the path, and whose `k - 1` folders directly above exist and are each `isOpenFolder` (a token with one path part asks no folder, so a shorter reference that leaves a hidden folder out stays). The folders are asked BEFORE the locator, as a part of what a candidate is: asked after it, a viewable entry under a folder that the agent may not view counted as a match, and the name of that folder decided if the token was ambiguous (entry 1.2). The product's locator (`locateRef`) is given the candidates as ONE list (each has an id of its own: two accounts can hold one id), and the token is kept as typed when it finds exactly one; `agentMayView` in the account of that entry is a second lock. Each other token, also an ambiguous (two candidates) or a broken one, reads `HIDDEN_REFERENCE`. The candidates are held for the listing by address, name and number of folders (D9, `viewableLocatorForOneListing(...).qualified`), so the cost is one filter of the bucket of a name and not one for each token. The run keeps its own locator (the first account with the address, all entries). The text between the tokens stays | `agentCommandText.ts`, `vaultRefLocator.ts`, `rewriteRefTokens` |
| `creds_folders` → `parent` | `null`; the id only when the parent exists and `isOpenFolder` is true for it, so `null` no longer says that the folder is at the top | `openParentId` |

A Remote Bridge never serves the placeholder: the filter of `dependsOn` in `narrowed` (`bridgeScope.ts`) drops `HIDDEN_DEPENDENCY` before it filters by name, so an entry in scope that
is NAMED as the placeholder does not carry it across. The words of the four tool descriptions of `creds-mcp` and the help sentences are in the plan, with their own `mcp-v` release after
the extension release; a window of an older extension still names what a newer one hides. Pinned by `listFieldsHidden.test.ts` and by the list check (row L1) of part A of the class test,
`agentNamesOnlyViewable.test.ts` (see `module_tests.md`, *A refusal names only what the agent may view* and *The list answers name only what the agent may view*).

*Rule B: a second entry in a refusal.* An SSH entry that the agent may view can need a second entry: the key entry that `sshKeyEntityId`
names, and every hop of the chain of `jumpHostEntityId`. Using the first entry uses those too, so a hidden key entry or a hidden jump host
that works stops no call. When one of them STOPS the call, the sentence of the resolver names it, and the agent must not read that name unless
it may view that entry. Two resolvers set a field `second: { id, relation }` on their failure, whatever the sentence says: `stoppedAuth`
(`sshExecAuth.ts`; relation `linked key`, set when the owner of the stopped value, `SshCredentialStopped.ownerId`, is not the entry that was
asked for) and `refuseHop` (`sshOptions.ts`; relation `jump host`, set for a hop whose address is not one `ssh` may be given, at any depth of
the chain). A hop that is gone and a chain that is too long keep their sentences, because those name the entry whose chain is walked: the SSH entry that was asked for, or, for a linked `creds_run`, its linked SSH entry, which the agent may view. The ONE
chooser is `agentRefusal(said, entityName, mayView)` in `agentNaming.ts`, a module with no import: with no `second`, or with one that the
agent may view, the answer is the message as it was; otherwise it is `SECOND_ENTRY_REFUSED(entityName)`, which names the addressed entry only,
and the relation line for the journal. The code (`no_credential`) and the status (409) are the code and the status of the refusal that it
replaces. Two places ask the chooser, and the question `agentMayView` is bound to the account of the call: the branch off a bridge in
`bridgedRefusal` of `sshUseActions.ts` (`agentSaid`; every call that goes through `execOverSsh`: `creds_exec`, `creds_rotate` on an SSH entry, and the
run of a linked `creds_run`; `creds_open_terminal` does not, and its refusal names the entry that was asked for only) and `remoteRefusal` of `agentUseActions.ts` (`chainRefusal`; the chain of a linked `creds_run`). Each chooses the message first,
then writes the journal line, then builds the answer, so a journal that throws cannot bring the old sentence back. A call through the alias door
and one through the token door (`creds exec` in a terminal) read the same sentence, because an action does not know its door. On a Remote Bridge
the branch above the chooser is unchanged: the generic `BRIDGE_USE_REFUSED` sentence and its own line.
The journal gets ONE line, built from a table keyed by the relation: `<entry>: its linked key entry did not open for an automatic use (a PIN of
its own, or a damaged value)` or `<entry>: a jump host in its chain has an address that is not a valid host`, each followed by `(the agent was told
only that another entry stopped the call)`. A line names the RELATION and never the entry: the journal is a plain file, and a name written there is
readable by a local process. The addressed entry is the one that the agent asked for; for a linked `creds_run` that is the Terminal entry, and the
person opens it, then the SSH entry that it runs over. **What rule B does not hide:** that a second entry exists (a missing hop and a refused hop
read differently, and an id that is hidden answers `not_found`); its address (the `ssh` output of a call that answers 200 can show the address of a
hop, because the mask covers stored secret values); and the local path of the file of a borrowed key (a failed write, `Could not run ssh`, and the text of `ssh` on a call that answers 200 can carry it; a bridge closes the first two), whose name holds no id since rule C, below. Pinned by part B of the same
class test and by `agentNaming.test.ts` (see `module_tests.md`).

*Rule C: the name of a call file* ([PLAN_agent_refusal_key_file_path.md](PLAN_agent_refusal_key_file_path.md)). The name
of the key file that the extension writes for one call of an agent holds nothing of the vault (the host-key pin `known_hosts-<id>`
and the script `agent-script-<id>` of a call keep the id of an entry that the agent may view; the pin file of one call of the person's three roads, `known_hosts-<id>-<uuid>`, keeps the entry's id in the same way: it is written for the person's own click, not for an agent): `materializeCallKey` (`keyInstaller.ts`)
names the key file of a call `call-<uuid>.key` with `callKeyName()` (`materializedKeys.ts`), which takes no argument, and every
writer of a stored SSH key for a call or for a session uses it: the callers of `resolveExecAuth` (the agent's calls and three commands of
the person) and `prepareSshSession` (`sshSession.ts`: Connect, `creds_open_terminal` and the runs over SSH; N17, plan `PLAN_open_terminal_key_file_name.md`).
Only the deploy key of the git sync keeps a name from an id (`git-<id>`, `transportFactory.ts`). So no text that shows the path of a call
file can tell the id of an entry, on any door and on a Remote Bridge, also for an imported id that reads like a name. Pinned by
part C of the class test, `agentKeyPath.test.ts`, by the scan of `keysDirPaths.test.ts`, by `sshConnectKeyName.test.ts` and by T-N17a of `sshSession.test.ts` (see `module_tests.md`).

**Rotation, and why the agent never sees a value.** The agent writes `{{creds:new}}`; the window
generates, substitutes, runs, snapshots the old value into history and stores the new one. Three
orderings carry the safety and two fail silently if reversed: the far side changes FIRST (else the
vault holds a password the server never accepted); a non-zero exit code inside a successful call is
a failure (a database refusing `ALTER USER` answers exactly that way); and the snapshot precedes
the write. The placeholder is deliberately **not** `creds://…`, which already means "the value
stored today" everywhere else here.

**The one place a secret travels toward the vault** is `creds_create` with a supplied value — an
agent that provisioned something and holds the key. It is not hidden: the entry is marked
`mcpCreatedByAgent` (which the narrow delete scope keys on), and the audit line says the secret
came from the agent so the journal can count them. The preferred path is `secretKind`, which has
the window generate instead.

#### A folder says what it holds, and a kind what an agent may set (1.12.0)

[PLAN_agent_creates_what_the_folder_holds.md](PLAN_agent_creates_what_the_folder_holds.md). The owner's report: another agent session, asked to
store two PowerShell quota checks in a Terminal folder, produced entries whose viewer showed **Host**
and **SSH command** `ssh token-plan.ap-southeast-1.maas.aliyuncs.com` and whose Command box was
empty. `creds_create` took a name, a kind, a secret, a host, a user and a port — nothing else — so
the agent put the API endpoint into `host`; `detailsFor` wrote a host for every kind; and the viewer
drew an ssh line for anything with one.

**One table** — `AGENT_KINDS` in `agentKindFields.ts`, a `Record<EntityKind, …>` so a new kind
without an entry does not compile. The rule it follows is derived, not chosen: a kind's list is what
the FORM's own save (`toValues`) keeps for that kind, intersected with what an agent may set, and
`agentKindFields.test.ts` posts every candidate field through the real `toValues` and asserts the
list equals exactly what survives. The plan's own guess failed that test four ways — sshkey lacked
`sshKeyPath`, `notes` is kept for every kind and not credential alone, vpn has `vpnType` and
`vpnConfigFileName`, config has `configFileName` — which is the reason it is a test.

| Kind | Fields an agent may set (`name` aside) | Its one secret, top level |
|---|---|---|
| credential | `login`, `url`, `notes` | the password (`secretKind` may draw it) |
| ssh | `host` (required), `user`, `port`, `publicKey`, `sshKeyPath`, `tags`, `notes` | the password |
| sshkey | `publicKey`, `sshKeyPath`, `notes` | the private key |
| vpn | `vpnType`, `host`, `user`, `port`, `vpnConfigFileName`, `notes` | the configuration |
| db | `dbType`, `notes` | the connection string |
| terminal | `command` (required), `args` (`[{ value, note?, enabled? }]`), `commandNote`, `terminalOs`, `notes` | the password |
| script | `scriptLanguage`, `script` (required — the body, not a secret), `vars`, `notes` | the password |
| config | `configFormat`, `configFileName`, `notes` | the body |
| payment | — **not creatable by an agent** (owner's decision D-A) | — |

**Only fields an agent may SET are ever named (O4).** The six switches, the consent cadence,
`mcpCreatedByAgent`, the PIN mark and `pinEpoch`, lifetimes, dependencies and their colours, the jump
host, forwards, agent forwarding, the pinned host key, linked entries, attachments, images, dates and
vectors are not in the table — so no answer can name them, not even as "forbidden". A deny-list test
asserts none of them appears in any catalogue, kind-help or folder answer.

**The catalogue is two GET reads** in `brokerReadRoutes.ts`, beside health, aliases, entries and
folders: `/v1/mcp/kinds` (one line per kind, and `creatable`) and `/v1/mcp/kind-help?kind=` (each
field's type, `values` for an enum, `required`, the help paragraph, and a complete example body —
payment's help says it cannot be created and carries no example). No switch and no grant: what a kind
IS discloses nothing a person has. An unknown kind is refused in the body, naming the kinds and
`creds_kinds`. The relay's `creds_kinds` / `creds_kind_help` relay them and hold no second copy of the
table. `contract/broker-v1.json` carries both reads and two lists, `entityKinds` and
`agentCreatableKinds`, emitted off the table, so the relay's tool descriptions name the kinds from
one place — its two hand-typed lists had drifted (both omitted payment).

**The folder answer** gains `holds` — the folder's kind, or `"any"` for an untyped or project folder
— and for a kind `fields`: `{ name, required, summary }` per field, with the secret listed as
`secret` ("top level, never inside fields"). `folderType` stays beside it for an older relay. In an
`any` folder the entry is validated against the kind the agent NAMES.

**The refusal rule.** `planCreate` judges `fields` — and an old relay's top-level `host`/`user`/`port`
— against the table for the kind the FOLDER decides, before anybody is asked: an unknown key, a wrong
JSON type, an enum word outside `values`, a secret inside `fields` (*"send it as `secret`, or prefer
`secretKind` so the window makes it"*), a missing required field, or a payment kind each answer ONE
sentence ending with what the kind takes — *"`host` is not a field of a terminal entry. A terminal
entry takes: command (required), args, commandNote, terminalOs, notes — see creds_kind_help."* —
and nothing is created. **Every field is bounded** (code review, 2026-09-30): at most
`AGENT_FIELD_MAX_BYTES` — 64 KiB, counted in UTF-8 **bytes**, the unit of the broker's request limit —
measured on the value that would be kept, a list of rows (`args`, `vars`) with every value, name and
note together. Over it: *"`script` is too large: N bytes, and a field may hold at most 65536 bytes of
UTF-8 text (64 KiB). Nothing was created — send a shorter one."*, answered in `choose`, so nothing is
shown or stored. The help of every free-text field (`notes`, `script`, `commandNote`, `args`, `vars`)
states the limit, so `creds_kind_help` tells the agent before it sends. Through the broker the request
body is itself capped at 64 KiB (`MAX_REQUEST_BODY_BYTES`), so today a field cannot reach the limit by
that road; the bound belongs to the field, and holds whatever the body limit becomes or whoever calls
`validateAgentFields`. `detailsFor` builds the record from validated values only, and the secret
goes through the form's additions pass to the kind's own slot (a database's connection string, a
config's body, a key pair's private key) instead of always to the password; `secretKind` is refused
where that slot cannot be drawn.

**The consent prompt shows all of it.** For a terminal entry `summarizeCreate` shows the line as it
will run — the command with every enabled argument, its OS and note — and for a script the COMPLETE
body, never a preview (plan gate: a harmless head can hide a destructive tail). The journal's create
line carries the same text.

**SSH rows only on an entry the tree can connect to over SSH** (defect 3). `buildSshCommand` stays the
pure builder; `sshCommand.sshLineFor` asks `canConnectSsh(details)` first — the tree's own question, so
the viewer and *Connect via SSH* give one answer — and the live viewer, the revision viewer and Copy All
use it. `canConnectSsh` admits an SSH entry, and keeps its documented breadth only for a record whose
kind falls back to `credential` and has a host: that legacy record keeps Connect, and its viewer shows
the Host and the SSH line Connect runs. The *Host* row is drawn where the kind's table entry has a
`host` (ssh and vpn) or `canConnectSsh` admits the record (`hostIsAField`, which the tree description
reads too). A Terminal, VPN or config entry with a stray host shows no SSH line. The CLI row's verb
reads the same predicate (`creds run`, not `creds ssh`, for a command); the agent-share snippet already
asked `kind === 'ssh'`.

**D-B — a folder that asks for a PIN on new entries.** The create door has a third step between the
consent modal and `make`: `settle`, handed the consent step's deadline (`Date.now() +
CONSENT_TIMEOUT_MS`, taken before the modal — the relay waits ten minutes, the step five). After
Allow, `agentCreatePin.settleAgentCreate` asks `pinOnCreate`'s own question (`pinForAgentEntry` is
`pinForNewEntry` with `PinAsk.confirm: false`, asked again while a typed PIN opens none of the folder's
protected entries, three at most; a dismissed box ends it), inside what is left of that deadline. With a PIN, `makeAgentEntry` writes the additions
through `pinOnCreate.writerForNewEntry` — `editPrefill.sealedWriter` over `NOTHING_OPENED`, the one writer
the person's Add takes too since 2026-10-01 — every value sealed with `sealValue` in memory
BEFORE `runCreate` writes anything (rule R3) — and `applyCreatePin` does what it does for Add: the
idempotent sweep, the history, and the mark with its first `pinEpoch`, last. Dismissed, three PINs
that open none of the protected entries, or out of time: `denied` / `consent_timeout` with a sentence
naming the folder, and nothing written, not even half. Every box the question raises — the sibling
check's and `newPin`'s two — carries one `vscode.CancellationToken` (`PinAsk.token` on `pinForNewEntry`
and `pinCheckedAgainstFolder`, an optional trailing parameter of `pinForAgentEntry` and `newPin`; Add and
the other callers pass none). The source is cancelled when the deadline passes and disposed either way,
so a box still open then closes with the step instead of taking a PIN nobody uses.

**No modal inside the step** (code review, 2026-09-30). VS Code cannot close a modal from code, so the
sibling check's count question — *"This PIN opens N of M protected entries"*, a modal on Add — would
stay on screen after the deadline had answered the agent, its answer ignored. `PinAsk.confirm` is the one
switch on the shared check: Add leaves it unset and still agrees to the count in a modal, "opens none"
included, because a folder may hold entries under two PINs; the agent's create sets it `false`, and the
check then says the count in a message that asks nothing (never awaited) — a PIN that opens at least one
protected entry is taken, one that opens none is a miss, said in a non-modal warning, and the box asks
again. So through an agent, a folder's entries can only be joined under a PIN they already use.

**Compatibility.** An older relay never sends `fields`; its top-level `host`/`user`/`port` still work
where the kind has them, and a host on a terminal is now refused rather than stored — that is the fix.
A new relay reads the catalogue route before a create that carries `fields`: a window older than it
would drop the fields and store a terminal with no command, so it is answered the existing "update
the extension" sentence and sent nothing.

**`secretKinds.ts` names what it cannot make**, one kind at a time with the reason — a certificate
comes from an authority, a TOTP seed from the service, an SSH keypair needs its public half
installed on the far side. Each refusal is written to the audit as `no generator`, because every
one of them is a place where an agent's next move is to make the value itself. A run of those
followed by agent-supplied secrets is the leak this product exists to avoid, visible before it
happens.

**The journal is a view, not a store.** The broker already writes what the journal holds — a file
per run, a folder per day, swept after a fortnight: a line when a grant is minted, a line for the
answer to a consent question and a line that says how the request ended. A listing writes none, and a
request that is refused at the lookup or the validation, before a grant exists, writes none. One refusal
without a grant does write a line: the first call over the rate limit in a window writes
`request → too_many_requests` (`credsAgentServer.ts:228`), and the page shows it under *Refused*. **The line that a handler writes at the end
of its request records which door it came through** (`via mcp`): the tail of a use, a refusal that has
a grant and, since the page was made to show what it counts (D2 of
`research/PLAN_agent_small_truths_n8_n9_n2.md`), the delete, the create (with its `no generator` refusal) and the folder
change, which write their last line themselves through `door.note`. The line `minted` and the consent
lines `ALLOWED` and `DENIED` do not carry it, so a request that ran after a question is one row and not three.
A use that the entry's consent policy lets run with no question writes one more marked line,
`consent → allowed without a prompt` (`quietly`, `brokerMcpDoor.ts:269-271`), so it is two rows: the page is
meant to show which calls ran without anybody being asked. A delete, a create and a folder change always ask. The line of a
handler that threw (`request → failed`) names the route and no door, and the page does not show it. A line
that an older version wrote with no mark stays off the page while its file is kept. **⋯ → MCP logs**
filters the lines that have the mark: everything, refused, secrets replaced, secrets from the agent,
could not generate. A rotation's line says how it ended (D3, D4): `rotated`, `rotated, not stored` and
`rotated, quarantined` are the three words that say a secret was replaced — written once in
`secretKinds.ts`, and the only words that the count *Secrets replaced* reads; `no generator` is a
rotation that could not draw its secret (counted under *Could not generate*, as the create is);
`statement failed` is a 200 answer of the statement with no `rotated`, so nothing was stored; each other
answer of the rotation has its status number. Inventing a second store would have been exactly the drift
the shared logging rule was written against.

**And it works from inside WSL (2026-08-28).** The agent usually runs in the distribution, where
`127.0.0.1` is the virtual machine's loopback and the announcement files are on a Windows disk. The
extension side needed nothing: the Linux `creds-mcp` re-executes `creds-mcp.exe` through WSL interop
and becomes its stdio, so the window, the switches, the modal and the journal are the same ones as
ever — the call simply arrives through a second process. `CREDS_MCP_WINDOWS_BINARY` names that
executable when it is not on the interop PATH, which is the ordinary case because the install puts
it in the extension's own storage. Design record, including a prediction that was measured and
refuted: [PLAN_mcp_wsl_bridge.md](PLAN_mcp_wsl_bridge.md).

**The install button now asks where the agent runs (2026-08-28).** It had one answer for a
machine with two places an MCP client can live, and on the WSL side the answer was wrong in a way
that surfaces later and elsewhere — a config block naming a `.exe` a Linux shell cannot start, so
the client reports "server exited" and nothing points back here. `mcpInstallTarget.ts` asks the
question only when there is a choice (`parseDistros` found something), and the WSL branch installs
the Linux half with the SAME published one-liner the *Copy install command…* item hands out —
having the button run a different installer would be two things to keep correct. Two decisions
worth keeping: the landing path is READ from the script's own `installed: …` line rather than
recomputed from `$HOME` (the rule the SSH relay already follows for its socket), and the Windows
path is translated by asking the distribution (`wslpath -a`, passed as an argument so no shell sees
it) rather than composed as `/mnt/c/...`, which is the default automount root and not a rule.
`mcpServerBlock` gained an optional `env`, used for exactly one thing: telling the Linux half where
the Windows one is, since the extension installs it off the PATH on purpose.

**A stale WSL install says so (2026-10-10, E4.S2 of
[PLAN_wsl_bridge_outlives_its_client.md](PLAN_wsl_bridge_outlives_its_client.md) §5.8).** The
owner's WSL client config pointed at a manual install from August while the extension shipped newer
builds, so no fix — and no `--caller` forwarding — reached any WSL session, and nothing said so.
`creds-mcp --version` (E2) now prints `creds-mcp <v>` and, inside WSL, `windows half: <v | one of three
words> (<path>)`; the extension asks it.

```mermaid
flowchart LR
  I[installIntoWsl] -->|block on clipboard| R[(globalState<br/>wslMcpCheck.installs<br/>per distribution)]
  A[activation, Windows] --> D{recorded?<br/>expected ≥ 0.10.0?}
  D -->|no| X[spawn nothing]
  D -->|yes| L[wsl -l --running -q]
  L --> F{running · due 24 h ·<br/>not dismissed}
  F --> P["wsl -d d -e env CREDS_MCP_WINDOWS_BINARY=w l --version"]
  B[panel: Install… → Check the WSL MCP install<br/>= palette, one id] --> P
  I --> P
  P --> V[staleVerdict] -->|older| U[Update · Later · Not for this version]
```

- **Which binary.** The extension never writes — or reads — the client's config (it also holds other
  servers' env values; question consultation `85327e0e`). So `installIntoWsl` records the copied block's
  two values per distribution (`wslMcpCheck.rememberInstall`) the moment the block is on the clipboard,
  and the probe replays exactly that pair through `env` (no shell; a Linux path that is not absolute or
  holds `=` is refused, never quoted — `versionArgv`). A distribution with nothing recorded is *not
  recorded*, and **Update** is the remedy. Every message says it checked the block it last COPIED, never
  "your client runs …" (plan round, finding 1).
- **Against what.** `binaryInstaller.recordedVersion(CREDS_MCP)` — the Windows half the block points at.
  Below `VERSION_FLAG_SINCE` (0.10.0, the first release with `--version`) nothing is judged: a current
  install of an older release has no `--version` either, and flagging it would loop Update.
- **The verdict** (`wslMcpInstall.staleVerdict`, pure): `current`; `older` when the Linux half exits
  non-zero or prints no version, or either half is below expected, or the Windows half answers one of
  E2's three words; `unknown` on a timeout — a busy distribution is not an old binary. The bounded run is
  `wslProcess.runWslOutcome`, widened out of `runWslBounded` (same spawn, deadline and tree kill) to tell
  a timeout from an exit; `runningDistros` reads the UTF-16 listing through the same core.
- **What is shown** is decided by the pure `wslMcpCheck.noticeFor` (level, text, buttons); the dialog code
  in `mcpInstallTarget.ts` only shows it and applies the click (`wslMcpCheckHost.test.ts` drives it under the
  `vscode` stub).
- **When** (`wslMcpCheck.ts`, `vscode`-free): after every install into WSL (older is said at once,
  without an Update that would reinstall the same release); at activation — the due distributions asked
  side by side — for recorded, RUNNING, due
  (24 h per distribution, a clock set back counts as due) installs not dismissed for this version — a
  stopped distribution is never asked, because running anything in it starts its VM; and the command,
  which ignores the clock and the dismissal but still offers only running distributions.
- **Where.** The panel button is in the view's **Install…** submenu beside *Install the MCP Server…*
  (Windows only); the palette entry is the same id (`wslMcpCheckButton.test.ts`). Registered from
  `agentCommands.ts` next to the install command, with plain values (`storageDir`, `state`) so
  registering needs nothing of the editor's API; an activation-check failure goes to the diagnostic log.

**The history, kept because the reasoning is not obvious from the code.** `ridFor(process.platform, ...)` always resolves
to Windows -- the extension is `extensionKind: ["ui"]`, so its host is on Windows even in a
Remote-WSL window -- and the clipboard config names that `.exe`, which a shell inside the
distribution cannot run. `mcp-v0.1.0` shipped on 2026-08-28, so this is a live gap rather than a
future one.

**Two Windows routes, and only one of them needs the override.** WSL inherits the Windows user PATH
(measured: an exe under `%LOCALAPPDATA%\Programs\...` resolves by bare name in bash), and *Copy
install command for another machine...* -> `creds-mcp` -> Windows installs exactly there and appends
that folder to the user PATH -- after which the bridge finds `creds-mcp.exe` on its own and
`CREDS_MCP_WINDOWS_BINARY` is not needed at all. *Install the MCP Server...* puts it in the
extension's storage, deliberately off the PATH, and then the variable is required. Neither menu item
says which of the two you are choosing.

**The terminal `creds` inside WSL: the extension writes the pointer (E2 of
[PLAN_creds_cli_reachable_from_every_caller.md](../todo/PLAN_creds_cli_reachable_from_every_caller.md), stories in its
`_E2` document; #159, #196).** Since cli E1 the Linux `creds` finds the Windows `creds.exe` through one user-owned file,
`<config home>/creds/windows-binary` (`WindowsPointer.cs`: an absolute `XDG_CONFIG_HOME`, else `$HOME/.config`). The
extension installed that `creds.exe`, so its WSL setup writes the file. Three modules, split the way the MCP road is:
`wslCliInstall.ts` (pure: argv builders, parses, rows, texts, the record), `wslCliSteps.ts` (the steps, with the
process injected as a `StepRunner`), `wslCliSetup.ts` (the `vscode` half: the pick, progress, one message per
distribution, Remove's question).

```mermaid
flowchart TD
  A["Install creds (installFlow.runInstall)"] -->|win32, distributions| P["pick: Also make creds work inside WSL?"]
  M["Install menu: Set Up in WSL… (wslChoicesFor)"] --> P
  P -->|per distribution| I["install one-liner (installArgv 'creds', 300 s)"]
  I --> H["env CREDS_RELAYED_FROM_WSL=1 linux --help: reads the pointer?"]
  H --> T["wslpath -a (the distribution translates)"]
  T --> E["bash -lc: XDG_CONFIG_HOME, HOME → pointerPathsIn"]
  E --> W["per pointer: mkdir -p · mktemp · tee (path on stdin) · mv -fT"]
  W --> R[(globalState credsInstall.wslDistros)]
  W --> Q["probes: bash -lc command -v · sh -c command -v (report only) · other routes · bash -lc creds ls"]
  Q --> N[cliSetupNotice: info or warning]
  X["Remove creds · Remove from WSL…"] -->|recorded| C["cat each pointer: still ours? → rm pointers, rm linux; else keep"]
  C --> R
```

- **No shell line writes anything.** Each step is a program with arguments through the shared bounded launcher
  (`wslProcess.runWslStep`: deadline, tree kill, 64 KiB cap, stdin, stderr kept); the path reaches `tee` on stdin.
  A path that is relative, holds a NUL, a line break or a `..` segment is refused, never quoted. `mktemp` makes the
  file 0600, and `mv -fT` replaces the pointer whole (`-T`: a `windows-binary` that is a directory fails the rename
  instead of swallowing the file); a failed `tee` or `mv` removes the temporary file and leaves the old pointer byte
  for byte. The login environment's answer is read by field position from its end, so a `HOME` that ends with the
  marker's text is still a value.
- **Where.** The reader takes `XDG_CONFIG_HOME` from its own environment, and a program `wsl.exe -e` starts has none
  of what a profile exports. So `pointerPathsIn` writes the login shell's place first and, when an absolute
  `XDG_CONFIG_HOME` moves it away from `$HOME/.config`, a copy at `$HOME/.config/creds/windows-binary` too; the
  record keeps both and Remove checks and removes both.
- **The probes start `creds` as a client inside WSL would** (O7): `--cd ~`, no `env`, no override, no `/mnt/` path,
  and the spawn without `WSLENV`. The login-shell row and the `creds ls` round trip gate the message; the row for a
  program started without a login shell is reported only (owner, Q1): `wsl.exe -e` reads no profile, and the extension
  edits none. A fourth row names a `CREDS_WINDOWS_BINARY` or a `creds.exe` on PATH that could have carried the round
  trip instead of the pointer.
- **Q2.** A Linux `creds` older than the pointer reader is named by its own `--help` (the marker
  `creds/windows-binary`); the pointer is written anyway, and the message says to run the setup again after the release.
- **The record** (`credsInstall.wslDistros`, per distribution `{ linuxBinary, pointers, windowsBinary }`) is written
  only after the pointers. Remove deletes the pointers and the Linux half only while every pointer still names the
  recorded path, and afterwards clears only the records it cleaned, compared by value (`withoutCleaned`), so a setup
  recorded meanwhile stays; a pointer `cat` cannot read counts as absent only when `test -e` and `test -L` both answer 1, otherwise both
  stay. A distribution's record goes only when its cleanup finished, and *Remove from WSL…* stays in the Install menu
  while any record does — also once the Windows `creds` is removed. A failed write that could not remove its temporary
  file says so. The `globalStorage` path holds no version, so an
  extension update needs no rewrite. Uninstalling the extension touches no distribution.
- **A Remote-WSL window** pre-ticks its own distribution (`windowDistros`: the authority is lower-cased, `wsl -l` is
  not; matched case-insensitively). The extension is a `ui` extension, so every step still runs from Windows.
- **The relay asks too (F5).** `windowsBinariesFor` asks each distribution's `wslpath` (`translateWindowsPath`, side
  by side) and
  `WslRelayManager.start` takes the per-distribution map; `relayStarter.ts` is the one start/stop road (the agent
  follower and the setup command both use it) and drops a start that a later start or a stop overtook while it
  translated; a start that arrives after `WslRelayManager.dispose` is refused (marked `disposed`, so nobody is
  warned) instead of spawning relays nothing would stop. The Install menu's WSL choices are added in
  `binaryInstaller.installMenu`, beside the others. The composed `/mnt/<drive>/…` (`toWslPath`) is gone, and
  `noComposedMnt.test.ts` keeps it gone — a template literal with `/mnt` and a substitution anywhere in it, or a quoted
  `/mnt` joined with `+`.

**Finding an entry by id.** An agent quoting an id is quoting the one thing that names an entry
unambiguously — and the one thing the tree filter cannot find, because `nodeHaystack` searches
what a row says out loud and an identifier is deliberately not among them. **⋯ → Show Entry by
id…** resolves it across unlocked accounts and reveals the row, clearing the filter first: a
filtered tree may not contain the row at all, and `reveal` on a row the provider is not offering
does nothing, silently, which would read as the id being wrong.

### Diagnostics: one channel, and a file per run (audit A6)

`logFormat.ts` (pure) fixes the shape and `diagnosticLog.ts` writes it. The path follows the
family logging rule — `logs/{yyyy-MM-dd}/creds-{HH-mm-ss}-{pid}.log` under `globalStorageUri`,
**UTC everywhere**, a folder per day and a file per RUN. Per run rather than per day because the
question anyone asks is "what did THAT run do"; the pid disambiguates the several windows VS Code
starts in the same second when it restores a workspace.

Three properties are the whole design:

- **No secret can reach it.** The API takes a `source` and a `message`; the module holds no
  `StorageManager`, no `SecretStorage` and no way to obtain one, so a secret could only arrive
  if a caller formatted one in on purpose. `diagnosticLog.test.ts` drives the real failure
  messages against a fixture whose every secret is a distinctive marker and greps for each.
- **Failing to log never fails the feature.** Every write is guarded; an unwritable storage
  folder degrades to the channel alone. Diagnostics that can take the product down are worse
  than no diagnostics.
- **The toast stays.** Interrupting a person and leaving them something to send afterwards are
  different jobs. `SyncManager` logs on EVERY failure while the toast is still deduped per
  account — a log that skipped recurrences would hide whether this failed once or all afternoon.

`CredsForDevs: Show Diagnostics` opens the channel and offers the file path; it is declared
palette-only in `manifest.test.ts`, because the diagnostics belong to the window rather than to
any row.

`DiagnosticWriter` (`diagnosticWriter.ts`) is the WRITING half of that channel, as a type a
`vscode`-free module can depend on — three methods, no `show`, no `dispose`, no file path.
`DiagnosticLog` says `extends vscode.Disposable, DiagnosticWriter` rather than spelling them out.
It exists because the alternative for a pure module that needs to report something was importing
`vscode` (breaking the `vscode`-free rule) or declaring its own private sink type, which is how one
concept becomes three names.

### A failed share says which of three things went wrong (1.5.0)

A share or a password-protected export that will not open at the far end has exactly three possible
causes, and until 1.5.0 the product could distinguish none of them. `openWithKey` raises one
sentence — *"wrong master PIN/password or the data was modified"* — `acceptOne` replaces it with
*"does not decrypt with that PIN"*, `acceptMany` swallowed it entirely inside `resolveShares`' own
`try/catch`, and **none of the three wrote a line anywhere**. A report arrived as a screenshot of a
toast, and there was nothing else to read.

`shareDiagnostics.ts` (pure) now assembles four lines — `share SENT`, `share ACCEPT FAILED`,
`export WRITTEN`, `external import FAILED` — from three values, each with its own reason for being
safe to write down:

| Field | Where it comes from | What it settles |
|---|---|---|
| `blob=` | `blobFingerprint` over the salt, IV, tag, ciphertext **and the KDF parameters**, serialised as JSON so a damaged field carrying a separator cannot collide (`keyFingerprint.ts`) | **Pairs the two machines** — the server mints its own share id, so nothing else is the same on both ends — and separates *the bytes changed in transit* from everything else |
| `key=` | the key `scrypt` already derived, reported out of `sealBlob`/`openBlob` | whether the two ends derived the same key at all: the secret and the key id, together |
| `pin len=… ws=… unusual=…` | `transitSecretReport.ts` | which HALF moved — a trailing space, a hyphen substituted for an en dash, an invisible character |

Read in that order: `blob` differs → the transport; `blob` matches and `key` differs → the secret
or the address, and the shape says which; both match → the bound label, so compare `aad=`. Both
lines carry `entity=`, so a pair can be found by eye as well as by fingerprint.

Three decisions are load-bearing:

- **The fingerprint is of the DERIVED KEY, never of the secret.** A truncated hash of the PIN would
  be an offline guessing oracle — a candidate testable with one SHA-256 instead of one scrypt, which
  is the entire wall `pinPolicy.ts` argues the design rests on. Fingerprinting what scrypt already
  produced costs an attacker exactly what they were already paying, and 32 bits of a 256-bit key is
  not a key. It is reported through a callback on `sealBlob`/`openBlob` rather than re-derived, so it
  costs no second KDF; on the open path it is reported BEFORE the tag is checked, because the value
  is wanted precisely when the open is about to throw.
- **An unusual character is NAMED only from a fixed table, and only while such characters are a
  strict MINORITY of the value.** The table is the substitutions a transport makes — dashes,
  no-break and zero-width spaces, curly quotes — so naming one narrows a position to one of
  nineteen. Naming an ARBITRARY code point would spell out a secret written in a non-Latin script,
  character by character; those are only ever counted. The minority rule is the second half, and it
  came from a security finding: requiring printable ASCII to be PRESENT is not enough, because `A`
  followed by seven en dashes passes the strength floor with one ASCII character and would have had
  seven of its eight positions spelled out. It is deliberately not keyed on whether the extension
  DREW the value — a typed PIN is precisely the one somebody re-types by hand at the far end, which
  is where a substitution comes from.
- **The logger is a REQUIRED dependency** of `ShareInbox`, the export command and the import
  command. An optional one is a promise of diagnostics that some construction path quietly does not
  keep, which is the failure being fixed.
- **`ShareDiagnostic` carries a SHAPE, never a secret.** `describeTransitSecret` runs at the capture
  site — inside `sealWithDiagnostic` and `acceptFailureOf` — so the value that travels between
  modules is already irreversible. A model holding a plaintext PIN is one a later change can
  serialise, cache or post to a worker without anybody noticing what it holds.

Three ordering rules make the lines true rather than merely present:

- **A batch accept reports once, at the END of the conversation.** A round-robin leaves items
  unopened after every round and routinely opens them with the next PIN, so reporting per round
  wrote a permanent failure line — carrying the wrong sender's PIN shape and key fingerprint — for a
  share that then imported correctly. `acceptMany` accumulates one `ShareAttempt` per item across
  the whole conversation and writes at the end; an item with no attempt (the person pressed Escape
  before typing anything) is not written at all.
- **`share SENT` is written inside `deliverToRecipient`, past the append.** It hands its sealed
  diagnostics back on the failure path too, and writing those would claim a pairing the recipient
  can never make.
- **A file read that fails is inside the import command's `try`**, so a deleted or locked file
  reaches the same diagnostic and the same message instead of an unhandled command rejection. A path
  where no password was ever asked for says `password not-asked` rather than describing an empty
  one — `len=0 … unusual=EMPTY` would read as somebody having submitted a blank password.
- **A TERMINAL failure is never relabelled by a later wrong PIN.** `wrong-password` is the only
  retryable kind, so `rememberAttempt` lets only that one be replaced: an item that failed as
  `unsupported-version` or `corrupted` keeps its reason however many PINs are typed afterwards.
  Reached by the second review round from a PIN ORDER — the right PIN first, a wrong one after.
- **The KDF parameters are inside `blob=`.** `openBlob` derives with `paramsOf(blob)`, so they decide
  the key as surely as the salt does; left out, a change touching only that metadata would leave
  `blob=` equal while `key=` differed and send the reader towards the secret for a change in the blob.

`resolveShares` takes an `onFailedAttempt` callback so the batch path reports the item that failed
and the real `BackupError.kind` — a form this build cannot read is no longer reported as a wrong
PIN alongside the rest. Every caller-supplied field goes through `logSafe`, which escapes control
characters **and the field separator**: a newline in an entity name would forge a second LINE, and a
`·` would forge a second FIELD, putting an attacker's `blob=` ahead of the real one.
`scripts/ssh-agent-itest.cjs` (`npm run itest:ssh-agent`) drives the **real** OpenSSH tools against
the compiled agent: `ssh-add -l` must list the key, and `ssh-keygen -Y sign` must produce a
signature `ssh-keygen -Y verify` accepts. It needs no VS Code and no server, and it is the check
that would catch a wrong public blob or a mis-encoded signature — the two mistakes a unit test can
agree with itself about. On Windows it uses `C:\Windows\System32\OpenSSH` deliberately.

`scripts/masked-run-itest.cjs` (`npm run itest:masked-run`) drives the pseudoterminal against a real
child through a real shell, and asserts the value the child prints does not reach the terminal.
**Both run on Windows and on Linux/WSL, and both were run on both** — that is where the shell
mismatch in the masked run was found, rather than in review.

### Testing a `vscode`-bound module, and the trap in it (audit A3)

`src/test/vscodeStub.ts` holds the `Module._load` dance in one place — twelve test files carry
their own drifted copy, and new tests use this instead. `loadWithVscode(path, stub)` installs a
stub and loads the module under it; `configStub()` answers `workspace.getConfiguration` from a
plain object and records writes.

**It evicts the whole compiled graph from the require cache, and that is the point.** `require`
is cached and these modules capture `vscode` at import time, so evicting only the module under
test is not enough: `transportFactory` imports `nasPaths`, and a freshly-loaded factory would
still consult the `nasPaths` copy bound to an EARLIER test's stub — reading settings that are no
longer the test's and routing to the wrong backend. The first version of the helper did exactly
that, and the seven tests it broke read as routing defects rather than as a stale cache. A
stubbed test that quietly asserts nothing is the failure mode this whole file exists to avoid.

What the first modules covered under it pin, all of which fail silently rather than loudly:

- **`nasPaths` / `backupPaths`** — the email is matched case-insensitively (a case-sensitive
  lookup does not error, it falls back to the GLOBAL folder and syncs the account somewhere
  else); a whitespace-only setting is unset rather than a folder named `" "`; writing an
  override finds the existing key whatever its case, instead of adding a second entry the
  reader never sees; and a per-account interval of `0` means "disabled", so the falsy check
  that treats it as unset silently re-enables a schedule somebody turned off.
- **`envApply`** — each bound field reads its own source; a name bound to something not stored
  writes NOTHING, because an empty variable reads to a shell as set-and-empty; and a name that
  stops being bound is deleted, so no secret outlives its binding in every future terminal.
- **`transportFactory`** — git is asked first but only about shapes that can be nothing else,
  so `https://host/path` stays a server URL; an unconfigured account gets no transport rather
  than an invented default; and a git location in a build with nowhere to clone refuses instead
  of creating a directory named after a URL.

**The helper gained two things as the harder modules arrived.** `loadWithVscode` takes an
optional third argument substituting arbitrary modules by the request string the module under
test writes (`{'node:os': …}`, `{'./sshAgentServer': …}`) — that is what makes a private consent
callback reachable through its REAL wiring rather than by reaching into the object. And
`StubEventEmitter` delivers to its listeners instead of recording calls, which is the only way to
read what a `Pseudoterminal` writes to a screen.

**What the rest of the modules pin**, chosen so that each test names a consequence rather than a
call:

- **`maskedTerminal`** spawns real children that print the secret they were given; the screen must
  never show it, including when the value is split across two chunks. **`sshConnect` /
  `sshUseActions`** are tested as a SEQUENCE, because nothing either returns says whether a
  decrypted key reached the disk or is still there: the key files are real files in a temp
  directory, so "it was deleted" is answered by the filesystem.
- **`syncManager`** — the three refusals, each guarding a different way to make every machine
  worse: a locked vault, a detected tamper (re-encrypting would write a fresh valid MAC over the
  altered file), and an unreadable local tree (the merge would empty the vault and the push would
  empty every other machine in turn).
- **`credsAgentServer`** is driven over real HTTP, and the `perform()` seam is proved by BREAKING
  it: replacing masking with a pass-through turns three tests red across both entry points, and
  removing the consent gate turns four red across both. Two doors reach that seam — a bearer token
  and a CLI alias — and only a break that reddens both is evidence the extraction holds.
- **`webauthnPrf`** is driven by a stand-in browser that fetches the real page and posts back, so
  the unguessable path segment and the nonce check are tested by making the request a hostile
  local process would make.

**Four fixtures that made a test pass for the WRONG reason.** This is the failure mode of a
stubbed suite, and it cost more time this session than any real defect:

| fixture | what it silently did |
|---|---|
| a key wrap keyed `type` instead of `kind` | not a webauthn wrap → `backupWriteMode` answers `pin` → the test exercises the path it exists to prove is NOT taken |
| an entity without `isSshEnabled` | `isBackupBundle` rejects the payload → `syncProfile` throws before the merge → three "nothing was written" tests never reach their guard |
| a share item of `{id}` alone | `sharesFromEnvelope` drops it → "shares survive the rewrite" passes against zero shares |
| a 7-character secret | below `MIN_MASKABLE_LENGTH` (8) → never masked → reads as a masking defect in the module |

The lesson each time was the same: build the fixture against the REAL validator, not against a
reading of the type. Where a name is computed — backup file names, socket paths — read it back
from the function that computes it instead of guessing it.

**`extension.ts` is wiring, and the decisions that were hiding in it have been moved out.**
After A1 it constructs the managers and registers the commands; the logic it used to hold lives
in modules tested directly. What remained were four unexported functions — real decisions, in a
3,500-line file no unit test can load. They are now `commandTargets.ts` (146 lines, no `vscode`
import, so plain functions with plain inputs) and `commandTargets.test.ts` (19 tests).

`asElement` is the gate every command passes through: VS Code hands a command whatever the
invocation carried — a tree element from a context menu, `undefined` from the palette, and for a
multi-select action a second array that may hold rows of any kind — and each shape is checked for
the fields its commands will actually read. Two of its answers are decisions rather than
validation, and both are now pinned: a **shadow row is NARROWED to the plain node element**, so
every command reachable on the real row works on it with no second code path; and the
**account-root group is refused**, because the command bound to a folder group has nowhere to go
from there. Breaking either turns a test red.

What is left in `extension.ts` is registration, whose manifest↔handler correspondence
`commandsRegistered.test.ts` already checks by scanning the whole `src/` tree — deliberately not
one file, because handlers keep moving out of it. That check and this extraction are the same
argument from two directions.

## The tails pass (2026-08-27, `PLAN_tails.md`)

One session re-read every open plan against the code and then closed what it found, plus what the
owner found while watching. Each item's record — symptom, mechanism, deviation — is in the plan;
this section says where the code went, so a reader of the module can find it.

| What | Where | The rule it left behind |
|---|---|---|
| The viewer's markup is pure (T9/T12) | `entityViewPage.ts` (markup), `entityViewCopy.ts` (the copy switch), `entityViewPanel.ts` (the panel only) | Both two-column pages take `PAGE_MAX_WIDTH_PX` / `TWO_COLUMN_AT` / `THREE_COLUMN_AT` from `webviewHtml.ts`; a test fails if either page gets a private number |
| Framed groups in the viewer (T19) | `viewFrame()` in `entityViewPage.ts` over `FORM_SECTIONS` | Colours by section **id** from the form's catalog — one colour per group on every kind and both pages |
| The PIN advisory reaches an input box (T1) | `pinPolicy.ts pinFeedback(value, mode)`, `pinInput.ts` | `choosing` gets the crack-time estimate, `entering` gets refusals only; the refusal text is byte-identical to `validatePin`'s |
| New rows glow (T13/T15) | `arrivalHighlight.ts`, merged INTO `DepDecorationProvider`; `announceArrival()` in `extension.ts`; `searchBox.ts` | One decoration provider, never two; the filter box sets `ignoreFocusOut` so clicking a result cannot read as Escape |
| Capability filters (T23b) | `searchPredicates.ts`, `providerSearch.ts`, `NodeJudge` in `treeSearch.ts` | Predicates read metadata only; `mcp:` answers through `resolveMcpInTree`, the badge's own resolver; unknown predicates are named on the search row |
| CLI access on the entry (T23a) | `cliCommandFor()` in `entityViewPage.ts`; `cliAliasesFor()` in `extension.ts` | The verb follows the kind from the CLI's own usage text |
| Agents learn configs (T10) | `mcpSnippetRoute.ts`, `visibleConfigDetails` in `mcpEntries.ts`, `creds_config_snippet` in `src_mcp` | Same `configSnippet.ts` catalog as the viewer, byte-identical by test; the response shape has no field a secret could travel in; the lookup goes on to the next account when an earlier one has no visible config with the id |
| Missing tools become offers (T20) | `toolCheck.ts` (recipes), `toolEnsure.ts` (modal + terminal), `sshClientPresent`/`pathSshIsBuiltIn` in `sshProgram.ts` | The bare `ssh` is kept wherever PATH's client can serve; the full System32 path only where an MSYS ssh shadows it |
| Generators take orders (T14) | `formGenerate.ts`, `PASSWORD_LENGTH_CHOICES` / `SSH_KEY_TYPES` / `PASSPHRASE_WORD_CHOICES` in `secretGenerator.ts` | Every value off the page is clamped host-side; Ed25519 first, RSA-2048 never offered |
| Text zoom (T28) | `zoomControl.ts` (pure), `uiScaleHost.ts` (the setting + push to every panel) | The press is reported, the setting is the truth, every open page follows |
| File metadata, and the config-key bug (T27) | `attachmentMeta.ts` — stamps, `carryThroughDetails()` as the single write seam | An ordinary edit used to drop `configKeyHash`; the seam carries it while the entry stays a config |
| The pentagon (T25) | `pentagonEdges()` in `mcpIcons.ts`, `scripts/generate-mcp-icons.mjs` | Five edges clockwise from the upper-left (green); the set is kind-less, 20 files |
| The tree in layers (T29/T32/T33/T35) | `accountItem.ts` (row + separator), `accountCounts.ts`, `separatorBefore()` in `treeDataProvider.ts` | **Shared with me is the FIRST root**, under the filter row and above every account — built last, it sat where nobody scrolls, and it is the one root whose contents somebody else decides. Separators only BETWEEN roots, by one rule that covers both boundaries: a separator precedes an account when something other than the filter row is already above it. `beforeRowId` is the account it sits above, because VS Code keys a row on its id and two separators sharing one would collapse into a single row. Counts `entries / trash / shared` with zeros written; colours per number declined — a description is plain text. **Under an account the corporate sections come first, Server then Team** (2026-09-12, `corpSections()` in `serverItems.ts`): Server is one row and Team is a list, and a single row above a list is a header — below it, it reads as the list's last member |
| One highlighter, four surfaces (T17) | `tok-key` in `scriptRender.ts`; `overlayEditorWiring()` in `entityFormScriptGen.ts` | Stripping the spans re-yields exactly the escaped input, per language |
| Help (T21/T22) | `helpContent.ts` (the schema, the assembly, the fallback rule), `helpOrder.ts` (the 35 ids in their deliberate order), one body file per language — `helpEn.ts`, `helpRu.ts`, `helpUk.ts`, `helpDe.ts`, `helpEs.ts` — plus `helpPage.ts`, `helpPanel.ts`; `credSshManager.helpLanguage` | **All five languages complete, 35 articles each (2026-09-06)** — English required, and a language that ever loses one falls back VISIBLY article by article rather than hiding it; the view is named once and the mark sits first in its title bar. Split by language in 0.10/1.0.1 because one file held schema and prose and hit 765 of 800 lines with two of five languages in it; `test/helpCatalog.test.ts` holds what the split made newly possible — an id that stops matching between the order and a body map drops an article out of the help with nothing to notice |
| The help cannot fall behind the menus (T21b) | `test/helpCoverage.test.ts` — `ALIAS` (the words the help uses instead) and `SELF_EVIDENT` (a written reason there is no article), plus the same forced choice over every setting | Every contributed command clears it one of three ways and there is no fourth, so a new command fails until somebody decides which. The audit that produced it found six commands nobody had written a sentence about, in a catalog reviewed twice |
| The listing cannot drift (T4) | `test/listingCoverage.test.ts` | Every command title and setting key must appear in `README.md` |
| The ratchet (T3) | `sizeRatchet.ts`, `scripts/size-ratchet.mjs`, `.size-baseline.json`, CI | An exempted file may shrink, never grow |
| One click previews, a double click pins (T11) | `viewerClicks.ts` (`ViewerClicks`, `clickToView` — the state machine), `showPreview`/`pinPreview` in `entityViewPanel.ts` | The editor's own model: ONE shared preview tab for single clicks, a tab of its own on a double click. The workbench's double-click toggle is left alone — two restore attempts (a same-id refresh, then a re-created row) were measured slow and flaky and are deleted |
| Server Metrics… (server-ops 5) | `serverMetricsPage.ts` (pure), `serverMetricsCommand.ts`, `OrgRecoveryClient.readMetrics` / `.probeMetrics` | An **administrator's or an officer's** row (2026-09-12; it was `account-corpOfficer` alone until `/api/metrics` became `RequireAdminAsync`). `probeMetrics` classifies the refusal — unreachable / refused / older — so the tree's Server section can DRAW it where the tab shows a sentence |
| The Server section (2026-09-12) | `serverItems.ts` (pure rows + `corpSections`), `githubReleases.ts` (`vscode`-free, injectable fetch), `ServerSection` + `refreshServerMetrics` in `orgPolicyRefresh.ts`, the `record` seam in `backupWatch.ts` | Four rows on an administrator's account row — Server ▸ Version / Vaults / Backup — above Team, because a single row above a list is a header. Read-only; the one action it offers is the EXISTING `credSshManager.orgBackup`. **Both caches hold an ENVELOPE** (`ServerRead`, `BackupRead`): the last value that arrived plus the CURRENT read's outcome, so a row keeps what it knew while saying that the latest attempt did not land — the backup half recorded only successes at first and drew a green check against a server that could not be reached. **A read is fenced against a repoint**: the server it was asked of is captured before the await and checked before the write, because an account keeps its id when it moves. **The release check walks every page** before choosing, since GitHub orders by publication and a backport publishes after a higher version; each request carries a deadline, and a failed check waits `RELEASE_RETRY_MS` rather than walking five pages again on the next readiness tick. **Since #134** the Backup row tells the last run from the last success, the Vaults row names pending shares, and the backup tab writes every status it reads into the same cache, so the row moves with the tab |
| Restore from the Trash (T34) | `trashedFrom` on `TreeNode`; `restoreTarget()` in `trash.ts`; `moveToTrash`/`restoreFromTrash` over one `relocate()` seam in `storageManager.ts`; `restoreCommand.ts`; `entity:trashed` in `treeRowText.ts` | Deletion remembers the folder in the same write as the move; Restore goes back there or to the root, never into the Trash again |
| One group grid for both pages (T24/T24b) | `groupsGridCss(className, thirdColumn)`, `COLUMN_MAX_PX`, `THREE_COLUMN_PAGE_MAX_PX` in `webviewHtml.ts`; the viewer's `agentGroup` frame in `entityViewPage.ts` | A column never gets narrower because a third one came: the page widens by a column and a gap, and the third column exists only where the window holds three full ones — and only on the form; the viewer's agent frame stays in the second column |
| Folder descriptions underlined (T30) | `treeDescriptions.ts` `underlined()` / `plain()` | Marks are woven at render time only; search reads `folderType`, never the marks |
| The agent-doors footer (T24b) | `agentDoors.ts` (`agentDoorRows`, `doorsOf`, `standingConsentFor`), `agentDoorsHtml()` in `entityFormPage.ts`, `runDoorCommand` in `entityFormHost.ts` | Doors have one owner each — the form lists the live ones and links to the owning command; nothing live, no footer. **A never-ask entry is one of those doors** (#95, S3.3) and is listed first, with the modal-free ones: `standingConsent` is `ask === 'never'` AND `use === true`, both halves, because the row says an agent may USE this entry without being asked and with `use` off no agent can use it at all. The predicate is `standingConsentFor` in `mcpAccess.ts`, beside the resolver — a broker check or a command needing the same answer must not import a UI module to get it. Its wording says *saved as*, since it is the one row whose value the form itself can change, and it is the one row with **no manage link**: its control is a few lines above it on the same form, and `editNode` there would re-open the form and discard what somebody had typed. The CLI row's claim that the alias routes have **no consent modal was false** and is corrected in the same change: `handleAlias` mints a grant and calls `perform`, which calls `consent` — an alias call raises the same dialog a token call does. **Its replacement was then false the other way** and S4.3 corrected that too: *whether a dialog appears follows this entry's consent setting* handed the alias door to a cadence that cannot reach it, since `preConsent` is wired into `mcpDoor` alone (D1) while `handleAlias` mints a fresh grant per call. The row now says it asks **every time, whatever the consent setting above says** — the one place that matters, because it sits under a row telling the same person an agent may use this entry without being asked. The test reads the route as well as the text: `handleAlias`'s own slice of `credsAgentServer.ts` must not mention `preConsent`, so re-wiring the door turns the sentence red instead of quietly making it false a third time. The code-access key's *no consent modal* is true and stays |

Left for a person, recorded in the plan: T2 (the `.localhost` RP-ID probe — Edge + YubiKey, the
owner runs it) and the Marketplace screenshots. T5 (tags), T11, T24b and T30 closed on 2026-08-28
after the owner's answers; T25 stays as shipped in 0.80.0 by his choice.

## The split of `extension.ts` (roadmap A1, in progress) and the shapes union (A4)

`extension.ts` went from 5689 lines to **1105** on 2026-08-28, in two stages, both verbatim moves —
the roadmap's rule was "move what is written, do not rewrite it", and the compiler resolved every
module's imports from `extension.ts`'s own import table.

Stage 1 took the module-level helpers into seven feature modules: `entityViewerCommands.ts`,
`entityEditCommands.ts`, `vpnRun.ts`, `importCommands.ts`, `mcpHooks.ts`, `installFlow.ts`,
`configCommands.ts`; the window's environment collection became `envCollectionRef.ts` so a moved
function can reach it. Stage 2 took the 96 command registrations out of `activate` into
`src/commands/`: `entityCommands` (copy, show, connect), `treeMutationCommands` (add, edit, delete,
move, trash, import/export, configs), `runCommands` (run, script, run-with-secrets),
`recoveryCommands` (corporate recovery), `keyCommands` (security keys, the recovery code, locking),
`agentCommands` (CLI access, the bridges, the SSH agent, installs), `wslRelayCommands`,
`accountCommands` (sync, backups, accounts), `shareCommands`, `viewCommands`. Each exports
`register…Commands(host)` with an explicit `…Host` interface — the locals of `activate` the family
uses, and nothing else — and `activate` builds each host where its last registration used to stand,
so no closure captures a `const` before it is defined. The registration order changed by family;
nothing in `activate` executes a command before it is registered.

What stays in `extension.ts`: the wiring — construction, the sync/backup/lock timers, readiness,
the arrival highlight, the hosts. The complexity and function-length ceilings are a per-file
disable on the moved code (the A2 pattern): a boundary for new code there, met by each handler when
it is next touched for a reason of its own. `extension.ts` keeps its `max-lines` exemption and its
ratchet baseline (1105), and can only shrink.

`entityShape.ts` (A4) is the union of the eight shapes — `ssh`, `sshkey`, `db`, `vpn`, `terminal`,
`script`, `config`, `credential` — each with the fields that belong to it. `shapeOf` is the one door
from the on-disk record to the union (a pre-0.54 record's kind resolves the way every reader
resolves it), `shapeAs` serves a reader of one kind, and a `Record<EntityKind, …>` makes a ninth
kind without a shape a compile error. `EntityMetadata` itself stays one interface: it is the record
in every vault, share and backup, and its readers are not rewritten — the deviation from the
roadmap's original wording, recorded there.

## Node writes: a patch at write time, behind the lease (2026-09-06)

`updateNode(accountId, node)` took a WHOLE node from its caller and mapped it over the stored list.
Whatever that caller had read earlier is what got written — so a rename that landed in between was
erased, silently, leaving a vault so self-consistent that no later sweep could find the loss. Sixteen
call sites passed a node they had read earlier; every one of them was the defect.

**`updateNodeFields(accountId, id, patch)` is now the way a node changes.** It composes the patch
onto the node **as it is at write time**, so anything that changed underneath survives. The method is
not new — it was `relocate`, private, doing exactly this for a move. Making it public and pointing
the callers at it was the whole fix, which is what the reuse-first rule is for.

It is a **patch, never a merge**, and the difference is the trap in the obvious alternative: a merge
that resurrects a field the person deliberately CLEARED is a worse defect than the one being fixed,
and silent in the same way. Naming `details` in the patch replaces `details`; naming nothing leaves
it alone. `nodeWriteRace.test.ts` holds both halves.

**And that left the metadata undone**, which the code round found after the first half shipped:
`details` is one top-level field, so a caller changing one thing inside it still had to rebuild the
whole object from a snapshot — nine of them did. `updateDetailsFields` merges into the details as
they ARE, and the clearing semantic survives because of how this product spells a clear: a field
NAMED with `undefined` (`pinProtected: on ? true : undefined`) still clears, a field left out is
left alone. The two methods therefore mean different things on purpose — replace a whole `details`
when the caller genuinely has the whole new one, merge when it is changing a field — and the entity
form keeps the first, because there a field disappearing from the object IS how it gets cleared.

`updateNode` survives with exactly one caller — `shareInbox.ts`, where an accepted share genuinely IS
the record now — and its doc comment says so, because a method that is easy to misuse and documented
as dangerous is still going to be misused.

### The lease had to learn it was already held

Putting the write behind `this.writes` was the second half, and it deadlocks naively:
`LeasedQueue.run` goes through a `SerialQueue`, whose implementation is `tail.then(work)`, so a
nested `run` queues behind the task that is calling it while that task waits for the nested one.
`createEntityWithSecrets` already runs inside the lease, so the shape was reachable rather than
theoretical.

**A boolean was tried first and is wrong.** While the holder is suspended at an `await`, an
UNRELATED caller can enter `run`, and a flag cannot tell that caller apart from a nested one. The
control test in `crossWindowWrites.test.ts` — *"the same two operations in ONE window cannot
interleave"* — caught it on the first run by letting an import execute inside a removal, which is the
exact interleaving the class exists to prevent. Worth recording because the boolean looks obviously
correct in a single-threaded language, and single-threaded is not the same as uninterruptible.

What shipped is `AsyncLocalStorage`, which answers the question actually being asked: *is this call in
the async context of the work that holds the lease?*

**And "inside" is not enough on its own** — a review round found the hole before it shipped.
`AsyncLocalStorage` is inherited by every task the holder starts, so two writes fired with
`Promise.all` from inside the lease both see the context; under a naive *run inline* they execute at
once, each reading before either writes, and the second erases the first. That is the defect the
lease was being extended to close, reintroduced one level down. So each level carries a queue of its
own: nested work runs on its PARENT's queue, which makes siblings take turns, and receives a fresh
queue for whatever it starts in turn, so a child awaiting a grandchild is never queued behind itself.
`leaseReentrancy.test.ts` holds all five cases.

**The context is closed when the work ends**, and that is a third thing the reviewers had to find.
`AsyncLocalStorage` is kept by anything the holder SCHEDULED, so a `setTimeout(() => void run(…))`
fired inside the lease still sees the context when it runs — possibly long after the lock was
released — and would write unserialized. The proposed remedy, holding the lease until such work
finishes, is worse than the disease: a forgotten timer would then hold the lock for ever, against a
design whose TTL exists precisely so a dead holder cannot. Closing the level when its work returns
sends the late caller down the ordinary path instead, and the test that proves it had to be written
three times — the first fired its timer while the holder was still running, which is a legitimate
nested call; the second landed after the lease either way, so the order proved nothing; the third
gives the late work somebody else's turn to try to cut into.

**The read happens inside the lease, and it is a fresh read.** `nodeEntry` calls
`globalState.get(...)` on every access and reuses its cache only when the returned reference is
identical, so a value another window has written cannot be served from cache once VS Code has
propagated it. What the lease cannot do is make that propagation synchronous: if window A's write has
not yet reached window B's memento when B takes the lock, B composes against what it can see. That is
the residual, it is the same class as the one named in `windowLock.ts`'s own header, and it is
narrower than what was there before by the whole width of a human edit.

## A share's label is bound to its ciphertext (0.82.1)

`sealShare` passes the four label fields — `fromEmail`, `entityName`, `entityKind`, `createdAt` —
as GCM additional authenticated data (`shareLabelAad`, `shareFormat.ts`) and stamps `format: 2`;
`openShare` opens a bound item with the same AAD, so a label edited after sealing fails exactly as
a wrong PIN does. A legacy item (no `format`) opens without AAD while `legacyShareAllowed(version)`
holds — until `LEGACY_SHARES_UNTIL = '0.85.0'` — and is marked *label not bound* in the inbox and on
the PIN prompt; from the cutoff it is refused with a request to update the sender. Together with
the Ed25519 sender signature this closes the 2026-08-23 review's finding 7.

## The server share form, and why one AAD could not serve both transports (0.88.0)

`sealShare` takes the **form** from the transport, because a share's AAD can only cover fields that
survive the trip. Three forms, in `shareFormat.ts`:

| form | `format` | AAD covers | transport |
|---|---|---|---|
| `bound` | `2` | `fromEmail`, `entityName`, `entityKind`, `createdAt` | folder, git |
| `server` | `3` | `entityName`, `entityKind` | vault server, contract ≥ 2 |
| `legacy` | *(absent)* | nothing | pre-0.82 senders, and a vault server below contract 2 |

**Why the bound form cannot travel over the server.** `POST /api/shares` deliberately does not
accept `fromEmail` or `createdAt` from a client — the server stamps both, the sender from a
verified token, which is the whole difference between that transport and a shared folder. Those are
two of the four fields the bound AAD covers, so the recipient recomputes a different AAD and
decryption fails. 0.82.1 sealed every transport in the bound form and shipped; between then and
0.87 **no share sent through a vault server could be opened**, first as *"wrong master
PIN/password"* and, from 0.85.0, as *"sent by an extension older than 0.82"* — a sentence that was
false in every part when the sender was current.

The server form therefore binds only what the sender controls and the server copies verbatim. The
two omitted fields lose nothing: a token stamp is a stronger claim than a tag the sender computed
about itself.

**`format: 3` is honoured only for an item that came off a vault server.** Off one it is
security-review finding 7 in a second shape — an AAD that does not cover `fromEmail`, on a
transport where anyone with write access can choose one. `openShare` takes that as a parameter;
`SharingManager.serverStamped(share)` answers it from `senderIsVerified(location)`, the same pure
predicate the *unverified sender* row already used. For the same reason the legacy refusal is never
applied to a server item: the refusal exists for a label nobody stamped.

`shareLabelTrusted(item, serverStamped)` is what the UI asks instead of `shareLabelBound` — a
server share must not be labelled *label not bound* when its label is the one thing that was
verified. (Fixing that also revealed the marker had never rendered: the tree set it and overwrote
the same `description` two lines later.)

## Login and URL on a credential (0.82.0)

A credential carries a **login** and a **URL** — the owner's ask of 2026-08-28. They are a secret
kind: one JSON record under one keychain key (`:fields`, `entityFields.ts`), sealed in the vault,
the share, the backup and the kept versions, merged across machines like the notes, and never in
plain metadata nor in an agent's listing. Unlike the password they are shown in CLEAR on the card
and copied without a round-trip: identifiers, not credentials, so an agent's output is not masked
for them either.

The plumbing lesson: adding the tenth per-entity secret kind was the moment `storageManager.ts`
stopped walking the kinds by hand. `SECRET_KINDS` is the table; export, import, snapshot and the
delete-with-the-entry walk it, and a kind is a row (the audit's "seven kinds walked by hand",
closed). `revisionSnapshot.ts`, `shareInbox.ts`, `exportSecrets.ts` and `syncMerge.ts` each carry the
one line the new kind costs there.

**Open Site in Browser (issue #104).** The URL row in *View Details* carries Open beside Copy
(`siteUrlView.urlRow`; Copy first, because the page's "copied" tick finds the first
`button[data-field="url"]`), and the tree offers *Open Site in Browser* on rows wearing `:url`. Three
rules:

- **Only a web address leaves.** `siteUrl.ts` (pure) is the judge: `http:` and `https:` open, a bare
  host and a protocol-relative `//host` are taken to be https — and `localhost:3000` or
  `grafana.internal:3000` are a host and a port — while everything else, `tel:911` and
  `javascript:1` included, is refused by name, as is a URL carrying a user name or password. A
  one-word host with a port (`grafana:3000`) cannot be told from a scheme, so it is refused with the
  sentence that says to store it as `https://grafana:3000`. A stored URL arrives by sync, share and
  import; it is untrusted input.
- **One door.** `openSite.ts` is the only place a STORED url reaches `vscode.env.openExternal`;
  `openSite.test.ts` scans every source file at every depth (code, not comments) for the name and
  pins the four that use it. The panel opens `state.options.fields.url` — the page names the field,
  never the value — and `viewerOpenSite.test.ts` drives the REAL panel's message loop to prove it.
  The judge returns the query exactly as stored; what VS Code's `Uri` re-serialization then hands the
  OS is not observed (see `module_tests.md`).
- **One PIN door too.** `pinPrompt.admitEntry` is the gate-then-say step the viewer and
  `openEntrySite` share; it used to be written out at each.
- **The menu token is a hint.** `:url` comes from the flag walk (`urlIds`, beside `passwordIds`),
  which reads the fields of credentials only and offers a PIN-protected credential unread. The command
  re-reads the CURRENT url through the same PIN gate the viewer uses (`openEntrySite`), so a URL a sync
  changed since the walk is judged as it is now, and an entry that turns out to have none says so.
- **One PIN door, in a file of its own.** The gate-then-read of the fields record is `entryFieldsDoor.openedEntryFields`;
  *Open Site in Browser* and *Copy Login* (issue #242) both read through it, and the reader-boundary test lists it as the one
  `door`.

### Copy Login (issue #242)

The row's menu offers *Copy Login* (`credSshManager.copyLogin`, group `2_actions@3` beside *Copy Password*, hidden from the
palette) on a row wearing `:login`. The token is emitted by `entityContextValue` after `:pwd`/`:url`, from two sources, one per
place a login lives (`entryLogin.ts`, pure):

| Kind | Where the login is | Where the row learns it |
|---|---|---|
| ssh, vpn (and any record with a non-blank `user`) | the plain `user` of the record | `plainLogin(details)` — no keychain read |
| credential | the keychain's login-and-URL record (`fields.login`) | the flag walk's `loginIds`, from the SAME one read per credential that fills `urlIds`; a PIN-protected credential is offered unread, as `:url` is |

The click (`copyLogin.copyEntryLogin`) copies `fields.login` for a credential — through the entry's PIN door, so a protected
entry asks first and a declined PIN copies nothing — and the record's `user` for every other kind, which opens nothing. The text
goes to the clipboard as it is: no timer, because a login is an identifier the viewer shows in the clear (`entityFields.ts`).
The click reads the STORED node (`storage.getNode`), not the row's element, so a `user` a sync changed since the row was drawn is
the one copied; the PIN box says `copy its login` (Open Site in Browser passes no purpose, as before). A database has no item: its
user lives inside the connection string. The menu token is a hint, as `:url` is: an entry that turns out to have no login says so
(`"<name>" has no login.`).

`cliCommandFor` moved to `cliCommandText.ts` to give `entityViewPage.ts` the line for the row.

## Not for export (issue #122)

Design record: [PLAN_not_for_export.md](PLAN_not_for_export.md).

An entry can be marked **Not for export** (`EntityMetadata.notForExport`, a box in the form's General
section). The mark closes the two exits that hand an entry to another PERSON — *Share with…* (either
transport: the vault server or a shared folder, which both go through `ShareInbox.shareNodes`) and
*Export / Share Externally…*. It deliberately leaves open *Share with Claude Code…* (an agent uses the
entry through the window and never receives the secret), backup, sync and every local use. It is an
honest-client control: it stops the product's exits, not the person, who can still read their own
secret.

```mermaid
flowchart LR
  sel[Selection: a row or a multi-select] --> admit["exportScope.admitLeaving<br/>(before any prompt)"]
  admit -- every entry marked --> refuse[Warning: Nothing to share / export]
  admit -- some marked --> note[Warning naming them] --> go
  admit -- none marked --> go{which exit}
  go -- Share with… --> share["shareNodes(roots minus marked)"] --> walk["payloadsFor: marked → []<br/>entitiesIn: no TOTP question"]
  go -- Export --> export["writeExport(scope.kept)<br/>exportSecretsFor(kept ids only)"]
```

- **One pure module decides.** `exportScope.ts`: `isNotForExport` (an entity only; a folder carries no
  mark), `subtreeNodes` (the walk moved out of `exportCommand.ts`), `exportScope` → `{kept, withheld}`,
  and `admitLeaving`, which both handlers call BEFORE their first prompt — so a refusal comes before a
  form pick or a password, and a partial result is named before the recipients are chosen.
- **The walk is the second guard.** `ShareInbox.payloadsFor` returns `[]` for a marked entity, so a
  folder's walk (`collectFolderPayloads`) skips it at any depth whatever reached the inbox, and
  `sharePayloadBuild.entitiesIn` leaves it out of the one-time-code count. The export handler asks
  `exportSecretsFor` for the KEPT ids only — a marked entry's secrets are never decrypted for a file.
- **The menu is a hint.** `treeRowText.noExportToken` adds `:noexport`; the two menu items carry
  `!(viewItem =~ /:noexport/)`. Folders never wear it, since the rest of them may still leave. A
  multi-selection anchored on an unmarked row still reaches the handlers, which is why they refuse.
- **A recipient's mark survives an update.** The sender's payload never carries the mark, so the
  inbox's *Update it* branch keeps the one on the recipient's own copy (`exportScope.keepingMark`).
- **The form.** `generalNotes.notForExportField`; posted as `notForExport` by `entityFormScript.ts` and
  kept by `toValues` — never for *Create Entity for…* (`EntityFormOptions.forSomeoneElse`), which
  draws no box because nothing of that entry stays here. The viewer states the mark in Main
  (`notForExportViewNote`).
- **The boundary.** A build older than the mark rebuilds `details` without it on save and its record
  guard strips it on sync and import, so the mark does not survive a trip through an old client. Said
  in the help, the form's hint and the CHANGELOG.

Tests: `exportScope.test.ts`, `exportNotForExport.test.ts` (the real export registration: prompt
order, the ids decrypted), `shareHandlerNotForExport.test.ts`, `shareNotForExport.test.ts` (the real
`ShareInbox`, opened on the wire), `notForExportForm.test.ts`, `notForExportMenu.test.ts`, and the
viewer case in `entityViewPage.test.ts`. Each guard was broken in turn and its test went red.

## The ephemeral tail (2026-08-28, `PLAN_ephemeral_secrets_tail.md`)

| What | Where | The rule it left behind |
|---|---|---|
| *Burn Now…* | `burnNow.ts` (the decision, pure), `burnNowCommand.ts` (the modal), `:burnable` in `treeRowText.ts` | Only on an entry with a lifetime; the one delete path (`deleteNodeRecursive`) — no second way to burn; the modal names a rotated value waiting beside the entry in Delete's words (`rotationWaiting.lostWithDeletion`) |
| The lifetime on the card | `lifetime` in `EntityViewOptions`, from `describeRemaining` | The tree and the card say it in the same words, from the same function |
| The burn across machines | `burnAcrossMachines.test.ts`, `burnPath.test.ts` | A burn on A is gone on B after a sync — node, history, every key; an old backup does not resurrect it (tombstone + horizon) |

## The outcome a recipient reports, and a Team filter that finds what the row shows (2026-09-07, epic 4 story 3)

Two things the shipped extension could not do, both of them one line from where the code already was.

### `?outcome=` — the server could not tell an accept from a decline

Accepting and declining a share are the same call, `DELETE /api/shares/{id}`, and until now the
extension sent nothing to distinguish them — so a corporate server recorded `share.unknown` for every
share anybody ever took ([module_server.md](module_server.md) §What a SHARE writes to the log).

The parameter travels through the path that already existed: `sharingManager.removeOwnShare(share,
outcome?)` → `VaultTransport.removeShare(actingAs, share, outcome?)` →
`ServerTransport.removeShare`, which puts it in the query string. One method rather than an
`acceptOwnShare`/`declineOwnShare` pair, because both call sites already funnel through this one and
a second method is the duplicate that drifts. The two call sites are the two that know: the inbox's
accept (`shareInbox.ts`) says `accepted`, the tree's decline (`commands/shareCommands.ts`) says
`declined`.

**Optional, and it stays optional.** A folder and a git remote accept the parameter and ignore it —
there is no server to tell, and neither transport may grow a corporate concept; both rewrite a vault
file and never build a URL, so nothing is appended to any path. And when nobody says, the query
string is OMITTED rather than sent empty: `?outcome=` is a filter on the empty string and
`?outcome=undefined` is the literal word, which reads like a fault in the server. A build that sends
nothing degrades exactly as every released one does.

**The two words are the server's two, and the agreement is a test rather than a habit.**
`eventQuery.test.ts` reads `http/shares/shares.http` — the requests that run against a real server
before a release — and asserts the words this client sends appear there. Two suites each reading
their own copy of the names prove nothing, which is the family's rule about a contract with two
implementations; this check found the gap the moment it was written, because the server's suite sent
`accepted` and not `declined`.

### Reading the log — `orgEventsClient.ts` and `eventQuery.ts`

`GET /api/org/events`, on `CorpApiClient` like every corporate client since epic 1. `eventQuery.ts`
is pure: the query string (an absent filter is omitted), the row and page guards, and the rule about
the cursor — **an empty page WITH a cursor is not the end**, because the server bounds what one
request may scan, so a caller pages while the cursor is there rather than while rows are.

A page whose shape this build cannot read becomes a sentence at the edge, and ONE unreadable row
fails the page: a row silently missing from a history is worse than an error. A server too old to
have the route answers `404`, which reads as an empty log rather than a failure — the shape `readMe`
and `listProjects` already use, so a readiness cycle against an older server does not report a
failure about a feature that server does not have.

**An older server's silence has a name.** A `404` reads as an empty page — a readiness cycle must not
report a failure about a feature the server does not have — but the page carries `noLogHere`, so a
viewer can say *this server keeps no event log* rather than showing an empty history somebody would
read as *nothing ever happened*. An ordinary empty page does not carry it.

**The live contract check is in the harness, not in a file comparison.**
`scripts/server-transport-itest.cjs` now drives the compiled `ServerTransport` against a running
server, accepts a share saying `accepted`, and reads the row back through this build's own
`OrgEventsClient` to assert the server recorded `share.accepted` naming both people. Two suites each
reading their own copy of the names is not a contract check; this is. It skips loudly against a
server with no roster, because the log only exists in corp mode. Run: `npm run itest:server` against
a corp-mode server on a FRESH data directory.

**Nothing else calls it yet.** The viewer and the tree rows are story 4; this is the client they will use.

### The Team filter matched the email and nothing else

`teamSearch.ts` builds what the filter looks in from what the ROW says about a colleague — the
address, the provider, the role and the project names — read from the same two maps
(`provider.orgRoster`, `provider.orgProjects`) the row renders from, so a filter and a row cannot
disagree about who somebody is. Typing `atlas`, a project name visible on screen, used to match
nobody; typing `dev` matched only people whose address happened to contain it.

What it searches is the row's DATA, not what the row had room to render: somebody on nine projects
renders three names and a count, and all nine are searchable. The truncation is a rendering limit,
not a boundary — the server already decided what this viewer may know about that colleague, and for
a developer it narrows the list to the projects they share. Fields are joined with a space, so a term
spanning two of them matches neither, and a project id the client could not name contributes no text:
matching an id nobody can read would be matching a fact the person cannot see.

The step lives in `teamSearch.ts` rather than the provider for the reason `teamItems.ts` exists —
`treeDataProvider.ts` sits at its 800-line ceiling, and a function that decides text and touches no
`vscode` belongs where it is a unit test.

## Generating an API key (2026-09-07)

A third button beside *Generate password* and *Generate passphrase*: **Generate API key**, for the
value a machine reads — an API key, a personal access token, a webhook secret.

**Why it is not the password generator with the length turned up.** A password is drawn from an
alphabet a person picked classes for, and its symbol set (`!#%*+-=?@^_~`) is chosen to survive a
shell, a URL and a CSV. That is the right trade for something typed into a login form and the wrong
one for a value that goes into an `Authorization:` header, a `.env` file, a YAML document and a
`curl` argument on the way to the same service: each of those has its own opinion about `#`, `%`,
`=` and `~`, and the failure is not a refusal — it is a token that arrives truncated and reads as a
wrong key.

So `generateApiToken` draws **32 random bytes** and renders them base64url (`A-Z a-z 0-9 - _`, RFC
4648's URL-safe alphabet): 43 characters, and the entropy is EXACT — 256 bits, because the bytes are
the draw and the rendering is a rendering, rather than "about 250 from an alphabet of 64".

**No options, deliberately.** It ignores the length select and the four class boxes above it, and a
test passes absurd ones to prove that rather than to describe it. A token nobody types has no reason
to be shorter, and every dial a form could offer has a wrong answer for one of the four places the
value is about to be pasted.

## The event log's tab (2026-09-07, epic 4 story 4)

***Event Log…*** on a corporate account row opens `orgEventsPanel.ts`, and the split is the one this
codebase uses for anything with a message channel: `eventTab.ts` decides, `orgEventsPage.ts` draws,
and the panel is the twenty `vscode` lines between them.

**Not the MCP log's shape.** That one renders once and filters in the page, which is right for rows
already in memory. This log lives on a server that pages AND scopes it, so a filter change and a
"load more" are round trips, and the page's job is to say which it wants.

**The state lives in the TAB, not the webview.** VS Code discards a hidden panel's DOM, so a tab
somebody switched away from and back would otherwise lose every page they had loaded; becoming
visible re-renders from the host's rows and asks the server nothing.

**Every request carries a generation, and only one is out at a time.** A filter change PREEMPTS what
is in flight — it is a different question — and the older answer is discarded when it arrives rather
than being cancelled. Asking for more while a page is out is the fast double click, and it is
dropped: the button is disabled, and two identical requests would append the same rows twice.

**Four groups, and no "everything else".** The three the server can express as kind prefixes
(`share.`, `member.`, `project.`) plus everything. The complement of three prefixes is not something
the server's filter can say, so offering it would mean filtering the rows this page happens to hold
and calling that the log.

**What the page cannot do:** decide who sees what. The server scopes by the caller's own record; the
page draws what it is handed. Every value goes through `escapeHtml`, the only script carries the
CSP's own nonce, and both are tests.

**Four states, four different sentences**: rows; nothing yet; *this server keeps no event log* (a
`404`, which is a server older than the feature — not an empty history); and a failure in the
server's own words with **Try again**. A FAILURE outranks the no-log sentence, and a fresh request
clears it: a `404` answered once must not outlive the question that got it, or Try again against a
server that is merely unreachable goes on reporting its version.

**A tab holds at most 2,000 loaded rows, and what it drops is the OLDEST.** The rows are
newest-first and "load more" appends older pages, so trimming the tail would have kept the oldest
events and thrown away the newest — the wrong half for an audit log, and the opposite of what the
page said it had done. A code round found it; the test names its rows rather than counting them.

**Only "load more" and "try again" are disabled while a request is out.** The group buttons stay
live, because a different group is a different question and the tab preempts what is in flight; the
other two would append the same rows twice. And a closed tab is not drawn into: a request still in
flight when somebody closes the editor would otherwise assign to a disposed webview inside a promise
nobody awaits.

**The developer's "who has shared with me" is this tab**, not extra Team rows — the deviation is
recorded in [PLAN_corp_event_log.md](PLAN_corp_event_log.md), with the reason: a synthetic Team row
would offer a recipient the share rule refuses, which is the failure the Team filter exists to
prevent.

## Corporate roles — the policy document, the admin view, and one request helper (2026-09-06, epic 1 story 4)

The server half of [PLAN_corp_registry_roles.md](PLAN_corp_registry_roles.md) gave every
account on a corporate server a role — `admin`, `member`, `dev` — and one document,
`GET /api/org/me`, that says what the role means ([module_server.md](module_server.md)
§`GET /api/org/me`). This is the half that reads it. **Nothing here enforces anything.** The policy
is what an honest client obeys, and the obeying — refusing an export, stripping a wrap — is epic 2.
What ships here is that the tree knows who administers, a colleague's row says what they are, an
admin can set a role from that row, and every person can read what their server says about them.

```mermaid
flowchart LR
    LOOP[extension.ts<br/>refreshReadiness loop] -->|per account| ROA[refreshOrgAccess<br/>/api/org-recovery/config]
    LOOP -->|per account| ROP[orgPolicyRefresh.ts<br/>refreshOrgPolicy]
    ROP --> OMC[orgMembersClient.ts<br/>readMe · listMembers · setMember · settings]
    ORC[orgRecoveryClient.ts] --> CAC
    OMC --> CAC[corpApiClient.ts<br/>url · headersFor · request · refusal]
    CAC -->|bearer + X-Creds-Contract| SRV[(Cred Vault Server<br/>/api/org/*)]
    ROP -->|facts| CP[corpPolicy.ts<br/>corpPolicy · isCorpAdmin · afterPolicyFetch]
    CP --> CACHE[provider.orgPolicy<br/>provider.orgRoster]
    ROP -->|on success only| HB[(globalState<br/>orgPolicy.lastOk.acct)]
    CACHE --> ROW[accountItem<br/>orgAccessWithRole]
    CACHE --> TEAM[teamItems.ts<br/>teamMember-adminView · role in description]
    TEAM -.->|Set Role…| CMD[commands/orgMemberCommands.ts]
    CMD --> OMC
    ROW -.->|My Role and Policy…| PANEL[orgMemberPolicyPanel.ts<br/>read-only, enableScripts:false]
```

**One request helper, extracted before the second copy existed.** `orgRecoveryClient.ts` carried
the URL join, the bearer and contract headers, the timeout and the "vault server unreachable"
sentence as private methods. The control plane adds a corporate client per epic — members here,
blocking in epic 2, the backup in epic 5 — so by epic 2 there would have been two copies of that
block and by epic 5 four, each drifting from the others the day a header changed. `corpApiClient.ts`
is that block moved, not copied; the recovery client delegates to it and behaves byte for byte as it
did, which `orgRecoveryClient.test.ts` proves unchanged (the characterization test). The one thing
the helper adds is `refusal()`: the `/api/org/*` surface promises a JSON `{error}` on every refusal
because an admin UI has to show *why*, a `426` becomes the shared `tooOldMessage` so one message
greets a person however they hit the contract floor, and a body that is neither falls back to
`HTTP <status>` so no refusal is ever silent. The recovery client does not use it — its endpoints
answer plain text and it reads them as it always has.

**The shapes are checked at the edge, by a table.** `orgMembersClient.ts` guards every document
through `shapeGuard.ts` (`hasShape(value, {field: kind})`, the field-list pattern of
`isServerMetrics` made reusable because this surface has five shapes and a chain of eleven `&&` is a
function the complexity ceiling refuses). A document this build cannot read is a sentence at the
client, never an `undefined` three layers later that reads as "no role". Two deliberate exceptions:
a `404` from `readMe` is `NO_ORG_POLICY` — a server too old to know the route is a server with no
roles, indistinguishable from a personal one, and every readiness cycle against it must not report
an error about a feature it does not have; and `policy` is carried as `unknown`, because what a
malformed policy *means* is `corpPolicy.ts`'s decision. A roster with one unreadable row fails
whole: a person silently missing from a list an admin reads as complete is worse than no list.

**The decision layer is pure, and two rules in it are the story.** `corpPolicy.ts` imports no
`vscode`, so each row of its table is a test (`corpPolicy.test.ts`):

- **The client TRUSTS the server's `policy` and never re-derives it from the role.** The server
  derives it; a second implementation of the same rule drifts the day either side changes it, and
  the two would disagree with nothing to say so. `role` is for the UI alone. An unknown role from a
  newer server is shown as it came and grants nothing. The one case where the client fills in is a
  `policy` that is absent or malformed, and it fills in DOWN — `MOST_RESTRICTIVE_POLICY`,
  `{export: false, share: 'none', moveOutOfProject: false}` — because guessing "everything" would
  hand a developer an export on a parse error.
- **The admin predicate is `role === 'admin' || isOfficer`, never the role alone.** The server's
  `RequireAdmin` admits an officer unconditionally, and an officer cannot be given a registry role
  (the server's `409`), so a UI gated on the role would show the CTO no management actions while the
  server served every one of them. `isCorpAdmin` evaluates it once; the officer test in
  `corpPolicy.test.ts` — role `member`, `isOfficer: true`, admin view — is the one the plan round
  caught backwards.

**A failed fetch keeps the previous answer.** The org-escrow rule, "not knowing changes nothing",
applied to roles: `afterPolicyFetch(previous, undefined)` returns `previous`, so an unreachable
server for one cycle does not demote an admin in the tree or hand a developer the member's view.
`orgPolicyRefresh.ts` runs it per account from the same readiness loop as `refreshOrgAccess`,
never throws (a throw would break the repaint that draws every other row), and writes the success
time to `globalState` under `orgPolicy.lastOk.<accountId>` **on success only** — a heartbeat written
on a failure is a lie the offline lease of epic 2 would later believe. It is a module rather than a
closure in `extension.ts` for two reasons: those guarantees are tests (`orgPolicyRefresh.test.ts`)
instead of hopes, and `extension.ts` sits at its size-ratchet baseline and may only shrink.
An admin's refresh also reads the roster (`listMembers`), which is what gives a colleague's row its
role; a member's window never asks — the route is the admin's, and the only thing the refusal
could do is put a red message in front of an ordinary user every cycle. A demoted admin loses the
roster on the next successful read, so no colleague's role is drawn from a list this window may no
longer read.

**The tree.** `provider.orgPolicy` and `provider.orgRoster` sit beside `orgAccess`, cached for the
same reason (a tree item is built synchronously). The account row folds the role into the recovery
answer with `orgAccessWithRole`: `officer` stays highest (an officer is always an admin, and the
registry cannot say anything about them), `enrolled` becomes `admin` or `dev` by the role,
`none` stays `none` whatever the role — so on a server with no roster the row is byte-identical to
what it was before corporate recovery existed, which the access test pins because every other menu
entry on that row is contributed against the string `account`. The Team rows moved out to
`teamItems.ts` (the `accountItem.ts` move again: `treeDataProvider.ts` stood at exactly 800 lines,
the lint ceiling). A colleague's row takes `contextValue = 'teamMember-adminView'` when the
**viewing** account administers — the row's menu says who is looking, not who is listed — so *Set
Role…* is gated on that value and never appears for a member looking at colleagues. **Every other
Team-row entry is gated on the prefix** `viewItem =~ /^teamMember/`: *Create Entity for…* was
contributed against `== teamMember` exactly, which would have vanished from an admin's rows, and
`orgMembersWiring.test.ts` now refuses any bare `== teamMember` clause. The description keeps the
provider and adds the role only when there is one to know: the roster's word for a colleague, the
viewer's own for the "(you)" row, `officer` for anybody on the roster (a list showing the CTO as a
plain `member` would invite exactly the edit the server refuses), and nothing at all on a personal
server.

**"Create Entity for…" asks the kind first (issue #57, 2026-09-12).** `credSshManager.createForUser`
(`commands/shareCommands.ts`) authors an entity for a teammate with no folder to lock its kind, so the
form opened on `resolveKind(undefined)` — `credential` — and the heading *New entity [credential]* was
read as "creates only a password". The selector was alive over all nine kinds; the default was silent.
The handler now opens `dialogs.pickEntityKind()` as its FIRST prompt — before the sending profile and
the recipients, the `pinForNewEntry` shape on Add — and a dismissed pick creates nothing. The rows come
from `kindItems()`, the one `ENTITY_KINDS`-derived list `pickFolderType` is now also built on (a second
hand-written kind list is how the folder picker once offered five kinds of seven); `markCurrent` appends
`(current)` without mutating the rows, and a NEW entity marks nothing, because marking Credential would
make the old default look chosen. The pick reaches `showEntityForm` as the new `initialKind` option, not
`lockedKind`: `entityFormPage.renderHtml` resolves `lockedKind ?? initialKind ?? resolveKind(d)`, so the
form opens on the pick with the selector editable and no *"fixed by the folder's type"* hint, and a
folder's type still outranks a pick when both are set. `shareCommands.test.ts` records the prompt ORDER in
the stub and asserts the kind pick is first and that a dismissal prevents every later prompt;
`dialogs.test.ts` pins the shared list; `entityFormPage.test.ts` pins the precedence.

**The two commands** (`commands/orgMemberCommands.ts`). *Set Role…* on a colleague's row: a
QuickPick for the role with the current one marked from the roster, a second one for the share
default only when the role is `dev` (it takes effect for nobody else, and a question whose answer
changes nothing is not asked), escaping either cancels everything, then `PUT`, then the viewing
account's policy and roster are re-read and the tree repainted so the row says the new role. A
`409` (a recovery officer), a `403`, a `503` are shown as the server's own sentence, because that is
the one the admin can act on. *My Role and Policy…* on any `/^account-corp/` row does a fresh read,
not the cache — the page is where somebody goes to see what is true *now*.

**The page** (`orgMemberPolicyPanel.ts`) exists for the reason the corporate-recovery page does:
a policy nobody can see reads as a broken product. Built exactly like that page —
`enableScripts: false`, no local resources, every server-supplied string escaped — because a role is
a string a newer server may spell any way it likes and a project id is what an admin typed, the
provenance behind the 2026-08-26 HIGH finding. It says the role (an officer is called an officer),
what the policy allows, the projects, the lease in words (`0` is "strictly online"), and — in so many
words — what THIS build does about each row, in a third column. That column replaced one sentence
saying none of it was applied, which had become the opposite of what happens: `exportCommand.ts` and
`backupScheduler.ts` both call `refuseExit`, and `standingGate` refuses to open an account whose
lease has run out, while sharing and moving an entry out of a project genuinely are still only
shown. Per row rather than per page, because the rows no longer agree — and a page that read
"not enforced yet" over a row that IS enforced is the same broken product the sentence was written
to prevent, pointing the other way.

**Wired in `activate()`, and the scan says so.** `orgMembersWiring.test.ts` requires a production
file that *imports* `orgPolicyRefresh` and calls `refreshOrgPolicy` (the first version accepted
`host.refreshOrgPolicy(...)` in the commands module as a caller while the readiness loop still
called nothing — watched, and tightened), that `orgMembersFor` and `registerOrgMemberCommands` have
callers, that both commands are registered, and that `teamMember-adminView` is assigned by a source
file and not only named by the manifest. Tests added: `corpPolicy.test.ts`, `orgMembersClient.test.ts`,
`orgPolicyRefresh.test.ts`, `orgMemberPolicyPanel.test.ts`, `orgMembersWiring.test.ts`, plus new cases
in `orgRecoveryAccess.test.ts` and `transportFactory.test.ts`; `orgRecoveryClient.test.ts` is
unchanged. Not built here, by design: `listMembers`/`readSettings`/`writeSettings` have their first
non-refresh callers in epic 2 (blocking) and the lease editor; the `account-corpAdmin` /
`account-corpDev` values gate nothing yet and exist for the menus those epics contribute.

## Project folders — a folder per assignment, locked for a developer (2026-09-06, epic 3 story 3)

An assignment on the server becomes a folder in the assigned person's own vault, follows the
project's name, refuses to be renamed, moved or deleted by a developer, and is removed — on every
machine of theirs — when an administrator says so.

### The node id is DERIVED, and that is the load-bearing decision

`projectFolderNodeId(accountId, projectId)` is `sha256('creds-for-devs/project-folder:' + … )`,
truncated to the id width. Two machines of the same person, both offline, both seeing a new
assignment, would otherwise mint two ids — and `syncMerge` merges by node id, so it would keep both,
because nothing in it can know the two folders mean one thing. A derived id makes them the same node
by construction, and the ordinary version-vector merge resolves a concurrent rename exactly as it
resolves any other. First-wins would need a device to have synced once to own the id, which is
precisely the offline window that breaks.

It is also what lets a machine delete a folder it has never held: the id is computable from facts
every machine has.

**A tombstone does not poison it**, which the code round doubted and two tests now pin. `addNode`
calls `forgetTombstone` outright, and independently `syncMerge` resolves node-versus-tombstone by
version vector — a folder re-created on re-assignment carries a newer vector, so the deletion loses
and the tombstone is dropped ("a newer edit resurrected it"). The reverse case is pinned too, so the
first test is not merely asserting that tombstones never work.

### `projectId`, and why it is not `folderType`

`folderType: 'project'` already existed and means something else entirely: a client-side TEMPLATE
that scaffolds default subfolders when a folder is created. Reusing it for a corporate assignment
would give one field two meanings on machines that already have folders created with it. So the
assignment is its own optional field, `TreeNode.projectId`, with the same string guard every other
optional field has — a malformed value from a foreign build is dropped rather than trusted.

### Four actions, and the one the plan round added

`reconcileProjectFolders` is pure — no storage, no `vscode`, no clock — so every case is a row in a
table rather than a reading of the sync cycle. It answers with what to **create**, **rename**,
**unlock** and **delete**, plus what to acknowledge.

| What the server says | What happens here |
|---|---|
| a new assignment | a folder at the root, named as the server names it |
| the project was renamed | the node follows; a LOCAL rename does not survive (the shared name is the project's) |
| the assignment quietly ended | nothing is deleted, and the folder is **unlocked** — it is simply theirs now |
| `pendingFolderRemovals` names it | deleted permanently, then acknowledged |
| a removal for a folder this machine never held | the derived id is deleted anyway, so a tombstone still travels |
| a removal that says to KEEP the folder | nothing is deleted, and it is still acknowledged |

**`toUnlock` is the plan round's finding.** Without it, a person taken off a project whose folder
they were allowed to keep would hold a folder they could never rename or move again — locked forever
on behalf of a relationship that had ended. It costs nothing in enforcement: the server's share rule
refuses a developer sharing anything with no project folder above it.

**A removal that says to keep the folder is still acknowledged.** This server never writes one, but a
record from a newer server or a hand-edit must not be able to wedge the cycle by being
unacknowledgeable on every cycle for the life of the account.


**Two more the second code round found, both of them consequences of the derived id.**

*A folder the person KEPT is adopted, never created over.* When an assignment ends quietly the
folder is unlocked and stays with them — and it keeps the node id this project derives. Put back on
the project later, a create would mint a second node with an id already in the tree, in a vault that
merges BY node id. The reconcile splits on that: an assignment whose derived id is already present
becomes `toRelock` (the lock and the server's name, in one patch) rather than `toCreate`. It is also
what a person expects — it is the same folder, with their work in it.

*A blank name never renames anything.* An assigned project the SERVER cannot read answers
`/api/org/me` with an empty name, because that document degrades on purpose rather than failing
whole. Renaming on it would let a transient fault on one file rename somebody's folder to the
fallback. The fallback is for a folder being created, where there is no name to keep.
### Delete, then push, then acknowledge — in that order

The instruction is per PERSON: the first machine to acknowledge clears it for every other one, which
then receives the deletion the ordinary way, as a tombstone through their own vault sync. An ack that
ran before the push would, if this machine then died, leave the instruction gone and the tombstone
never sent — and every other machine would keep the folder forever. A cycle that fails between two
steps simply repeats: the delete is idempotent, and so is the ack.

`SyncManager.pushAccount` exists for this and nothing else: `syncNow` swallows a per-account failure
into a toast, which is right for a background cycle and wrong for a caller that has to know.

**Deleting is permanent, through `deleteNodeRecursive`** — tombstone, node, secrets — because Trash
would not be a removal: an unassignment that leaves the material in a folder the person still owns
has removed nothing.

**It is announced, and not confirmed.** A confirmation a developer can decline is not an instruction;
a folder vanishing with no explanation is a support conversation about data loss. So the window says
which folder went and why, once, after the fact.

### Only on a cycle that actually read the document

The reconcile hangs off `refreshOrgPolicy`'s successful read (`afterRead`), not off the caller's loop.
A failed fetch keeps the previous answer — that module's own rule — and reading its absence as "you
are on nothing" would unlock every project folder on the machine. Hanging the work off the one place
that knows a read succeeded makes that structural rather than a condition somebody must remember.

### The lock is one gate, and it is in the handlers

`moveGate.ts` holds the whole rule. Before epic 3 the typed-folder check existed TWICE — character
for character, in the move command and in the drag-and-drop handler — and a third copy carrying the
project rule is what the reuse rule forbids: a rule enforced in the menu and not on the drop is not
enforced.

- **An entity may not leave a project folder** except to the Trash. The share rule is evaluated on the
  FOLDER, so a developer allowed to share in A1 could otherwise take an entry out of A5, drop it into
  A1 and send it, and both halves of the server's check would pass.
- **The folder itself may not be moved, renamed or deleted** by a developer. It goes when an
  administrator takes them off the project.
- **The refusals live in the command HANDLERS**, not only in `package.json`. A `when` clause hides a
  menu item; F2, the Delete key and the command palette all reach the handler without one. The
  `:locked` token on the row is discoverability, and the code round was right that it is not a gate.
- **A bulk delete drops a project folder from the selection** rather than failing whole: somebody
  sweeping ten rows should not have to find which one their organisation manages.

**It is a client-side promise, and the module doc says so rather than letting a reader assume.** A
developer's own machine holds their vault key. What the SERVER enforces is the share rule, which
depends on none of this.

## A developer's share binds its project — `format: 4` (2026-09-06, epic 3 story 4)

The client now sends `projectId`, BINDS it, and stops offering shares the server would refuse.

### The form table, as it now stands

| `format` | Name | AAD covers | Where it is honoured |
|---|---|---|---|
| *(absent)* | legacy | nothing | anywhere, until `LEGACY_SHARES_UNTIL` |
| 2 | bound | `fromEmail`, `entityName`, `entityKind`, `createdAt` | a folder or a git remote |
| 3 | server | `entityName`, `entityKind` | a vault server only |
| 4 | project | `entityName`, `entityKind`, `projectId` | a vault server only |

**Four is not "the new server form".** It is the form for a share that HAS a project to bind. An
entry that lives outside every project folder is sent exactly as it was yesterday — renumbering it
would make every such share unopenable by every released build, for nothing.

**`projectId` is in the same trust class as `entityKind`**: client-supplied, carried verbatim by the
server, and security-relevant — the server's share rule decides on it. Left outside the tag it could
be edited after the fact on a share that had already been authorised, which is the gap the `format`
mechanism exists to close.

**A project form refuses to bind nothing.** `projectId` is optional on the label and
`JSON.stringify` drops an undefined key, so sealing the project form without one would produce bytes
byte-identical to the server form's: a share that claims to bind a project, binds nothing, and says
so nowhere. It throws instead.

### An unknown format is REFUSED, never opened as legacy

This is the one thing this story could not get wrong. `shareFormOf` used to answer `legacy` for any
number it did not recognise — so a newer form would be opened with NO additional authenticated data,
fail its GCM tag, and be reported to the recipient as a **wrong PIN**: a lie about a password, for a
share that is perfectly intact. That is exactly what the server transport did for six days between
0.82.1 and 0.87.

The absence of a `format` is what legacy means. A number above `HIGHEST_KNOWN_SHARE_FORMAT` means the
sender is newer, and it is refused with a sentence that names the update and says the PIN is not the
problem. A build already released cannot run that refusal — nothing client-side protects it — which
is what the contract floor is for, below.

### The contract floor moved to 4

`CLIENT_CONTRACT_VERSION` and the server's `Current` are 4, and `SHARE_PROJECT_CONTRACT` is the corp
floor. A corporate server refuses a client below it with `426` and a sentence, because that client
would report a wrong PIN for a share sealed to a project.

**It is not lowerable from configuration** — the effective minimum is
`Math.Max(configured, ShareProjectContract)` — so rolling it back means deploying the previous server
build. That is a release decision rather than a switch, and it is why `POST_DEPLOY.md` item 2 carries
the expected number and moves with the release.

### The client rule, and what it is not

`shareRule.ts` is a pure function over facts the window already holds: the policy document, the
project folder above the entity, and the recipient's row. **It is not a boundary** — the server's
`ShareRule` is, and it decides again on every request. This exists so a developer is not offered a
recipient the server will refuse, and so a share that cannot succeed fails before a PIN is typed.

It refuses only on facts it positively holds:

- **the entity's place** is checked ONCE before the picker opens. Left to the per-recipient check it
  would empty the recipient list instead, and somebody staring at no recipients concludes discovery
  is broken rather than reading the sentence that says what to do;
- **a recipient row with no project list is not a refusal** — an older server, or a client that
  claimed no contract. Hiding a colleague who is in fact valid is a worse failure than showing one
  the server refuses with its own sentence. An EMPTY list is a fact and does refuse;
- **archived is not checked here.** The client cannot know: the policy document carries assignments,
  with no lifecycle on them, and knowing more would mean a second fetch on the share path. The server
  refuses a closed engagement, which is the half that has the fact.

`shareDelivery.ts` holds the corporate half of the send path — where an entity sits, whether that
permits the share, which binding form follows, and one recipient's delivery — because `shareInbox.ts`
was already at the 800-line ceiling and this is a whole concern with its own tests.

## The admin's project actions, and what a Team row says (2026-09-06, epic 3 story 5)

Epic 3 built a store, a rule, folders and a binding; none of it was reachable without `curl`. These
are the callers, and the row that shows the result.

### Three actions, on the row that has the person

***New Project…*** is on the Team SCOPE row as well as a colleague's, and that is the plan round's
finding: with it only on a member row, an administrator whose roster is empty — the first day of a
deployment, which is exactly when projects get created — has no way in at all.

***Assign to Project…*** picks an OPEN project, then the share (`inherit`, `project`, `none` — the
server's three, `inherit` first because it is the common case). ***Remove from Project…*** picks
from the intersection of the project list and that person's own assignments: the other plan-round
finding, and a destructive one left unfixed, because an admin could otherwise pick a project the
person was never on and then be asked whether to delete a folder they never had.

**The folder question is two items, both in words, and the SAFE one first** — it is the item Enter
selects, which is the reasoning the delete command already records for putting *Move to Trash* ahead
of *Delete Permanently*. There is no checkbox in a VS Code QuickPick, and the two outcomes are not
recoverable from each other, which is also why the server refuses the request outright when the
parameter is absent.

**All three are hidden from the command palette.** From the palette VS Code passes no row, so the
command would have nothing to act on and would fail before any request could be made — a `when: false`
entry is both the guard and the reason it is never offered there.

**The write is what succeeded.** A re-read that fails afterwards says so on its own line rather than
turning a completed change into an apparent failure — which is what would make somebody run a
non-idempotent create a second time.

### The row: three names, then a count

`microsoft · dev · Atlas, Borealis, Cygnus +6`. Three names is what a row can carry before the email
— which is what the row is FOR — loses its place.

**An id the project list cannot name is COUNTED, never dropped.** Nine projects with one unnamed
reads `+6`, not `+5`: a row must not tell somebody they are on fewer projects than they are. An
unnamed id happens while the list is still being read, and on a project archived out from under a
cached answer.

The names come from `GET /api/org/projects`, cached per account beside the roster and refreshed by
the same loop — **a failed read keeps the last list**, exactly as the policy document does, because a
row that suddenly stopped naming the projects it named a minute ago is a worse answer than a slightly
old one. Nothing decides on these names; they are a label.

## Server Backup — the tab, the key shown once, and the nag (2026-09-07, epic 5 story 5)

Stories 1–4 built the whole server side: the encrypted archive format and its three CLI verbs, the
printable `BK1-` key, the run with its OS-handle claim and five-minute scheduler, six admin-only
routes and two cloud destinations. Every one of them was reachable only by composing an HTTP request
by hand, and nothing in the editor said the feature existed. **A deployment could therefore sit for
months with the scheduler ticking every five minutes and refusing every tick**, because no key had
ever been minted — logged at Information once per tick, which is the definition of a place nobody
looks. These are the callers, and the sentence that ends that silence.

| File | What it is |
|---|---|
| `orgBackupClient.ts` | The seven routes, on epic 1's `CorpApiClient` like every corporate client since — never a fourth copy of the bearer/contract/timeout plumbing. `readTargets` answers `undefined` for a server with no destinations route, which is not an empty list |
| `backupTargets.ts` | The destinations as the tab edits them, pure: the server's refusals spelled once on this side, the key-less requests a save re-sends the sealed ones as, and the list with one row replaced or removed (#134) |
| `backupPage.ts` | The markup, what it escapes, and the destination form whose credential inputs carry no value. Pure, `vscode`-free; its script is exported and driven under `runFragment` |
| `backupTab.ts` | The tab's state machine: what is asked for, what a late answer does, above all when the key's words are handed over — and, since #134, that a typed credential lives for one message. Pure |
| `orgBackupPanel.ts` | The webview, the modal, the remove confirmation and the save dialog — the `vscode` half, and only that |
| `archiveDownload.ts` | Streaming an archive to disk, atomically. Node, no `vscode` |
| `backupNotice.ts` | The cadence and the wording. Pure |
| `backupWatch.ts` | The check that rides epic 1's policy fetch. Pure |
| `corpPolicyWiring.ts` | Which concrete thing fills which seam — lifted out of `extension.ts`, which is at its size ratchet and may only shrink |
| `commands/orgBackupCommands.ts` | `credSshManager.orgBackup`, registered through the corporate family's one entry point |

**The key is shown once, and the dialog is built for the person about to lose it.** It is modal — a
toast can be missed while somebody is looking at another window — it offers **Copy to clipboard**, and
dismissing it does NOT count as saving it: Escape or the X raises a second modal saying what closing
costs, and only *Discard it anyway* ends the loop. The words are never written to a file by this
extension, never logged, and never put in the webview's DOM, because a webview's DOM outlives the
moment and a tab can be reopened. What makes all of that necessary rather than fussy is that the words
are unrecoverable by CONSTRUCTION: what the server keeps is their HKDF output.

**The tab shows the key BEFORE it re-reads the status**, and that ordering is a test. A status refresh
redrawing the page underneath a dialog somebody is copying from is exactly how a key is lost.

**And a DISCARD is not reported as a success.** The dialog cannot be made un-dismissable — Escape
always works — so *Discard it anyway* has to exist. What it must not do is produce "the backup key is
in place": delivering the mint response is what acknowledges the key on the server, so by the time
the dialog closes the key is `Ready` whatever was pressed, and a person who discarded the words now
has a deployment that will seal every future archive under something nobody has. `showKey` therefore
answers a BOOLEAN, and a discard draws the state they are in plus the only way out of it, which is on
the host and not on this screen: remove `org/backup/key.sealed` and `org/backup/key.shown` from the
data directory and mint again. Rotation is not a button — it answers `501`, because a new key orphans
every archive the old one opens, and that is a decision.

**Mint is offered only where the server would accept it.** A key that is `Ready` may not be minted
over — the server refuses — and a button that answers "already minted" teaches nobody anything. A key
`AwaitingAcknowledgement` does offer it, because that is the safe retry after a mint whose response
never reached a person: no run may seal an archive under it, and minting again replaces the unused
one.

**The download goes to a temporary file beside the destination and is then renamed.** A 400 MB
download that failed halfway would otherwise leave a truncated file at the chosen path —
indistinguishable from a good archive until a restore — and the chosen path is usually where the
previous archive already is, so a partial write would destroy the copy that did work. The body is
piped, never buffered: this is the largest thing the extension writes to disk.

**The nag rides the policy fetch rather than owning a timer.** Once a day while unconfigured or while
no key has been minted, once an hour while the last run failed, silent while healthy — and one message
for however many accounts have something to say, because three popups stack in the corner and cover
each other's buttons, the same reading `lockedNotice.ts` makes. The windows live in `globalState`, so
a window reload does not nag about something the person already knows.

**A failed read changes nothing** — not the windows, not the belief, not the screen. A notice that
fires on a network blip trains people to dismiss it, and a dismissed notice is the same as no notice
at all on the day it matters. Writing that rule cost a real defect, caught by its own test: an early
version cleared an account's window whenever no notice came back, including when the notice was merely
suppressed by the dedupe, so the nag would have returned every other cycle. Health and dedupe are
answered separately now.

**Members are never polled.** Every backup route is `RequireAdmin`, so a member's poll would be
refused on every cycle and the only thing that refusal could do is put a red message in front of
somebody who cannot act on it — the same reading the roster fetch already makes. The menu entry is on
`account-corpAdmin` **and** `account-corpOfficer`, because an officer passes `RequireAdmin` on the
server while their row carries the officer contextValue: gating on the admin value alone would have
hidden the feature from exactly the people who administer unconditionally.

### The destinations, from the tab (2026-09-24, #134)

Story 5 edited the schedule and nothing else: `backupTab.ts` deliberately omitted `targets` from the
save, `BackupTargetInput` was declared and filled by nothing, and no route returned the configured
destinations — so an administrator who wanted an S3 bucket had `curl` and the settings file. The tail
of #56 ([PLAN_backup_destinations_from_vscode.md](PLAN_backup_destinations_from_vscode.md)) is the
form, and five rules it is built around.

**The list is read first, and always sent whole.** `PUT /settings` REPLACES the destinations, so
editing one means sending all of them; `GET /api/org/backup/targets` is the read that makes that
possible, and `toInputs` turns what it answers — where each destination is, never what opens it — into
key-less requests the server keeps by identity. **Against a server with no such route the form is not
offered at all**: `readTargets` answers `undefined` for a `404`, which is not an empty list, and the
page says which side is older. A save without the list would silently erase the destinations this
build cannot see, which is the whole reason the two answers must not be flattened into one.

**A credential lives for ONE message.** The form's two credential inputs carry no `value`, ever; a
`saveTarget` message's keys go into the request and nowhere else — not into a field, not into the
draft, not into a notice, not into a log. After a FAILED save the tab redraws the form from a
non-secret draft (the endpoint comes back, the keys do not), re-reads the list so the page shows what
the server holds rather than what the person hoped, and the test asserts the HTML carries none of the
four typed values. The page script never touches `vscode.setState`: a form value that outlived the
message would be a credential in a place that outlives the moment. The owner's decision, and it costs a
retype on a failed probe; the client validates the endpoint, the bucket and both halves before any
round trip so a typo never reaches the probe.

**Leaving the keys empty means "keep the sealed ones" — only while the identity is the server's, and
only for a row whose credentials it can open.** The server matches by kind, endpoint, bucket and prefix.
An edit that changes the prefix is a NEW destination to it and is asked for both halves on this side,
with the server's own first-save sentence, rather than being sent key-less and refused. An edit of an
`unopenable` row with both fields empty is refused on this side too (`backupTab.unopenableRefusal`,
CodeRabbit on PR #142): there is nothing sealed the server can keep, so the save would succeed, say
*Destination saved.*, and leave the nightly run failing. Saving ANOTHER row still carries an unopenable
sibling key-less — the server keeps it as it is. The kind is fixed on an edit for the same reason. A region
typed under S3 is blanked when the kind is Azure (plan gate): the hidden input survives the switch and
would otherwise be stored for a kind that has no region.

**Remove asks first**, through `confirmDestructive`, with the fact that matters: the archives already at
that destination stay there — only this server stops sending new ones — and its sealed credentials go.
A dismissed dialog sends nothing.

**Every status the tab reads is handed to the tree.** `BackupTabHost.record` is filled by
`orgBackupCommands.ts` with the same `BackupRead` envelope the backup watch writes
(`provider.server.backup`), then `provider.refresh()` — so the Backup row agrees with the tab the moment
it acts rather than on the next readiness tick. Every status handed there came from `readStatus`;
the tab never holds an optimistic one.

Two rows changed with it. **The Backup row tells the last run from the last success**: when the last run
was not `ok` and the server sends `lastSuccessAt`, it reads `s3 · last run <at> · last success <at>` or
`· never succeeded`; a run that succeeded IS the last success and is said once, and an older server
that sends no instant draws as before, because nothing is invented about a fact it did not send. The
tab's run sentence does the same. **The Vaults row names pending shares** — `41 · 1.2 GiB · 3 pending
shares (12.0 KiB)` — only when there are any; the server has reported them since 2026-08-28 and the row
had counted vault files alone.

A save that carries destinations waits `TARGET_SAVE_TIMEOUT_MS`, three times the server's probe worst
case, through a per-call deadline on `CorpApiClient.request` — the existing client widened rather than a
second one. And the route table in `BackupTab.handle` is a `Record` over the whole message union, so a
message kind added without a handler is a compile error rather than a click that does nothing; the
page is untrusted input, and every optional field is checked for its kind at the door.

**A newer server is served normally too** (code gate, gemini). The drives plan adds two kinds and a
third `credentials` word, and this extension will meet that server before it is updated. So
`readTargets` accepts any non-empty `credentials` word and any kind — projecting each row onto the six
contract fields, never refusing a list for a word it does not know — the page draws an unknown word as
*needs attention (word)*, a destination of a kind this build does not know is named by its kind
verbatim, cannot be **edited** here (the form cannot represent it; the sentence says to update the
extension) and can still be **removed**, and the client-side validation skips kinds it does not know
rather than refusing a whole save because one listed row is the server's business. The repository's
own release doctrine — either half may go first — is what this costs to keep.

**The two implementations are checked against each other live.** `scripts/backup-targets-live.cjs`
drives the compiled `out/orgBackupClient.js` against the real server the `.http` contract job starts —
the list read, the status's `lastSuccessAt`, a save the server refuses arriving as the client's own
refusal, the list unchanged afterwards — and `module_tests.md` names what it drives and the one branch
it cannot (a proved save needs a bucket).

## Security hardening (2026-08-25 review)

The coverage pass that followed it ([SECURITY_REVIEW_2026-08-26.md](SECURITY_REVIEW_2026-08-26.md))
found two more while writing tests for the modules no test loaded — a `</script>` break-out in the
Depends-on picker, and a crafted entity id escaping the key directory — and named the root cause
both share with two earlier findings: a protective measure applied at some of the sites that need
it. `scriptInterpolation.test.ts` is the first mechanical answer to that; the path-building
equivalent is recorded there as open.

A post-merge review ([SECURITY_REVIEW_2026-08-25.md](SECURITY_REVIEW_2026-08-25.md)) closed ten
findings; the behavioural guarantees they added, so the diagrams above are not read as the whole
story:

- **A tampered vault fails closed.** `verifyEnvelopeMac` still detects an altered envelope, and
  `macStatusBlocksSync` (`cryptoUtils.ts`) now makes `syncManager` refuse the whole cycle on a
  `bad` MAC — it is not decrypted, merged or re-signed, so a detected splice is no longer healed
  into a fresh valid file. A legacy unsigned (`missing`) envelope keeps syncing.
- **Auto-lock cannot zero a key in use.** The cache, the key `unlock()` returned and the Buffer
  `lock()` wiped were one object, so an auto-lock tick could zero the master key a sync cycle was
  still sealing with — sealing an undecryptable vault. `detachVaultKey`/`wipeVaultKey`
  (`vaultKeyLifetime.ts`) hand each caller its own copy while the cache keeps the original.
- **The agent DB action refuses option-injection.** A stored `dbConnection` is attacker-influenced
  (sync/share/import); `isSafePostgresUri` (`dbCliLauncher.ts`) proves it is a plain `postgres://`
  URL before `agentUseActions` hands it to `psql` as a `--`-guarded positional.
- **The advertised sign-in scope is validated.** `isSafeAdvertisedScope` allows only an
  app-specific `api://…/scope`, and `isDiscoverableLocation` fetches it over https or loopback-http
  only (`clientConfig.ts`) — a malicious server cannot make the extension mint a Graph token for it.
- **Materialized key material is per-window.** Each window owns `keys/<pid>/` and purges only its
  own (`keyInstaller.ts` + the `keysPurge`/`materializedKeys` split), so one window's activate/
  dispose can no longer delete another's live SSH key or running script.
- **The broker is bounded and durable.** `GrantRegistry` caps at 256 grants, sweeping denied ones
  and preferring pending victims so a live allowed token is never evicted; the audit trail is a
  durable per-run file (`agentAuditFile.ts`, `logs/{day}/agent-*.log`, 14-day retention) written
  asynchronously in order, not only the output channel that dies with the window; and a transient
  loopback-bind failure no longer disables Share-with-Agent for the session (`idempotentStart.ts`).

## Marketplace packaging

`media/icon.png` (128×128) is generated by `scripts/generate-icon.mjs` — a dependency-free
rasteriser that draws the same key glyph as `media/icon.svg` and encodes the PNG with `node:zlib`.
The Marketplace rejects an SVG in the `icon` field, and a committed binary nobody can regenerate is
worse than a script. Full publishing procedure: `src_vs_code/docs/PUBLISHING.md`.

### The release publishes through three jobs, and a dry run publishes nothing (2026-12-02)

`.github/workflows/release.yml` splits the extension's release so that the `.vsix` is an artifact before anything publishes:
`extension` (build, test, package, upload `extension-vsix`; `contents: read`), `extension-marketplace` (environment `marketplace`; the only
job with a `vsce publish`) and `extension-release` (`contents: write`; the notes and the public GitHub release, titled from the build job's
output). The publish step carries the tag condition in its own `if:`, so a `workflow_dispatch` on a branch builds, tests, packages and runs
`vsce verify-pat`, and uploads nothing (the guard reads the ref only: a dispatch on an `extension-v*` tag ref can publish, and nobody dispatches on a tag); `--skip-duplicate` lets *Re-run failed jobs* pass a version that is already published. The switch
`MARKETPLACE_AUTH` (unset or `pat`: the stored PAT; `manual`: a person uploaded the artifact; `entra`: red until that path exists) picks
the path, and every path ends at the gallery gate, which `extension-release` needs green.

`scripts/gallery-identity.cjs` asks the public gallery, with no credential, for the package of one exact version and compares its SHA-256
with the artifact: *same*, *different* (red at once) or *unknown* (red after 10 minutes of asking every 30 s; a 404, a 429, a 5xx, a network
error, a timeout, an oversized body and a 200 that is not a zip are not answers). Those red results hold on a tag only: on a branch dispatch
the step passes `--report-only`, asks once and exits 0 for every result, so a green dry run does not show that the packages match. It
never reads "the newest version". Its decision takes `fetch` and the clock as
arguments (`galleryIdentity.test.ts`, with a real `fetch` over loopback for gzip); `releaseExtension.test.ts` reads the workflow through
`workflowShape.ts` (the slicer it shares with `releaseSigning.test.ts`) and runs the scripts of its steps under `bash` with `npx`, `node` and
`git` replaced. What no test shows: that the gallery answers as measured by hand against 1.24.2, and that the Marketplace accepts an upload.

### The front door leads with the broker, and the claims have tests (2026-09-06)

The root `README.md` was a monorepo introduction — `# dew_flow_creds_for_devs` over a "two products,
one repository" table — and `package.json` names it as `homepage`, so it is what a Marketplace reader
clicks through to. It now opens as the product, and the sentence it opens with is chosen against the
field rather than from taste.

**Why the differentiator is the PROTOCOL, not the property.** Measured 2026-09-06: *"the agent never
sees the secret"* is said, in almost those words, by Infisical's Agent Vault, 1Password for Claude,
Bitwarden's Agent Access SDK and Anthropic's own Managed Agents Vaults. It has stopped carrying
information. What none of them does is broker anything but HTTP — Infisical is a MITM forward proxy,
Anthropic substitutes on egress and says so, 1Password uses browser autofill and process environment.
This product performs SSH commands, database queries, VPN connections and saved terminal commands, on
the machine where the secret already is. That clause is both true and, for now, unmatched, so it is
the one the first screen spends its attention on.

**The guarantee is stated with its edge, because the edge is real.** The structural half holds
absolutely: no response shape in `brokerProtocol.ts` has a field a secret could travel in. The second
half is what an approved command *prints*, and the masker in `brokerResponse.ts` replaces this
entity's stored values on the way out. It can only mask values the vault knows — that limit is
permanent — but it no longer **fails open**: until 2026-09-11 a failed table let the answer through
with `hits: 0`, which in the audit line is indistinguishable from *there was nothing to mask* (audit
finding #1). The table is read BEFORE the action now, so a storage read that will not answer costs a
refused call rather than a completed action's result, and an output that cannot be redacted after a
rotation is WITHHELD rather than sent. See below.

**Three claims the README may never make**, each because the code says otherwise: there is no master
password (`keyWrap.ts:38` — the wraps are pin, webauthn, recovery, org-escrow); nothing is *"stamped
by the identity provider"* (the SERVER stamps the sender from a verified token, and the Ed25519
folder-share signatures are trust-on-first-use, whose own file says at `shareSignature.ts:25` that it
**must never be described as eliminating spoofing**); and there is no tenancy model, only
per-verified-email vault scoping.

**`test/readmeClaims.test.ts` is the part that will still be true next year.** It reads
`ENTITY_KINDS`, `MCP_SWITCHES` and the files on disk — never a copy of a number — and refuses the
banned phrasings, a missing caveat, an image reference that resolves to nothing, a picture promised
and not delivered, markup only GitHub renders, and a broker response type that grows a secret-shaped
field. The rewrite it replaced had three wrong numbers in it (seven kinds for nine, six switches for
ten, an install script's line count off by ten), which is what a document nobody re-reads does.

Every phrase check runs against the text with whitespace collapsed. That is not tidiness: these
documents are hard-wrapped at about a hundred columns, and the first run of the suite reported the
trust-on-first-use caveat missing because the sentence broke after "first".
