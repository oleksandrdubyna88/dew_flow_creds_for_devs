import * as crypto from 'node:crypto';

/**
 * How the RELEASED extension 1.35.2 opens a PIN-protected value, frozen (#290).
 *
 * <p>Taken from the tag `extension-v1.35.2` — `secretEnvelope.readSecret`, `wellFormed`, `unsealed`, `keyWrap.isKeyWrap`,
 * `unwrapWithPinAsync` and `cryptoUtils.openBlobAsync` — and cut down to what one value needs. It imports nothing from
 * the product on purpose: it must stay what people have installed while the product changes. Never "update" it.</p>
 *
 * <p>Not named `*.test.ts`, so the runner never reads it as a suite.</p>
 */
interface Blob {
  readonly salt: string;
  readonly iv: string;
  readonly tag: string;
  readonly data: string;
  readonly kdfN?: number;
  readonly kdfR?: number;
  readonly kdfP?: number;
}

function openBlob(blob: Blob, passphrase: string): Promise<string> {
  const cost = { N: blob.kdfN ?? 2 ** 15, r: blob.kdfR ?? 8, p: blob.kdfP ?? 1, maxmem: 256 * 1024 * 1024 };
  return new Promise((resolve, reject) => {
    crypto.scrypt(passphrase, Buffer.from(blob.salt, 'base64'), 32, cost, (error, key) => {
      if (error !== null) {
        reject(error);
        return;
      }
      try {
        const decipher = crypto.createDecipheriv('aes-256-gcm', key, Buffer.from(blob.iv, 'base64'));
        decipher.setAuthTag(Buffer.from(blob.tag, 'base64'));
        const text = Buffer.concat([decipher.update(Buffer.from(blob.data, 'base64')), decipher.final()]).toString('utf8');
        resolve(JSON.parse(text) as string);
      } catch (failure) {
        reject(failure as Error);
      }
    });
  });
}

const FIELDS = ['salt', 'iv', 'tag', 'data'] as const;
const whole = (blob: Blob | undefined): blob is Blob => blob !== undefined && FIELDS.every((field) => typeof blob[field] === 'string');

interface Envelope {
  readonly v: number;
  readonly value?: string;
  readonly lock?: { readonly wrap: Blob & { readonly kind?: string; readonly id?: string }; readonly sealed: Blob };
}

const wrapped = (wrap: (Blob & { readonly kind?: string; readonly id?: string }) | undefined): boolean => whole(wrap) && typeof wrap.kind === 'string' && typeof wrap.id === 'string';

/** The value as 1.35.2 hands it out for this PIN. Throws where 1.35.2 calls the value damaged or the PIN wrong. */
export async function openedBy1352(raw: string, accountId: string, pin: string): Promise<string> {
  const envelope = JSON.parse(raw) as Envelope;
  const lock = envelope.lock;
  if (lock === undefined || ![envelope.v === 1, envelope.value === undefined, whole(lock.sealed), wrapped(lock.wrap)].every(Boolean)) {
    throw new Error('1.35.2 calls this value malformed');
  }
  return openBlob(lock.sealed, await openBlob(lock.wrap, accountId + pin));
}
