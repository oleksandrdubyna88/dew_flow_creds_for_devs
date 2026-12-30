import * as crypto from 'node:crypto';
import { LOCK_SHARE_PREFIX } from './lockRecord';

/**
 * A vault key passed from one VS Code window to another (#464), for a vault that only a security key opens: one touch, not one per window.
 *
 * <p>On demand. The window that needs the key stores a request: a public key made for this one request. A window that holds the vault key
 * and is open under the same stamp stores the vault key SEALED to that public key. The private key never leaves the asking window's
 * memory, so what lies in `SecretStorage` for these seconds opens nothing by itself, now or from an old copy.</p>
 *
 * <p>What it costs: code that can WRITE this extension's `SecretStorage` while a vault is open could ask too. Such code can already read
 * every saved credential there. The key of a vault bound to an organisation's server is never passed (the caller's rule, on both sides):
 * that would go round the server's own check.</p>
 *
 * <p>Pure of `vscode`.</p>
 */
export const ASK_PREFIX = `${LOCK_SHARE_PREFIX}ask.`;
export const BOX_PREFIX = `${LOCK_SHARE_PREFIX}box.`;

/** How long a request waits for an answer. */
export const ASK_FOR_MS = 3_000;
/** A request that ends later than this from now was not made by this code. */
const ASK_AT_MOST_MS = 10_000;

export interface Ask {
  readonly publicKey: string;
  /** A hash of the account's id: the request does not name the account. */
  readonly account: string;
  readonly stamp: string;
  readonly endsAt: number;
}

export interface Box {
  readonly publicKey: string;
  readonly iv: string;
  readonly tag: string;
  readonly sealed: string;
  readonly endsAt: number;
}

export function accountHash(accountId: string): string {
  return crypto.createHash('sha256').update(`creds-for-devs lock share\\0${accountId}`).digest('base64url');
}

function importPublic(text: string): crypto.KeyObject {
  return crypto.createPublicKey({ key: Buffer.from(text, 'base64url'), format: 'der', type: 'spki' });
}

function exportPublic(key: crypto.KeyObject): string {
  return key.export({ format: 'der', type: 'spki' }).toString('base64url');
}

/** The AES key both sides reach: X25519, then HKDF over both public keys, so a box fits one request and one answer. */
function sharedKey(own: crypto.KeyObject, other: string, askKey: string, boxKey: string): Buffer {
  const secret = crypto.diffieHellman({ privateKey: own, publicKey: importPublic(other) });
  const derived = Buffer.from(crypto.hkdfSync('sha256', secret, Buffer.from(`${askKey}.${boxKey}`), 'creds-for-devs lock share v1', 32));
  secret.fill(0);
  return derived;
}

/** What the box is bound to: the request, the account and the stamp. A box moved to any other of them does not open. */
function boundTo(id: string, ask: Ask): Buffer {
  return Buffer.from(JSON.stringify([id, ask.account, ask.stamp, ask.endsAt]));
}

export function sealFor(id: string, ask: Ask, vaultKey: Buffer): Box {
  const pair = crypto.generateKeyPairSync('x25519');
  const publicKey = exportPublic(pair.publicKey);
  const key = sharedKey(pair.privateKey, ask.publicKey, ask.publicKey, publicKey);
  const iv = crypto.randomBytes(12);
  const cipher = crypto.createCipheriv('aes-256-gcm', key, iv);
  cipher.setAAD(boundTo(id, ask));
  const sealed = Buffer.concat([cipher.update(vaultKey), cipher.final()]);
  key.fill(0);
  return { publicKey, iv: iv.toString('base64url'), tag: cipher.getAuthTag().toString('base64url'), sealed: sealed.toString('base64url'), endsAt: ask.endsAt };
}

/** `undefined` for a box that does not open: another request's, a changed one, or no box at all. */
export function openBox(id: string, ask: Ask, privateKey: crypto.KeyObject, box: Box): Buffer | undefined {
  try {
    const key = sharedKey(privateKey, box.publicKey, ask.publicKey, box.publicKey);
    const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(box.iv, 'base64url'), { authTagLength: 16 });
    decipher.setAAD(boundTo(id, ask));
    decipher.setAuthTag(Buffer.from(box.tag, 'base64url'));
    const opened = Buffer.concat([decipher.update(Buffer.from(box.sealed, 'base64url')), decipher.final()]);
    key.fill(0);
    return opened;
  } catch {
    return undefined;
  }
}

function isWhole(value: Record<string, unknown>, fields: readonly string[]): boolean {
  return fields.every((field) => typeof value[field] === 'string') && Number.isFinite(value.endsAt);
}

/** The fields as text and the end as a number, or nothing: what is read here may have been written by anybody who can write the storage. */
function parsed<T>(text: string | undefined, fields: readonly string[]): T | undefined {
  if (text === undefined) {
    return undefined;
  }
  try {
    const value = JSON.parse(text) as Record<string, unknown>;
    return isWhole(value, fields) ? (value as T) : undefined;
  } catch {
    return undefined;
  }
}

const parseAsk = (text: string | undefined): Ask | undefined => parsed<Ask>(text, ['publicKey', 'account', 'stamp']);
const parseBox = (text: string | undefined): Box | undefined => parsed<Box>(text, ['publicKey', 'iv', 'tag', 'sealed']);

export interface KeyPassingPorts {
  readonly secrets: {
    get(key: string): Thenable<string | undefined>;
    store(key: string, value: string): Thenable<void>;
    delete(key: string): Thenable<void>;
    /** Not in the oldest VS Code this extension supports. */
    keys?(): Thenable<readonly string[]>;
  };
  readonly now: () => number;
  /** The stamp this window shares the open vaults under; `undefined` when it is locked or open alone. */
  readonly under: () => string | undefined;
  /** A COPY of the vault key this window holds for the account with this hash, if it may be passed; the caller wipes it. */
  readonly holds: (account: string) => Buffer | undefined;
}

interface Waiting {
  readonly ask: Ask;
  readonly privateKey: crypto.KeyObject;
  readonly fits: (vaultKey: Buffer) => boolean;
  readonly done: (vaultKey: Buffer | undefined) => void;
}

export class KeyPassing {
  private readonly waiting = new Map<string, Waiting>();
  /** Requests of this window that are over: a box that comes later is deleted when its event arrives. */
  private readonly over = new Set<string>();

  constructor(private readonly ports: KeyPassingPorts) {}

  /**
   * Ask the other windows for this account's key. `fits` says whether a key opens the vault file at hand; one that does not is ignored,
   * and the wait goes on. `undefined` when no window answered in time or this window locked.
   */
  async ask(accountId: string, fits: (vaultKey: Buffer) => boolean): Promise<Buffer | undefined> {
    const stamp = this.ports.under();
    if (stamp === undefined) {
      return undefined;
    }
    const id = crypto.randomUUID();
    const pair = crypto.generateKeyPairSync('x25519');
    const ask: Ask = { publicKey: exportPublic(pair.publicKey), account: accountHash(accountId), stamp, endsAt: this.ports.now() + ASK_FOR_MS };
    const answer = this.waitFor(id, { ask, privateKey: pair.privateKey, fits });
    this.ports.secrets.store(ASK_PREFIX + id, JSON.stringify(ask)).then(undefined, () => this.finish(id, undefined));
    const found = await answer;
    void this.forget(id); // the caller does not wait for a storage that is slow
    return found;
  }

  private waitFor(id: string, what: Omit<Waiting, 'done'>): Promise<Buffer | undefined> {
    return new Promise((resolve) => {
      const timer = setTimeout(() => this.finish(id, undefined), ASK_FOR_MS);
      this.waiting.set(id, { ...what, done: (vaultKey) => { clearTimeout(timer); resolve(vaultKey); } });
    });
  }

  private finish(id: string, vaultKey: Buffer | undefined): void {
    const waiting = this.waiting.get(id);
    this.waiting.delete(id);
    this.over.add(id);
    waiting?.done(vaultKey);
  }

  /** This window locked, or closes: every request of it ends without a key. */
  cancel(): void {
    for (const id of [...this.waiting.keys()]) {
      this.finish(id, undefined);
    }
  }

  private async forget(id: string): Promise<void> {
    await Promise.allSettled([this.ports.secrets.delete(ASK_PREFIX + id), this.ports.secrets.delete(BOX_PREFIX + id)]);
  }

  /** An item of the shared lock changed in the storage. */
  async changed(key: string): Promise<void> {
    if (key.startsWith(ASK_PREFIX)) {
      await this.answer(key.slice(ASK_PREFIX.length));
    } else if (key.startsWith(BOX_PREFIX)) {
      await this.received(key.slice(BOX_PREFIX.length));
    }
  }

  private async received(id: string): Promise<void> {
    if (!this.isOwn(id)) {
      return; // sealed for another window
    }
    const box = parseBox(await this.ports.secrets.get(BOX_PREFIX + id));
    if (box !== undefined) {
      await this.take(id, box);
    }
  }

  private async take(id: string, box: Box): Promise<void> {
    const waiting = this.waiting.get(id);
    if (waiting === undefined) {
      await this.forget(id); // it came too late
    } else {
      this.tryBox(id, waiting, box);
    }
  }

  private tryBox(id: string, waiting: Waiting, box: Box): void {
    const vaultKey = openBox(id, waiting.ask, waiting.privateKey, box);
    if (vaultKey === undefined) {
      return;
    }
    // Asked of the disk again: a lock while the box was on its way ends the request without a key.
    if (this.ports.under() === waiting.ask.stamp && waiting.fits(vaultKey)) {
      this.finish(id, vaultKey);
    } else {
      vaultKey.fill(0);
    }
  }

  private async answer(id: string): Promise<void> {
    if (this.isOwn(id)) {
      return;
    }
    const ask = parseAsk(await this.ports.secrets.get(ASK_PREFIX + id));
    if (ask !== undefined && this.current(ask)) {
      await this.answerTo(id, ask);
    }
  }

  private async answerTo(id: string, ask: Ask): Promise<void> {
    const vaultKey = this.ports.holds(ask.account);
    if (vaultKey !== undefined) {
      await this.sealAndStore(id, ask, vaultKey);
    }
  }

  private isOwn(id: string): boolean {
    return this.waiting.has(id) || this.over.has(id);
  }

  private async sealAndStore(id: string, ask: Ask, vaultKey: Buffer): Promise<void> {
    try {
      await this.ports.secrets.store(BOX_PREFIX + id, JSON.stringify(sealFor(id, ask, vaultKey)));
    } catch {
      // a public key that is none, or a storage that failed: the asking window gets no answer and asks its person
    } finally {
      vaultKey.fill(0);
    }
  }

  private current(ask: Ask): boolean {
    const left = ask.endsAt - this.ports.now();
    return left > 0 && left <= ASK_AT_MOST_MS && this.ports.under() === ask.stamp;
  }

  /** A window starts: requests and boxes a closed window left behind go, where VS Code can list them. */
  async sweep(): Promise<void> {
    const keys = (await this.ports.secrets.keys?.()) ?? [];
    for (const key of keys.filter((one) => one.startsWith(ASK_PREFIX) || one.startsWith(BOX_PREFIX))) {
      await this.sweepOne(key);
    }
  }

  private async sweepOne(key: string): Promise<void> {
    const endsAt = parsed<{ endsAt: number }>(await this.ports.secrets.get(key), [])?.endsAt ?? 0;
    if (endsAt < this.ports.now()) {
      await this.ports.secrets.delete(key);
    }
  }
}
