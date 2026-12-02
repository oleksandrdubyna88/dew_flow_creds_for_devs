# CI: the `bridged PS1 · linux` probe stops on PS1-8-flag (go-sqlcmd)

> Status: **IMPLEMENTED 2026-12-02 on #392 (d7110e32): the three linux PS1 jobs and the lock are green (run 46845549585).** Stub of 2026-12-01. Found while reading the CI of PR #392 and PR #400. The same two jobs fail on `main`
> (`ci · extension`, runs of 2026-11-27 and later), so this is not a fault of either PR. The jobs are not required checks.

## What fails

Jobs `bridged PS1 (what sqlcmd signs in with) · linux · ubuntu-24.04` and `· ubuntu-latest`; `· ubuntu-22.04` passes. The probe
stops with:

> STOP (PS1-8-flag-go-sqlcmd): SqlPassword did not stop the NTLM sign-in of a user written as a Windows account (parent §7, row PS1:
> go-sqlcmd stays refused until a flag is shown to stop it)

The control and the flag half both show an NTLM sign-in (`SSPI handshake failed … 0x80090308`) for user `RIGDOM\probe`, with and
without `--authentication-method=SqlPassword`. The ODBC `sqlcmd` half records a plain SQL login for the name as written, as before.

## The real cause (read 2026-12-02, run 46769962967 at 6fec3c19)

The go-sqlcmd STOP above is **not** what fails the job. Every linux job prints it, 22.04 too, as a RECORD ONLY line ("the pair is
refused"), and 22.04 passes. The failing jobs end with:

> MISSING sqlcmd odbc-sqlcmd 18.7.0001.1 "Linux" on linux with the driver 18.7.1.1: no client on this image was read by the real
> check as this build under the production table

- go-sqlcmd is the same on every job: v1.10.0, the same SHA-256 (the workflow pins it).
- 22.04 runs the image's own ODBC `sqlcmd` 17.11 (driver 17.11.1.1), which the lock expects: it passes.
- 24.04 and `ubuntu-latest` (now Ubuntu 26.04) install `mssql-tools18` from Microsoft's apt repository with no version pin. The
  repository moved the driver: the jobs recorded `msodbcsql18 18.7.2.1-1` (library `libmsodbcsql-18.7.so.2.1`), and every ODBC leg
  of the job passed on it. The lock (`src_vs_code/scripts/lib/dbServedJobs.cjs:28-29`) expects the served build with the driver
  18.7.1.1 (`src_vs_code/src/bridgedDbProfile.ts:62`), so it reports it MISSING.
- The workflow says this is by design (`.github/workflows/ci-extension.yml`, the comment of `bridged-ps1-linux`): a build that the
  repository moves is recorded, not pinned, and a row is judged per recorded build.
- The container row is not touched: its image pins the driver by package revision.

Effect on people: a laptop whose ODBC driver is 18.7.2.1 has a build that the production table does not serve, so a bridged `sqlcmd`
query there is refused (the DR8 sentence). The table moves only on a record.

## Options (a decision for the owner: it changes what the gate serves)

1. **Serve the new build** (the plan's own road, `PLAN_remote_bridge_scoped.md` §4.11: a row turns in the commit that records its
   run). Add `{ version: '18.7.0001.1', tag: 'Linux', driver: '18.7.2.1', record: 'run 46769962967 at 6fec3c19' }` beside the
   18.7.1.1 build, and the 24.04 and `ubuntu-latest` jobs of the lock expect 18.7.2.1. People on either driver are served. Tests
   first (`bridgedDbProfile.test.ts`, `bridgedDbLock.test.ts`).
2. **Pin the CI driver** to `msodbcsql18=18.7.1.1-1` in the two jobs. The jobs go green, but CI then no longer sees the build that
   people get from the repository, against the design above, and a laptop with 18.7.2.1 stays refused.

Recommended: 1.

**The owner chose 1 (2026-12-02).** Done on #392: the build `18.7.0001.1` with the driver 18.7.2.1 is served on the record of run
46769962967 at 6fec3c19 (`bridgedDbProfile.ts`); the lock lists it for `ubuntu-latest`, and the 24.04 job installs 18.7.1.1 by its
package version (`ODBC_DRIVER_PIN` in `ci-extension.yml`), so each served build keeps a job. Tests DP1, DP20, DP21, T86 and the new
DP22 were red first. Green: run 46845549585 at d7110e32, the ubuntu-22.04, ubuntu-24.04 and ubuntu-latest jobs pass. *Deviation:* the 24.04 job now pins its
driver (option 2's pin, kept for one image only), so that the served 18.7.1.1 keeps a job in the lock.

## Definition of done

Both linux jobs are green on `main`, or the probe's STOP is a recorded refusal with its reason; this file moves to `research/`.
