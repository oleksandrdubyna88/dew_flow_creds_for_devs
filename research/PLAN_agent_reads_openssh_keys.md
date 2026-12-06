# PLAN — The SSH agent reads private keys stored in the OpenSSH format

> Status: **IMPLEMENTED, 2026-12-06** (see Deviations). Not released, not pushed; the pull request and the owner's check of his own key (§10) are still to come. Scope: the extension only — one new pure reader beside `src_vs_code/src/sshKeyParse.ts`, that file's one branch, their tests, one itest section, the help in five languages, `src_vs_code/CHANGELOG.md`, `src_vs_code/README.md`, `module_extension.md`, `module_tests.md`, `architecture.md`. Issue #440. Key parsing is security-sensitive: the plan round ran before step 0, and the code round runs before a release.

All `file:line` references were read on `4f6c12f1` (`main`, 2026-12-06). Paths without a folder are under `src_vs_code/src/`.

## 1. The symptom

Found in the owner's hand check, 2026-12-06. *Add to SSH Agent* on an entry whose key begins `-----BEGIN OPENSSH PRIVATE KEY-----` answers:

> "server key 2" cannot be served: it is stored in the OpenSSH format …, which this agent cannot read — `ssh-keygen` has written that format by default since OpenSSH 7.8, so most keys are in it. … To convert a copy: … `ssh-keygen -p -m PKCS8 -N "" -f <file>` …

The sentence is accurate (`sshKeyParse.ts:170-175`). It also says why this is a defect: most real keys are in that format, so most people cannot use the agent with the key they have, and the way round puts the private key in a file — the thing the agent exists to avoid. The format has been a recorded gap since 1.9.4 (`src_vs_code/CHANGELOG.md:1992-1997`: "Teaching the agent to read `openssh-key-v1` is real work and is a separate change").

**Goal.** The agent serves an unencrypted OpenSSH-format key of a type it already serves, read strictly. A key under its own passphrase is still refused, with a sentence that says what to do. A key in PEM (PKCS#8, PKCS#1, SEC1) behaves exactly as today.

## 2. What is there today

### 2.1 The road: one function turns key text into a key

`readPrivateKey` (`sshKeyParse.ts:183-198`) is the only place where stored SSH key text becomes a `KeyObject`. It refuses an encrypted OpenSSH key (`:184`, reason `:177-180`), refuses every other OpenSSH key (`:190`, reason `:170-175`), and hands the rest to `crypto.createPrivateKey` (`:194`). `parseSshPrivateKey` (`:201-208`) calls it and then `describeKey` (`:216-226`), which derives the public blob, the public line and the fingerprint from the `KeyObject` alone (`publicBlobFor`, `:135-145`).

Every caller of `parseSshPrivateKey` (all of them; method in §2.3):

| # | Site | What it does with the result |
|---|---|---|
| C1 | `sshAgentKeys.ts:40` (`parsedKey`, `:33-42`) | The agent: *Add to SSH Agent*, the startup sweep and every re-read after a write, all through `SshAgentManager.load` (`sshAgentManager.ts:224-244`). The WSL relay serves the same manager's keys |
| C2 | `gitSigningKey.ts:57` | *Copy Git Signing Config* for a key that is not loaded and whose entry has no public key: reads the public line, or warns with the reason |
| C3 | `formGenerate.ts:78` | The fingerprint in the note of a key the form just generated |
| C4 | `entityFormHost.ts:16` | The Public key field of a key the form just generated |
| C5 | `scripts/ssh-agent-itest.cjs:113`, `:682`; `scripts/wsl-agent-relay-itest.cjs:404` | The integration tests, with a generated PKCS#8 key |

**The form does not validate a pasted key.** The Private key field is a plain textarea (`entityFormPage.ts:529`) and Save stores its text. C3 and C4 run only on a key the form generated, and the generator writes PKCS#8 PEM (`secretGenerator.ts:354-374`, encoding at `:356`). So no format change reaches a save. Whether Save should check a pasted key is Q4.

**An entry PIN is opened before the parser.** `load` reads the stored value (`sshAgentManager.ts:230`), opens it through the opener (`:231`, `keyFromOpened` in `sshAgentKeys.ts:48-57`), and only an opened value reaches `parsedKey`. The envelope (`secretEnvelope.ts`) wraps whatever text the field held. The automatic opener (`secretOpener.ts`) refuses a protected value with the PIN sentence and never prompts.

**The name a client sees is the entry's name.** `serve` publishes `comment: details.name` (`sshAgentManager.ts:260`), which is what `ssh-add -l` prints, and the public line ends with the same name after `sanitizeKeyComment` (`sshKeyParse.ts:242-248`, `:256`).

### 2.2 Sites that hold key text and never parse it (checked; none changes)

| Site | What it does |
|---|---|
| `keyInstaller.ts:152-166` (`materializePrivateKey`), used by `sshSession.ts:473` and `transportFactory.ts:286`; credential resolved in `sshCredential.ts:52` | Writes the text plus a final newline to a 0600 file for `ssh -i`. `ssh` reads the OpenSSH format itself — this road works with the owner's key today |
| `exportSecrets.ts:102`, `sharePayloadBuild.ts:66`, `importCommands.ts:267`, `envApply.ts:139`, `mcpEntries.ts:363`, `viewerOptions.ts:158`, `entitySlots.ts:196` | Carry the text (export, share, import, environment, the agent broker's "has a key", the viewer, the slots). No parse |
| `hygiene.ts:126-162` (`isPrivateKeyText`, `looksEncrypted`, `opensshCipherIsNone`) | The health report over files in `~/.ssh`. Its own five-line read of the cipher name, failing in the opposite direction on purpose (`:153-159`). Not a road to a key. Q5 |
| `shareSignature.ts:88`, `orgEscrowCrypto.ts:80` | `createPrivateKey` on the extension's own keys, from DER. Not SSH keys |

### 2.3 How the sites were found

`grep -rnE "parseSshPrivateKey|isOpenSshFormat|isEncryptedOpenSsh|createPrivateKey|OPENSSH PRIVATE|PRIVATE KEY"` over `src_vs_code/src` and `src_vs_code/scripts` (tests apart), then `getPrivateKey\(|materializ` for the holders of §2.2, then `privateKey` with `valid|check|parse|warn|refus` for a save-time check (none found). Each hit was opened. The scan of §6.1 leaves this behind as a test.

### 2.4 Measured, 2026-12-06 (a throwaway probe, deleted; nothing of it is in the tree)

Node 26.12.1 (its own OpenSSL 3.5.9), `ssh-keygen` of OpenSSH 10.2p1. 24 keys written by `ssh-keygen -N ''` (Ed25519, RSA 2048 and 3072, ECDSA 256, 384 and 521, each with comments of 0, 1, 9 and 18 bytes) and one written with a passphrase.

- The layout of §3 D2 read all 24. The public blob derived from the built key was byte-equal to the blob in the file's header and to the `.pub` file. A signature made with the built key verified.
- Padding lengths 0 to 7 all occurred, always the bytes 1, 2, 3, ….
- The encrypted file's header reads cipher `aes256-ctr`, kdf `bcrypt`, 24 bytes of kdf options.
- `Buffer.from(text, 'base64')` skips characters that are not base64 and stops at the first `=`. A reader that trusts it accepts text that is not the key.
- `crypto.createPrivateKey` accepted an EC private number of 0 and one equal to the group order, and an RSA key with a wrong CRT coefficient. The library does not check the numbers; the reader must.

**The extension host** is Electron, whose library is BoringSSL (`sshKeyParse.ts:16-17`), and the extension always runs there (`extensionKind: ["ui"]`, `src_vs_code/package.json:49-51`). Step 0 of §5 measured the three import shapes of D6 there, the ECDSA key without its public point among them; the versions and the answers are in `module_tests.md` (*The agent reads the format `ssh-keygen` writes*).

**From memory, not from a source opened here:** what OpenSSH's own reader accepts and refuses. No decision below rests on it; §6.3 records what the real `ssh-keygen` says about each damaged file.

## 3. Decisions

**D1 — Scope: unencrypted `openssh-key-v1`, the five key types the agent serves, one key per file.** Cipher `none` and kdf `none`; `ssh-ed25519`, `ssh-rsa`, `ecdsa-sha2-nistp256`, `-nistp384`, `-nistp521`. *Why:* these are the types `describeKey` and `signForAgent` already handle, so nothing after the reader changes. Any other type name is refused with the existing sentence that lists the five (`unsupportedReason`, `sshKeyParse.ts:210-213`): `ssh-dss`, a security-key type (`sk-…`: the file holds no private key), a certificate type.

**D2 — The reader is strict, and every rule is a refusal.** In reading order:

1. The text is at most 64 KiB (an RSA key of 16384 bits is about 13 KB), checked before any decoding.
2. After `trim`, the text is exactly one armour: the line `-----BEGIN OPENSSH PRIVATE KEY-----`, a body, the line `-----END OPENSSH PRIVATE KEY-----`. Nothing before or after. The body holds only base64 characters and whitespace (CR LF, spaces and one long line are accepted: text pasted through a form changes its line breaks). Found with `startsWith`, `endsWith` and one linear pass, no backtracking pattern.
3. The body is canonical base64: the decoded bytes, encoded again, equal the body without its whitespace (§2.4).
4. The bytes begin with `openssh-key-v1` and a zero byte. Then: string cipher, string kdf, string kdf options, uint32 key count, string public blob, string private section. **Then the end.** A trailing byte is a refusal.
5. Cipher or kdf other than `none`: the passphrase refusal (D3). Cipher `none` with a kdf, or `none` with kdf options that are not empty: damaged.
6. The key count is exactly 1. *Why:* OpenSSH writes one; with two, "which key did I load" has no answer.
7. The private section's length is a multiple of 8. It holds: uint32, uint32 (the two check numbers, which must be equal), string type name, the type's fields (below), string comment, padding. The padding is the bytes 1, 2, 3, …, at most 255 of them, up to the exact end of the section (Q3).
8. Every length field is checked against the bytes that remain before anything is sliced or allocated. The existing `ByteReader` does this (`sshAgentProtocol.ts:59-95`: `readUInt32` and `readString` return `undefined` past the end, `done` is the exact end); the reader reuses it and adds no second cursor.
9. Type fields. **Ed25519:** string public (32 bytes), string private (64 bytes, whose last 32 equal the public). **RSA:** mpint n, e, d, iqmp, p, q. **ECDSA:** string curve name (the one the type names), string point (`0x04`, X, Y at the curve's field length), mpint d. An mpint is canonical — not negative, no surplus leading zero — and at most 2049 bytes.
10. The numbers are checked, because the library does not (§2.4). ECDSA: `1 ≤ d < n` for the curve's order. RSA: `p` and `q` greater than 1 (checked first: the next checks divide by `p−1` and `q−1`), `n = p·q`, `d·e ≡ 1` modulo `p−1` and modulo `q−1`, `iqmp·q ≡ 1` modulo `p`.
11. The reader never throws: an exception from the library or from arithmetic is a refusal with the damaged-key sentence.

*Why strict:* a reader that accepts more than the format has places to hide data and ways to disagree with `ssh` about which key a file holds. *The limit of strictness:* every file `ssh-keygen` writes is accepted — refusing a real key is the defect this plan fixes. §6.2 proves it on real output; §6.3 lists where the reader is stricter than the real tool.

**D3 — A key under its own passphrase is refused, with what to do. Recommended; supporting it is not in this plan.** *Why:*

- Reading it needs `bcrypt_pbkdf`, which Node does not have: a new dependency (licence and publisher to check) or hand-written Blowfish in a credential manager.
- It needs a passphrase prompt, and only the click can show one: the startup sweep and every re-read after a write are automatic and never prompt (`sshAgentManager.ts:215-223`). A key that loads on a click and silently drops out at the next start is a new behaviour to design, not a parser detail.
- The vault encrypts the key at rest, and *Protect with a PIN…* gives the entry a second secret of its own. A key passphrase adds a third prompt, not a protection that is missing.

The old format refusal (`sshKeyParse.ts:170-175`) also sends an Ed25519 owner nowhere: its `ssh-keygen -p -m PKCS8` leaves an Ed25519 file in the OpenSSH format on OpenSSH 10.2p1 (measured, §6.2 R6), ending with code 0 and no word. That text is deleted in this work, and no new sentence names `-m PKCS8`. The new passphrase sentence fixes a second hazard, of the old passphrase one (`sshKeyParse.ts:177-180`): `ssh-keygen -p` rewrites the file it is given, and the old advice names `<file>`, so a person who follows it on the original loses that file's passphrase. The new one: *the key is protected by its own passphrase, and this agent never asks for one. Copy the key file, then remove the passphrase from the copy: `ssh-keygen -p -N "" -f "id_ed25519-copy"`, with the path of your copy in place of `id_ed25519-copy`, inside the quotes. Paste the copy's text into this entry with Edit, then delete the copy. The vault encrypts the key; Protect with a PIN… adds a PIN to the entry.* Passphrase support, if wanted, is its own plan (Q1).

**D4 — The comment inside the key is not used. The entry's name stays the name.** The reader steps over the comment (rule 7) and returns nothing of it: it is not shown, logged or published. *Why:* (a) `ssh-add -l`, the row, the prompt and the public line all say the entry's name today (§2.1), and a PEM key has no comment, so one rule covers both formats; (b) the comment is free text from another machine, usually `user@host` of where the key was made — publishing it through the agent would carry it to every forwarded connection and into the Git signing line, and the public line's comment is a guarded value for that reason (`sshKeyParse.ts:228-248`).

**D5 — One road: the reader is called from `readPrivateKey` and from nowhere else.** A new pure file, `sshKeyOpenSsh.ts`, exports one function: text in; out a `KeyObject` with the header's public blob, or a refusal. `readPrivateKey` calls it when the text names the format (`OPENSSH PRIVATE KEY`, the test it uses today) and treats its answer as final — an OpenSSH text the reader refuses never reaches `createPrivateKey`. `isOpenSshFormat`, `isEncryptedOpenSsh` and `OPENSSH_FORMAT_REASON` are deleted (no other user; §2.3). No caller of §2.1 changes. *Why a file of its own:* `sshKeyParse.ts` is 268 lines and has one job (key → what the agent publishes); the reader is a second job. Lint allows complexity 4 and 50 lines a function (`src_vs_code/eslint.config.mjs:30-32`), so the reader is small steps over `ByteReader` and one field table per type.

**D6 — The key is built as DER and imported by the library.** Ed25519: the fixed PKCS#8 prefix and the 32-byte seed (the method of `orgEscrowCrypto.ts:27`). RSA: PKCS#1 `RSAPrivateKey`, with `d mod (p−1)` and `d mod (q−1)` computed. ECDSA: PKCS#8 around `ECPrivateKey` **without** its optional public point, so the library derives the point from `d`. *Why DER:* it is what the extension host is known to import (§2.4); importing a private JWK is used nowhere in the product, and `orgEscrowCrypto.ts:16-21` records one refused when its public member is missing. The DER writer is three shapes (INTEGER, OCTET STRING, SEQUENCE) and constant object identifiers. Step 0 found that the extension host imports all three shapes, the `ECPrivateKey` without the point included, so the point from the file never goes into the DER.

**D7 — The public key in the header must be the private key's own.** Three checks, all in the one road:

1. Inside the section: Ed25519's 32 public bytes equal the public key the library derives from the seed; ECDSA's point equals the point the library derives from `d`; RSA's `n` and `e` pass rule 10.
2. The header's public blob is **byte-equal** to the blob `publicBlobFor` derives from the built key (`sshKeyParse.ts:135-145`). `parseSshPrivateKey` compares after `describeKey`, so the comparison uses the same derivation the agent publishes.
3. One signature over a fixed message, made with the built key, verifies under the built key's public half. For RSA this ties `d` to the `n` and `e` that are published. *Why a third check:* it does not depend on what a library checks at import (§2.4).

The agent advertises only the derived blob, as today; the header is never published. *Why refuse a mismatch instead of ignoring the header:* `ssh-keygen -lf` and `ssh -i` read the header, so a file whose halves differ shows one fingerprint there and another here.

**D8 — A refusal is a fixed sentence.** No byte of the file is in it: no offset, no comment, no number of the key. The two exceptions are the key count (a number) and the type name, shown only when it is 1 to 64 characters of `a-z 0-9 @ . _ -` (otherwise "this key type"). Each sentence says what to do: *copy the whole key file again, from the BEGIN line to the END line* for a damaged text; *do not use this file — export the key again where it was made* for a public half that does not match. The decoded bytes and the DER the reader builds are overwritten with zeros before it returns, on every path. That is best effort and the docblock says so: the stored text, the `KeyObject` and the big integers of rule 10 cannot be wiped (the limit `sshAgentKeys.ts:65-69` already states).

**D9 — What does not change.** The PEM branch (`sshKeyParse.ts:193-197`) and everything after the `KeyObject` are not edited: a PKCS#8, PKCS#1 or SEC1 key gives the same public blob, fingerprint, public line and signatures as before. The generator keeps writing PKCS#8. No stored key is converted or rewritten: the vault keeps the text the person pasted, so export, share, *Install SSH Key to System* and `ssh -i` hand back the same bytes.

## 4. What changes for a person, through the one road

| Where | Before | After |
|---|---|---|
| *Add to SSH Agent*, the startup sweep, the re-read after a sync or a replace (C1), and the WSL relay behind them | An OpenSSH-format key is refused | It is served |
| The same, for an entry under an entry PIN | Refused after the PIN was typed | Served after the PIN; without a click, the PIN sentence as today |
| *Copy Git Signing Config* for a key that is not loaded (C2) | A warning with the refusal | The signing lines |
| The form's Generate (C3, C4) | PKCS#8 | Unchanged |
| A key under its own passphrase | Refused; the advice edits the person's file | Refused; the advice works on a copy (D3) |
| Connect over SSH, export, share, install to `~/.ssh` (§2.2) | Work | Unchanged |

## 5. Build order

0. **Measure the extension host.** A throwaway script builds the three DER shapes of D6 from numbers Node generates, imports them, signs and verifies; it runs under the installed VS Code's own runtime (`ELECTRON_RUN_AS_NODE=1` with the VS Code executable, started from Windows). Record the Electron and Node versions and the three answers in `research/module_tests.md`. A refused shape changes D6 before any product code.
1. **The scan** (§6.1), red on today's tree where it must be.
2. **The rig** (`test/openSshKeyRig.ts`) and its proof against the real tool (§6.2 R8).
3. **The red rows** of §6.2 and §6.3, watched failing, with the failure messages kept for the summary.
4. **The reader** (`sshKeyOpenSsh.ts`) and the branch in `readPrivateKey`; the two exports and the constant of D5 deleted; the docblock of `sshKeyParse.ts:5-35` rewritten to what is now true.
5. **The four old tests** of the refusal replaced (§6.5).
6. **The itest section** (§6.6).
7. **The documents** (§7), the help test with them.
8. Own review of the whole diff; the code round; the pull request.

## 6. Test plan

No key material is committed. Every key is generated when the test runs, in an owned folder (`ownedFile` / `ownedDir` of `scripts/lib/leftovers.cjs`), by `ssh-keygen` started as a program with arguments and a timeout, never through a shell.

**Where `ssh-keygen` is missing.** The house rule of `test/hostKeyWords.test.ts:197`: locally the test skips with the reason `no ssh-keygen on the PATH`; where `CI=true` nothing skips, so a missing tool fails. One more test fails on CI when the tool is absent (as `test/noConnectionSharing.test.ts:89`). `test/hostKeyPin.test.ts:76-80` returns without a word when the tool is missing; that file is not this plan's.

### 6.1 The scan (`test/sshKeyRoadScan.test.ts`, written first)

Over the whole text of every shipped source file, each match as `file:line`, with an allow-list keyed by file and exact line, a stale-entry test and a self-check that finds a planted case (the machinery of `test/launchRoadScan.test.ts`):

- S1: every `createPrivateKey(` call, matched across lines. Allowed: `sshKeyParse.ts` (the PEM branch), `sshKeyOpenSsh.ts`, `shareSignature.ts`, `orgEscrowCrypto.ts`.
- S2: `sshKeyOpenSsh` is imported by `sshKeyParse.ts` only.
- S3: the literal `openssh-key-v1` appears in `sshKeyOpenSsh.ts` and `hygiene.ts` only. Red today: `sshKeyParse.ts:102`.

### 6.2 Red rows: real `ssh-keygen` output (`test/sshKeyOpenSshReal.test.ts`)

| # | Row | Red today because |
|---|---|---|
| R1 | `ssh-keygen -t ed25519 -N ''`: parsed | the format is refused |
| R2 | `-t rsa -b 2048`, `3072`, `4096`: parsed | the same |
| R3 | `-t ecdsa -b 256`, `384`, `521`: parsed | the same |
| R4 | For each key of R1 to R3: the public blob equals the blob in the `.pub` file `ssh-keygen` wrote, and the fingerprint equals `ssh-keygen -lf` | the same |
| R5 | Ed25519 with comments of 0 to 7 bytes: all parsed. Eight comment lengths in a row pass through every padding length, 0 to 7 (§2.4) | the same |
| R6 | Two roads agree, for RSA and ECDSA: a copy converted by `ssh-keygen -p -m PKCS8` and read by the PEM branch gives the same public blob and fingerprint as the original read by the new reader, and for RSA the same signature bytes over the same data. **Not for Ed25519:** measured 2026-12-06 with `ssh-keygen` of OpenSSH 10.2p1, `-p -m PKCS8` ends with code 0 and leaves an Ed25519 file in the OpenSSH format (RSA and ECDSA become `-----BEGIN PRIVATE KEY-----`) | the same |
| R6e | The same for Ed25519, by a form built apart from the reader: the 32 seed bytes sit at byte 161 of every unencrypted Ed25519 file; the test puts them behind the fixed PKCS#8 prefix, and the PEM branch reads that. Same public blob, fingerprint and signature bytes as the original read by the new reader | the same |
| R6n | On every platform, with no `ssh-keygen`: a key pair Node generates, as PKCS#8 PEM through the PEM branch and as a rig-made container through the new reader, for all five types: same public blob and fingerprint; same signature bytes for Ed25519 and RSA | the same |
| R7 | The file with CR LF line ends, without its final newline, and with its body on one line: parsed, same fingerprint | the same |
| R8 | The rig is not agreeing with itself: `ssh-keygen -y -f` reads a rig-made file of each type and prints the public key the reader derives | the rig does not exist |
| R9 | `ssh-keygen -N 'x'`: refused with the passphrase sentence, which names a copy and no `-m PKCS8`. The advice then works: the copy after `ssh-keygen -p -P x -N ""` is read, with the fingerprint of the original's `.pub` | the old sentence names the file |

### 6.3 Red rows: damaged files (`test/sshKeyOpenSsh.test.ts`, built with the rig, run on every platform)

The rig builds a container from a key pair Node generates, with every field replaceable. Each row asserts a refusal, the sentence family, that nothing threw, and that the reason holds no 16-character run of the file's body.

| # | Damage |
|---|---|
| M1 | **Truncated:** the container cut at every byte length from 0 to its length minus 1 |
| M2 | **Trailing bytes:** after the private section; a further block after correct padding; text after the END line; text before the BEGIN line; two armours |
| M3 | **Bad check number:** the two differ |
| M4 | **Key count** 0, 2 (with two real keys) and `0xffffffff` |
| M5 | **Wrong padding:** `1, 2, 4`; zeros; a section whose length is not a multiple of 8; 256 bytes |
| M6 | **Mismatched public:** the header of another key of the same type; of another type; inside the section, another Ed25519 public half, another ECDSA point, another RSA modulus |
| M7 | **Unknown type:** `ssh-dss`, and the security-key type `sk-ssh-ed25519` at `openssh.com`; a type name with a line break, and one of 300 characters — neither is echoed |
| M8 | **Encrypted:** cipher `aes256-ctr` with kdf `bcrypt` (the passphrase sentence); cipher `none` with kdf `bcrypt`, and `none` with kdf options (damaged) |
| M9 | **Lengths:** each length field in turn set to `0xffffffff` and to one more than what remains |
| M10 | **Base64:** a character outside the alphabet, `=` in the middle, surplus bits in the last character |
| M11 | **Numbers:** Ed25519 halves of 31, 63 and 65 bytes, and a private half whose tail is not the public; ECDSA with another curve's name, a point of the wrong length or first byte, `d = 0`, `d = n`; RSA with `n ≠ p·q`, a changed `iqmp`, a changed `d`; an mpint with a surplus zero and a negative one |
| M12 | **Every single-byte change** of one Ed25519 container (each byte in turn, plus 1), judged by the parsed result: nothing throws, and a change that is still accepted gives the original public blob. What may stay accepted is only a change to the ignored comment or to where it ends; a change that gives another key, or no valid container, is refused |
| M12a | **The accepted case, by itself:** a container with exactly one byte of padding, its comment length raised by one. The comment now ends one byte later and the padding is empty, which rule 7 allows: accepted, with the original public blob |
| M13 | **Too large:** text past 64 KiB, refused before decoding |

Beside the table, where `ssh-keygen` is present: each damaged file is also given to `ssh-keygen -y -f`, and a test holds the list of rows the real tool accepts while the reader refuses. That list is the written record of "stricter than OpenSSH, on purpose"; a row that joins it without being added fails.

Rows through the agent (`test/sshAgentManager.test.ts`, with the world of `test/sshAgentWorld.ts`): A1 an OpenSSH key loads and is listed under the entry's name, and no listing or log line holds the key's own comment; A2 the same key under an entry PIN loads through the click opener and is refused with the PIN sentence through the automatic one.

### 6.4 Mutation checks of the code (each must turn a named row red)

Remove in turn: the exact-end check (M2), the check-number compare (M3), the key-count check (M4), the padding check (M5), the header compare of D7.2 (M6), the section compare of D7.1 (M6), the number checks of rule 10 (M11), the canonical-base64 check (M10), the size limit (M13), the comment's absence from the result (A1). A removal that leaves the suite green means a row is missing; write it first.

### 6.5 Guard rows, and the tests that change

- Green before and after, unedited: every PEM test of `test/sshKeySign.test.ts` (Ed25519, RSA with each flag, the three curves, the unsupported type, the empty value), `test/formGenerate.test.ts`, `test/secretGenerator.test.ts`.
- Replaced: the four tests at `test/sshKeySign.test.ts:218-258`, which assert the refusal this plan removes, and `OPENSSH_HEADER` (`:213-216`). `:250-258` becomes the encrypted row of M8.
- Renamed: `test/sshKeySign.test.ts:134-144` is called *an openssh-key-v1 private key … is read* and reads a PKCS#8 key. It gets the name of what it tests.
- `:179-182` (garbage in an OpenSSH armour is refused, not thrown) stays and now meets rule 3.

### 6.6 The itest leg (`scripts/itestOpenSshKeys.cjs`, section 12 of `scripts/ssh-agent-itest.cjs`)

On every platform the itest runs on, with the real `SshAgentManager` and the storage stub the other sections use (`itestStorage`, `scripts/ssh-agent-itest.cjs:374-382`), holding the file `ssh-keygen -t <type> -N ''` just wrote — Ed25519, RSA 3072 and ECDSA 256:

1. `load` answers `ok`, and its fingerprint is the one `ssh-keygen -lf <file>.pub` prints.
2. `ssh-add -l` lists that fingerprint, with the entry's name and not the key's comment.
3. `ssh-keygen -Y sign` through the agent produces a signature, after one answered prompt.
4. `ssh-keygen -Y verify` accepts it against an `allowed_signers` line built from the `.pub` file **`ssh-keygen` wrote**, not from the line the product derived.
5. A key written with `-N 'x'`: `load` refuses with the passphrase sentence, and `ssh-add -l` does not list it.

Red before step 4 of §5: leg 1 fails with the old refusal.

### 6.7 What the tests do not prove

- The extension host: unit tests and the itest run on plain Node. Step 0 measures the import shapes there once; the owner's key, served by an installed build, is the observation that closes the issue (§10).
- Files from other writers (PuTTYgen, a password manager's export, a library). Only `ssh-keygen` output and the rig are tested. A real file that is refused is a defect to bring back with the tool's name, never with the file.
- Timing: the checks of rule 10 and the two CRT values of D6 use JavaScript big integers, which are not constant-time. They run once per load, on the person's machine, on a value no caller chooses or repeats. Accepted, and written in the reader's docblock.

## 7. Documents

| Document | Change |
|---|---|
| Help, `ssh-agent` article, all five (`helpEn.ts:183`, and the same key in `helpDe.ts`, `helpEs.ts`, `helpRu.ts`, `helpUk.ts`) | One paragraph in `setup`, English as the source: the agent reads a key as `ssh-keygen` writes it (`-----BEGIN OPENSSH PRIVATE KEY-----`) and PEM keys, Ed25519, RSA and ECDSA; a key under its own passphrase is not served, with the copy-first steps of D3 and *Protect with a PIN…*. Button and command names stay English; Russian and Ukrainian say «сейф» for the vault |
| `test/sshAgentHelp.test.ts` | H3: every language names `BEGIN OPENSSH PRIVATE KEY` and `ssh-keygen -p -N`; the new Russian and Ukrainian paragraphs say «сейф»; no language and no shipped text keeps `-m PKCS8` or "cannot read" for the format (a scan with a self-check, as that file's other rows) |
| The old refusal | `OPENSSH_FORMAT_REASON` deleted; `PASSPHRASE_REASON` replaced by the sentence of D3 |
| `src_vs_code/README.md:381-383` | The passphrase bullet: refused, the steps on a copy; one sentence that OpenSSH-format keys are served |
| `src_vs_code/CHANGELOG.md`, `[Unreleased]` | **Added:** the agent serves keys in the OpenSSH format (#440), with what is checked. **Changed:** the passphrase advice works on a copy |
| `research/module_extension.md` | The agent's decision table (`:6346-6363`): a row for the reader (D2, D5, D7) and the passphrase row (`:6363`) rewritten; `:6344` names the new file; `:187-188` no longer says the agent cannot parse the format |
| `research/architecture.md:503-504` | The same sentence about the Windows client route, made true |
| `research/module_tests.md` | The catalogue rows of `ssh-agent-itest.cjs` (`:41`, `:282`) gain section 12; a section for this plan: the rows, the RED messages, step 0's measurement |
| `todo/PLAN_connect_in_a_remote_window.md:697-698` | Not changed: a dated measurement in another plan |

## 8. What this plan does not do

- Open a key under a passphrase (D3, Q1), or the old encrypted PEM shapes, which the PEM branch answers as today.
- Use, show or store the key's comment (D4).
- Check a pasted key on Save (Q4), convert stored keys (D9), or change what the generator writes.
- Serve DSA, security-key, certificate or XMSS keys.
- Change `hygiene.ts` (Q5) or the silent return in `test/hostKeyPin.test.ts`.
- Add anything that grows: no table, cache, file or process.

## 9. Open questions, each with a default

| # | Question | Default |
|---|---|---|
| Q1 | Should the agent open a key under its own passphrase one day? | No. If wanted, a plan of its own: the prompt, the three loads that cannot prompt, and where `bcrypt_pbkdf` comes from |
| Q2 | Use the key's own comment anywhere (for example as a suggested entry name on import)? | No (D4) |
| Q3 | Padding longer than 7 bytes: accept (up to 255, the bytes still 1, 2, 3, …) or refuse as not minimal? | Accept. `ssh-keygen` writes 0 to 7 (§2.4), but another honest writer may add a whole block, and refusing a key `ssh` reads is this issue again. The bytes are fixed, so they carry nothing |
| Q4 | Should Save warn when a pasted key cannot be served by the agent? | No. Such a key is still right for `ssh -i` (a key under a passphrase, for one). A hint beside the field is a separate, small change |
| Q5 | `hygiene.ts` reads the cipher name with its own five lines. Share the new reader's header step? | Leave it. It answers another question about other files and fails the other way on purpose; S3 keeps a third reader from appearing |
| Q6 | A sentence of its own for a security-key (`sk-…`) file? | No: the sentence that lists the five supported types |
| Q7 | Step 0 starts the installed VS Code's executable as a script runner on the owner's Windows. Who runs it? | The implementing session, once, with nothing written outside its owned folder. If that is not wanted, the owner's hand check of §10 is the only observation of the extension host |

## 10. Definition of Done

- [x] Step 0's three answers are in `module_tests.md`, with the versions.
- [x] The scan, R1 to R9, M1 to M13 and H3's positive rows were watched red before the reader, and green after; A1, A2, the itest section and H3's scan row were not (Deviations 4). `module_tests.md` has the messages.
- [x] Every mutation check of §6.4 turned its row red (`module_tests.md` names the rows).
- [x] `npm run typecheck`, `npm test` and `npm run itest:ssh-agent` green at lowered priority, under a memory cap of 4 GB; lint green with no new exemption and no entry in `.size-baseline.json`.
- [x] The list "stricter than OpenSSH, on purpose" (§6.3) is in `module_tests.md` as the test printed it.
- [x] No key material in the diff: the lines of `git diff origin/main` that hold `PRIVATE KEY-----` are the armour lines the reader, the rig, the tests and the texts name, each read by eye.
- [x] The documents of §7, in the same branch. The one Mermaid node that changed is a label.
- [x] The `coai` plan round reached a verdict that advances before step 0 (one reviewer, two findings, both accepted). The code round ran on the committed branch (one reviewer, three findings), and a separate security review of the reader after it (four findings); all accepted and applied (Deviations 13 and 14). A second reviewer answered in neither `coai` round.
- [ ] Released as an extension release: not yet. Nothing shipped; the branch is not pushed.
- [ ] The owner's key "server key 2" is served by the installed build: *Add to SSH Agent* answers with a fingerprint equal to `ssh-keygen -lf` of its public half. Until then the issue stays open.
- [x] This plan promoted to `research/` with its deviations; `node .agents/conventions/tools/plan-lifecycle.mjs` clean.

## Deviations

1. **The reader exports two names, not one (D5).** `readOpenSshPrivateKey`, and `notServedReason`: the sentence for a key type the agent does not serve, so that it exists once for both formats. `unsupportedReason` in `sshKeyParse.ts` now calls it — one line on the PEM side, with the same text as before (the PEM test of the unsupported type pins it). The reader's result carries the header's public blob as `headerBlob`.
2. **The scan counts per file (§6.1).** S1 holds how many `createPrivateKey(` calls each of the four files has, not an exact line each; the reader has one call, for all three shapes. S3 also matches the literal in a comment between backticks, so the docblock of `sshKeyParse.ts` does not spell it.
3. **Where A1 and A2 are (§6.3).** A1 is `test/sshAgentManagerOpenSsh.test.ts`, a new file (`sshAgentManager.test.ts` is near the size limit). A2 is in `test/pinClickPaths.test.ts`, where the real vault and the PIN door already are. A1 also reads the public line through `parsedKey`, the door `load` uses: the manager lists `details.name`, so a comment that reached only the public line would not show in a listing.
4. **Not every row was red before the reader (§5, §10).** The scan, R1 to R9, R6n, M1 to M13 and H3's two positive rows were. A1, A2 and the itest section were written after the reader; their red was shown against a compiled reader that reads nothing (the itest: six checks failed). H3's scan row was green when written, because the old sentence was already deleted.
5. **The "stricter than OpenSSH" list is the decided rows, not the observed ones (§6.3).** It holds eleven rows; OpenSSH 10.2p1 read five of them. A listed row that an `ssh-keygen` also refuses is no failure, because versions differ; a row the tool reads that is not listed fails. `module_tests.md` has the five.
6. **The limit on padding is no check of its own.** Padding counts 1, 2, 3 …, and no byte holds 256, so 255 bytes is the most there can be; a separate check for it was dead code and is gone. Row Q3 reads 255 bytes and refuses 256 and 259.
7. **A type the agent does not serve is named from a closed list, or not at all** (D8 allowed a name that looks like one): `ssh-dss` is *dsa keys*, the word the PEM road has; the two security-key types are *security-key (FIDO) keys*; every other name is *such keys are not supported by this agent (…)*. The file chooses a type name's bytes, so none is repeated.
8. **The stories document was written after the code**, at the code round, not when the epic started: [PLAN_agent_reads_openssh_keys_E1.md](PLAN_agent_reads_openssh_keys_E1.md).
9. **`hygiene.ts` has one changed comment** (§8 said the file is not changed): the comment named `isEncryptedOpenSsh`, which is deleted. Its code is as it was.
10. **`CHANGELOG.md` also has a Removed entry**, for the conversion advice (§7 named Added and Changed).
11. **An older measurement is contradicted.** A test comment of 2026-09 said `ssh-keygen -p -m PKCS8` turns an Ed25519 key into `-----BEGIN PRIVATE KEY-----`. Measured 2026-12-06: OpenSSH 10.2p1 (Ubuntu) and OpenSSH for Windows 9.5p2 both end with code 0 and leave the file in the OpenSSH format. Other builds were not tried; the row that covers it passes whichever format is left.
12. **Step 0 ran on the owner's Windows** (Q7's default): the script was fed on standard input to the installed VS Code's executable, left no file there, and is not in the tree. It measured the import shapes, not the product.
13. **The code round changed three things** (one reviewer, three findings, all accepted). The passphrase sentence shows the command with a quoted example path, `-f "id_ed25519-copy"`, and says the path of the copy goes in its place: the first form, `-f <the copy>`, pasted into a shell is a redirection (D3 above quotes the sentence as it is now). The itest section starts `ssh-keygen -Y verify` through the main script's `run`, which gained an `input` for the child's stdin. And deviation 8.
14. **The security review of the reader added rules to D2** (one reviewer, four findings, all accepted; deviations 6 and 7 are two of them). An RSA key's numbers could belong together and still be no key to sign with: both exponents 1, a modulus of 512 bits, a file whose exponent of thousands of bits kept `crypto.sign` busy for seconds. Now, before any key is built: the modulus is 1024 to 16384 bits long (a key outside it is told its length), the public exponent is odd, at least 3 and below 2^33, `d < n`, `iqmp < p`, and each prime is at most 8 bits shorter than half of the modulus. A number longer than 2049 bytes has a sentence of its own. So D8's list of sentences has two more. Not checked: that `p` and `q` are primes. **The PEM road has none of these bounds and is not changed here:** measured on Node (OpenSSL 3.5.9), a PEM key with both exponents 1, with an exponent of 34 or 2048 bits, of 512 or 768 bits, or with `d ≥ n` is read and signs; in the extension host (BoringSSL) the import of the same numbers refuses all of those but the two short keys. Bounding the PEM road is a change of its own, with its own decision on keys that work today.

## Changes

None after approval. The two findings of the plan round were applied before step 0 and are in the text above: R6 runs for RSA and ECDSA only, with R6e and R6n beside it, and the old advice is deleted (finding 0); M12 is judged by the parsed result, with M12a for the one accepted case (finding 1).

## Epics

**E1 — the reader on the one road.** Goal: §1. Scope: §5 steps 0 to 8. Depends on: nothing; no other open plan touches `sshKeyParse.ts`. Done when: §10. Cornerstones, each a security judgement: the reader's rules (D2) with the number checks, the proof that the public half is the private key's own (D7), and what a refusal may say (D8). Stories: [PLAN_agent_reads_openssh_keys_E1.md](PLAN_agent_reads_openssh_keys_E1.md) — E1.0 to E1.8; the cornerstone is E1.4.
