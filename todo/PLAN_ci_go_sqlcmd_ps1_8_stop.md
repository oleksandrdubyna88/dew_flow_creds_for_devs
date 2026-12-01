# CI: the `bridged PS1 · linux` probe stops on PS1-8-flag (go-sqlcmd)

> Status: **not started, a stub, 2026-12-01.** Found while reading the CI of PR #392 and PR #400. The same two jobs fail on `main`
> (`ci · extension`, runs of 2026-11-27 and later), so this is not a fault of either PR. The jobs are not required checks.

## What fails

Jobs `bridged PS1 (what sqlcmd signs in with) · linux · ubuntu-24.04` and `· ubuntu-latest`; `· ubuntu-22.04` passes. The probe
stops with:

> STOP (PS1-8-flag-go-sqlcmd): SqlPassword did not stop the NTLM sign-in of a user written as a Windows account (parent §7, row PS1:
> go-sqlcmd stays refused until a flag is shown to stop it)

The control and the flag half both show an NTLM sign-in (`SSPI handshake failed … 0x80090308`) for user `RIGDOM\probe`, with and
without `--authentication-method=SqlPassword`. The ODBC `sqlcmd` half records a plain SQL login for the name as written, as before.

## What is not known yet

- Whether the go-sqlcmd on the newer runner images changed (the version is in the job log), or the probe's STOP is the designed
  result ("stays refused") that the job should record rather than fail on.
- Why `ubuntu-22.04` passes.

## Plan

1. Read the go-sqlcmd version on the 22.04 and the 24.04 jobs; compare.
2. Read the parent plan's §7 row PS1 (`todo/PLAN_remote_bridge_scoped.md`) and the probe script: is a STOP meant to fail the job?
3. Either the probe records the refusal and passes (the bridge keeps go-sqlcmd refused), or the flag is fixed. A test first.

## Definition of done

Both linux jobs are green on `main`, or the probe's STOP is a recorded refusal with its reason; this file moves to `research/`.
