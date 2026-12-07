# PLAN — `creds` can be found by every program that is told to run it: on PATH by consent, and inside WSL

> Status: **E1 built on the branch `feat/creds-cli-reachable`, 2026-12-06, not released (its vault-value checks are open: E1
> document §9); E2 built on `feat/wsl-setup-writes-pointer`, 2026-12-07, not released; E3–E5 plan only. Re-reviewed
> 2026-12-07 (§Changes).**
> Scope: `src_broker_client/src` (one resolution rung), `src_cli` (messages, help), `src_vs_code/src` (the
> install flow, `binaryInstaller.ts`, `credsInstall.ts`, `installCommand.ts`, the WSL install, the code-access panel, the
> snippets, help, an uninstall hook), and `src_mcp` (the agent-facing instructions). Issues #159 and #196.
>
> **Crosses a repository boundary.** The `coai` half is `dew_flow_connect_other_ais · todo/PLAN_coai_finds_creds_where_it_is.md`;
> this plan owns the contract that one relies on (§6, *the stable location*). Each names the other.
>
> Related docs: [module_extension.md](../research/module_extension.md), [module_tests.md](../research/module_tests.md),
> [architecture.md](../research/architecture.md) §The MCP server inside WSL, [PLAN_mcp_wsl_bridge.md](../research/PLAN_mcp_wsl_bridge.md).

## 1. The symptom

**#159 (owner, 2026-09-26).** An agent, setting up `coai`'s vault key after **Enable Code Access…**, reported:

> Found the CLI at `globalStorage/remsoftdev.creds-for-devs/bin/creds.exe`, but it's not on PATH … coai looks for
> `creds` on PATH, but the CLI lives inside the CredsForDevs extension folder, so the coai server VS Code launches
> can't read the vault either.

The owner asks for three checks: that installing `creds` registers its path on **Windows**, sets up the environment
correctly on **Linux**, and that **WSL** can reach the Windows CLI.

**#196 (the WSL half).** Inside WSL, `creds config <key>` exits **99** (`toolMissing`): the Linux `creds` cannot start
`creds.exe`, because it lives in the extension's `globalStorage`, on no PATH. The WSL `coai-mcp` logs `vault: creds config
refused (exit 99)` at every start and every `api` provider shows `auth: unavailable`. cli 0.6.1 (#428) fixed the message
only; #196 stays open for the real fix, the pointer file of §5.5 — **this plan's road, the only one** (§10.1).

## 2. What exists today — verified 2026-12-05 against `45a9f882`

### 2.1 Two installers that disagree about PATH

| Installer | Where it puts `creds` | PATH | Evidence |
|---|---|---|---|
| **Install… → Install `creds`** (the button) | `globalStorage/…/bin/creds[.exe]` | **never touched, on any OS — by design** | `binaryInstaller.ts:28-31`, `credsInstall.ts:9-12`, `binaryPath` `binaryInstaller.ts:64-66`; after install `installFlow.ts:40-43` only copies the path to the clipboard |
| **Copy install command for another machine…** (Windows) | `%LOCALAPPDATA%\Programs\creds` | **adds it to the user PATH** | `installCommand.ts:90-116`, the write at `:111-112` |
| same (Linux / WSL) | `~/.local/bin` | relies on the directory already being on PATH | `installCommand.ts:62-82` |
| `install.sh` (`curl \| sh` on a remote host) | `/usr/local/bin` or `$CREDS_PREFIX` | on PATH by convention | `install.sh`, README `## \`creds\` on another machine` (`README.md:150`) |

The design sentence behind the button is *"writing an executable into a directory on somebody's PATH is a change to
their machine that outlives the extension and that nothing here would ever clean up"*. That is a reason **not to do it
silently**, not a reason to leave every other program unable to find the binary. `credsInstall.ts:4-7` says *"on this
machine … nothing needs installing"* because the extension ships `agentCli.js`: true for the editor's own terminals, and
#159 is the case it misses — a program started **outside** them.

### 2.2 The features that assume PATH without saying so

- **All 22 snippet bodies** (`SNIPPET_BODIES`, `configSnippetBodies.ts:27`) start the CLI by bare name. None says it needs `creds` on PATH.
- The **same text goes to agents**: `configSnippetResult` (`mcpSnippetRoute.ts:79-88`) serves the one catalog, and the
  agent-facing texts — `ConfigSnippetDescription` (`src_mcp/src/Tools.cs:36`) and `Instructions`
  (`src_mcp/src/Program.cs:749`, wired at `:421`) — say nothing about finding the binary.
- **Nothing warns in the UI**: `accessLine` (`configCodePanel.ts:53-58`) talks only about the key; the `config-entities`
  help (`helpEn.ts:151`) talks about losing the key and tracked paths.
- **`coai` now probes the button's folder itself** (`dew_flow_connect_other_ais · src_mcp/src/Server/CredsCli.cs`,
  2026-09-27): `KeyVault.ForThisMachine` tries PATH, then `globalStorage/remsoftdev.creds-for-devs/bin/creds[.exe]` under
  `Code` and `Code - Insiders` on Windows, macOS and Linux, and `NotInstalled()` names where it looked. O5 keeps it, as
  the last fallback (§6). So #159's own symptom is gone for `coai` on the machine the editor runs on; every other
  caller — the person's app, another MCP server — still has only PATH. It does not reach WSL: a `coai-mcp` inside WSL
  finds the Linux `creds`, which then fails as #196.

### 2.3 WSL

- **The bridge exists and works**: a Linux `creds` re-executes `creds.exe` through interop and carries its streams
  (`src_broker_client/src/WslInterop.cs`). The Windows binary is `CREDS_WINDOWS_BINARY` or else the bare `creds.exe` on
  the interop PATH (`WindowsBridge.WindowsBinary()`, `WslInterop.cs:395-398`). When neither starts, the Linux CLI exits 99
  with `CredsCouldNotStart` (`WslInterop.cs:53-69`, called from `src_cli/src/Program.cs:49-61`), which since cli 0.6.1
  names the extension's storage path and `wslpath -u`.
- **The extension sets the bridge up for `creds-mcp` only**:
  - `installFlow.ts:40` forks: the CLI returns, and only the MCP server reaches `offerMcpClientConfig`
    (`mcpInstallTarget.ts:50-56`): `chooseAgentHome` (`:62-86`), then `installIntoWsl` (`:104-126`) installs the Linux
    half, asks `wslpath` (`wslPathArgv`, `wslMcpInstall.ts:37-39`) and hands over a config block carrying
    `CREDS_MCP_WINDOWS_BINARY` (`wslServerBlock`, `wslMcpInstall.ts:80-82`).
  - That flow **remembers** each distribution it set up (`RecordedWslInstall`, `handOver` `:134`) and
    checks it for staleness (`staleVerdict`, `wslMcpInstall.ts:237`) — the record-and-check pattern §5.5 step 4 reuses.
- **The SSH-agent relay** does reach the Windows `creds.exe`: it passes `env CREDS_WINDOWS_BINARY=` on its own command
  line (`relayArgv`, `wslRelay.ts:58-61`, the variable at `:78`), computed by `windowsCredsForWsl()`
  (`extension.ts:587-598`) from `binaryPath`. It only **checks** whether a Linux `creds` exists (`credsIsInside`,
  `commands/wslRelayCommands.ts:131-143`), and its fix
  text (`commands/wslRelayCommands.ts:119`) is "copy the install command and run it there".

### 2.4 Measured on the owner's machine, 2026-12-05 (from inside `Ubuntu`)

The table is in the E1 document, §2. On Windows `where creds` finds nothing, and `HKCU\Environment\Path` is
`REG_EXPAND_SZ`. In `Ubuntu`, the only distribution, the Linux half is at `~/.local/bin/creds`, and `creds.exe`
resolves only through a **root-owned symlink into `globalStorage`**, made by hand for #196. No pointer, no override.

### 2.5 One fact that shapes every fix: an environment is inherited once

A process gets its environment when it starts and keeps it. A new user PATH written to the registry reaches programs
started **afterwards** from Explorer. It does not reach a VS Code that is already running, and so not anything VS Code
starts: its terminals, the Claude Code extension, or the MCP servers those spawn — `coai-mcp` included. **So "added to
PATH" is only true after VS Code and every MCP client restart.** A file the callee reads at each launch (the WSL pointer) has no such lag.

## 3. Decisions

### 3.1 Owner decisions (O1–O4: 2026-09-26; O5–O7: 2026-12-06)

| # | Decision |
|---|---|
| O1 | **Opt-in "Add `creds` to PATH"** — offered, never done silently; **Remove** undoes it. |
| O2 | **A stable location**, the one the published one-liners already use — `%LOCALAPPDATA%\Programs\creds\` on Windows, `~/.local/bin/` on Linux and macOS — not a PATH entry into `globalStorage`. |
| O3 | **WSL the way `creds-mcp` already works**: the install offers the distributions, installs the Linux half there, points it at the Windows half, **probes from inside the distribution**, and names the exact fix when a probe fails. |
| O4 | F5: `windowsCredsForWsl` asks `wslpath` (through `translateWindowsPath`) instead of composing. |
| O5 | **`coai` keeps its `globalStorage` probe, as the last fallback** after PATH and the stable location. The stop rule, the two candidates and when removal is revisited: §6. |
| O6 | **The copied Windows one-liner keeps writing the user PATH**, through the shared composer, and gains a matching remove one-liner. The label, the remove line's title and the success text: §5.2. |
| O7 | **E1 ships alone as the first release; #196 closes at E2**, on a probe that runs under the discovery conditions of the real `coai-mcp` process: §5.5 step 3 and E2's done-when. |

Every write outside the extension's own storage — the user PATH, the stable-location binary, a file inside a
distribution — happens only on an explicit choice of the person's and is undone by **Remove**. Nothing here edits a
shell profile or writes `HKLM`.

## 4. Found on the way

| # | Finding | Where | Treatment |
|---|---|---|---|
| F1 | The one-liner reads the user PATH **expanded** and writes it back with `SetEnvironmentVariable`, which (M1) stores `REG_SZ` — flattening any `%USERPROFILE%\…` entry into a literal path for good | `installCommand.ts:111-112` | ONE PATH composer (§5.2), shared with the button |
| F2 | The same line decides "already present" by **substring** (`-notlike "*$dest*"`), so `…\Programs\creds-old` counts as `…\Programs\creds` | `installCommand.ts:112` | the composer matches whole entries, case-insensitively, trailing separator ignored |
| F3 | Updating a **running** `creds.exe` is expected to fail on Windows (`workspace.fs.copy` over a mapped image, M4); `creds relay` runs for hours, and at a location other programs use this becomes the common case | `binaryInstaller.ts:148` (`copy … overwrite: true`) | the update sequence in §5.1 |
| F4 | The button and the one-liner would write the **same** file; neither can tell whose it is | O2 | an ownership marker, §5.1 |
| F5 | `windowsCredsForWsl` composes `/mnt/c/…` itself (`toWslPath`), where `wslMcpInstall.ts:19-21` and `translateWindowsPath` (`wslProcess.ts:237`) state *"asked, never composed"* | `extension.ts:587-598` (used at `:597`), `wslRelay.ts:111` | O4, in E2 |
| F6 | `coai` called a present-but-unfindable binary "not installed" | `coai · KeyVault.cs` `NotInstalled()` | fixed in `coai` (2026-09-27); O5 settles what it looks at |
| F7 | **Two editor builds share one file.** Stable and Insiders, or separate profiles, keep separate `globalState` (`binaryInstaller.ts:49-55`, `stateKey`) and would both target the one stable file — not the one-profile-many-windows case `crossWindowWrites.test.ts` covers | own review | install id + re-verify before acting, §5.1 |
| F8 | `WindowsBinary()` is read up to three times per launch, deliberately uncached (the sites: E1 document §2); a file-reading rung there could start one binary and name another, and `creds config` could probe one binary and feed its key to another | `WslInterop.cs:395-398` and its callers | resolve once per launch, and once for `creds config`'s probe and launch, §5.5 |

## 5. Design

### 5.1 One install, in one of two places — `credsInstall.ts`, `binaryInstaller.ts`

- **`InstallRecord` (`binaryInstaller.ts:53-55`) gains `location: 'storage' | 'path'`, `installId` and `pathEntryAdded`.** An
  absent `location` reads as `'storage'`, so every record written today stays valid.
- **`binaryPath()` follows the record.** It is the seam `runInstall`, `copyInstalledPath`, `removeInstall`,
  `installedRecord` and `windowsCredsForWsl` go through. `binaryIn(storage, …)` (`:69-71`, used by
  `mcpInstallTarget.ts:277` for `creds-mcp`) stays storage-only, and a test pins that it is never called for `CREDS_CLI`.
- **One copy, never two.** Choosing *Add to PATH* **moves** the binary: download to the stable directory, write the
  marker, then delete the storage copy. Update, Remove and Reinstall act on wherever the record says it is.
- **The stable directory is a pure function** `pathInstallDir(platform, env)` in `credsInstall.ts` — Windows
  `%LOCALAPPDATA%\Programs\creds`, Linux/macOS `$HOME/.local/bin` — with a test that it equals what `bashInstall` /
  `powershellInstall` write. It stays `vscode`-free, because the uninstall hook (§5.6) imports it.
- **An ownership marker** `creds.owner.json` sits beside the binary:
  `{ installedBy: "creds-for-devs", version, sha256, installId, pathEntryAdded }`. Remove and the uninstall hook delete a
  binary **only if its hash matches the marker**. A `creds` there without a marker is never deleted; the menu says
  `A creds this extension did not install is at <path> — Replace it / Leave it`.
- **Another install may have acted since (F7).** Right before Update or Remove, the file is re-hashed and the marker's
  `installId` compared with this record's. On a mismatch, **surface it and act on nothing**:
  `creds at <path> was changed by another installation (another VS Code build or profile). Take it over / Leave it`.
- **Update of a running binary (F3), in an order that cannot lose the binary:** (1) download and verify to
  `creds.exe.new-<epochMs>` in the same directory; (2) rename `creds.exe` → `creds.exe.old-<epochMs>` (Windows can rename
  a running image); (3) rename `.new-*` → `creds.exe`; (4) if (3) fails, rename `.old-*` back and report; (5) delete
  `.old-*` best-effort. The sweep, at the next install and at activation, deletes `.old-*` / `.new-*` **only while
  `creds.exe` exists and matches the marker**; otherwise it leaves them and the menu offers to restore. Same sequence on
  Linux and macOS, where the rename is atomic.
- **Permission failures change nothing.** EACCES or EPERM at the stable directory: the record stays `'storage'`, the
  storage copy is intact, and the message names the directory and the error.
- **Only the CLI.** `creds-mcp` is always named by full path in a client's config (`mcpServerBlock`,
  `mcpClientConfig.ts:36-51`), so PATH buys it nothing.

### 5.2 Windows — one PATH composer, shared with the one-liner

- A pure `userPathEdit(op: 'add' | 'remove', dir)` returns the PowerShell, run as `powershell.exe -NoProfile
  -NonInteractive` through `shellInvocation` (`hostShell.ts:257-261`).
- **Read unexpanded**: `(Get-Item HKCU:\Environment).GetValue('Path', '', 'DoNotExpandEnvironmentNames')`.
- **Match whole entries**: split on `;`, compare case-insensitively, ignore a trailing `\`.
- **Append, never prepend.** Our binary must not shadow a same-named tool. If an earlier entry already holds a different
  `creds.exe`, say so (§5.3) rather than reorder their PATH.
- **Write as `ExpandString`** through `Microsoft.Win32.Registry`, so `%VAR%` entries survive (F1).
- **Only what we added is ours.** `pathEntryAdded` is set, in the record **and** the marker, only when the entry was
  absent and this extension wrote it. Remove and the uninstall hook delete the entry only when it is set.
- **Broadcast `WM_SETTINGCHANGE`** so programs started from Explorer see it (how, without P/Invoke: M2).
- **The copied one-liner keeps its PATH write (O6).** `powershellInstall` embeds the **same** `add` text instead of its
  own two lines (`installCommand.ts:111-112`), so F1 and F2 are fixed for everyone who pastes it. `setx` is never used:
  it truncates at 1024 characters.
  - The copy action's label says what the line does: *Install `creds` and add it to your user PATH* (the Windows choice
    of `copyInstallScript`, `commands/agentCommands.ts:146-170`; `MACHINES`, `extension.ts:683`).
  - It gains a matching remove one-liner, `userPathEdit('remove', dir)`, titled *Remove the creds folder from your user
    PATH* — not "Undo": the same folder also serves `creds-mcp` (`installCommand.ts:108-110`), and the entry may have
    existed before. A pasted line keeps no `pathEntryAdded`, so the line removes that one whole entry and deletes no file.
  - The line's success text, in place of today's *open a NEW terminal* (`installCommand.ts:114`): *Open a new PowerShell
    window. If you use creds from VS Code or an MCP client, fully quit and reopen that app.*

### 5.3 Saying what is true afterwards (§2.5)

- **Verification is a fresh read, not the command's exit code**, with four results:

  | State | How it is read | What the person is told |
  |---|---|---|
  | `absent` | no file at the stable location | *Install `creds`* |
  | `installedNotOnPath` | the file exists, but the entry is missing (Windows: the registry value, unexpanded; Linux/macOS: `$SHELL -lc 'command -v creds'` finds nothing) | `creds is at <path> but not on your PATH` + the exact fix: *Add to PATH* on Windows, the profile line elsewhere (§5.4) |
  | `shadowed` | the lookup resolves to a **different** file | `Another creds comes first on PATH: <path>` |
  | `onPath` | resolves to ours | the message below |

- After *Add to PATH*: *"`creds` is on your PATH now (`C:\Users\…\Programs\creds`). **Programs started from now on** find
  it. VS Code and the MCP clients it started (Claude Code, Codex, `coai`) keep the old PATH until they restart."* Buttons:
  *Restart VS Code* (its honest label is M3's answer: `workbench.action.reloadWindow` reloads one window only) and
  *Copy the path*.
- **Terminals opened in this session** are fixed at once: `environmentVariableCollection.append('PATH', <delimiter>dir)`
  through `envCollectionRef.ts`, removed on Remove. **Local windows only** (`windowKind`, `hostShell.ts:178`): in a WSL or
  SSH window the collection reaches a Linux shell, where a Windows directory is garbage.

### 5.4 Linux and macOS — copy, check, never edit a profile

- The binary goes to `~/.local/bin/creds` (§5.1). If the login-shell probe (§5.3) does not find it, **the extension does
  not edit `~/.profile` / `~/.zprofile`**; it shows the one line for the detected shell, with a Copy button: bash/sh
  `export PATH="$HOME/.local/bin:$PATH"` → `~/.profile`; zsh the same → `~/.zprofile`; fish `fish_add_path ~/.local/bin`.
- It names the two known traps: **macOS** has no `~/.local/bin` on its default PATH; **Ubuntu's** `~/.profile` adds the
  directory only if it existed **at login**, so the first install needs a new login, not just a new terminal.

### 5.5 WSL (O3) — the Linux half, and a pointer it can read

**Why a pointer file** rather than the interop PATH, a path guessed from Linux or a variable: the E1 document, §3. The
guess is declined (§10.1).

**The resolution ladder — a pure function with its I/O injected** (the exact rules: E1 document §4 and
[module_broker_client.md](../research/module_broker_client.md)). **Each launch resolves once**, and `creds config` once for its probe and its launch (F8). The rungs:
1. the override variable (unchanged); while it is set the pointer is not read;
2. **new**: the pointer file `<config home>/creds/windows-binary` (config home: an absolute `XDG_CONFIG_HOME`, else
   `$HOME/.config`), one line holding the absolute path as WSL sees it. Used only if it is a **regular file** (opened
   without blocking) that can be read **and** names a **regular file this
   process may execute**. An absent pointer is silent; any other failure is **ignored with one stderr note naming the
   pointer file**, never its content, and resolution falls through;
3. the bare name on the interop PATH (unchanged) — so the root symlink of §2.4 keeps working.

The pointer is **per binary**: `CredsMcp` never reads one, and a test pins that. `CredsCouldNotStart` and the help show
the setup command that writes it: the path is read as data and a working pointer is never truncated (E1 document,
E1.3). The help also carries the marker `creds/windows-binary`, the signal E2's stale check reads.

**The flow (E2).** After the Windows install on a machine with distributions:
1. Ask **"Also make `creds` work inside WSL?"**, a multi-pick of `parseDistros` (`wslRelay.ts:178-184`), with *Not now*.
   `chooseAgentHome` (§2.3) is widened with a product and its wording rather than copied.
2. For each distribution: install the Linux half with `installArgv`, which hard-codes `creds-mcp` today, widened with a target (`wslMcpInstall.ts:42-44`); read
   where it landed (`installedPathFrom`); ask **`wslpath -a`** for the Windows binary's path (`wslPathArgv`); `mkdir -p`
   the directory under the reader's config home, then write the pointer with the path on **stdin** (`runWsl(argv,
   stdin)`, `wslProcess.ts:45`), never interpolated into a shell line, to a temporary file renamed into place, so a
   failed write leaves a working pointer as it was. A failed write (a root-owned `~/.config`) is **named** — distribution, path, what the
   shell said — and that distribution is not recorded. Check the binary is new enough to read the pointer
   (`knowsTheBridge`'s pattern, `wslMcpInstall.ts:104-106`, applied to the marker in `creds --help`), and warn by name
   if not. The help is asked **with `CREDS_RELAYED_FROM_WSL` set**: without it the Linux half relays `--help`
   (`src_cli/src/Program.cs:76-86`), and a new Windows half would answer for an old Linux half.
3. **Probe, per distribution, from inside:** `bash -lc 'command -v creds'` (a login shell), `sh -c 'command -v creds'`
   (a non-login process — what an MCP server inside WSL usually is), and one consent-free round trip to the window (M6).
   Each line OK or with its exact fix, as `ReadinessCheck` rows through `whatIsMissing` (`wslRelayReadiness.ts:39`).
   **The probes run under the discovery conditions of the real `coai-mcp` process (O7): they supply no override and
   no path.** The `creds-mcp` probe passes `CREDS_MCP_WINDOWS_BINARY` itself (`versionArgv`,
   `wslMcpInstall.ts:170-181`), so a copy of it would go green even with an unreadable pointer.
4. **Remember** the distributions set up, in `globalState` (`credsInstall.wslDistros`), the way `RecordedWslInstall`
   remembers the MCP ones; on Remove, offer to delete their Linux halves and pointers. When the Windows binary **moves**
   (E3, storage ↔ path), E3 rewrites their pointers.

**The SSH relay benefits without a change of its own**: `windowsCredsForWsl` reads `binaryPath`, and its fix text
(`commands/wslRelayCommands.ts:119`) becomes *run Install `creds` and pick this distribution*.

### 5.6 Leaving cleanly — a `vscode:uninstall` hook

- `package.json` has none (checked 2026-12-05). Add `"vscode:uninstall": "node ./dist/uninstall.js"` and add
  `out/uninstall.js` to the esbuild entry points (`package.json:79`): `.vscodeignore` excludes `out/**`.
- VS Code runs it with plain Node, no editor API, on the first start after the extension is removed (M7 checks it runs).
- It removes **only what the marker proves is ours**: the stable-location binary if its hash matches `creds.owner.json`;
  the marker itself, **including an orphaned marker whose binary is gone**; the PATH entry **only if `pathEntryAdded`**
  (Windows, the §5.2 composer, exact entry only). It never touches WSL; the help names `~/.local/bin/creds` and the
  pointer file as what an uninstall leaves inside a distribution.
- **Until E5 ships** the `cli` help carries one interim line, *Remove `creds` before uninstalling the extension*; E5
  replaces it.

### 5.7 The code-access feature says what it needs — to people and to agents

- **Panel** (`accessLine`, `configCodePanel.ts:53-58`): one more line when `creds` is not on the **persisted** PATH, read
  through §5.3's verifier — not `onPath` (`installFlow.ts:91-102`), which checks the extension host's stale environment:
  *"These snippets start `creds` by name. It is not on this machine's PATH yet — **Add `creds` to PATH**, or replace
  `"creds"` with the full path: `<path>`."*
- **Every snippet body** gets one comment line in its language: *needs `creds` on PATH — or replace "creds" with its full
  path*.
- **The agent route** (`mcpSnippetRoute.ts:79-88`) gains an **additive** `cli: { onPath: boolean, path: string }`,
  supplied by the caller so the route stays pure.
- **And the agent is told to use it.** `ConfigSnippetDescription` and `Instructions` (§2.2) say: when the answer carries `cli` and `cli.onPath` is false, start the CLI by `cli.path`. Tests in the pattern of
  `ConfigSnippetToolTests` (`ToolsTests.cs:134-149`) and `StartupTests.cs:90-101`; the `Instructions` sentence lands
  before the 2 KiB cut. An **mcp-v** release, after the extension release that carries the field.
- **Help**: `cli` (`helpEn.ts:191`) gets the PATH choice and the restart sentence; `config-entities` (`:151`) the
  prerequisite; a new `cli-in-wsl` topic is the CLI twin of `mcp-in-wsl` (`:143`) — all five languages, English the
  source (`.agents/PROJECT.md` rule 7).

## 6. The contract this plan publishes, for the `coai` plan

**The stable location is public.** `%LOCALAPPDATA%\Programs\creds\creds.exe` and `~/.local/bin/creds` are where `creds`
lives when a person chose PATH or ran the one-liner, and `<config home>/creds/windows-binary` (§5.5) is where
a Linux `creds` inside WSL learns where the Windows one is. **The `globalStorage` path is private** — it depends on the
editor build (Code, Insiders, VSCodium, Cursor), the profile and portable mode — so a probe of it is best-effort and may
miss.

**`coai`'s order (O5):** its own setting and PATH lookup, then the stable location, and **last** the private
`globalStorage` probe.
- **It moves to the next candidate only when a candidate cannot start.** Once a CLI starts, any error ends the search,
  so a stale private copy never gets a second vault request.
- **The probe keeps its two candidates**, `Code` and `Code - Insiders`. Cursor, VSCodium and portable mode are not added.
- **The paired plan carries a precedence test** with both a stable copy and a private copy present. It still says
  *never `globalStorage`*: **a follow-up for the `coai` plan's owner**; nothing in `coai` is edited from here.
- **Removal is revisited** when the ordinary **Install** button itself installs to the stable location.

Written into `research/module_extension.md` §Install and README `## \`creds\` on another machine` in E3, so a change to it
is visibly a contract change; the pointer's path is written into `src_cli/README.md` in E1.

## 7. What must be measured first

| # | Question | How | Decides | Epic |
|---|---|---|---|---|
| M1 | Does `[Environment]::SetEnvironmentVariable('Path', …, 'User')` store `REG_SZ` and expand `%VAR%` entries, on Windows PowerShell 5.1 and on pwsh 7? | a scratch user variable holding `%USERPROFILE%\x`, then `GetValueKind` and the unexpanded value | F1's severity, and the break-it test for §5.2 | E3 |
| M2 | The cheapest reliable `WM_SETTINGCHANGE` broadcast from PowerShell without compiling P/Invoke | a freshly started `cmd` from Explorer sees the new PATH | §5.2's last step | E3 |
| M3 | Does "Reload Window" hand a window the new PATH? What does? | reload vs full quit | the button's honest label | E3 |
| M4 | Does `workspace.fs.copy(…, { overwrite: true })` over a running `creds.exe` fail, and does the §5.1 rename sequence work? | start `creds relay`, update | F3 | E3 |
| M5 | Does a new `wsl.exe` started from a VS Code launched **before** a PATH change see the new entry through interop? | E1 document, E1.1 step 1 | **Yes, for its launcher's process PATH (2026-12-06; E1 document §9): the pointer is needed.** Not checked: a registry write | E1 |
| M6 | Which CLI verb proves a round trip to the window **without** raising a consent modal? | `src_cli/src/CommandLine.cs` verbs against a live window | the probe in §5.5 step 3 | E2 |
| M7 | Does `vscode:uninstall` run on 1.93 (the `engines` floor, `package.json:10`) and on current stable, and with which cwd? | install, uninstall, restart | §5.6 — if it does not run, §5.6 becomes a documented manual step | E5 |

## 8. Growth budget

| Surface | Size | Retired by |
|---|---|---|
| The stable-location binary | one AOT file — **moved**, not copied, so the total on disk is unchanged | Remove; the uninstall hook |
| `creds.owner.json` | < 300 bytes | with its binary; an orphan by the hook |
| `creds.exe.new-*` / `.old-*` | at most one pair per interrupted update | the sweep, only while the main binary matches the marker |
| PATH entry | one | Remove / the hook, only when `pathEntryAdded` |
| WSL: Linux binary + pointer per distribution | one AOT file + < 300 bytes, per chosen distribution | Remove offers to delete them; an uninstall cannot (§5.6), and the help says so |
| `credsInstall.wslDistros` | one name per distribution set up | Remove clears it |

No in-flight state is introduced. A crash mid-move leaves two copies with the record naming the old one; the next menu
open sees a marker-matching file at the stable location and offers to finish the move.

## 9. Security

- **Trust is unchanged.** `creds` holds no secret; every action it asks for is performed by the window, behind the consent
  modal. Putting it on PATH lets more programs *ask*; it lets none of them *have*.
- **The pointer file** is in the same trust domain as `~/.local/bin/creds` itself: anyone who can rewrite it can already
  replace the binary. It is read only as a regular file, without blocking; used only if it holds an absolute path to a
  regular file the caller may execute; never evaluated by a shell; and resolved once per launch (F8).
- **Nothing crosses a shell as text:** the PATH composer receives a directory this extension computed; `quoteFor` still
  applies (`hostShell.ts:141`); WSL paths travel as argv (`wslpath`) or stdin (the pointer). E1's setup command is
  for a person to run; the extension never runs a composed line.
- **Append, never prepend** (§5.2). **Remove never deletes what it cannot prove it wrote**: the binary by hash, the PATH
  entry by `pathEntryAdded`, nothing at all after a foreign change (F7). The copied remove line is the person's own
  act, titled for what it does (O6).

## 10. Order, and the boundaries

### 10.1 One road with #196

#196 proposed three fixes: try the extension's storage from WSL, have the extension install the Linux half and a link, and
name the storage path in the message. The message shipped (cli 0.6.1). The other two become **one road**: the pointer
file of §5.5 — read by the CLI in E1, written by the extension's WSL flow in E2, where the issue closes (O7). The
storage probe from Linux is declined: it is the Linux-side guess `architecture.md` §The MCP server inside WSL rules out
(E1 document §3). The link becomes the user-owned pointer.

### 10.2 Ordering constraints

1. **E1 → E2**: the cli-v release carrying the pointer rung exists (tag with assets) before E2's stale check is written.
2. **E3 after E2**: E3 moves the Windows binary, so it carries the pointer rewrite-on-move; E2's pointer names
   `binaryPath` as it is then (storage).
3. **E4 after E3**: its panel and route need E3's verifier and record-following `binaryPath()`; within E4 the extension
   release carrying `cli` ships before the mcp-v release whose instructions name it.
4. **E5 after E3**: the hook reads the marker and the `pathEntryAdded` E3 writes.
5. **Measurements gate code** (§7): each is taken before the code its *Decides* column names.
6. **Across repositories:** `coai` puts the stable location before its `globalStorage` probe any time after E3's release (O5, §6).

### 10.3 Other plans

| Plan | Their part | This plan's part |
|---|---|---|
| [PLAN_wsl_bridge_outlives_its_client.md](../research/PLAN_wsl_bridge_outlives_its_client.md) (implemented; its boundary row: §6 there) | lifetimes, `--version`, the stale WSL MCP check | where binaries are installed and found; E2 reuses its record-and-check |
| [PLAN_remote_bridge_scoped.md](PLAN_remote_bridge_scoped.md) | a remote host | the editor's own machine and its WSL — disjoint |
| [PLAN_agent_creates_what_the_folder_holds.md](../research/PLAN_agent_creates_what_the_folder_holds.md) | its `Instructions` sentence; shortening the block | E4's sentence; the second to land rebases, neither rewrites the other's |
| [PLAN_windows_code_signing.md](PLAN_windows_code_signing.md) | signing `creds.exe` | none: moving the file (E3) does not change Smart App Control's verdict |

## 11. Test plan

| Guarantee | Test | Red first? | Epic |
|---|---|---|---|
| The rung and its note; one resolution per launch and per `creds config`; the sentence and the help marker; the setup command, which the tests **run** | E1 document §6, T1–T16 | each watched failing | E1 |
| The WSL flow asks `wslpath`, writes the pointer via stdin, names a failed write, warns on a stale binary, reports each probe line; **no probe argv or environment carries an override or a path (O7)** | `wslCliInstall.test.ts`, the shape of `wslMcpInstall.test.ts` | new | E2 |
| No `/mnt/` literal is composed (F5) | a test over `windowsCredsForWsl`'s source of truth | **yes** | E2 |
| A record with no `location` reads as storage; `binaryPath` follows the record; `binaryIn` is never asked for `CREDS_CLI` | `binaryInstaller` / `credsInstall` tests | new | E3 |
| `pathInstallDir` equals the directory both one-liners write | `installCommand.test.ts` | new | E3 |
| The PATH composer keeps `%VAR%` entries, matches whole entries, appends, removes exactly its own | `userPathEdit` tests, plus **one real run** against a scratch `HKCU` variable, gated on `win32` (CI is Linux-only, `ci-extension.yml:28`), recorded here | **yes** — F1, F2 | E3 |
| The copied one-liner embeds the composer's `add` text; its remove twin removes one whole entry and deletes no file; the label, the title and the success text are O6's | `installCommand.test.ts` | **yes** — today's two lines and *open a NEW terminal* | E3 |
| The PATH entry is removed only when `pathEntryAdded`; Remove never deletes an unmarked `creds`; a foreign change acts on nothing | pure tests + `creds-install-itest.cjs` | new | E3 |
| An update that fails at any step leaves a runnable `creds`; EACCES/EPERM changes nothing and names the directory | the update state machine; harness, POSIX branch | new | E3 |
| All four verification results, per OS; the profile line per shell, no file written; terminal collection only in a local window | `verifyPath` tests; pure test; a test over `remoteName` values as `hostShell.test.ts` does | new | E3 |
| Every snippet body names the PATH prerequisite | a loop over `SNIPPET_BODIES` | **yes** — fails for all 22 today | E4 |
| The agent route carries `cli` and is additive; both agent-facing texts name `cli.path` | `mcpSnippetRoute` test; `ToolsTests` / `StartupTests` | **yes** (the texts) | E4 |
| The uninstall hook: binary by hash, orphan marker, PATH entry only with `pathEntryAdded` | `node dist/uninstall.js` over a temp dir in `creds-install-itest.cjs` | new | E5 |
| Help complete in five languages | `helpContent.test.ts` (Russian enforced at `:114`) | yes, until written | E2–E5 |
| **End to end, the issues themselves** | on the owner's machine: in `Ubuntu` with the root symlink removed, `sh -c 'creds config …'` and `coai providers` read the vault by the setup command, after E1.4's vault-value checks before and after the release (E1). **#196's closing check (O7):** in a distribution with no pointer, no override and no symlink, E2's setup passes and a fresh MCP start there reads the vault. Then install → *Add to PATH* → restart → a fresh `cmd` resolves `creds` (E3) | recorded here at promotion | E1–E3 |

## 12. Not doing, and why

- **No shell-profile edits, no `HKLM`, no `setx`** — §5.2, §5.4.
- **No PATH entry into `globalStorage`** — O2; it breaks with the editor build and dies with the extension.
- **No Linux-side probe of `globalStorage`** — §10.1.
- **No change to what `creds-mcp` does in WSL** — it works, and its config-block variable stays its own.
- **No `coai` code here** — the paired plan owns it; this plan owns only the contract (§6).
- **No custom install directory** — it would make §6's contract a per-person path. A locked-down profile keeps the
  storage install, and the message says why.

## 13. Definition of Done (the whole plan; each epic's own is in §Epics)

- [ ] M1–M7 measured and recorded here; a design line a measurement contradicted is rewritten, not footnoted.
- [ ] Every red-first row of §11 was watched failing; the summary reports the failure message and the pass.
- [ ] The .NET build (`.agents/PROJECT.md` §Commands, `-m:4`) 0 warnings; the broker-client, cli and mcp
      test executables and `npm test` green, at lowered priority.
- [ ] Windows, Linux and WSL each exercised by hand once (§11, last row); macOS stated as untested if no Mac was available.
- [ ] `research/module_extension.md`, `research/module_tests.md`, `research/architecture.md` §The MCP server inside WSL,
      README, `src_cli/README.md`, the help files and `src_vs_code/CHANGELOG.md` updated; cli and mcp notes come from
      conventional commits through release-please.
- [ ] The paired `coai` plan names this one, §6 matches in both, and it carries O5's precedence test.
- [ ] Each epic: `review_plan` on its branch, over its section or stories document, before its first story;
      `review_code` over its committed diff; every finding
      resolved; verdicts and reviewer counts reported.
- [ ] `plan-lifecycle.mjs` and `pin-check.mjs` pass; promoted with deviations when E5 ships.

## Changes

- 2026-12-05: the epics re-split from A/B/C into E1–E5, WSL first: the pointer rung (old C1) is E1, the WSL flow (old C2)
  is E2, the stable location and PATH (old A) is E3, code access (old B) is E4, the uninstall hook (old C3) is E5.
- 2026-12-05: §6 amended — `coai`'s shipped `globalStorage` probe is recorded as best-effort; Q1 asks the owner whether it stays.
- 2026-12-05: one resolution per launch (F8) added to the rung's design and to E1.
- 2026-12-06: O5 (the owner) — `coai` keeps its `globalStorage` probe, last, and stops at the first CLI that starts (§6).
- 2026-12-06: O6 (the owner) — the copied one-liner keeps its PATH write and gains a remove line (§5.2).
- 2026-12-06: O7 (the owner) — E1 ships alone; #196 closes at E2, on a probe that supplies no override (§5.5).
- 2026-12-06: `creds config` resolves once for its probe and its launch (F8, E1 document §4).
- 2026-12-06: E2's stale check asks the help with `CREDS_RELAYED_FROM_WSL` set: the Linux half relays `--help` (§5.5).
- 2026-12-06: the plan gate's five findings on how the pointer is opened, what its target must allow, the setup
  command, and E1's vault-value checks before and after the release (§5.5, §9, E1 document §4, E1.3, E1.4).
- re-reviewed 2026-12-06 (coai plan gate on the E1 document; parent re-read)
- 2026-12-06: the code gate's six findings on E1: the setup command reads the path as data and the help shows it; the
  target must be a regular file; its tests run in a box; two module documents (E1 document §9).
- 2026-12-06: E2's stories (E2 document): the pointer is written with argv only, no shell; M6 is `creds ls`; the
  non-login probe is reported but not part of #196's closing check (Q1), and the WSL harness is a follow-up (Q3).
- re-reviewed 2026-12-06 (coai plan gate on the E2 document, session `7f661758`; parent re-read whole)
- 2026-12-07: Q1 (the owner) — #196 closes on E2's login-shell row and the round trip; the non-login row is reported only.
- 2026-12-07: Q2 (the owner) — cli 0.7.0 (#457) ships before the extension release with E2; until then E2 warns.
- 2026-12-07: Q3 (the owner) — the Windows-side WSL harness `creds-cli-wsl-itest.cjs` is a follow-up issue.
- re-reviewed 2026-12-07 (after Q1–Q3: the parent re-read whole)
- 2026-12-07: #465 review — E2 also writes a `~/.config` pointer copy when `XDG_CONFIG_HOME` moves it.

## Epics

Each epic has its own branch from the previous epic's final commit, its two gates (§13), and its stories document
(this file's name with `_E<n>`) written when it starts. The orders of the first plan gate (2026-09-26, session `04b3d21f`: `good_enough`, 3 of 3
reviewers) stand: epics split by Fable; security-sensitive stories (E3's PATH writes and deletes, E5) written on Fable;
one consult per three epics.

### E1 — the Linux `creds` inside WSL finds `creds.exe` through the pointer file (cli-v minor)

Stories: [PLAN_creds_cli_reachable_from_every_caller_E1.md](PLAN_creds_cli_reachable_from_every_caller_E1.md).

- **Goal:** a WSL caller — a terminal, `coai-mcp`, any MCP server — reaches the Windows `creds.exe` through one fixed,
  documented, user-owned file: no variable, no root symlink, nothing written on anyone's machine. **It ships alone as
  the first release; #196 stays open (O7).**
- **Scope:** §5.5's ladder and its sentence and help; `src_cli/README.md`, `architecture.md` §The MCP server inside
  WSL and the two module documents; M5 measured.
- **Depends on:** nothing.
- **Done when:** the built Linux CLI read a vault value before the release, and the published artefact after it
  (E1.4); the cli-v tag is released with assets; on the owner's machine, with the root symlink set aside, the setup
  command makes `sh -c 'creds config …'` and `coai providers` inside `Ubuntu` read the vault.
- **Cornerstones:** `Resolve` (E1.1) and the single resolution per launch (E1.2) — every crossing goes through them.

### E2 — the extension sets WSL up: the Linux half, the pointer, the probes (extension minor)

Stories: [PLAN_creds_cli_reachable_from_every_caller_E2.md](PLAN_creds_cli_reachable_from_every_caller_E2.md).

- **Goal:** O3 — after *Install `creds`* on Windows, an opt-in multi-pick installs the Linux half into each chosen
  distribution, writes its pointer, probes from inside, and Remove offers to undo it.
- **Scope:** §5.5's flow; widened `chooseAgentHome` and `installArgv`; `wslpath`; pointer on stdin with a named failure;
  the stale check on the Linux half's own help; three probes as `ReadinessCheck` rows (M6), run as a real `coai-mcp`'s
  `creds` would run: no override and no path supplied (O7); `credsInstall.wslDistros`; Remove's cleanup; the relay fix
  text; F5 (O4); `cli-in-wsl` help in five languages. The harness `scripts/creds-cli-wsl-itest.cjs`, a sibling of
  `creds-mcp-wsl-itest.cjs`, is a follow-up issue (Q3).
- **Depends on:** E1's release.
- **Done when (#196 closes on this, O7, Q1):** in a distribution with **no pointer, no override and no symlink**, the
  flow alone turns the login-shell probe and the round trip green (the non-login probe is reported only), and a fresh
  MCP start there reads the vault; `module_extension.md` §WSL and a `module_tests.md` row naming the harness as a
  follow-up (Q3).
- **Cornerstones:** the pointer write (stdin, never a shell line) and `credsInstall.wslDistros` — what Remove and E3's
  rewrite act on.

### E3 — one `creds` at the stable location, on PATH by consent (extension minor)

- **Goal:** O1 + O2 on Windows, Linux and macOS: *Add `creds` to PATH* moves the one copy to the stable location, writes
  the PATH entry on Windows only by consent, says what is true afterwards, and Remove undoes exactly what it did.
- **Scope:** §5.1–§5.4: the record, marker, move, F7, F3, EACCES/EPERM; `userPathEdit` and the one-liner on it, with
  its remove twin, label and success text (O6); `WM_SETTINGCHANGE`; `verifyPath`; the message and button; the terminal
  collection; the profile line; pointer rewrite-on-move for E2's distributions; the §6 contract, with `coai`'s order
  (O5), in `module_extension.md` §Install and README; `cli` help with the interim uninstall line. M1–M4. Harness
  `scripts/creds-install-itest.cjs`. If too big: the itest and the Windows PATH half (A3 of 2026-09-26) split into E3b.
- **Depends on:** E2 (for the rewrite-on-move).
- **Done when:** a fresh `cmd` after restart resolves `creds`; Remove after *Add to PATH* leaves the PATH and the
  directory as they were; Linux exercised by hand; the paired `coai` plan's paths match character for character, and
  its order and precedence test are O5's.
- **Cornerstones:** `binaryPath()` following the record, the marker, and `pathEntryAdded` — every delete rests on them.

### E4 — code access says what it needs, to people and to agents (extension minor, then mcp-v minor)

- **Goal:** §5.7 — the panel, all 22 snippets, the agent route and the agent instructions say how to find `creds`.
- **Scope:** the panel line via `verifyPath`; the snippet comment line (red-first loop); the additive `cli` field and one
  `creds-mcp-itest.cjs` check; `config-entities` help; then `Tools.cs:36` and `Program.cs:749` in a separate mcp-v release.
- **Depends on:** E3.
- **Done when:** the extension release carrying `cli` is published before the mcp-v PR merges; `module_extension.md`'s
  code-access section names the field.
- **Cornerstones:** the `cli` field's shape — a wire field two releases depend on.

### E5 — leaving cleanly: the `vscode:uninstall` hook (extension minor, may ride with E4's)

- **Goal:** §5.6 — uninstalling the extension removes what the marker proves it put there, and nothing else.
- **Scope:** `uninstall.ts` → `dist/uninstall.js` in the bundle; reuses `pathInstallDir` and the composer; M7; the interim
  help line removed; then §11's end-to-end row and the plan's promotion.
- **Depends on:** E3.
- **Done when:** M7 recorded; the hook removes a marked binary and its entry and leaves an unmarked one; the plan is
  promoted with its deviations.
- **Cornerstones:** the hash check before every delete.
