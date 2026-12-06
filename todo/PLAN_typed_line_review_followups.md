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
