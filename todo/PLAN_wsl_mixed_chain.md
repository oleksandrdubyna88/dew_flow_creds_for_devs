# PLAN — a WSL chain with a local step and an ssh step runs again, each step in its own shell

> Status: **approved by the owner 2026-12-10 (all draft answers of section 13); nothing implemented yet; waits for PR #467.** Scope: the extension (`src_vs_code`): `chainShell.ts`, `dependencyRunHost.ts`, a new `chainTerminals.ts`, `terminalTitles.ts`, the chain modal's words in `dependencyRun.ts`, tests, `ci-extension.yml`, help in five languages, `research/module_extension.md`. Waits for PR #467 to merge.

All `file:line` references are at the head of PR #467 (`fix/typed-line-injection`, `692f8eb1`), read on 2026-12-10. The PR is open. `chainShell.ts` does not exist on origin/main (`74aaf6db`). Step 0 checks every reference again on main after the merge.

## 1. Symptom

A person works in a Remote-WSL window. The entry "deploy" ticks *Execute what is executable first*. It depends on "vpn up" (`sudo wg-quick up wg0`, no SSH link) and on "migrate" (`./migrate.sh`, *Runs over SSH* → "prod"). The person clicks the arrow on "deploy".

The answer is a warning: *"This chain holds a step that runs here and a step that runs over ssh, and a WSL window cannot type both into one terminal … Nothing ran. Run them from separate entries."*

The same chain runs in a local window. The advice loses the point of the chain: separate entries do not wait for each other.

What is not refused: an ssh-linked entry whose dependencies are all local. Its chain holds local steps only, and its own ssh line goes to its own terminal (`sshRoad.ts:259-298`, `commands/runCommands.ts:183`). The refusal hits when the ssh-linked entry is itself a dependency beside a local step.

## 2. Evidence

**The refusal.**

- `chainShell.ts:11-17`: `chainShellOf` sends a WSL window with an ssh step to `wslChain`.
- `chainShell.ts:29-33`: `wslChain` refuses when the chain also holds a local step. Otherwise it answers `'composed'`.
- `dependencyRunHost.ts:134-135`: the only caller. A refusal is shown and nothing runs.
- `test/sshRoadChain.test.ts:297-307`: test **T27** pins the refusal for a local step with no system, with Linux and with Windows, in both orders. `:289` pins it once more inside the M6 test.

**Why one terminal cannot do it.**

- A chain has one terminal with one shell: `dependencyRunHost.ts:327-339` and `:350-359`.
- An ssh step in a WSL window is typed into the pinned `/bin/sh`: `hostShell.ts:132` (`WSL_COMPOSED_SHELL`), `pinnedTerminal.ts:73-79` (`sshReaderShell`), `dependencyRunHost.ts:352`.
- A local step is written for the shell `entryShell` gives it: the default profile, or PowerShell for a Windows step (`hostShell.ts:254-270`).
- The typed ssh line uses POSIX words: bare, `"…"`, or `'…'` with `'"'"'` (`sshCommand.ts:160-186`, `hostShell.ts:190-191`). The remote command is one single-quoted word that holds `'\''` (`remoteLaunch.ts:241-243`).

**How it came to this.**

| Ref | A WSL chain with a local step and an ssh step |
|---|---|
| origin/main `74aaf6db` | Runs. Everything is typed into the default profile, or into PowerShell when a Windows step pins the chain (`dependencyRunHost.ts:290-292` and `pinnedTerminal.ts:56-58` on main). A fish or nushell profile reads the ssh line its own way. |
| #467 at `82137afb` (2026-12-06) | Runs in `/bin/sh`. A local step written for bash is typed into dash. CodeRabbit thread 1 found this. |
| #467 at `692f8eb1` (head) | Refused (commit `9f264591`, 2026-12-10). The owner decided: refuse now, repair later. |

**How a step is observed today.**

- With shell integration: `executeCommand`, then the exit code from `onDidEndTerminalShellExecution` (`dependencyRunHost.ts:504-537`). `stepVerdict` decides: 0 goes on, another code or none asks *Continue / Stop*, a closed terminal stops (`dependencyRun.ts:300-314`).
- Without it: `sendText`, then the question "cannot tell when … finishes" (`dependencyRunHost.ts:456-459`).
- A new terminal gets 10 s to report integration (`dependencyRunHost.ts:32`, `:364-387`).

**How trust covers a step today.**

- A local step: the approval is `commandTrustText(line, terminalOs)` (`commandTrust.ts:45-57`). The typed text is `step.line` itself (`dependencyRunHost.ts:226`).
- A linked step: the approval is the trust line (`remoteLaunch.ts:267-270`), shown before any preparation (`remoteLaunch.ts:427-430`). After preparation it is built again and must be equal (`sshRoad.ts:221-229`). The typed text comes from the same prepared snapshot (`remoteLaunch.ts:321-330`).
- The fingerprint is `sha256(entry id, text)` (`commandTrust.ts:65-67`). The arrow, the folder run and the chain use the same function, so one approval serves all three.

## 3. Facts that bound the answer

| # | Fact | How known |
|---|---|---|
| F1 | The extension runs on Windows. The terminal runs in the distribution. The extension cannot read the distribution's files directly. | `hostShell.ts:126-132`, `remoteWindow.ts:4-9` |
| F2 | VS Code injects shell integration into bash, zsh, fish and pwsh only. `sh` is not among them. | Read in VS Code server 1.144.0 on the planning machine (`ptyHostMain.js`). Not observed in a window. |
| F3 | So an ssh-only WSL chain at #467's head most likely waits 10 s and then asks *Continue* for every step. | Follows from F2 and `dependencyRunHost.ts:456-459`. Not observed. |
| F4 | fish reads `\'` and `\\` inside single quotes as escapes. nushell's single quotes cannot hold `'`. The composed line holds both shapes. | The shells' manuals. Not measured: neither shell is on the planning machine. |
| F5 | Every linked step is prepared (PIN, key scan, key file) after the approval and before the first step is typed. | `dependencyRunHost.ts:208-233` |
| F6 | The key scan of a host that only the VPN reaches gets no answer at that moment. Connect goes on. A stored pin is still enforced by ssh. | `hostKeyTrust.ts:32-55`, `:131` |
| F7 | What `vscode.env.shell` holds in a WSL window is not written down anywhere. `entryShell` reads it (`hostShell.ts:263-266`, `pinnedTerminal.ts:47-49`). | Searched `research/` and `todo/`. Not measured. |
| F8 | A mixed chain exists only on the person's roads. An agent's start has no SSH road and refuses a linked step. | `vpnLauncherRun.ts:70-71`, `dependencyRun.ts:148`, `:201-206` |

## 4. Options

"Observed" means: how the chain learns that a step ended, and with which code.

### Option 0 — keep the refusal

Cost: none. The person cannot say "VPN, then ssh" as dependencies in a WSL window. Observed: nothing runs. Trust: nothing to cover.

### Option A — one terminal per shell, in step order (recommended)

The chain opens a terminal for each shell it needs: the default profile, PowerShell, `/bin/sh`. Each step is typed into the terminal of its own shell. The order is the chain's order. Each step waits for the one before. A terminal opens only when its first step is due.

- **Variant A1, one terminal per step.** Simpler to say. But every step loses the folder, the variables and the `sudo` ticket of the step before, which steps of one shell share today.
- **Variant A2, one terminal per shell.** At most three terminals. Steps of one shell share a terminal, as they do today. A chain that needs one shell is unchanged byte for byte. **A2 is the recommendation.**

Cost: a second pure function result (a shell per step), one new host module that opens terminals, titles per shell, the modal's words.

Risk: a later step goes back to an earlier terminal that the person closed. The chain then stops with the existing sentence (`dependencyRunHost.ts:464-470`). It never opens a fresh one in silence.

Observed: exactly as today, per terminal. bash, zsh and fish report an exit code. Other shells get the *Continue* question. The ssh terminal opens only after the VPN step ended with 0, or after the person chose *Continue*. So the ssh line is typed after the VPN step succeeded.

Trust: **no new line is composed and no new reader is added.** A local step is typed as `step.line` into the shell it gets when it runs alone. A linked step is typed as `typedLine(...)` into `/bin/sh`, as in an ssh-only WSL chain today. The approval texts and fingerprints do not change. An approval given on the arrow or the folder run still serves the chain.

### Option B — a fixed `/bin/bash` for the local steps

One terminal. Either it is pinned to `/bin/bash` and all lines are typed bare, or it is `/bin/sh` and a local line is wrapped as `/bin/bash -c '<line>'` with `quoteFor('posix', …)`.

Cost: small in code.

Risks:

- A local step with no system, or with Linux, is written for the person's default profile (`hostShell.ts:237-251`). A zsh or fish line breaks in bash. A non-interactive bash reads no startup file, so a tool that the profile puts on `PATH` is not found.
- `/bin/bash` is missing in some distributions. `env bash` takes the first `bash` on `PATH`, which is a search-path risk.
- A Windows step still cannot share the terminal. That part stays refused.

Observed: with a pinned bash, exit codes for every step, the ssh step too. With the wrapper in `/bin/sh`, no code for any step (F2).

Trust: the line was approved for the default terminal and is read by bash. That is CodeRabbit's finding again, in a milder form. To be exact, the approval text would have to name bash. Then the chain's fingerprint differs from the arrow's for the same entry, and the one shared key function (`commandTrust.ts:50-57`) splits.

### Option C — wrap the ssh line in `sh -c`, typed into the default profile

The ssh line L must become one word W for the default shell, so that `sh -c W` hands L to `sh` unchanged. The rules differ:

| Default shell | W |
|---|---|
| bash, zsh, dash, ksh | `'` + L with each `'` written `'\''` + `'` |
| fish | `'` + L with each `\` written `\\` and each `'` written `\'` + `'` |
| nushell | a raw string `r#'…'#`, with enough `#` that `'#` does not occur in L; a plain single-quoted string cannot hold `'` |
| anything else | no rule: refuse |

Cost: three quoters, each proven in a real interactive shell, and a way to know which shell the default profile is.

Risks:

- The extension cannot see the default profile of the distribution (F1, F7). A wrong guess types a misquoted line that holds vault data into an interactive shell. That is the class of defect #467 closed.
- A shell option can change the rule where nothing here can see it. The repository met this with PowerShell and decided to trust no version (`hostShell.ts:89-105`).
- A Windows step is still not served.

Observed: the default profile's integration reports the exit code of `sh -c` for bash, zsh and fish.

Trust: the fingerprint stays on the trust line. What runs is a new composed text in a shell chosen by a guess.

### Option D — what the code suggests

- **D1 is A2.** The code already knows the shell of each step alone (`entryShell`) and already has the three openers (`pinnedTerminal`, `createTerminal`, `sshReaderShell`).
- **D2, an ssh step as the terminal's own process.** `createTerminal({ shellPath: '/bin/sh', shellArgs: ['-c', …] })` starts the line as exe and argv. Nothing is typed. The exit code comes from the terminal's `exitStatus` when it closes, for every distribution, with no shell integration. The code reads that field already (`composedStartWatch.ts:36`). Cost: one terminal per ssh step, and the output goes when the terminal closes. It is a new sink for the road scans.
- **D3, `/bin/bash` as the reader of composed lines in a WSL window when the distribution has it.** A local Linux window already pins bash (`hostShell.ts:154-161`), and the composed line is proven in `bash -i` (`test/sshLineInteractiveBash.test.ts:100-113`). A probe through `wsl.exe` exists (`wslProcess.ts:134`). Cost: it changes a decision of the security review of 2026-12-06 (finding 5), and an interactive bash reads `~/.bashrc`.

D2 and D3 do not repair the refusal. They answer F3. They are epic E2.

### Summary

| | Repairs the refusal | New text typed | New reader | Windows step served | ssh waits for the VPN step | Approvals kept |
|---|---|---|---|---|---|---|
| 0 | no | — | — | — | — | yes |
| A2 | yes | none | none | yes | yes: exit code, or the person | yes |
| B | Linux steps only | a wrapper, or none | bash for local steps | no | yes with pinned bash | only if the approval ignores the reader |
| C | bash, zsh, fish, nushell only | `sh -c W` | none | no | yes | yes |

## 5. Recommendation

**Option A2.** It is the only option that serves all three kinds of step. It types no new text and adds no reader. It needs no knowledge of the default profile, so fish and nushell change nothing in what is composed. It keeps every approval.

Then, on the owner's answer to Q2, **E2** makes an ssh step in a WSL window report its exit code.

## 6. Step 0 — measure before relying

Not a story. No product code. Done in a real Remote-WSL window, with the VS Code version and the distribution written down. The results go into the E1 stories document.

| # | Measure | Expected | Decides |
|---|---|---|---|
| M0 | Every `file:line` of §2 on main after #467 merged | unchanged or moved | the references |
| M1 | `vscode.env.shell` in a WSL window | unknown | whether `entryShell` gives a Linux step the default profile there. **A correct M1 is a prerequisite of E1:** if `entryShell` does not give a Linux step the distribution's default profile, the refusal stays and E1 first fixes the shell selection, with its own failing test and a real-window check |
| M2 | Does a terminal with `shellPath: '/bin/sh'` report shell integration? | no (F2) | F3, and whether E2 is needed |
| M3 | Does the default-profile terminal report it, for bash, zsh, fish, nushell and dash as the default shell? | bash, zsh, fish yes; dash no; nushell unknown | the table of §8 |
| M4 | A terminal started with `shellArgs: ['-c', 'exit 3']`: its `exitStatus.code`, and whether its tab stays | code 3; tab unknown | D2 in E2 |

## 7. Design of A2

- **One decision, one place.** `chainShell.ts` answers the shell of each step: `chainShellsOf(ctx, steps)` gives one `ChainShell` per step.
  - Outside a WSL window, or with no ssh step: every step gets the one shell today's function gives. Nothing changes.
  - In a WSL window with an ssh step: an ssh step gets `'composed'`. A local step gets `'native'` when `entryShell` pins it, else `'default'`.
  - The refusal and its sentence go.
- **One opener.** A new `chainTerminals.ts` (the `vscode` half) is the only place that opens a chain terminal. It opens on first use, keeps one terminal per shell, waits for integration once per terminal, and shows the terminal a step is typed into. `chainTerminal` and `shellIntegrationOf` move there from `dependencyRunHost.ts`.
- **Titles.** A chain that needs one shell keeps `Creds: before <owner>` (`terminalTitles.ts:73`). A chain that needs more gives each terminal its own title, built in `terminalTitles.ts`. Without that, opening the second terminal disposes the first: `fresh` disposes by name (`pinnedTerminal.ts:138-143`, `dependencyRunHost.ts:355`).
- **The modal.** One shell: the text stays byte for byte. More shells: each row names its shell. Draft: `Before "deploy", these run in 2 terminals, in order, each waiting for the one before:` and `1. vpn up — in your default terminal: …`. The modal's text is not the trust key.
- **Unchanged.** `prepareSteps`, `recheckedLine`, `typedLine`, `trustTextOf`, the two sends (`sendText`, `executeCommand`), `stepVerdict`, the session owner and its cleanup, the password-step refusal.
- **Fresh runs dispose every title of the owner.** A run disposes the live terminals of ALL titles the owner can have (`Creds: before <owner>` and each `Creds: before <owner> (<shell>)`), whatever the new chain's shell count is. One function in `terminalTitles.ts` lists them. MC8 is extended: a mixed run followed by a single-shell run, and the reverse, leave no earlier terminal live.
- **The gates.** `goOn` is read before a new terminal opens. A request that has gone, or a stopped run, opens no terminal.

## 8. The shells to prove it against

The five default shells of a WSL distribution: bash, dash, zsh, fish, nushell.

With A2 the default shell does not change what is composed. So the proof has four parts.

| Part | What is proven | How | Where it runs |
|---|---|---|---|
| P1 | A local step goes to the default-profile terminal and an ssh step to `/bin/sh`, in order, each waiting | The arrow world with `remoteName: 'wsl'` (`test/arrowWorld.ts`, `test/vpnWorld.ts`) | CI, every platform |
| P2 | `/bin/sh` reads the whole typed line of a chain step byte for byte, remote command word included | A pty (`script -qec`, as `test/sshLineInteractiveBash.test.ts:33-79`) with a stub ssh that records its argv; readers `dash -i`, `bash --posix -i`, and `busybox sh -i` where present | CI, Linux |
| P3 | The reason for the separate terminal: fish and nushell do not read that line as `/bin/sh` does; bash and zsh do | The same line typed into `bash -i`, `zsh -f -i`, `fish`, `nu`; the test asserts equal argv for bash and zsh and not equal for fish and nushell | CI, Linux |
| P4 | Each default shell reports a step's end, or the chain asks | Hand check in a real WSL window (M3), once per default shell | the owner's machine |

Per shell:

| Default shell | Local step read by | ssh step read by | Local step observed by (expected) | Tested by |
|---|---|---|---|---|
| bash | bash | `/bin/sh` | exit code | P1, P3 (equal), P4 |
| zsh | zsh | `/bin/sh` | exit code | P1, P3 (equal), P4 |
| fish | fish | `/bin/sh` | exit code | P1, P3 (not equal), P4 |
| nushell | nushell | `/bin/sh` | exit code or the question (M3) | P1, P3 (not equal), P4 |
| dash | dash | `/bin/sh` | the question | P1, P2, P4 |

P3 is the companion that keeps F4 honest. If a later fish reads the line as `/bin/sh` does, the test says so.

CI needs zsh and fish (Ubuntu packages) and nushell (not an Ubuntu package: one pinned release file with its checksum). Each is checked under the dependency rule (licence, publisher) before it is added. CI sets `CREDS_SHELL_TESTS_REQUIRED=1`: a missing shell fails there and skips with its reason elsewhere. This follows `CREDS_GUARD_TESTS_REQUIRED`.

A real WSL window cannot run in CI. P4 stays a hand check, and the plan says so.

## 9. Growth

| What grows | Size at this plan's volumes | Who retires it | When interrupted |
|---|---|---|---|
| Terminals of one chain run | Today 1. With E1 at most 3 (default, PowerShell, `/bin/sh`), and only in a WSL window chain with an ssh step | The person closes them. The next run of the same owner disposes the live ones of the same titles first (`fresh`) | A stop, a refusal or a closed terminal ends the chain. Opened terminals stay, as today. Prepared sessions are cleaned in `finally` (`dependencyRunHost.ts:208-216`) |
| Waiting for integration | 10 s per terminal, so at most 30 s per chain | It ends at the timeout | The timeout is the bound (`dependencyRunHost.ts:32`) |
| A running step | No timeout, by design: a step may wait at a `sudo` prompt (`dependencyRunHost.ts:21-24`). Unchanged | Its exit, *Continue / Stop*, or the person closing the terminal | A closed terminal stops the chain (`dependencyRunHost.ts:524-528`) |
| Terminals of E2, if D2 is chosen | One per ssh step | Each ends with its step | The chain's `finally` and the terminal's close |
| CI: three shells and the pty cases | One apt install, one pinned file (size not measured; S4 records it); one pty per case | Each pty is bounded at 30 s and its whole group is killed; folders are `ownedDir` under `cleanupScope` | The leftovers guard |
| The trust list (`credSshManager.trustedCommands`) | No growth: the same fingerprints as the arrow and the folder run | — | — |

## 10. Boundaries

| Item | This plan | The other plan's part |
|---|---|---|
| The refusal of a WSL chain with a local and an ssh step (CodeRabbit thread 1, T27) | removes it (E1) | `todo/PLAN_typed_line_review_followups.md` (on #467) introduced it and holds its red evidence. It keeps the other seven threads |
| `/bin/sh` as the reader of a composed line in a WSL window (finding 5, M6) | uses it unchanged in E1. E2 may add a second way to run the same line, on the owner's answer | the same follow-ups plan owns the decision |
| `fresh` disposes a terminal by name | gives one chain's terminals different titles, so they do not dispose each other | item 4 of [PLAN_terminal_runs_followups.md](PLAN_terminal_runs_followups.md) keeps the disposal across owners |
| The `entryShell` check written three times | calls `entryShell` from `chainShell.ts` as today; adds no fourth copy | item 13 of the same plan |
| An ssh step that ends with 0 because the login profile ended the shell | not handled: 0 is success, as on every road | [PLAN_profile_ends_the_shell.md](PLAN_profile_ends_the_shell.md) |
| The remote command text | unchanged | [PLAN_ssh_line_runs_in_login_shell.md](PLAN_ssh_line_runs_in_login_shell.md) |
| A password step in a chain | still refused | D11 of [PLAN_terminal_command_over_ssh.md](../research/PLAN_terminal_command_over_ssh.md) |

Order: #467 merges, then E1, then E2. Disjoint: nothing here changes a chain in a local window or in another computer's window, a WSL chain with no ssh step, the arrow, the folder run or the launcher.

## 11. Build order: stories and tasks

Every story starts with a test that is watched failing. The summary of each story reports the failure message and the pass. The stories document of an epic is written from this list when the epic starts.

### E1 — the repair

**S1 (cornerstone) — the shell of each step.** Files: `chainShell.ts`, `test/sshRoadChain.test.ts`.

1. Add `chainShellsOf` with today's answers only, so that the red is an assertion and not a missing name.
2. RED: rewrite **T27**. Today it asserts the refusal for three local steps in both orders. The new T27 asserts the shells: `[local, ssh]` gives `['default', 'composed']` for a step with no system and for Linux, and `['native', 'composed']` for Windows; the reverse order gives the reverse; `[local, ssh, local]` gives `['default', 'composed', 'default']`. Its last three lines stay: a local step alone, two ssh steps, another computer's window. New name: `T27 a WSL chain of a local step and an ssh step gives each step the shell it has alone, whatever the local step is; each alone keeps its own shell`. Expected failure: the answer is the refusal object.
3. RED: line `:289` of the M6 test changes the same way, and the test's title with it.
4. A pin that is green before and after: a table over window kinds and step sets proves that every chain with no ssh step, and every chain outside a WSL window, keeps today's one shell.
5. GREEN: the rule of §7. Remove the refusal.
6. Sweep: grep `chainShellOf`, `'composed'` and `refusal` in `src`. The known sites are `dependencyRunHost.ts:134-135`, `:187-212`, `:314-319`, `:350-353`.

**S2 (cornerstone) — a terminal per shell.** Files: new `chainTerminals.ts`, `dependencyRunHost.ts`, `terminalTitles.ts`, `test/vpnWorld.ts` (integration per terminal), `test/sshRoadChain.test.ts`.

1. Scan first: a test fails, naming file and line, when `createTerminal(` or `pinnedTerminal(` appears in the chain's host files outside the one opener. A companion proves the scan finds a planted case.
2. RED, MC1: in the arrow world with `remoteName: 'wsl'` and held executions, a chain of "prep" (local) and "migrate" (ssh). First there is one terminal, with no `shellPath`, and "prep" ran there. No `/bin/sh` terminal exists yet. End "prep" with 0: a second terminal with `shellPath` `/bin/sh` gets exactly `typedLine(...)`. End it with 0: the owner's line runs. Expected failure today: the "cannot type both" warning and no execution.
3. RED, MC2: "prep" ends with 1 and the person chooses *Stop*. The `/bin/sh` terminal never opens, nothing is typed, the prepared session is cleaned, the owner's line does not run.
4. RED, MC3: the order ssh then local opens `/bin/sh` first.
5. RED, MC4: local, ssh, local. The third step is typed into the first terminal, the same object. MC5: that terminal was closed meanwhile: the existing "was closed before" sentence, and nothing after runs.
6. RED, MC6: a Windows step and an ssh step: PowerShell, then `/bin/sh`.
7. RED, MC7: integration absent on the `/bin/sh` terminal only. The local step used `executeCommand`. The ssh step used `sendText` and the *Continue* question.
8. RED, MC8: opening the second terminal leaves the first one live. A second run of the same owner disposes both.
9. RED, MC9: the run is stopped (`personStop`) between step 1 and step 2. No second terminal opens.
10. RED, MC10: the `/bin/sh` terminal closes before it is ready. The existing sentence names the shell. The chain ends with `typed: true`.
11. GREEN: move the opener to `chainTerminals.ts`; `runAll` asks it for each step's terminal.
12. Every existing chain test stays green unchanged, the agent's refusal of a linked step included.

**S3 — the words.** Files: `dependencyRun.ts`, `dependencyRunHost.ts`, `helpEn.ts` and the four others, `CHANGELOG.md`, `research/module_extension.md`, `research/module_tests.md`.

1. RED: `describeRunPlan` for a plan with two shells names the shell in each row. For one shell the text is byte for byte today's; the existing tests pin that.
2. RED, MC11: trust across roads. A local step approved on its own arrow, and an ssh step approved in a folder run, raise no chain modal. Each step's `trustTextOf` equals the text of the same entry alone.
3. GREEN, then the documents: the "shell of a chain" line and the Depends-on paragraph of `module_extension.md`, the changelog, one help sentence in five languages (Q5).

**S4 — real shells in CI.** Files: new `test/chainShellsPty.test.ts`, `.github/workflows/ci-extension.yml`.

1. RED, P2: the whole typed line of a chain step, with a remote line that holds `'`, `"`, `$`, `!`, a backslash, a backtick, `#` and `&`, typed into `dash -i` and `bash --posix -i`. The stub ssh must get the remote command byte for byte, and no marker file may appear. To watch it red, the line is first built with the remote word bare.
2. RED, P3: the same line typed into `bash -i`, `zsh -f -i`, `fish` and `nu`. Equal argv for bash and zsh. Not equal for fish and nushell.
3. CI: install zsh and fish, add the pinned nushell (Q6), set `CREDS_SHELL_TESTS_REQUIRED=1`. Check each tool under the dependency rule first.
4. Every pty is bounded and its group killed; folders come from `ownedDir`.

**Hand checks of E1** (a real Remote-WSL window; the owner, or an agent with the owner watching). Each once per default shell of §8.

- H1: "vpn up" then "migrate" runs. The second terminal opens only after the first step ended.
- H2: the VPN step fails. The question comes. *Stop* opens no ssh terminal.
- H3: a Windows step, then an ssh step.
- H4: an approval from the arrow is not asked again by the chain.
- H5: the same chain in a local window is unchanged.

### E2 — an ssh step in a WSL window reports its exit code

Built only after Step 0 (M2, M4) and the owner's answer to Q2.

**S5 — the scan first.** RED: `test/launchRoadScan.test.ts:20` learns the new sink shape (`shellArgs`, if D2) before any code uses it. A companion proves it finds a planted case.

**S6 — the code.** RED: in the world, the `/bin/sh` terminal reports no integration. Today the chain asks *Continue* for the ssh step. The new test wants no question after exit 0, and the question "exited with code 3" after 3.

- If D2: the step runs as `/bin/sh` with the argv `['-c', <fixed script>, 'creds-step', <typed line>]`. The fixed script is `eval "$1"`, then the code, then a wait for Enter on failure so the output can be read, then `exit` with the code. The typed line is data in `$1` and is never quoted again. The pattern is the stay-open wrapper's (`remoteLaunch.ts:252-255`). `typedLineRefusal` still applies.
- If D3: the reader is chosen in `hostShell.ts` beside `composedShellFor`, from a bounded `wsl.exe` probe of the named distribution. No name, or no answer, keeps `/bin/sh`. Before D3 is claimed, Step 0 gains **M5**: a terminal pinned to `/bin/bash` in a WSL window reports shell integration and the exit code of a typed line, and without integration it falls back to the question. S7 then tests the pinned bash reader, not the D2 argv.
- If D2: `chainTerminals.ts` does not cache the D2 terminal under the `composed` key. Each ssh step opens its own terminal, which ends with the step.

**S7 — the real shell.** RED: a real `/bin/sh` started with that argv (no pty needed). The stub ssh gets its argv byte for byte. The exit code is the stub's, for 0, 3 and 255.

## 12. Test plan

- Pure: S1 (T27, the M6 line, the pin table), S3 task 1.
- World: S2 (MC1 to MC10), S3 (MC11), S6.
- Scans: S2 task 1, S5. The existing `launchRoadScan` and `shellQuotingRoadScan` stay green; the two sends of the chain do not change.
- Real shells: S4 (P2, P3), S7.
- By hand: Step 0 (M1 to M4), H1 to H5.
- Not proven in CI: shell integration of each default shell in a WSL window (P4). The plan says so wherever it reports.

## 13. Questions for the owner — all draft answers approved 2026-12-10

- **Q1. One terminal per shell, or one per step?** Draft: per shell (A2). Steps of one shell keep their folder, variables and `sudo` ticket, and a chain with one shell does not change.
- **Q2. Should an ssh step in a WSL window report its exit code without a click (E2)? How?** Today it most likely waits 10 s and asks (F3). The choices: (i) the step as the terminal's own process (D2); (ii) `/bin/bash` as the reader when the distribution has it (D3); (iii) leave the question. Draft: (i), if M4 shows the code arrives. It keeps `/bin/sh`, types nothing, reads no startup file, and takes the code from the system and not from escape marks a profile can break. If M4 fails: (iii), and E2 is closed as not built. (ii) changes a decision of the security review and is the owner's to reopen.
- **Q3. Preparation order.** Every linked step is prepared before the first step is typed (F5). So the key scan of a host behind the VPN gets no answer (F6). Keep it, or prepare a linked step when its turn comes? Draft: keep it in this plan. A local window does the same today. It keeps "a password step or a changed line stops the chain before anything runs". A stored pin is still enforced, and with no pin ssh asks in the terminal. Record it as its own item.
- **Q4. A WSL or local chain with no ssh step still types a default-profile step into PowerShell when another step pins the chain** (`chainShell.ts:5-9`, `:20-22`). Give those chains a terminal per shell too? Draft: no. It changes chains that run today. A new item in the terminal follow-ups plan if wanted.
- **Q5. Help text.** One sentence in the Depends-on paragraph, in five languages? Draft: yes: "In a WSL window a chain with a step over SSH opens a terminal for each shell it needs."
- **Q6. nushell in CI.** Install one pinned release file with its checksum, or leave nushell to the hand check? Draft: install it. If the owner declines a new download in CI, the nushell case skips with its reason and the plan reports "not proven in CI".
- **Q7. Titles of a chain with more than one terminal.** Draft: `Creds: before <owner> (<shell>)` for each. A chain with one shell keeps `Creds: before <owner>`.

## 14. Not in this plan

- A chain in a local window, or in another computer's window.
- A WSL chain with no ssh step (Q4).
- A password step in a chain: still refused.
- An agent's start: still refuses a linked step (F8).
- Whether a VPN is truly up when its command exits with 0. The chain waits for the exit code. A person who needs more writes a step that returns when the tunnel answers.
- The result of M1, if it shows a defect in `entryShell`.

## 15. Definition of Done

- [ ] Step 0 is done. M0 to M4 are written into the E1 stories document, with the VS Code version and the distribution.
- [ ] T27 and the M6 line were watched failing with the refusal, then passing with the shells. The summary reports both messages. The same holds for MC1 to MC11, P2, P3 and, if E2 is built, S5 to S7.
- [ ] The refusal sentence is gone from `src`. A grep for "cannot type both" finds nothing.
- [ ] A chain with one shell is unchanged: the pin table of S1 and every existing chain test are green without edits.
- [ ] No approval text changed. MC11 is green.
- [ ] The scan of S2 fails on a planted second opener and names file and line.
- [ ] `npm run typecheck`, `npm run lint`, `npm run ratchet` and `npm test` are green in `src_vs_code`, at lowered priority, after a clean compile. No new `eslint-disable`.
- [ ] CI runs P2 and P3 with real dash, bash, zsh and fish, and with nushell or its recorded skip (Q6).
- [ ] H1 to H5 are done in a real WSL window for each default shell of §8, or the summary names which were not done.
- [ ] `research/module_extension.md`, `research/module_tests.md`, `CHANGELOG.md` and the five help files say what runs now.
- [ ] The boundary lines are in `todo/PLAN_typed_line_review_followups.md` and in item 4 of [PLAN_terminal_runs_followups.md](PLAN_terminal_runs_followups.md).
- [ ] The plan round of the coai gate reached `proceed` before the first test. The code round ran on the finished branch. Every finding has an accept or a reasoned reject. The summary names the verdicts and how many reviewers answered.
- [ ] `node .agents/conventions/tools/plan-lifecycle.mjs` and `pin-check.mjs` pass. The plan and its stories documents are promoted together, with deviations.
- [ ] The summary says what shipped: merged is not released. An extension release is its own tag and bumps two files.

## Changes

- 2026-12-10, the coai plan gate (codex-4, antigravity; proceed): four findings accepted and written in — a fresh run disposes every title of the owner (§7, MC8 both directions); a correct M1 is a prerequisite of E1 (§6); D3 needs its own measurement M5 and test (S6, S7); D2 terminals are not cached per shell (S6).

## Epics

### E1 — the repair: one terminal per shell

- **Goal.** In a WSL window a chain with a local step and an ssh step runs. Each step is typed into the terminal of its own shell, in order, each waiting for the one before.
- **Scope.** S1 to S4 and the hand checks H1 to H5. Files: `chainShell.ts`, new `chainTerminals.ts`, `dependencyRunHost.ts`, `terminalTitles.ts`, `dependencyRun.ts`, the tests, `ci-extension.yml`, the documents and the help.
- **Depends on.** PR #467 merged. Step 0 (M0, M1, M3). Q1, Q5, Q6, Q7 answered.
- **Done when.** T27 pins the shells and not the refusal. MC1 to MC11, P2 and P3 are green in CI. H1 to H5 are done. No approval text changed.
- **Cornerstones.** S1 (the one decision of a step's shell) and S2 (the one opener of a chain's terminals).
- **Stories document.** `todo/PLAN_wsl_mixed_chain_E1.md`, written when the epic starts.

### E2 — an ssh step in a WSL window reports its exit code

- **Goal.** After an ssh step in a WSL window the chain goes on, or asks, by the step's exit code, with no click after a success.
- **Scope.** S5 to S7. Files by the answer to Q2: `chainTerminals.ts` and `test/launchRoadScan.test.ts` (D2), or `hostShell.ts` and `pinnedTerminal.ts` (D3).
- **Depends on.** E1. Step 0 (M2, M4). Q2 answered. A security review of the new sink or the new reader.
- **Done when.** S6's test is green. A real `/bin/sh` run proves the argv and the code. A hand check in a WSL window shows a failed ssh step's output and its code. Or the owner chose (iii), and the epic is closed as not built with that reason.
- **Cornerstones.** S5 (the scan that knows the new sink before any code uses it).
- **Stories document.** `todo/PLAN_wsl_mixed_chain_E2.md`, written when the epic starts.
