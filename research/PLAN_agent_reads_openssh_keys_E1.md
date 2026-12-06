# PLAN — E1 of #440: the reader on the one road

> Status: **IMPLEMENTED, 2026-12-06.** Written after the code, at the code round (the parent's Deviations 8), so it records what each story proved and plans nothing. Not released, not pushed. Cornerstone: E1.4, with its rows in E1.3.
>
> Parent: [PLAN_agent_reads_openssh_keys.md](PLAN_agent_reads_openssh_keys.md) § Epics → E1. The parent decides the design (§3), the rules of the reader (D2), the tests (§6) and the Definition of Done (§10); this document decides nothing. Its changes are counted in the parent's `## Changes`.

Paths without a folder are under `src_vs_code/src/`. The messages, the mutation checks and the measurement are written out in `module_tests.md`, section *The agent reads the format `ssh-keygen` writes*.

## The stories, in the order they were built

The stories are the steps 0 to 8 of the parent's §5. One branch, `feat/agent-reads-openssh-keys`.

| # | Story — the guarantee | What it proved |
|---|---|---|
| E1.0 | The extension host imports the three key shapes the reader builds | Measured in the installed VS Code's own runtime (VS Code 1.149.0, Electron 43.8.13, its Node 24.22.3, BoringSSL, Windows): Ed25519 PKCS#8 from the seed, RSA PKCS#1 with computed CRT exponents, and ECDSA PKCS#8 without the public point for P-256, P-384 and P-521 all import, sign, verify and give the original public key. BoringSSL refuses at import an ECDSA private number of 0 or of the group order and a wrong RSA CRT coefficient; Node on OpenSSL imports all three. So D6 stood unchanged, and the number checks of D2 are the reader's own. It measured the import shapes, not the product |
| E1.1 | One road from stored key text to a key | `test/sshKeyRoadScan.test.ts`, 5 rows. On the tree before the reader 4 of 5 failed (S3 named `sshKeyParse.ts:102`; S1, S2 and the stale-row check failed because the reader's file did not exist). Green after: `createPrivateKey(` is called in four files, the reader is imported by `sshKeyParse.ts` only, and the format's literal is in the reader and in `hygiene.ts` only |
| E1.2 | The test rig writes the format as the real tool reads it | `test/openSshKeyRig.ts`, and row R8: `ssh-keygen -y` reads a rig-made file of each of the five types and prints the public key the reader derives. So a row that passes on a rig file is not the rig agreeing with itself |
| E1.3 | Every rule of the reader has a row that was red first (**cornerstone rows**) | `test/sshKeyOpenSsh.test.ts`: 27 of 27 failed on the unchanged product. `test/sshKeyOpenSshReal.test.ts`: 16 of 18 failed (the other two: the row that needs `CI=true`, skipped locally, and one that passed — the row on where the agent is stricter than `ssh-keygen`, which a product that refuses every file satisfies). The accepting rows failed with the old refusal, M8 and R9 with *the steps work on a copy* |
| E1.4 | An unencrypted OpenSSH-format key of a served type is read strictly, and nothing else is (**cornerstone**: the rules of D2 with the number checks, the proof of D7 that the public half is the private key's own, and what a refusal may say, D8) | `sshKeyOpenSsh.ts` and the branch in `readPrivateKey`. Green: the rig file 27 of 27, the `ssh-keygen` file 17 and one local skip, the scan 5 of 5; every PEM row of `test/sshKeySign.test.ts` as before. Ten mutations of the reader, each one edit, each turned its rows red and was undone: exact end, check numbers, key count, padding, header compare, the section's public half, the number checks, canonical base64, the size limit, the comment. The signature self-test of D7 has no row that can turn red on a correct library. `ssh-keygen` of OpenSSH 10.2p1 reads five damaged files that the reader refuses, each on the test's list of decided rows |
| E1.5 | The tests of the old refusal say what is now true | Four old tests replaced by two in `test/sshKeySign.test.ts`: a cut-off key is refused with what to do, not with an OpenSSL error code; no refusal says the agent cannot read the format, and none names a conversion. 16 of 16 |
| E1.6 | The real tools agree, through the real manager | Section 12 of `scripts/ssh-agent-itest.cjs` (`scripts/itestOpenSshKeys.cjs`), 29 checks: for Ed25519, RSA 3072 and ECDSA 256 a key `ssh-keygen` wrote is loaded with the fingerprint `ssh-keygen -lf` prints, listed by `ssh-add -l` under the entry's name and not the key's comment, used by `ssh-keygen -Y sign` after one prompt, and verified by `ssh-keygen -Y verify` against the `.pub` file `ssh-keygen` wrote; a key under a passphrase is refused beside one that is served. Written after the reader; against a reader that reads nothing, six checks failed. The whole script: 65 checks pass, 5 skip where no `sshd` is installed |
| E1.7 | Every text says what the agent now does | The help's `ssh-agent` article in five languages, `src_vs_code/README.md`, `src_vs_code/CHANGELOG.md`, `module_extension.md`, `module_tests.md`, `architecture.md`. H3 in `test/sshAgentHelp.test.ts`: the format, the passphrase step and *Protect with a PIN…* named in every language; «сейф» in Russian and Ukrainian; the command shown whole with a quoted example path; no shipped text keeps `-m PKCS8`. The two positive rows were red first; the scan row was green when written, because the old sentence was already deleted |
| E1.8 | The whole change was read and run once more | Own review of the diff. `npm test` under a memory cap of 4 GB: 9232 tests, 9186 pass, 0 fail, 46 skipped. Typecheck, lint, public-hygiene and plan-lifecycle clean. The plan round (one reviewer, two findings) and the code round (one reviewer, three findings) are in the parent's Changes and Deviations 13; every finding was accepted and applied. Not done here: a second reviewer in either round, the pull request, the release, and the owner's check of his own key |

## What the cornerstone rests on

E1.4 is a security judgement in three areas, and each has rows that fail when the rule is taken out:

| Area | Rule | Rows |
|---|---|---|
| The reader's rules (D2) | One armour, canonical base64, one key, equal check numbers, exact end, counting padding, every length bounded, canonical numbers, the RSA and ECDSA number checks | M1 to M5, M9 to M13, Q3 |
| The public half is the private key's own (D7) | The section's public half equals the derived one; the header's blob equals the published one; one signature verifies | M6, M11, M12, R1 to R4 |
| What a refusal may say (D8) | A sentence of the reader's own, with what to do; no bytes of the key, no library text, no name from the file that is not a plain type name | M7, M8, every refusal row's check for a 16-character run of the body |

What these do not prove is in `module_tests.md`: files from other writers than `ssh-keygen`, and the reader inside an installed build.
