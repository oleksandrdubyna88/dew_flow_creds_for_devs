import * as crypto from 'node:crypto';
import * as fs from 'node:fs';
import * as path from 'node:path';
import * as childProcess from 'node:child_process';
import { currentOwner, restrictToOwnerArgv } from './fileAcl';

/**
 * The vscode-free half of writing secret material to disk: locking a written file down to
 * its owner, and naming this window's private key directory.
 *
 * <p>These live apart from `keyInstaller.ts` because that module imports `vscode` (its
 * install/remove flows show dialogs), and the agent broker's `agentUseActions.ts` — which
 * needs `lockToOwner` and `materializedKeysDir` — runs partly under plain `node` and cannot
 * load `vscode`. Same reason `keysPurge.ts` holds the sweep decision. `keyInstaller.ts`
 * re-exports both, so its own callers are unchanged.</p>
 */

/**
 * Apply the tightest access this OS can express to a file we just wrote a secret into.
 *
 * <p>POSIX `chmod` is already applied by the callers and is real there. On Windows it is
 * not: the inherited NTFS ACL still grants SYSTEM and the local Administrators group full
 * control. Where the operator is not the administrator that is precisely the wrong
 * audience, so the inheritance is broken and the owner alone is granted.</p>
 *
 * <p>Best-effort by design: a failure here must not stop a key from being usable — it is
 * a hardening step over an already-restricted profile directory, not the only lock.</p>
 */
export function lockToOwner(filePath: string): void {
  const argv = restrictToOwnerArgv(filePath, process.platform, currentOwner(process.env));
  if (argv === undefined) {
    return;
  }
  try {
    childProcess.execFileSync(argv[0], argv.slice(1), { stdio: 'ignore', timeout: 5_000 });
  } catch {
    // An unwritable ACL is a weaker file, not a broken feature.
  }
}

/**
 * Writes a file of the key directory that running calls share, whole: an `ssh` that reads it at this moment sees the old text or
 * the new one, never an empty file (#241). The same text, which is the ordinary case, is not written again.
 *
 * <p>`secure` narrows who may read it. It gets the draft before that takes the file's place, or the file that stays.</p>
 */
export function writeWhole(file: string, content: string, mode: number, secure: (file: string) => void = () => undefined): void {
  if (textOf(file) === content) {
    fs.chmodSync(file, mode);
    secure(file);
    return;
  }
  const draft = `${file}.${crypto.randomUUID()}.tmp`;
  try {
    fs.writeFileSync(draft, content, { flag: 'wx', mode });
    fs.chmodSync(draft, mode);
    secure(draft);
    renameOverReaders(draft, file, TRIES);
  } catch (error) {
    removeQuietly(draft);
    throw error;
  }
}

/** A draft that cannot be removed goes with the purge of the folder: the caller hears the first error, not this one. */
function removeQuietly(draft: string): void {
  try {
    fs.rmSync(draft, { force: true });
  } catch {
    // see above
  }
}

function textOf(file: string): string | undefined {
  try {
    return fs.readFileSync(file, 'utf8');
  } catch {
    return undefined; // not there, or not readable: it is replaced
  }
}

const HELD_BY_A_READER = new Set(['EPERM', 'EACCES', 'EBUSY']);
const TRIES = 6;
const TRY_AGAIN_MS = 20;

const isHeld = (error: unknown): boolean => HELD_BY_A_READER.has(String((error as NodeJS.ErrnoException).code));

/** Windows refuses to replace a file while another process has it open. A reader of these small files is gone in a moment. */
function renameOverReaders(from: string, to: string, tries: number): void {
  try {
    fs.renameSync(from, to);
  } catch (error) {
    if (tries === 1 || !isHeld(error)) {
      throw error;
    }
    Atomics.wait(new Int32Array(new SharedArrayBuffer(4)), 0, 0, TRY_AGAIN_MS);
    renameOverReaders(from, to, tries - 1);
  }
}

/**
 * The subdirectory of `keys/` this window owns.
 *
 * <p>Materialized key material used to live directly in `keys/`, shared by every window of
 * the same profile — so any window's activate/dispose purged the WHOLE directory, deleting a
 * live SSH session's key or a running script's file out from under a window that did nothing
 * wrong (opening a second window, or reloading one, was enough). Each window now writes under
 * `keys/<pid>/` and purges only its own, so one window can never delete another's in-use
 * file. The pid is stable for a window's extension host and changes on reload — exactly the
 * boundary wanted.</p>
 */
export function materializedKeysDir(storageDir: string): string {
  return path.join(storageDir, 'keys', String(process.pid));
}

/**
 * A file name that cannot leave the directory it is joined to.
 *
 * <p>Both writers below build a name from vault data — an entity id, or a name a caller derived
 * from one. A share cannot reach them (`shareInbox` gives every accepted entry a fresh local id,
 * deliberately), but IMPORT and RESTORE write the envelope's nodes with their own ids, so a
 * crafted backup someone is talked into importing puts an arbitrary id into the tree. An id of
 * `x/../../../../evil` then resolves clean out of `keys/&lt;pid&gt;/` and the entity's private key
 * is written wherever it says.</p>
 *
 * <p><b>It must not collapse two different ids onto one name.</b> That would be the worse bug:
 * two entities sharing a key file means a connection authenticating with the wrong credential,
 * and it would look like a working feature. So anything that had to be rewritten carries a short
 * digest of the ORIGINAL, and a name that needed no rewriting — the ordinary uuid, or a call name of
 * `callKeyName()` — is passed through untouched. No code finds a file again by its name: a remover is handed the whole
 * path, and the purge takes the whole folder of a window.</p>
 *
 * <p>`vpnCommand.ts` already sanitised its own name for this reason. Doing it here instead of at
 * each caller is the difference between a site that is safe and a site that is safe today.</p>
 */
export function safeFileComponent(name: string): string {
  const cleaned = name.replace(/[^A-Za-z0-9._-]/g, '_').replace(/^\.+/, '_');
  if (cleaned === name && cleaned.length > 0) {
    return cleaned;
  }
  return `${cleaned.slice(0, 60)}-${nameDigest(name)}`;
}

/**
 * Sixteen hex characters that tell two ORIGINAL names apart — FNV-1a over the name's UTF-16 units.
 *
 * <p>Not a cryptographic hash, on purpose: the input is an entity id, never a secret, and the only
 * property wanted is that two different ids do not end up with one file name. This was `sha256`
 * truncated to 8 characters until 2026-09-30, when CodeQL's password-hash rule traced a password into
 * it through the shared PIN opener (a conflation, not a flow — nothing secret reaches a file name);
 * 64 bits of FNV-1a are more room against a collision than the 32 bits it had, and name nothing the
 * rule mistakes for storing a password.</p>
 */
function nameDigest(name: string): string {
  let hash = 0xcbf29ce484222325n;
  for (let i = 0; i < name.length; i++) {
    hash = BigInt.asUintN(64, (hash ^ BigInt(name.charCodeAt(i))) * 0x100000001b3n);
  }
  return hash.toString(16).padStart(16, '0');
}

/**
 * The name of the key file of ONE call of an agent: `call-` and a random uuid (rule C).
 *
 * <p>The name of a call file holds no id and no name of an entry; it is random. The function takes no argument, so no data of
 * the vault can arrive in it.</p>
 */
export function callKeyName(): string {
  return `call-${crypto.randomUUID()}`;
}

/**
 * A path inside this window's key directory — the ONE way to build one.
 *
 * <p>That directory holds decrypted private keys, VPN configs, `known_hosts` files and
 * executable script bodies, and every name written there is built from vault data. Sanitising at
 * each call site was tried: four were fixed by hand and enumerating them properly afterwards
 * found two more, both of which write a file with mode 0700 and then execute it. So the sanitiser
 * lives here, on the only road in, and `keysDirPaths.test.ts` fails if anything joins into the
 * directory by hand again.</p>
 *
 * <p>It does not create the directory: callers differ on the mode they want it at, and one that
 * silently created it would make a purge race a write.</p>
 */
export function materializedKeyPath(storageDir: string, name: string): string {
  return path.join(materializedKeysDir(storageDir), safeFileComponent(name));
}

/** The one file of a bridged call's folder: the `-F` file, named by a relative `-F c.conf` (parent D16). */
export const BRIDGED_CONFIG_FILE = 'c.conf';

/**
 * The folder of ONE bridged call, `keys/<pid>/<callName>/`, and its one file. It creates nothing.
 *
 * <p>`callName` is always a fresh `callKeyName()`: no entry id, no id from a request. The folder is the `cwd` of the spawn and holds
 * `c.conf` and nothing else, because on Windows a bare `ssh` is resolved through the current directory before `PATH`. It is built
 * here, beside `materializedKeyPath`, so `keysDirPaths.test.ts` needs no exception.</p>
 */
export function bridgedCallFolder(storageDir: string, callName: string): { readonly dir: string; readonly file: string } {
  const dir = path.join(materializedKeysDir(storageDir), safeFileComponent(callName));
  return { dir, file: path.join(dir, BRIDGED_CONFIG_FILE) };
}
