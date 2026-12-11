# PLAN — follow-ups of the security review of 2026-12-06 (typed lines and environments)

> Status: **follow-ups 1-5 done 2026-12-06 (red evidence below); two lines remain at the end.** The six findings of the review are fixed on `fix/typed-line-injection` (see the CHANGELOG
> entry and `research/module_extension.md`, section "Typed lines and environments"). What is left is recorded here so it
> is not lost; each line is small.

1. **DONE 2026-12-06. The approval of the other roads named the line alone.** Folder run, chain steps, the VPN launcher, the bridged
   server terminal job and the ssh trustLine now approve the line with the recorded system (`commandTrust.trustTextOf`,
   `commandTrustText`, `trustLineFor(…, terminalOs)`); an entry with no system keeps its old approval. Tests: `trustSystemRoads.test.ts`
   (T9) and one in `bridgedRun.test.ts`.
2. **DONE 2026-12-06. A `pwsh` whose version cannot be read.** `hostShell.nativeArgumentMode` is `legacy` | `current` | `unknown`; unknown
   refuses a line that depends on the mode (`unknownPowerShellSentence`) on the Run-with-Secrets and ssh roads. The version of a bare `pwsh`
   of the profile is probed (`pwshVersion.pwshVersionOfShell`). Tests T11. **Superseded 2026-12-07** (code gate item 4): every PowerShell is
   `legacy` for this question, because a profile can set `$PSNativeCommandArgumentPassing` back to `Legacy`; `pwshVersion.ts` and the unknown
   mode are removed; T19 replaces T6/T11.
3. **DONE 2026-12-06. WSL window: `/bin/sh` not probed.** A terminal that ends with a failure code soon after it opens says which
   distribution and which shell, with *Retry* (`composedStartWatch.ts`, `wslShellStart.ts`). Tests T10.
4. **DONE 2026-12-06. The reserved-name list was a deny list.** Env bindings: allow rule `envBinding.isBindableEnvName` (default `ENV_…`
   name or a secret-like ending; connection endings for the connection field only; no hook-like word or prefix). A stored binding that is
   refused is reported by name, never dropped. Scripts: identifier + enabled + read as `${NAME}` + not reserved. Tests T12.
5. **DONE 2026-12-06 (the part in the extension).** `binaryInstaller` unpacks with `archiveExtract.unpackArchive` (the system's own `tar`
   by absolute path; `chmod` is `fs.chmod`). Tests T8. `execFileSync('creds', …)` in `configSnippetBodies.ts` stays: it is text of a
   snippet the person pastes, not run by the extension.

## Red evidence (2026-12-06)

For each finding only the behaviour hunk was reverted in a throwaway worktree (the tests kept), the files were compiled and the
test files run; the failing test names are listed. The tree was restored and the same files run green afterwards.

- **F1 (`!` in a typed POSIX line), `posixWord` quotes nothing:** `T1 posix a_key_path_with_a_bang_is_one_single_quoted_word`,
  `T1 posix every_character_a_POSIX_shell_reads_is_inside_single_quotes_and_an_apostrophe_is_closed_around`,
  `T1 posix the_pin_file_is_a_word_of_the_same_rule`, `T4 posix` (jump value, forward word, destination), `C1`, `C2`, and the
  domain-login and explicit-program tests (13 failures). The pty file `sshLineInteractiveBash.test.ts` is the observation in an
  interactive bash: with the hunk reverted `T1 pty a_key_path_with_a_bang_does_not_run_anything_in_an_interactive_bash` fails
  (the marker file exists); its companion test shows the old spelling runs the payload.
- **F2 (variable names), the export check and the reserved check removed:** `T2 a name that is not an identifier is never put in
  the environment`, `T2 a variable whose name makes a process run something else is never put in the environment, however the body
  names it`, `T2 only a variable the body reads as ${NAME} is exported; ...`, `T2 the reserved list holds every payload of the
  review...`, and in envApply `a binding to a name that makes a process run something else is withheld, named, and writes nothing`.
- **F3 (Run with Secrets), `posixRead` back to the old `"$X"` spelling:** `T3 posix a_reference_inside_double_quotes_stays_inside_them`,
  `T3 posix a_reference_inside_single_quotes_is_read_too_and_an_escaped_quote_does_not_move_the_state`,
  `T3 posix the_rewritten_text_names_the_variable_in_braces_and_never_holds_the_value` (3 of 6 fail; the alone-in-a-word case is
  safe in the old spelling and stays green). The cmd and PowerShell decisions are pure functions tested in the same file.
- **F4 (hop user and jump word), `hopUserNeedsQuoting` false and posix words bare:** `a jump host whose login holds a dollar or a
  backslash is refused, and an ordinary login is not`, `T4 posix a_jump_value_with_a_dollar_...`, `T4 posix a_forward_word_...`,
  `T4 posix the_destination_is_quoted_by_the_same_rule`.
- **F5 (WSL pin), `composedShellFor` answers nothing for a WSL window:** `T5 a composed line is pinned to /bin/sh in a WSL window,
  to the native shell in a local one, and to nothing in another computer's`.
- **F6 (backslash and pwsh version), the refusal and the version check removed:** `T6 win32 a_word_with_a_space_that_ends_in_a_backslash_is_refused_...`,
  `T6 Windows PowerShell 5.1 and a pwsh older than 7.3 read a native argument the legacy way; ...`, and `C4`.
- **CWE-426, `spawnProgram` hands the name over unchanged:** `T7 on Windows a bare program is never handed over bare: its absolute path, or missing`.

### Red evidence of the follow-ups (2026-12-06)

The behaviour hunk was reverted with the tests kept (script `red2.sh`), the files compiled and run, then restored byte for byte.

- **1 (tar by name):** `T8 a fake tar in an earlier PATH folder is not run; the real archive is unpacked`, `T8 a system without tar says so and starts nothing`.
- **2 (trust text, the line alone on the roads):** `T9 the key of an approval ...`, `T9 ssh the trust line ...`, `T9 folder run the line approved under another system is new again ...`, `T9 chain a dependency step ...`, `T9 server: ...` (5 fail). The VPN launcher and arrow tests pass in this run because their hunk was not reverted in it; they were red before the change (the launcher confirmed the line alone).
- **3 (unknown pwsh taken as new):** `T11 a pwsh whose version was not read is UNKNOWN ...`, `T11 typedLine_refuses_a_double_quote_for_a_pwsh_older_than_7_3 ...`, `T3 powershell a_value_a_legacy_parse_would_split_is_refused_before_anything_starts`.
- **4 (identifier-only binding names):** `T12 a name that is not plainly a secret is refused by default ...`, `T12 a connection-string name is allowed for the connection field only`, `a stored binding whose name is not a secret's ... is withheld and named`.
- **5 (no start watch):** `T10 in a WSL window a terminal that closes at once ... Retry runs the caller again`, `T10 no Retry button ... nothing is said for another terminal ...`.

## Independent re-check of 2026-12-06 (done on this branch unless noted)

- **H1 done** (`controlCharacters.ts`; pty tests in bash -i and dash -i). **H3, M7 done** (`posixRefScan.scanPosixRefs`; counted in a real bash). **H4 done** (`shimValueRefusal`). **H5 done** (`shellProgram` in the masked run).
  **M6 done** (`chainShell.ts`). **M8 done** (`exposeEnv`). **M9 done** (reserved list, allow rule, `envCollectionSweep`). **M10 done** (background version, scripts and the bridge covered). **L11 done** (`trustMarker`). **L12 done** for `where`, `taskkill`, `icacls`, `isAbsoluteWindows`, `pathOf`.
- **H2 is covered by PR #445** (it refuses `"` in every win32 ssh word: `hasCommandLineQuote`, `whyNoLine`); not duplicated here. Follow-up note for #445: add a test that measures `ssh.exe -G` (through WSL interop) with a key path holding `"`, to show `proxycommand` can no longer be injected.
- **Recorded, not fixed:** (a) a script variable's VALUE is read unquoted by bash when the body writes `$NAME` bare (the body's own text; the approval shows it); (b) `helpLookup.ts` runs the probe of a documentation lookup through `shell: true` on Windows (cmd.exe by `ComSpec`, the extension host's own folder, no vault data in it: its probe words pass `isProbeSafe`); (c) the sentence of a refused control-character word is the generic "no host" sentence of `typedLine` (`whyNoLine` in PR #445 should name it).
- **Migration cost** (no old fingerprint is migrated; an approval whose text changed is asked once more, and nothing is lost but that one question): a command line with a recorded system (*Runs on* set) — `commandTrustText` adds `--- creds: runs on: <system>` (a line with no system keeps its old approval); the folder run, a chain step, the VPN launcher, the agent's terminal job and an SSH-linked entry — they now approve the line with that system too (`trustTextOf`, `trustLineFor`), so those with a system are asked again; a script with a language other than none or `other`, or with a variable that reaches the environment — `scriptTrustText` appends `--- creds: language: …; variables read from the environment: …`; and a line or body that itself contains `--- creds`. The CHANGELOG says the same.

### Red evidence of the re-check (script `red3.sh`, hunk reverted, tests kept)

- **H1:** `T13 a word with a control character gives no line ...`, `T13 an agent that creates an ssh entry with a control character ...`, `T13 pty bash ...`, `T13 pty dash ...` (the pty companion shows Ctrl-U erasing the stub and the payload running in both shells).
- **H3:** `T14 posix a_reference_where_no_read_is_safe_is_refused ...`. **M7:** `T14 posix the_scan_keeps_its_place_across_comments_here_documents ...` (comment, heredoc and `$( )` handling off).
- **H4:** `H4 a secret holding cmd syntax is refused ...`, `H4 PATHEXT order decides ...`. **H5:** `T15 a shell named without a folder is started by its absolute path ...`.
- **M6:** `M6 in_a_wsl_window_the_chain_of_ssh_steps_opens_its_terminal_with_the_linux_shell`, `M6 the shell of a chain ...`. **M8:** `M8 exposeEnv writes a name ...`. **M9:** `M9 the one list answers ...`, `M9 the sweep drops ...`.
- **L11:** `L11 a line that reads like the facts of another line does not key the same`. **L12:** `T15 a Windows path is absolute only with a drive or a share`, `T15 the System32 tools of an argv are absolute`.

## Other remaining lines

- The sentence of a refused win32 word (trailing backslash after a space) is the generic "no host" sentence of `typedLine`. When
  PR #445 lands, `whyNoLine` in `sshCommand.ts` should name this case too.
- A window on another computer keeps its default profile as the reader of a typed line, and `typedLine`'s PowerShell 5.1 check
  reads it (`sshRoadFolder.test.ts` `a_typed_line_refusal_cleans_the_row...` now uses such a window).

## Code gate of 2026-12-07 (five findings, all verified by reading, done on this branch)

1. **tar and pwsh through the one launcher** (019c017d): `unpackArchive` uses `runBounded` (timeout, tree kill via `childKill`); the pwsh probe is removed by item 4. Tests T16.
2. **chmod failure surfaced** (019c017d): `makeExecutable` throws "could not make <file> executable (<reason>); the install did not finish". Test T17.
3. **BLOCKING, cmd.exe on the bridged laptop road** (082834a7): `commandReaderRefusal` is the one check of both reference-resolving roads, asked before `resolvedRefs` and before any spawn. Sweep: references are resolved in exactly two places, `runCommands.resolvedRefs` and `bridgedRun.resolvedRefs` (both call `resolveSecretRefs`); the agent's `creds_run` for a script and the remote (`runSecretsOverSsh`) roads read a POSIX shell by construction (`posixReferenceRefusal`). Test T18.
4. **pwsh Legacy mode** (082834a7): chosen, "every PowerShell is legacy", because forcing the mode would have to be done in every terminal a typed line reaches and a profile or a later line can undo it; the cost is that a secret with a `"` is refused for PowerShell 7.3+ too, with a sentence that says what to change. Tests T19, T11, T3.
5. **Refused stored bindings kept on save** (3fb98b09): see the CHANGELOG. Tests T20.

Also found: `npm run lint` (a CI gate) failed on 34 functions added by earlier commits of this branch; first fixed with explicit disables (772bb047), then, on the coordinator's request, by extracting named functions so the branch adds no `eslint-disable`. Earlier batches ran the test suite but not lint.

### Red evidence of the code gate (script `red4.sh`, hunk reverted, tests kept)

- **1+2:** `T17 a chmod that fails is reported ...` fails with the swallowing version; with the old `execFile` tar, `T16 a tar that does not finish ...` never returns (a fifo as the archive blocked past a 120 s outer timeout; the bounded version stops at 400 ms).
- **3:** `T18 S4-9c: a line the laptop would run in cmd.exe is refused before any reference is read ...`.
- **4:** `T19 every PowerShell reads a native argument as the legacy one ...`, `T11 typedLine_refuses_a_double_quote_for_every_PowerShell ...`, `T3 powershell a_value_a_legacy_parse_would_split ...`.
- **5:** `T20 an old entry with refused stored bindings ...`, `T20 a refused name typed NOW ...`.

## After the PR was opened (2026-12-07)

- Merged origin/main (extension 1.27.0 released): one conflict, in the CHANGELOG, where main moved the old Unreleased entries under 1.27.0 and this branch's block had landed in that released section. Both kept; this branch's block now stands under a new Unreleased.
- No new `eslint-disable`: 34 functions split (complexity 4 limit); the POSIX scan moved to `posixRefScan.ts`; `programLookup` takes `exists` and `env` as optional parameters resolved in helpers. Behaviour is pinned by the same tests (the quoting and pty tests unchanged).
- The two `sshUseActions` tests about the agent socket now remove `SSH_AUTH_SOCK` from the process environment themselves (and put it back); the suite passes with the variable set and unset.

## The eight CodeRabbit threads on #467 (2026-12-10)

Each was read against the code, found real, written as a red test first, then fixed on the one road in. Sweep method: grep of every caller of the changed function, plus the road-scan tests (`shellQuotingRoadScan`, `launchRoadScan`, the prompt ledger), which stayed green.

| thread | file | fix | red test |
|---|---|---|---|
| 1 `AnWgU` | `chainShell.ts` | a WSL chain with an ssh step and any other step is refused (one terminal cannot be both `/bin/sh` and the step's own shell); the only caller of `chainShellOf` is `dependencyRunHost` | T27 in `sshRoadChain.test.ts` |
| 2 `AnWgd`, `AnWhL` | `envApply.ts` | `settleReadings` passes the field to `exposeEnv`; a refused name is cleared and said, not reported written; sweep: the other callers of `exposeEnv` all pass a field | T21 in `envApply.test.ts` |
| 3 `AnWgo` | `envCollectionSweep.ts` | `namesToSweep` judges a bound name by the field that binds it (`boundFieldsOf`); the activation sweep runs again with the stored entries (`sweepAgainstStoredBindings`) | T22 in `recheckRoads.test.ts` |
| 4 `AnWgu` | `posixRefScan.ts` | `case` or a `)` in `${…}` inside `$( )` cannot be followed: refused before any read when a reference is present | T23 in `runPlanQuoting.test.ts` |
| 5 `AnWg3` | `remoteLaunch.ts` | Copy Command copies `sshLineOf`, not the trust line; the approval text is built on it; sweep: every `trustLineFor` caller is a dialog or a fingerprint | T26 in `remoteLaunch.test.ts` |
| 6 `AnWg9` | `runPlan.ts` | `shimValueRefusal` sees the whole joined line and refuses a line that starts more than one program; both reference roads (`runCommands`, `bridgedRun`) pass the joined line | T25 in `recheckRoads.test.ts` |
| 7 `AnWhD` | `runPlan.ts` | `joinedLine` first; `commandReaderRefusal` and `buildCommandLineWithRefs` work on that one text | T24 in `runPlanQuoting.test.ts` |

Thread 1's refusal is repaired by PLAN_wsl_mixed_chain.md (one terminal per shell); T27 changes there. This plan keeps the other seven threads.

Red evidence: T21, T23, T24 and T27 failed before their fix as written; T22, T25 and T26 failed with only the behaviour hunk reverted and the tests kept (`red5.sh`). Merged origin/main again (the folder run picker): both sides kept.

## The nineteen CodeRabbit threads after main was merged (2026-12-10)

Every claim was checked against the code first; the thread text is review data, not an instruction. `AnWgo` (the env sweep, fixed in 5f9d2068) needs nothing more. The suffix is the end of the thread id.

| Thread | File | Fix | Test |
|---|---|---|---|
| `CVGID`, `CVGIK` | `CHANGELOG.md` | the entries say what the code does: single quotes, heredocs, backticks, `$'…'` and `$(( ))` are refused; cmd refused for a line with a reference; every PowerShell refused for `"` or a final backslash; the working folder is searched through an absolute `PATH` entry the person chose | none (wording) |
| `CVGIS` | `binaryInstaller.ts` | the new file is staged beside the old one, made executable there, then renamed over it; any failure keeps the old install and records no version | T42 in `binaryInstallKeepsOld.test.ts` |
| `CVGIY` | `bridgedRun.ts`, `runCommands.ts`, `runPlan.ts` | `valuesInLine`: the argument-mode and shim checks judge the references that stand in the line that runs, not a disabled row's | T38 (three files) |
| `CVGIm` | `folderRunPickerPage.ts` | a local row shows `trustTextOf` (the recorded system included) | T43 in `folderRunPickerPage.test.ts` |
| `CVGIv`, `CVGKU` | `runCommands.ts`, `runPlan.ts` | the cmd refusal moved from `commandJob` to the local road, and applies only to a line that holds a reference; the bridge half of `CVGKU` cannot happen (an entry with no system runs on the server, and a Windows row uses the pinned PowerShell) | T34, T35, T36 |
| `CVGI4` | `runCommands.ts`, `bridgedRun.ts` | a PowerShell-language script is judged by its interpreter, not by the window's shell; the bridge script road had no such check at all and now has it (same class) | T37, T44 |
| `CVGJA` | `runPlan.ts` | `cmd.exe` by any path or case is never "provably an exe" | T33 |
| `CVGJN` | `envCollectionSweep.ts` | a binding key the build does not know is skipped | T40 |
| `CVGJU` | `extension.ts` | the sweep runs after `await storage.init()` | T41 in `sweepAfterInit.test.ts` |
| `CVGJd` | five `help*.ts`, `README.md`, `module_extension.md` | `${NAME}` anywhere in the body counts, a comment or a string included | none (wording) |
| `CVGJl` | `posixRefScan.ts` | the search for `}` runs once per opening (remembered) | T28 |
| `CVGJu` | `posixRefScan.ts` | a blank a backslash escaped is not a word start | T29 |
| `CVGJ3` | `posixRefScan.ts` | `<<<` is one operator | T30 |
| `CVGKE` | `posixRefScan.ts` | `$(( ))` refuses only a reference inside it | T31 |
| `CVGKL` | `posixRefScan.ts` | the here-document delimiter is unquoted over the whole word | T32 |
| `CVGKc` | `runPlan.ts` | a call operator before one static path names that program | T39 |
| `CVGKj` | `shellQuotingRoadScan.test.ts` | `posixRead` is in the quoter pattern and its four sites are in the table | the `calls` scan itself |

Sweep method for the security threads: a grep of every caller of `cmdReaderRefusal`, `commandReaderRefusal`, `legacyNativeValueRefusal`, `shimValueRefusal`, `startsComment`, `readDelimiter` and `makeExecutable`, plus the road-scan tests above. Found and fixed in the same pass: the bridge script road had no argument-mode check.

## The thirteen CodeRabbit threads of the fourth look (2026-12-11)

Each claim was read against the code and, where real, written as a red test first. The security thread came first: the whole surface that reads a program name or a quoted word for a decision was listed, and the shape was swept mechanically (see below). The suffix is the end of the thread id.

| Thread | File | Real? | Fix | Test |
|---|---|---|---|---|
| `Czb9c` (MAJOR, security) | `runPlan.ts` | yes: `& 'C:\Tools\good.exe''.cmd' …` passed as an `.exe` | `powerShellProgram.programTokenOf` reads the word by PowerShell's quoting rules (doubled quotes, curly quotes) and refuses a name it cannot read exactly | T45, T47 |
| `Czb9j` | `runPlan.ts` | yes: a `;` in `'a;b'` refused the run | `startsAnotherProgram` skips quoted spans; `"$( )"`, here-strings and an unterminated quote are still a second program | T46 |
| `PRRT_…4km-`, `PRRT_…4knL` (MAJOR, security; round 5) | `powerShellProgram.ts` | yes (PowerShell 7.7.0 parse): an apostrophe in a `#` comment, or in the rest of a `--%` line, opened a quote that swallowed a line break and the second command | any line break anywhere is another program; `--%` and `<#` outside quotes are refused; a `#` comment outside quotes ends the scan | T59 |
| `Czb8r` | `binaryInstaller.ts` | yes (documented behaviour of the editor's overwriting rename) | `fs.promises.rename` of the staged file | T52 |
| `Czb8w` | `bridgedRun.ts`, `runCommands.ts` | yes: all values of the plan were judged | `valuesInTexts` over the body and the exported variables | T55, T57, T58 |
| `Czb8y` | `posixRefScan.ts` | yes (bash 5.3.9: `(:)# it's` is a comment) | `)`, `<`, `>` end a word; the `)` of `$( )`, `a=( )` and `<( )` do not | T48 |
| `Czb83` | `posixRefScan.ts` | yes: every position tried every reference | `refAt` asks only where the common prefix starts | T51 |
| `Czb9A` | `posixRefScan.ts` | yes (real bash) | pending here-documents belong to a level | T49 |
| `Czb9I` | `posixRefScan.ts` | yes (real bash) | backslash-newline dropped in a delimiter | T50 |
| `Czb9L` | `runPlan.ts` | yes: empty shell read as PowerShell, started by cmd.exe | `shellReaderRefusal`: refuse a line with a reference when the Windows shell is unknown | T56 |
| `Czb9R` | `runPlan.ts` | yes (and the rewrite had the same prefix bug) | `refsStandingIn`: leftmost longest match for the judgement and every rewrite | T54 |
| `Czb9s` | `binaryInstallKeepsOld.test.ts` | yes | execute bits asserted off Windows only | the test itself |
| `Czb9y` | `runPlanQuoting.test.ts` | yes | the reading prints one `<…>` per argument it gets | T53 |
| `Czb91` | this plan, line 69 | yes | the migration cost lists the changed approval texts | none (wording) |

Sweep for the security thread (method: a mechanical grep over `src` for every reader of a program word or a quoted word, then a read of each hit): `WORD_READERS` in `powerShellProgram.test.ts` (T47) fails naming file and line on `quotedWord`, `.indexOf(x[0], 1)` and `.split(/\s/)[0]`, with a companion that proves it still finds each; the surface it covers is `runPlan` only. The others read a quote for another purpose: `posixRefScan` (POSIX quoting, follows the shell's own states), `hostShell.quoteFor` and `hasPowerShellSingleQuote` (writers, they double every curly quote), `commandParse.splitTokens` (a paste splitter that keeps the raw text), `programLookup`/`runPlan.unquotedFolder` (PATH entries). The same class found in the same pass: a bare first word with a quote or an expansion in it, a here-string, and a quote of the curly kind were read as plain text by the same function and are now refused with it.
