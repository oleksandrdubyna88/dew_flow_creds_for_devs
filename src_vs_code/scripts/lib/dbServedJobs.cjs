'use strict';
// The CI lock of the E1.7 spec (§S7.7 "The lock in CI", DP21): what each CI job must find, written down. A served row of the production table (`src/bridgedDbProfile.ts`) stands here, in the list of
// at least one job, with the legs that job must run on that build; a job FAILS when an expected client is not on its image, when its real version line (read through the real client check against the
// production table) names another build, or when one of the build's legs did not run, was skipped or printed `UNMEASURED` (`dbAssert.cjs`, `lockCheck`).
//
// A job names itself with `BRIDGED_DB_JOB` in the step that runs `bridged-sqlcmd-itest.cjs` (a Linux image); `bridged-db-road-itest.cjs` (the container) reads the list of `bridged-db-container`.

/**
 * Per job (the value of `BRIDGED_DB_JOB`): the served builds it must find. An entry is `{ client, platform, vendor, version, tag, driver?, legs }`: the row's client and platform, the build exactly as the
 * row records it, and the ids of its legs (`legsOf` in `dbAssertRules.cjs` for a system's client, `bridged-db-road-itest.cjs` for the container's). The ODBC `sqlcmd` on Linux, turned on the record of run 45390171118 (ubuntu-22.04: moved to 17.12.0001.1 on the record of run 47119036568, the owner, 2026-12-03): each image's job must find its build.
 */
/** The legs of the road, which every client of the image needs, and those of one type of database. */
const ROAD_LEGS = ['no-way', 'secrets', 'isolation', 'leftovers-cancel', 'leftovers-window-closed', 'leftovers-timeout', 'leftovers-killed'];
const roadLegs = (type, ...own) => [...['answers', 'wrong-word', 'checkbox-off', 'changed', 'swapped', 'plain', 'broken', 'once', 'sent-alone', ...own].map((leg) => `${type}-${leg}`), ...ROAD_LEGS];
const inImage = (client, vendor, version, tag, legs, driver) => ({ client, platform: 'container', vendor, version, tag, driver, legs });
const ODBC_LEGS = ['PS1-0', 'PS1-1', 'PE1-7', 'PS1-9-control', 'PS1-9', 'PS1-4-control', 'PS1-4'];
const odbcLinux = (version, driver) => ({ client: 'sqlcmd', platform: 'linux', vendor: 'odbc-sqlcmd', version, tag: 'Linux', driver, legs: ODBC_LEGS });
const SERVED_JOBS = {
  'bridged-ps1-linux-ubuntu-22.04': [odbcLinux('17.12.0001.1', '17.12.1.1')],
  'bridged-ps1-linux-ubuntu-24.04': [odbcLinux('18.7.0001.1', '18.7.1.1')],
  // The driver 18.7.2.1, served on run 46769962967 (the owner, 2026-12-02): ubuntu-latest takes the repository's driver; 24.04 installs 18.7.1.1 by its package version (the workflow's `ODBC_DRIVER_PIN`).
  'bridged-ps1-linux-ubuntu-latest': [odbcLinux('18.7.0001.1', '18.7.2.1')],
  // The three clients of the image (`containers/db-clients.Containerfile`), each through the road from the bridge's server (issue #519).
  'bridged-db-container': [
    inImage('psql', 'postgresql', '16.16', '(Ubuntu 16.16-0ubuntu0.24.04.1)', roadLegs('postgres', 'renewed')),
    inImage('mysql', 'oracle', '8.0.46', '-0ubuntu0.24.04.6 for Linux on x86_64 ((Ubuntu))', roadLegs('mysql', 'plain-cold')),
    inImage('sqlcmd', 'odbc-sqlcmd', '18.7.0001.1', 'Linux', roadLegs('mssql', 'scripting', 'renewed'), '18.7.1.1'),
  ],
};

/** The builds a table serves, one entry each: client, platform, vendor, version, tag and (the ODBC client) driver. */
function servedBuilds(rows) {
  return rows.filter((row) => row.served === true).flatMap((row) =>
    (row.clients ?? []).flatMap((served) => served.builds.map((build) => ({ client: row.client, platform: row.platform, vendor: served.vendor, version: build.version, tag: build.tag, driver: build.driver }))));
}

/** One build as a key, and as words. */
const keyOf = (build) => [build.client, build.platform, build.vendor, build.version, build.tag, build.driver ?? ''].join('|');
const wordsOf = (build) => `${build.client} ${build.vendor} ${build.version} ${JSON.stringify(build.tag)} on ${build.platform}${build.driver === undefined ? '' : ` with the driver ${build.driver}`}`;

module.exports = { SERVED_JOBS, servedBuilds, keyOf, wordsOf };
