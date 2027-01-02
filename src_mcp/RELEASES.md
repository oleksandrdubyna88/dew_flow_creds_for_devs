# Changelog

## [0.18.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.17.0...mcp-v0.18.0) (2027-01-01)


### Features

* **sessions:** start.stayOpen continues a known Claude conversation and never replaces it ([#583](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/583)) ([85b00ae](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/85b00ae27fee88ee7cb9527f9a29f1a766c28186))

## [0.17.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.16.1...mcp-v0.17.0) (2026-12-31)


### Features

* creds_open_terminal opens a terminal without taking the keyboard focus (keepFocus) ([#559](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/559)) ([0ad283b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0ad283b1796997a9a42fec518c216bf95c77c087))

## [0.16.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.16.0...mcp-v0.16.1) (2026-12-30)


### Bug Fixes

* a request over the limit gets a sentence, not a dropped connection ([#547](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/547)) ([dccf28c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/dccf28c94185255f1c58574821c87dcd952f6394))

## [0.16.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.15.0...mcp-v0.16.0) (2026-12-29)


### Features

* creds_put_image stores an image on an SSH host for a tmux session ([#516](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/516)) ([e8d3893](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e8d389395f57d0dbeca4edc31db839e69ff70455)), closes [#515](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/515)

## [0.15.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.14.0...mcp-v0.15.0) (2026-12-29)


### Features

* **sessions:** start.greet gives a new Claude conversation the fixed first message Hello, so --resume finds it ([#497](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/497)) ([47fd128](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/47fd1282f52e42247b12ec3a81e1bc60a97aa1c1))

## [0.14.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.13.0...mcp-v0.14.0) (2026-12-28)


### Features

* **ssh:** a session start runs through the login shell; named sessions; creds_end_session; update a running creds-mcp ([#482](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/482)) ([4b52b2f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4b52b2ff454a4d393afa3b6efdcd8ddf3d84561b))

## [0.13.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.12.0...mcp-v0.13.0) (2026-12-12)

The `creds_open_terminal` tool takes a tmux session: give `session` (and `sessionMode`, and for a new session `start` to run Claude Code) and the terminal that opens runs ssh itself and attaches that session on the host. `creds-mcp` asks the VS Code window that started the agent first (the extension's `CREDS_WINDOW`; in WSL the Linux half forwards it as `--window`), and says so when the window it reached is too old to know `session`, instead of telling the agent that a session is open. A call without `session` is exactly what it was. This release goes with extension 1.28.0.


### Features

* **extension:** creds_open_terminal attaches a tmux session; ssh is the terminal's process; security fixes for Windows argv quoting and terminals that carried secrets ([#445](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/445)) ([79f531e](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/79f531eca95ed64af5d283bd118f1479f48ed084))

## [0.12.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.11.1...mcp-v0.12.0) (2026-12-03)


### Features

* **bridge:** the 72-hour slice — a working Remote Bridge (change 11.1) ([#392](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/392)) ([e684b76](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e684b76c01caa4fa4a186027eef1f00bf5fddf9f))

## [0.11.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.11.0...mcp-v0.11.1) (2026-11-27)


### Bug Fixes

* **extension:** the list answers name no node the agent may not view — dependsOn, folder, command references, parent (N1, N4, N5, N6) ([#401](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/401)) ([57fa628](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/57fa6288fa99ec65896c5b3c091261ea13f8c56e))

## [0.11.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.10.3...mcp-v0.11.0) (2026-11-09)


### Features

* **leftovers:** E2.3 — the C# helper as an adapted copy in all five executables; every C# test site owned, swept and audited ([#311](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/311)) ([0ae0211](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0ae0211fbe74db9c427315e509495b34f1f2e852))

## [0.10.3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.10.2...mcp-v0.10.3) (2026-10-14)


### Bug Fixes

* launch the Windows half through `setpriv --pdeathsig KILL --` (shared WindowsBridge.StartPiped) so the proxy carries PR_SET_PDEATHSIG(SIGKILL) and the kernel ends it the instant the wrapper process dies, even while stopped. Guarded forks run on one dedicated long-lived thread (pdeathsig is thread-scoped through .NET's fork — a retiring pool worker would otherwise kill the proxy mid-session); setpriv is resolved from trusted dirs and probed once for --pdeathsig support; the guard arms only when the binary resolves, preserving the exit-99 missing-binary diagnosis; CREDS_NO_PDEATH_GUARD=1 is the off switch. Covers the MCP pump and the relay's relay-pipe children. ([5530e8b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/5530e8b966586682ad004bb9ab17ddf31d1affa6))
* **mcp:** a stopped WSL interop proxy dies with its wrapper (defect D) ([5530e8b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/5530e8b966586682ad004bb9ab17ddf31d1affa6))

## [0.10.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.10.1...mcp-v0.10.2) (2026-10-12)


### Bug Fixes

* crashed windows no longer slow every refusal ([#229](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/229)) ([ccc817c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ccc817ceb306aad1cd702b172baaaab3bcf87159))

## [0.10.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.10.0...mcp-v0.10.1) (2026-10-11)


### Bug Fixes

* **release:** creds and creds-mcp binaries carry their tag's version ([#223](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/223)) ([5bddf61](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/5bddf615ad5e8795f3331233f9e4afe953b9a0e0))

## [0.10.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.9.1...mcp-v0.10.0) (2026-10-11)


### Features

* **mcp:** every creds process logs why it lived and why it ended (E1) ([#201](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/201)) ([9494a67](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/9494a67cad995d18c319b709f0aac960c3a2451e))


### Bug Fixes

* **mcp,cli:** the bridge and the relay stop what they started (E3) ([#214](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/214)) ([c7f55af](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/c7f55af5e229657692e678f3a6f1f0217d2d6694))
* **mcp:** the server ends when its client is gone (E2) ([#211](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/211)) ([93e40d0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/93e40d0c358b3349cc155b5c8c4739ef7fbdd355))

## [0.9.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.9.0...mcp-v0.9.1) (2026-10-02)


### Bug Fixes

* **extension:** a rotated password the PIN refused waits on this machine until the PIN is entered, and an agent can no longer rotate a one-use entry ([0a66aed](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0a66aedb1f4ff720e1f373a44b80f23f71d14997))
* **mcp:** creds_rotate says what stored quarantined means ([0a66aed](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0a66aedb1f4ff720e1f373a44b80f23f71d14997))

## [0.9.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.8.0...mcp-v0.9.0) (2026-09-30)


### Features

* **agent:** an agent learns what a folder holds, and creates an entry with exactly that kind's fields ([#168](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/168)) ([57a2953](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/57a295361d20bf7121b5aaf6d4772bafb23b03ca))

## [0.8.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.7.0...mcp-v0.8.0) (2026-09-24)


### Features

* the consent dialog names a Claude Code session by the title on its tab ([#136](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/136)) ([#139](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/139)) ([901e28c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/901e28c365e2a3c4132712568e25b7cacfd9003c))

## [0.7.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/mcp-v0.6.1...mcp-v0.7.0) (2026-09-21)


### Features

* **ci:** release-please for the four components, option A, on a button ([79dbeb4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/79dbeb4f9e84197688a3141c4346858616d5236b))
