import * as fs from 'node:fs';
import type { SignOrigin } from './sshAgentProtocol';
import { AgentKey } from './sshAgentServer';
import { ParsedSshKey, parseSshPrivateKey } from './sshKeyParse';
import { materializedKeyPath } from './materializedKeys';
import type { OpenedSecret } from './secretOpener';
import { pinFieldRefusal } from './pinGate';
import type { StoredSecret } from './storedSecret';
import { signForAgent } from './sshAgentSign';

/**
 * What the SSH agent's manager keeps about the keys it serves and the files around them (#197, E3.3: moved out of
 * `sshAgentManager.ts`, which the longer windows brought to its size limit). `vscode`-free, no state: the manager owns
 * the map of loaded keys; this holds the shape of one, the parse of a stored one and the tidy-up of the socket file.
 */

/**
 * Best-effort removal of the POSIX socket file. Windows named pipes have no file to remove,
 * and on POSIX the directory `purgeMaterializedKeys` sweeps covers it anyway — this just makes
 * the common case tidy rather than waiting for the next activate.
 */
export function removeSocketFile(storageDir: string): void {
  if (process.platform === 'win32') {
    return;
  }
  try {
    fs.rmSync(materializedKeyPath(storageDir, 'agent.sock'), { force: true });
  } catch {
    // best effort — the purge covers it
  }
}

/** The opened key, parsed — or the reason it cannot be served, in the words the person is told. */
export function parsedKey(content: string | undefined, name: string): { ok: true; key: ParsedSshKey } | { ok: false; reason: string } {
  if (content === undefined || content.trim().length === 0) {
    return {
      ok: false,
      reason: `"${name}" has no private key stored in the vault. Open Edit and paste it, or point the entity at a key file (which the agent cannot serve).`,
    };
  }
  const parsed = parseSshPrivateKey(content, name);
  return parsed.ok ? { ok: true, key: parsed.key } : { ok: false, reason: `"${name}" cannot be served: ${parsed.reason}` };
}

/**
 * The opened stored key, parsed — a stop (a refusal, a declined PIN) comes back as its own reason, marked `pin` when the entry
 * or the value read is under an entry PIN (`pinFieldRefusal`, the automatic opener's own test): the key is not broken, it needs its PIN.
 */
export function keyFromOpened(
  opened: OpenedSecret,
  owner: { readonly name: string; readonly pinProtected?: boolean },
  stored: StoredSecret | undefined,
): { ok: true; key: ParsedSshKey } | { ok: false; reason: string; pin?: true } {
  if (opened.kind !== 'stopped') {
    return parsedKey(opened.value, owner.name);
  }
  return pinFieldRefusal(owner, stored) === '' ? { ok: false, reason: opened.reason } : { ok: false, reason: opened.reason, pin: true };
}

/**
 * The signing half of one served key: `sign` until `revoke`, and a logged refusal after it. The revoked
 * handle lets go of the parsed key too, so an object kept past its life holds no material to misuse.
 * The server's own "could not sign (unsupported request)" cannot say this — `signForAgent` also returns
 * `undefined` for a key or a flag it cannot sign.
 *
 * <p><b>What this does NOT do — a memory limit, stated.</b> After unload, replace or dispose the key
 * object cannot sign and drops its reference to the parsed key. But the parsed key (a Node `KeyObject`)
 * and the PEM text read from SecretStorage stay in the heap until the garbage collector runs: a
 * `KeyObject` cannot be zeroed and a JS string cannot be overwritten. That is weaker than
 * `vaultKeys.lock()`, which wipes a Buffer the extension owns, and it is so by construction.</p>
 */
export function signingFor(key: ParsedSshKey, name: string, log: (line: string) => void): Pick<LoadedKey, 'sign' | 'revoke'> {
  let material: ParsedSshKey | undefined = key;
  return {
    sign: (data, flags) => {
      if (material === undefined) {
        log(`refused to sign with "${name}": the key was removed or replaced`);
        return undefined;
      }
      return signForAgent(material, data, flags);
    },
    revoke: () => {
      material = undefined;
    },
  };
}

export interface LoadedKey extends AgentKey {
  accountId: string;
  publicLine: string;
  /**
   * Which load of this entity this object is (#197, I2): a number from `serve`, never reused. A window is
   * granted to one generation and covers no other, so a key re-loaded under the same id inherits nothing.
   */
  generation: number;
  /**
   * Whether the entry was PIN-protected when this key was loaded (#257). A tree event that finds the entry under a PIN it was
   * not loaded under makes the key read again with the details as they now are — another window's apply can write a key in
   * the clear and protect its entry, and this window hears the slot before the tree.
   */
  pinProtected: boolean;
  /**
   * End this object's right to sign, for good (#197, I1). Called when the key is unloaded, replaced by a
   * later `load` of the same entity, or the manager is disposed — so a holder that kept the object (a
   * prompt that was open meanwhile) cannot sign with it, whatever it was answered. By object, never by
   * public bytes: a replacement with identical bytes is a different object and revokes the old one.
   */
  revoke(): void;
}

/** A served key as the rest of the extension may see it: nothing that can sign. */
export interface ServedKey {
  readonly accountId: string;
  readonly entityId: string;
  readonly name: string;
  readonly fingerprint: string;
  readonly publicLine: string;
  /** When the last request marked as forwarded (#271) came for this key; absent: none did since it was loaded. */
  readonly forwardedAt?: number;
}

/**
 * The time of the last forwarded request of each served key (#468), kept by the key OBJECT: a key that is unloaded or loaded again is
 * another object, so the mark goes with the old one.
 */
export class ForwardedMarks {
  private readonly at = new WeakMap<LoadedKey, number>();

  note(key: LoadedKey, origin: SignOrigin, asked: Date): void {
    if (origin === 'forwarded') {
      this.at.set(key, asked.getTime());
    }
  }

  served(key: LoadedKey): ServedKey {
    const { accountId, entityId, name, fingerprint, publicLine } = key;
    return { accountId, entityId, name, fingerprint, publicLine, forwardedAt: this.at.get(key) };
  }
}
