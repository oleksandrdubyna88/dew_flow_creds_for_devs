# Changelog

## [0.7.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.7.1...cli-v0.7.2) (2027-01-02)


### Bug Fixes

* **cli:** creds db, script, env and vpn work with the name of an entry, not only with a token ([#614](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/614)) ([fdb37e5](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/fdb37e5308b8262bbaeade1103fd99d5327a11bc))

## [0.7.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.7.0...cli-v0.7.1) (2026-12-30)


### Bug Fixes

* a request over the limit gets a sentence, not a dropped connection ([#547](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/547)) ([dccf28c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/dccf28c94185255f1c58574821c87dcd952f6394))
* **cli:** a window that closes during a call by name ends with a sentence, not a crash ([#548](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/548)) ([1d89f71](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/1d89f71d51f3bd7713923432161437204bb13a80))

## [0.7.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.6.1...cli-v0.7.0) (2026-12-30)


### Features

* **cli:** creds --version says which build this is ([#527](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/527)) ([f477d9a](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f477d9a4ebd01759bd3b2020238929b0bd3f9e3a))
* **cli:** inside WSL, creds finds creds.exe through a pointer file the person owns (E1 of [#159](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/159), [#196](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/196)) ([#449](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/449)) ([91e5570](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/91e55703d388dcfb0ba2e8605f8d7dae238d65f0))


### Bug Fixes

* **cli:** the relay removes only a dead socket at its path, never a file ([#525](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/525)) ([547ae21](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/547ae21662ba6d41340d95338a62a2216ddb7901))
* creds writes UTF-8 to pipes and files, and the config snippets read it as UTF-8 ([#532](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/532)) ([de2e162](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/de2e162824e7e83d2baada05b56e85b54eb22085)), closes [#530](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/530)

## [0.6.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.6.0...cli-v0.6.1) (2026-12-05)


### Bug Fixes

* **cli:** the WSL relay says where the extension keeps creds.exe ([#196](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/196)) ([#428](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/428)) ([2952cd8](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/2952cd842b4bcddb0f647ddc407db90567de0b22))

## [0.6.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.5.0...cli-v0.6.0) (2026-12-03)


### Features

* **bridge:** the 72-hour slice — a working Remote Bridge (change 11.1) ([#392](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/392)) ([e684b76](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e684b76c01caa4fa4a186027eef1f00bf5fddf9f))
* **leftovers:** E2.5 — the two repository guards run in CI, the exemptions are marked, and module_tests.md gets its Test leftovers section ([#330](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/330)) ([b6cc6b3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b6cc6b359fa68b3257a91c60c1ca34e7d7b83d80))

## [0.5.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.4.4...cli-v0.5.0) (2026-11-09)


### Features

* **leftovers:** E2.3 — the C# helper as an adapted copy in all five executables; every C# test site owned, swept and audited ([#311](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/311)) ([0ae0211](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0ae0211fbe74db9c427315e509495b34f1f2e852))

## [0.4.4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.4.3...cli-v0.4.4) (2026-10-21)


### Bug Fixes

* **cli:** the relay sentence is true for every extension version ([#197](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/197)) ([#272](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/272)) ([b709426](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b709426d7290239524176fcad903e99959ed6d45))

## [0.4.3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.4.2...cli-v0.4.3) (2026-10-21)


### Bug Fixes

* **extension:** an SSH allow window never outlives what it was given for ([#197](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/197) E1) ([#262](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/262)) ([77afb10](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/77afb10f9d71eea5a0db1c5e2251d5e3af3b22c2))

## [0.4.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.4.1...cli-v0.4.2) (2026-10-12)


### Bug Fixes

* crashed windows no longer slow every refusal ([#229](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/229)) ([ccc817c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ccc817ceb306aad1cd702b172baaaab3bcf87159))

## [0.4.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.4.0...cli-v0.4.1) (2026-10-11)


### Bug Fixes

* **release:** creds and creds-mcp binaries carry their tag's version ([#223](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/223)) ([5bddf61](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/5bddf615ad5e8795f3331233f9e4afe953b9a0e0))

## [0.4.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.3.1...cli-v0.4.0) (2026-10-11)


### Features

* **mcp:** every creds process logs why it lived and why it ended (E1) ([#201](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/201)) ([9494a67](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/9494a67cad995d18c319b709f0aac960c3a2451e))


### Bug Fixes

* **mcp,cli:** the bridge and the relay stop what they started (E3) ([#214](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/214)) ([c7f55af](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/c7f55af5e229657692e678f3a6f1f0217d2d6694))

## [0.3.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.3.0...cli-v0.3.1) (2026-10-10)


### Bug Fixes

* **cli,extension:** a config key never travels on a command line ([#202](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/202)) ([9fcd211](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/9fcd21171a0cf4bd644286aeecfc12f897a47300))

## [0.3.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.2.0...cli-v0.3.0) (2026-09-24)


### Features

* the consent dialog names a Claude Code session by the title on its tab ([#136](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/136)) ([#139](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/139)) ([901e28c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/901e28c365e2a3c4132712568e25b7cacfd9003c))

## [0.2.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/cli-v0.1.6...cli-v0.2.0) (2026-09-21)


### Features

* **ci:** release-please for the four components, option A, on a button ([79dbeb4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/79dbeb4f9e84197688a3141c4346858616d5236b))
