# Changelog

## [1.38.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.38.0...extension-v1.38.1) (2027-01-02)


### Bug Fixes

* **extension:** a query that cannot be read as it is, is refused before the question ([#519](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/519)) ([#633](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/633)) ([ad6c449](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ad6c449976c9a4f4d2b9db38ac9aa9b6695a432e))
* **extension:** a vault comes back from a file, shown in a second, empty VS Code before every release ([#632](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/632)) ([#634](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/634)) ([b92c316](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b92c316407c3239283a13fb163dfd62644cb57dd))

## [1.38.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.37.0...extension-v1.38.0) (2027-01-02)


### Features

* **extension:** a Terminal entry can keep Claude Code in tmux on a server ([#605](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/605)) ([cf2d148](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/cf2d1484ef6f8c00f736120c9dd4197650f5c4d7))
* **extension:** a tree section shows the SSH agents of every VS Code window ([#468](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/468)) ([#596](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/596)) ([aeeea74](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/aeeea74d601f173646c733f9e7c17bc2b1a639a1))
* **extension:** query a Cassandra through a Remote Bridge ([#607](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/607)) ([65538ae](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/65538aeacac989c1196848f5a3a3a61d86e6b60e))
* **extension:** query a ClickHouse through a Remote Bridge ([#603](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/603)) ([b97af37](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b97af37d8bd7edfb500b4e9be8680a849397eff5))
* **extension:** query an Elasticsearch through a Remote Bridge ([#606](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/606)) ([42ddfda](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/42ddfda22e67557dd1feaff01711856f4d2dad25))
* **extension:** the help covers every feature, with pictures, messages and an answer for an AI ([#612](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/612)) ([2cf949f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/2cf949f183cb0ed345a6f060d5b0920d640c1440))


### Bug Fixes

* **cli:** creds db, script, env and vpn work with the name of an entry, not only with a token ([#614](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/614)) ([fdb37e5](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/fdb37e5308b8262bbaeade1103fd99d5327a11bc))
* **extension:** a company account has its menu, a finished run keeps its output, the welcome text shows ([#619](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/619)) ([79d1a68](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/79d1a689a2c2d61a270253136789785b410d8ad5))
* **extension:** a password rotation changes nothing else in a connection string ([#623](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/623)) ([8bc98f5](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/8bc98f542b5d940c06024427f9198083444fc57c))
* **extension:** a port forward that cannot be read and a snapshot that was not taken are both said ([#617](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/617)) ([a70c083](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/a70c08302ab8676eee4d38d58e678c117efc0158))
* **extension:** a save in one window is never undone by another window ([#582](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/582)) ([#597](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/597)) ([050aa44](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/050aa44abccd20c114e2d46384f2b5f8beed1db5))
* **extension:** a secret another window has just changed is never read as the old one ([#582](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/582)) ([#599](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/599)) ([05bb00b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/05bb00bc70c0fe67e7b836fedd04e98151665813))
* **extension:** an edit of a field keeps the options of a connection string ([#627](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/627)) ([58e7a57](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/58e7a574ee15e9177871a177811dba311c3512cf))
* **extension:** callers of one SSH entry do not end each other's connection ([#241](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/241)) ([#604](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/604)) ([0fd2d24](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0fd2d2413b85f6b788652ac2f08d0a1660d7294b))
* **extension:** correct the texts that said what is not so ([#618](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/618)) ([566e27a](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/566e27a26367c2c63d6cb153fdfa5eedb340ee9f))
* **extension:** install only a download whose checksum was read, and notice a printed secret on every line ([#615](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/615)) ([77c63e3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/77c63e367bc6827bdda28948ff0ef6a1c40d23b9))
* **extension:** Read this from code says when the config is not JSON ([#628](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/628)) ([80c9899](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/80c9899e77f3ccd43cbcb6c5fdfe32da93a5b47d))
* **extension:** security keys work on a vault sealed to an organisation server ([#616](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/616)) ([27ea39a](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/27ea39aa5e9cb68750e409d42ced1e398710fa0f))
* **extension:** the extension's own terminal variables are not reported as old bindings ([#629](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/629)) ([#630](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/630)) ([e09b189](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e09b1899511eb1711d8897340ec7cb35f37e7dad))
* **server:** a .cvbk backup can be restored, and a restore never moves data under a running server ([#613](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/613)) ([c2bd11c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/c2bd11c2309d6a7e4aa7cc11e9795f6ea89d2d9d))

## [1.37.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.36.0...extension-v1.37.0) (2027-01-01)


### Features

* **extension:** Always Run These lets an entry's own command start by itself after a restart ([#470](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/470)) ([#594](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/594)) ([a2fb472](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/a2fb4728d7f33579b867727b4d27296e47048ab8))
* **extension:** tmux terminals come back after a restart of VS Code ([#575](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/575)) ([769bb3c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/769bb3cfd6441d957f93778aeecfcbaf4c707ce7))
* **sessions:** start.stayOpen continues a known Claude conversation and never replaces it ([#583](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/583)) ([85b00ae](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/85b00ae27fee88ee7cb9527f9a29f1a766c28186))


### Bug Fixes

* **extension:** a change saved while a sync is running is no longer undone by it ([#581](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/581)) ([873f2e5](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/873f2e5397736fe1d89aef3e3ce5c2332bdc00c3))
* **extension:** Google sign-in goes on after an unexpected request, and Cancel always ends it ([#589](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/589)) ([8a6dd4d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/8a6dd4d2405c2935998154bf1ce9e32fadabcd71))
* **extension:** one damaged value no longer stops the sync of the whole account ([#580](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/580)) ([3e0c37b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/3e0c37b534d48ae9dfa5ec0b7eb9acf174507b34))
* **extension:** the browser page for a security key refuses unexpected requests, and Cancel always ends it ([#585](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/585)) ([440b396](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/440b39606a9414694a0c6f24698aa4264152d686))

## [1.36.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.35.2...extension-v1.36.0) (2026-12-31)


### Features

* **extension:** a Redis entry, and its query through a Remote Bridge ([#519](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/519)) ([#569](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/569)) ([6ff94a1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/6ff94a171bad763cf4ff3590cb768a79551a635e))
* **extension:** an agent on a server can query a MongoDB through a Remote Bridge ([#567](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/567)) ([a62f1c0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/a62f1c07b4b033474874cc16a743ec59e2df4719))
* **extension:** the new Remote Bridge flow is on for everybody ([#573](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/573)) ([fdb6760](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/fdb676079e60380a58a2baf0da594f1304856e60)), closes [#519](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/519)


### Bug Fixes

* **extension:** a sync keeps previous versions, and the edit that loses to a PIN decision ([#574](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/574)) ([#576](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/576)) ([ec42691](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ec42691485b112a4dfd083505c0a8101b2f97bf8))

## [1.35.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.35.1...extension-v1.35.2) (2026-12-31)


### Bug Fixes

* **extension:** Set Up in WSL accepts the creds.exe on PATH when it is the pointer's own file ([#570](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/570)) ([#571](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/571)) ([203a199](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/203a199175cc6e977e043fc2f96cdfcf5487ffa1))

## [1.35.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.35.0...extension-v1.35.1) (2026-12-31)


### Bug Fixes

* **extension:** the status bar and the account icons show the lock state of this moment ([#565](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/565)) ([0243361](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0243361157ae338e933a5a3a90b854a31bf596ff))

## [1.35.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.34.0...extension-v1.35.0) (2026-12-31)


### Features

* creds_open_terminal opens a terminal without taking the keyboard focus (keepFocus) ([#559](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/559)) ([0ad283b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0ad283b1796997a9a42fec518c216bf95c77c087))


### Bug Fixes

* an officer keeps the recovery share of the published key when a later set-up is accepted ([#561](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/561)) ([314246b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/314246b5afd2e46fad999ab0474cf83d3fd9df09))

## [1.34.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.33.0...extension-v1.34.0) (2026-12-31)


### Features

* **extension:** one lock and one unlock for every VS Code window ([#464](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/464)) ([#541](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/541)) ([14406f2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/14406f2205dfcc6cf39785b52f3250e71c6ad49b))


### Bug Fixes

* **extension:** creds ls leaves out a name whose entry was deleted ([#553](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/553)) ([e9a43bf](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e9a43bff21dd1c47838eeed6cec83b9ce5fe427e))
* **server:** a recovery key cannot be published while an officer's share is not stored; the PIN chooses the invite ([#555](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/555)) ([e273f83](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e273f83dabd87836bdbc122488dbfba67bc7b1da))

## [1.33.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.32.0...extension-v1.33.0) (2026-12-30)


### Features

* **extension:** Add to PATH moves creds to a stable folder, and Remove takes it back ([#540](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/540)) ([b62ea29](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b62ea29541532c3f37cd89ea827033ccb3540dbe))


### Bug Fixes

* a request over the limit gets a sentence, not a dropped connection ([#547](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/547)) ([dccf28c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/dccf28c94185255f1c58574821c87dcd952f6394))
* **bridge:** keep a bridge through one failed read, and a query to the address its question named ([#539](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/539)) ([de1e70a](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/de1e70ac2f21109b2131b02ff4855a8c0504b4dd))

## [1.32.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.31.1...extension-v1.32.0) (2026-12-30)


### Features

* **extension:** database queries through the bridge reach the databases near the server ([#531](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/531)) ([e9781e1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e9781e119622181bf56221d1d5a23ecf6b090ff5))


### Bug Fixes

* a woven seed phrase no longer stands out by case, Unicode form or list ([#535](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/535)) ([28a56bb](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/28a56bb444f0b7a808fa28e4dfe36db47f38c542))
* **extension:** the copied Windows lines edit only their own folder of the user PATH ([#536](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/536)) ([a341824](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/a341824c7433880fca81a9d5af65d9f52a647782))
* **security:** remove the password from every form of a connection string that is shown ([#537](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/537)) ([3585b05](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/3585b051293437da446d5912b225fec2ca9f47be))

## [1.31.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.31.0...extension-v1.31.1) (2026-12-30)


### Bug Fixes

* creds writes UTF-8 to pipes and files, and the config snippets read it as UTF-8 ([#532](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/532)) ([de2e162](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/de2e162824e7e83d2baada05b56e85b54eb22085)), closes [#530](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/530)
* **extension:** a phrase whose checksum does not hold is asked about before it is woven ([#523](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/523)) ([fa3f37c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/fa3f37c15c81747a7f92ee6a3bb57addce66f603))
* **extension:** the copied Windows install command stops at a checksum mismatch, however it is pasted ([#528](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/528)) ([861a543](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/861a543a813aa3bdbb0747bed5c54091854775f6)), closes [#526](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/526)
* **extension:** two windows that start together no longer both take one lock ([#510](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/510)) ([65e4b77](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/65e4b776f5d179aae7f3135b6c94044329f5d28c))

## [1.31.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.30.0...extension-v1.31.0) (2026-12-29)


### Features

* creds_put_image stores an image on an SSH host for a tmux session ([#516](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/516)) ([e8d3893](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e8d389395f57d0dbeca4edc31db839e69ff70455)), closes [#515](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/515)


### Bug Fixes

* **extension:** a creds:// reference is looked up in every account with its e-mail ([#514](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/514)) ([a2fe691](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/a2fe69106138f62d45a7e28ad8292ecd69ddc47e))

## [1.30.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.29.0...extension-v1.30.0) (2026-12-29)


### Features

* **sessions:** start.greet gives a new Claude conversation the fixed first message Hello, so --resume finds it ([#497](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/497)) ([47fd128](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/47fd1282f52e42247b12ec3a81e1bc60a97aa1c1))

## [1.29.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.28.0...extension-v1.29.0) (2026-12-29)


### Features

* **ssh:** a session start runs through the login shell; named sessions; creds_end_session; update a running creds-mcp ([#482](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/482)) ([4b52b2f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4b52b2ff454a4d393afa3b6efdcd8ddf3d84561b))

## [1.28.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.27.0...extension-v1.28.0) (2026-12-12)


### Features

* **extension:** creds_open_terminal attaches a tmux session; ssh is the terminal's process; security fixes for Windows argv quoting and terminals that carried secrets ([#445](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/445)) ([79f531e](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/79f531eca95ed64af5d283bd118f1479f48ed084))
* **extension:** Run in Folder… opens a picker — tick the sessions to start, remembered per folder and search; skip folders ignored ([#469](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/469)) ([1ef9dd6](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/1ef9dd62dcea14c9233ffeaa25f6aabac00a89c8))
* **extension:** Set Up in WSL writes the pointer to creds.exe, so creds inside WSL works with no manual step (E2 of [#159](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/159)) ([#465](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/465)) ([1914b35](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/1914b356dad3222ca913501aec97e482ed17830c))


### Bug Fixes

* **security:** typed lines, secret references and program lookup can no longer be broken out of by an entry field ([#467](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/467)) ([3b84237](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/3b842371a44347de18eac7e80c1b89bc711b5efd))

## [1.27.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.26.0...extension-v1.27.0) (2026-12-06)


### Features

* **extension:** the SSH agent pauses a key's prompts past six in ten minutes, with Resume Prompts ([#260](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/260)) ([#438](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/438)) ([4f6c12f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4f6c12f124af074e2c7f5f0befcb8fb75dfb3546))
* **extension:** the SSH agent serves private keys in the OpenSSH format that ssh-keygen writes ([#444](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/444)) ([3634af4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/3634af4621ab4b58987f72ba621924aea1a30b5a))
* **ssh-agent:** a login with an OpenSSH user certificate is a login, so Allow longer… is offered for it ([#450](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/450)) ([218591b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/218591b42445f0cbcc45d15d35b70321173a1c26))
* **ssh-agent:** a long login window never covers a request that came through a forwarded agent ([#452](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/452)) ([2bf00ad](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/2bf00ad7eda72807864a8916706069275d4358b3))
* **ssh-agent:** a vault lock in any VS Code window ends the signing windows of every window ([#453](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/453)) ([f3c466f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f3c466fadcfc6d7989272e6920b27a919c15eb5a))


### Bug Fixes

* **extension:** every vault lock forgets the entry PINs this window remembered; a PIN typed after a lock opens nothing ([#448](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/448)) ([ffa40f4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ffa40f4cc4509bf3045657c86a09e4b7ec2145f1))
* **extension:** Sync Now says what an earlier push already did instead of two zeros ([#160](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/160)) ([#437](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/437)) ([7dc70f0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/7dc70f041b35569ee3462b7ce098f80cf46b9515))
* **extension:** the SSH agent drops a key that another window trashed or deleted, at the next listing, signature, Refresh or sync ([#441](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/441)) ([8c5784e](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/8c5784ed428deadfc626cf277fca2b2848b02b7e))
* **ssh-agent:** every road that loads an RSA key applies one bounds check, so a PEM key with e=1 or a short modulus is refused ([#454](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/454)) ([aaae151](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/aaae151efab6bcb3e8776ec5327cae1a1f758b7e))

## [1.26.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.25.0...extension-v1.26.0) (2026-12-05)


### Features

* **extension:** Copy Login in the entry's context menu when it has a login ([#242](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/242)) ([#425](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/425)) ([58c21e5](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/58c21e57d379b3f1202e7d3445c9ce485ed60445))


### Bug Fixes

* **extension:** a consent turn whose list can close does not orphan the waiters ([#280](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/280)) ([#426](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/426)) ([3f4a8e0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/3f4a8e025436e58340a6568674876bc02c7a3bb4))
* **extension:** a deleted, trashed or replaced key leaves the SSH agent; a replacement is a new generation with no allow window ([#257](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/257)) ([#431](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/431)) ([caeaeb4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/caeaeb44f7677327e49f21cd537602f26cd715b7))
* **extension:** every vault lock closes the open entry forms ([#258](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/258)) ([#423](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/423)) ([b75dc61](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b75dc6114eb4c0b36f492e56e4cf05cd09c9cd2c))
* **extension:** Run on a terminal folder asks in parts instead of refusing a long or large folder ([#430](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/430)) ([#433](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/433)) ([7021f39](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/7021f39d2926ff26cb3d9c10aadc921dd2f985c6))
* **extension:** the forward-agent checkbox warns what the remote host can sign ([#259](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/259)) ([#422](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/422)) ([eebc5a4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/eebc5a4814b38dcbcba2c8bee76b188f36c2a128))
* **extension:** the SSH signing prompt names its VS Code window ([#284](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/284)) ([#424](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/424)) ([bc676f8](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/bc676f8580d3f3fee720d38cc3b849720b539e07))

## [1.25.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.24.2...extension-v1.25.0) (2026-12-03)


### Features

* **bridge:** the 72-hour slice — a working Remote Bridge (change 11.1) ([#392](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/392)) ([e684b76](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e684b76c01caa4fa4a186027eef1f00bf5fddf9f))
* **extension:** 12 h auto-lock; green icon while unlocked; unlock with no vault; Decline All; a sync URL is checked; an hourly no-sync warning ([#400](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/400)) ([2c67b37](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/2c67b37309e551b072174acb5711dc2ea8824662))


### Bug Fixes

* **bridge:** every window sees every open bridge — a green dot, a Bridges section, Close from any window (F-M7-8) ([#412](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/412)) ([bcb7b42](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/bcb7b42c4be6884913fae645a590573e26c6b6b6))
* **bridge:** the ODBC sqlcmd served on ubuntu-22.04 moves to 17.12.0001.1 (driver 17.12.1.1) ([#417](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/417)) ([ec28fc2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ec28fc2938eaa8bae1fde15e19feff574471fb6b))

## [1.24.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.24.1...extension-v1.24.2) (2026-11-27)


### Bug Fixes

* **extension:** the list answers name no node the agent may not view — dependsOn, folder, command references, parent (N1, N4, N5, N6) ([#401](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/401)) ([57fa628](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/57fa6288fa99ec65896c5b3c091261ea13f8c56e))

## [1.24.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.24.0...extension-v1.24.1) (2026-11-27)


### Bug Fixes

* **extension:** the config snippet across accounts, the journal reason of a linked run, and the journal page shows the lines it counts (N8, N9, N2) ([#397](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/397)) ([147fc0d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/147fc0da38477563f34192ad9c71d5a9795d4621))

## [1.24.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.23.0...extension-v1.24.0) (2026-11-27)


### Features

* **bridge:** E1.7 — database execution profiles for a bridged query (spec first) ([#380](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/380)) ([4d40697](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4d40697cab36f73e6c3836dbd2ddfe50cc281172))


### Bug Fixes

* **extension:** G1 E3 — the release gate: real-sshd rows M1–M14, C19 (no sentence D for exit 0) ([#393](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/393)) ([fe9aee4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/fe9aee47aa89b955ca50011b793038c18387102d))

## [1.23.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.22.3...extension-v1.23.0) (2026-11-23)


### Features

* **bridge:** E1.6 — SSH execution containment for a bridged ssh, and the database road refused until measured ([#365](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/365)) ([e18fd42](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/e18fd420736c7df54e1b84d26afcbd576dab4138))
* **extension:** the search stays in reach while the tree scrolls, and it is green ([#382](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/382)) ([3007e5b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/3007e5bd330039bcd5c706994771e6424a9deb0f))


### Bug Fixes

* **extension:** G1 E2 — pinned calls trust only the saved key; refusals told on evidence ([#388](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/388)) ([4799f9d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4799f9d7d75742dd30dc4428434424d52d1a3478))
* **ssh:** G1 E1 — the bridge, its socket check and Install creds on host check the saved host key ([#379](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/379)) ([f3e9887](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f3e9887d152130adf1a3355b78f4db31f6b859b9))

## [1.22.3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.22.2...extension-v1.22.3) (2026-11-17)


### Bug Fixes

* **ssh:** G2 — the extension's own ssh calls share no connection (the bridge can be stopped; no call rides a master) ([#376](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/376)) ([07ed830](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/07ed8303ecfde06da92d66a6d95b3ddf476aa71f))

## [1.22.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.22.1...extension-v1.22.2) (2026-11-17)


### Bug Fixes

* **ssh:** N16 — the bridge, its socket check and Install creds on host delete the key file they wrote ([#373](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/373)) ([4020515](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4020515e1ca6d8f062573c2ab8d95691cdc26a37))

## [1.22.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.22.0...extension-v1.22.1) (2026-11-15)


### Bug Fixes

* **ssh:** N17 — the key file of a terminal is named call-&lt;uuid&gt;.key, and a terminal keeps one ([#366](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/366)) ([7df8da1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/7df8da1bc9511a71bfe8753776a464d2b4a9957a))

## [1.22.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.21.4...extension-v1.22.0) (2026-11-13)


### Features

* **tree:** a folder has a colour; its Creds: and Creds SSH: terminals and its row wear it ([#363](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/363)) ([0922493](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0922493b1b0b026d1e5afa7efa4023458a6cf5ba))

## [1.21.4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.21.3...extension-v1.21.4) (2026-11-12)


### Bug Fixes

* **agent:** the key file of an agent's call has a random name, with no id of an entry (rule C, N10) ([#359](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/359)) ([c4c10cb](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/c4c10cb310aff26b6edfc06a3bcf1a572a9b93c6))

## [1.21.3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.21.2...extension-v1.21.3) (2026-11-11)


### Bug Fixes

* **agent:** F7 E2 — a refusal names a linked key or a jump host only when the agent may view it ([#353](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/353)) ([b95282f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b95282f162d30a738d7e8e722a99c62efac99ab6))

## [1.21.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.21.1...extension-v1.21.2) (2026-11-11)


### Bug Fixes

* **terminal:** a line over SSH runs in the server's login shell, so the tools of ~/.profile are found ([#351](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/351)) ([f3cec54](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f3cec548ae75d4f73d933daf2a7dc0fe4988ece8))

## [1.21.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.21.0...extension-v1.21.1) (2026-11-11)


### Bug Fixes

* **agent:** F7 E1 — an entry or folder an agent may not view answers like an id that does not exist ([#347](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/347)) ([cb01747](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/cb017473a1696e888b0bbbea7c3ada5f3bb80392))

## [1.21.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.20.0...extension-v1.21.0) (2026-11-11)


### Features

* **leftovers:** E2.5 — the two repository guards run in CI, the exemptions are marked, and module_tests.md gets its Test leftovers section ([#330](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/330)) ([b6cc6b3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b6cc6b359fa68b3257a91c60c1ca34e7d7b83d80))
* **terminal:** E3 — Run with Secrets and an agent's run go over a linked SSH entry; a one-use SSH entry is spent once ([#344](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/344)) ([4796d26](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4796d269295845e70c4956194afdf8d321dc62aa))

## [1.20.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.19.0...extension-v1.20.0) (2026-11-10)


### Features

* **ssh:** an SSH Connect tab is titled Creds SSH: &lt;folder&gt; / &lt;entry&gt;, and a session is found again by its entry ([#336](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/336)) ([454e990](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/454e990f9bd1047a8510eedbd2ad94f06756d2d2))
* **terminal:** E1 — a Terminal entry can link an SSH connection; the composer, the seam, and a refusal on every road ([#335](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/335)) ([f3b024b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f3b024b733d4e5bdee5afa365a372faa43d35ee2))
* **terminal:** E2 — the arrow, a VPN's Start, Run All in Folder and the dependency chain run a linked entry over SSH ([#337](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/337)) ([44f3f3d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/44f3f3dca7dc557a5c6e0144ac9770a1c423ad13))

## [1.19.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.18.0...extension-v1.19.0) (2026-11-10)


### Features

* **bridge:** E1.4 — consent stamps keyed by server, the quiet switch, and a bridged dialog that says where the action runs ([#312](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/312)) ([455567a](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/455567a336be02338f8ab089e6a4f0ca170b1617))
* **bridge:** E1.5 — the dialog owns the place until a person acts; the 504 sentence per door, the late answer, Deny first on a bridge ([#323](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/323)) ([cb9be47](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/cb9be47532cf22dcfd556fdb4e6dc950ab05cbea))
* **leftovers:** E2.4 — the bash helper owned.sh, the shell scripts, the Docker image smoke and the acme harness name what they leave behind and remove it on every exit path ([#329](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/329)) ([6e08071](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/6e08071220ac133b3cb438a23d6eda5590b4c875))
* terminal tabs say "Creds", and an entry's tab names its tree folder ([#325](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/325)) ([16975d0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/16975d01a7cca5ae7b3dbdc16fafdda349c8fa77))


### Bug Fixes

* **help:** tmux on a server from a local Windows window — ssh in the line, and pwsh for the arrow to see it end ([#324](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/324)) ([f160800](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f1608003b6a520e68d798d7ded56c30f213ed112))
* **ssh:** Windows — vault data in SSH Connect's typed line or the askpass script can no longer run a local command ([#331](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/331)) ([57bfc33](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/57bfc3360cf4e43e33134a336b3587c86c8d48eb))

## [1.18.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.17.0...extension-v1.18.0) (2026-11-08)


### Features

* **bridge:** partial E1 of the scoped Remote Bridge — no door is reachable yet, and what changes on the local doors ([#307](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/307)) ([c433820](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/c4338202b976b80cd9ce0ad8d23c9d606de99af6))
* **leftovers:** E2.2 — every Node harness owns, claims and removes its folders on every exit path; itest:all exports the record and sweeps ([#310](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/310)) ([bf59e4f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/bf59e4f2ce6c62ee8ac96bba2881604bcd6d4652))
* **leftovers:** E2.3 — the C# helper as an adapted copy in all five executables; every C# test site owned, swept and audited ([#311](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/311)) ([0ae0211](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0ae0211fbe74db9c427315e509495b34f1f2e852))


### Bug Fixes

* **consent:** the agent consent dialog says what an Allow covers on each door, and a stamp is written only when it said so ([#314](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/314)) ([c26d9da](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/c26d9dabf0cb35d0fcd2d79fc065b847c5debe95))
* **query:** an agent's SQL cannot reach the database client's own commands ([#303](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/303)) ([08da93d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/08da93d59f8e1a0afd24c2e6c557152bed5ac9be))

## [1.17.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.16.0...extension-v1.17.0) (2026-11-05)


### Features

* **extension:** Run All in Folder, {name} in a terminal command, and no typing into a busy terminal ([#298](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/298)) ([344e54b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/344e54be3b6ced32b1e76e3a49500a078e35efaa))

## [1.16.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.15.1...extension-v1.16.0) (2026-10-22)


### Features

* **extension:** Allow longer… — SSH logins sign without asking for 1, 4, 8 or 12 hours ([#197](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/197) E3) ([#277](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/277)) ([cc07b6d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/cc07b6d83c9abb546de19fa4735e934d8b0b3682))


### Bug Fixes

* **extension:** a program that asks and disconnects in a loop cannot grow the consent queue behind an open prompt ([#197](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/197) feature gate) ([#278](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/278)) ([6879db3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/6879db35328b8e0b3a720fd7d7b81da3089c3a62))

## [1.15.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.15.0...extension-v1.15.1) (2026-10-22)


### Bug Fixes

* **extension:** the WSL relay and the agent-grant bounds are machine settings — a repository cannot run a program in WSL or loosen a grant ([#274](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/274)) ([dda3ad6](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/dda3ad67a284703c33db648570a2a6678dc7dd29))

## [1.15.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.14.2...extension-v1.15.0) (2026-10-21)


### Features

* **extension:** a lock ends every SSH window, the row shows it, one prompt per key ([#197](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/197) E2) ([#267](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/267)) ([2997a55](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/2997a5582198ef49b04fae0f4ab78f3418022fca))

## [1.14.2](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.14.1...extension-v1.14.2) (2026-10-21)


### Bug Fixes

* **extension:** an SSH allow window never outlives what it was given for ([#197](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/197) E1) ([#262](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/262)) ([77afb10](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/77afb10f9d71eea5a0db1c5e2251d5e3af3b22c2))
* launch the Windows half through `setpriv --pdeathsig KILL --` (shared WindowsBridge.StartPiped) so the proxy carries PR_SET_PDEATHSIG(SIGKILL) and the kernel ends it the instant the wrapper process dies, even while stopped. Guarded forks run on one dedicated long-lived thread (pdeathsig is thread-scoped through .NET's fork — a retiring pool worker would otherwise kill the proxy mid-session); setpriv is resolved from trusted dirs and probed once for --pdeathsig support; the guard arms only when the binary resolves, preserving the exit-99 missing-binary diagnosis; CREDS_NO_PDEATH_GUARD=1 is the off switch. Covers the MCP pump and the relay's relay-pipe children. ([5530e8b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/5530e8b966586682ad004bb9ab17ddf31d1affa6))
* **mcp:** a stopped WSL interop proxy dies with its wrapper (defect D) ([5530e8b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/5530e8b966586682ad004bb9ab17ddf31d1affa6))

## [1.14.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.14.0...extension-v1.14.1) (2026-10-12)


### Bug Fixes

* crashed windows no longer slow every refusal ([#229](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/229)) ([ccc817c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ccc817ceb306aad1cd702b172baaaab3bcf87159))
* **tests:** the local CPU budget never raises a small CI runner ([#225](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/225)) ([d3c35a3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/d3c35a3acf6af4843971786b9598aa26fbd824d2))

## [1.14.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.13.1...extension-v1.14.0) (2026-10-11)


### Features

* **extension:** a stale WSL MCP install says so (E4.S2) ([#213](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/213)) ([99c9277](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/99c9277d6dccb4526cb481af8e258d5c7c05648b))


### Bug Fixes

* **extension:** a gone request reaches no SSH prompt, and the journal names a typed step (E4.S4) ([#215](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/215)) ([f37be17](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f37be178480422b59b04edc9131101cddf276bfc))
* **extension:** a request whose client is gone can authorise nothing (E4.S1) ([#205](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/205)) ([85adeac](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/85adeacbf3038c2acbba70468813568fbfd65029))
* **extension:** a request whose client is gone starts no VPN (E4.S3) ([#212](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/212)) ([d0103c9](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/d0103c929cd9a15b7f4bffd4d2fbafa7393f3238))
* **extension:** the config snippets' tail — creds config -, lines kept by PowerShell, a Windows C++ branch, the stale-endpoints plan ([#216](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/216)) ([4749a1c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/4749a1c255fa3e4fdc69ef6d043a65df8c71b3e2))

## [1.13.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.13.0...extension-v1.13.1) (2026-10-10)


### Bug Fixes

* **cli,extension:** a config key never travels on a command line ([#202](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/202)) ([9fcd211](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/9fcd21171a0cf4bd644286aeecfc12f897a47300))

## [1.13.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.12.1...extension-v1.13.0) (2026-10-03)


### Features

* **extension:** a folder that asks for a PIN asks it when a share or an import lands in it ([#187](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/187)) ([94befe4](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/94befe4b9c16c94fd18d7da9359e2ce7a522811a))
* **extension:** a waiting rotated value is used at the click and by an agent, and the person is told ([#186](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/186)) ([10e917f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/10e917f614644584a8e6277f29031797ad8ad15b))
* **extension:** the share door says what it released and asks a conflict, like every door ([#188](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/188)) ([aef2187](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/aef21870122f0a29fe0e8e1cd7a9e7ea81b86da5))

## [1.12.1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.12.0...extension-v1.12.1) (2026-10-02)


### Bug Fixes

* **extension:** a rotated password the PIN refused waits on this machine until the PIN is entered, and an agent can no longer rotate a one-use entry ([0a66aed](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0a66aedb1f4ff720e1f373a44b80f23f71d14997))
* **extension:** every read of a stored secret goes through a PIN door, every write through one writer under the cross-window lease ([2be95db](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/2be95db5aa51a8513520ba80ba10dd67ce686758))
* **extension:** two plaintext windows into a PIN-protected entry ([#175](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/175)) ([9f62e4d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/9f62e4db07a05e247b0fa25ea380cac21909b323))
* **mcp:** creds_rotate says what stored quarantined means ([0a66aed](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0a66aedb1f4ff720e1f373a44b80f23f71d14997))

## [1.12.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.11.0...extension-v1.12.0) (2026-09-30)


### Features

* **agent:** an agent learns what a folder holds, and creates an entry with exactly that kind's fields ([#168](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/168)) ([57a2953](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/57a295361d20bf7121b5aaf6d4772bafb23b03ca))


### Bug Fixes

* **vscode:** a PIN-protected entry keeps its promise — opens, edits, never leaks, never loses ([#165](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/165)) ([21783f6](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/21783f6381680172f798cdf1a94129008ad32cb3))

## [1.11.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.10.0...extension-v1.11.0) (2026-09-25)


### Features

* **extension:** the SSH agent's signing prompt refuses after five minutes unanswered ([862c70f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/862c70f41970da2ef54c825e351274543e44e295))
* the owner's decisions of 2026-09-24 — the journal names the tab, a woven value says Unweave ([#136](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/136), [#135](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/135)) ([#152](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/152)) ([1c16de5](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/1c16de5018ba5368d19c8962acb6a49c8fc4fc75))


### Bug Fixes

* **extension:** what the gate found in the signing-prompt timeout ([ae6ebf0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/ae6ebf0cc2fb25460442a707652fbda99d57e7da))
* **extension:** what the review of the signing-prompt timeout found; plan promoted ([8885b41](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/8885b4121edbff71c0800339781892d081075350))
* **viewer:** Copy no longer asks "Show the CVV?" — only Show asks ([#153](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/153)) ([36708a3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/36708a37b52c057e3aefc607746811ce718e770e))
* **viewer:** what the review of [#153](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/153) found; CHANGELOG section for 1.11.0 ([b10849d](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b10849df784d223d8c90e70c215517f7f6cdd073))

## [1.10.0](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/compare/extension-v1.9.7...extension-v1.10.0) (2026-09-24)


### Features

* configure the backup destinations from VS Code, and tell the last run from the last success ([#134](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/134)) ([#142](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/142)) ([0705dab](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0705dab2a1344f2649c0e9948cc41ba5ab7c810b))
* **extension:** Not for export — hide Share/Export on a marked row, name the mark in the viewer ([#122](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/122)) ([1e3f6db](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/1e3f6db9b6db8e5f9e35f4976f7b7cde738dfa85))
* **extension:** Not for export — share and export leave a marked entry behind ([#122](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/122)) ([79745e8](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/79745e803226481bb36a0ed3219d4f7b9d8a8b82))
* **extension:** the consent modal says when the agent asked ([#131](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/131)) ([97bce80](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/97bce806aa24c72b4ecd68b3936f1afb6b55fabe))
* **extension:** the SSH agent's signing prompt says when it was asked ([#131](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/131) tail) ([27e8b1f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/27e8b1ff088673127f30ef33af03f7de4a2ebb4a))
* **terminal:** a Terminal entry says which OS it is written for ([#103](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/103)) ([f081825](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/f08182508c92f05d4cd4ec447c7ff9b1641aeca4))
* the consent dialog names a Claude Code session by the title on its tab ([#136](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/136)) ([#139](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/139)) ([901e28c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/901e28c365e2a3c4132712568e25b7cacfd9003c))
* **viewer:** an entry with a URL opens its site in the browser ([#104](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/104)) ([9459e6c](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/9459e6cb2c9bf9d7b793e6e635844173501c2c49))
* **vpn:** a VPN can be started by your own Terminal entry, and an entry can run its dependencies first ([#103](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/103)) ([0bf6ab3](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/0bf6ab32594423db9a7ae36e31197513a510aa73))


### Bug Fixes

* **extension:** what the reviews of Not for export found ([#122](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/122)) ([c497638](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/c4976381b3351fa311fe735346497dfcff5e7026))
* **extension:** what the reviews of the consent time found; plan promoted ([#131](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/131)) ([32d9260](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/32d926076217a054a530da54866194dba7c37d54))
* **extension:** what the reviews of the SSH prompt time found; plan promoted ([#131](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/131) tail) ([192d33f](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/192d33ff76e3c316be364d5909dd60b852ebbc75))
* **form:** a second password that cannot pair is refused, as a card's already was ([#133](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/133)) ([23c7433](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/23c74339b36b6a07654ef6eec9a2f3d4f895163b))
* **terminal:** keep a default shell that speaks the entry's system, and ask on a failed step ([#103](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/103)) ([976bc23](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/976bc23a86f9e691eedfc896a93aeb225ffb8ad9))
* **viewer:** what the reviews of Open Site in Browser found ([#104](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/104)) ([b9eece1](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/b9eece10d3a7e3abc4214a7d0d8dfa796dd5cd7b))
* **vpn:** a composed line runs in the shell it was composed for ([#103](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/issues/103)) ([339369b](https://github.com/oleksandrdubyna88/dew_flow_creds_for_devs/commit/339369bddb6a8add642a4a867c8846e10fa34b3b))
