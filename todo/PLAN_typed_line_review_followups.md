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
   of the profile is probed (`pwshVersion.pwshVersionOfShell`). Tests T11.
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

## Other remaining lines

- The sentence of a refused win32 word (trailing backslash after a space) is the generic "no host" sentence of `typedLine`. When
  PR #445 lands, `whyNoLine` in `sshCommand.ts` should name this case too.
- A window on another computer keeps its default profile as the reader of a typed line, and `typedLine`'s PowerShell 5.1 check
  reads it (`sshRoadFolder.test.ts` `a_typed_line_refusal_cleans_the_row...` now uses such a window).
