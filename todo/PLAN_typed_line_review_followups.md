# PLAN — follow-ups of the security review of 2026-12-06 (typed lines and environments)

> Status: **open, 2026-12-06.** The six findings of the review are fixed on `fix/typed-line-injection` (see the CHANGELOG
> entry and `research/module_extension.md`, section "Typed lines and environments"). What is left is recorded here so it
> is not lost; each line is small.

1. **The approval of the other roads still names the line alone.** `scriptTrustText` / `commandTrustText` (body, language, the
   exported variable names, the recorded system) are used by *Run Script*, *Run with Secrets*, the agent's `creds_run` and the
   laptop road of the bridge. These roads still approve `line` only: `dependencyRunHost.ts` (chain steps), `commands/folderRunCommand.ts`
   (*Run All in Folder*), `vpnLauncherRun.ts`, `bridgedRun.ts` server terminal job, and the `trustLineFor` of the ssh road. A synced
   change of *Runs on* alone does not ask again there. Decide per road whether the recorded system changes what the line does
   (it picks the pinned shell), then pass the same text.
2. **A `pwsh` whose version cannot be read is taken as 7.3 or newer** (`hostShell.isLegacyPowerShell`). The probe runs once for the
   pinned shell only; a line typed into a `pwsh` the person chose in their own profile is not covered. Document in the help, or
   probe the profile's shell.
3. **WSL window: `/bin/sh` is pinned but not probed.** The extension host runs on the Windows side, so it cannot ask whether
   `/bin/sh` exists in the distribution; every distribution ships it.
4. **The reserved-name list is a deny list.** A new interpreter hook variable needs a row in `reservedEnvNames.ts`; the list is
   tested against the review's payloads only. An allow list (names the person typed in the form) would need a migration of
   stored scripts and bindings.
5. **CWE-426 beyond `runBounded`:** `execFile('tar'|'chmod')` in `binaryInstaller.ts` and `execFileSync('creds', …)` in
   `configSnippetBodies.ts` (inside generated snippet text, not run by the extension) are not behind `spawnProgram`.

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

## Other remaining lines

- The sentence of a refused win32 word (trailing backslash after a space) is the generic "no host" sentence of `typedLine`. When
  PR #445 lands, `whyNoLine` in `sshCommand.ts` should name this case too.
- A window on another computer keeps its default profile as the reader of a typed line, and `typedLine`'s PowerShell 5.1 check
  reads it (`sshRoadFolder.test.ts` `a_typed_line_refusal_cleans_the_row...` now uses such a window).
