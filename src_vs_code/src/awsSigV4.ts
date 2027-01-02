import { createHash, createHmac } from 'node:crypto';
import type { HttpRequest } from './dbHttp';

/** Signature Version 4 of Amazon S3 in the `Authorization` header, for a request without a body (issue #519, step 4). Pure: the time is handed in. */

export interface S3Signer {
  readonly host: string;
  readonly region: string;
  readonly keyId: string;
  readonly secret: string;
  /** Of a key for a limited time. */
  readonly token?: string;
}

export interface S3Ask {
  readonly method: 'GET' | 'HEAD';
  /** With its first "/", as the name is: nothing in it is encoded yet. */
  readonly path: string;
  /** By name, not encoded yet. */
  readonly query?: Readonly<Record<string, string>>;
  /** More headers by their small name. All are signed; a value has no blank at an end and no two in a row. */
  readonly headers?: Readonly<Record<string, string>>;
}

const ALGORITHM = 'AWS4-HMAC-SHA256';
const SERVICE = 's3';

const sha256 = (text: string): string => createHash('sha256').update(text, 'utf8').digest('hex');
const hmac = (key: string | Buffer, text: string): Buffer => createHmac('sha256', key).update(text, 'utf8').digest();
const NO_BODY = sha256('');

const asHex = (sign: string): string => `%${sign.charCodeAt(0).toString(16).toUpperCase()}`;

/** Each byte outside `A-Za-z0-9-._~`; `encodeURIComponent` alone leaves five signs more. */
const encoded = (text: string): string => encodeURIComponent(text).replace(/[!'()*]/g, asHex);

/** Encoded once, and nothing tidied up: `a//b` and `a/../b` are names of S3. */
const canonicalPath = (path: string): string => path.split('/').map(encoded).join('/');

/** In the order of the encoded names, each of which stands there once. */
function canonicalQuery(query: Readonly<Record<string, string>>): string {
  const pairs = new Map(Object.entries(query).map(([name, value]) => [encoded(name), encoded(value)]));
  return [...pairs.keys()].sort().map((name) => `${name}=${pairs.get(name)}`).join('&');
}

/** `20130524T000000Z` */
const stampOf = (at: Date): string => at.toISOString().replace(/[-:]|\.\d+/g, '');

/** What is signed is what is sent: both are made from this one. */
function headersOf({ host, token }: S3Signer, headers: Readonly<Record<string, string>>, stamp: string): Readonly<Record<string, string>> {
  const session: Readonly<Record<string, string>> = token === undefined ? {} : { 'x-amz-security-token': token };
  return { ...headers, ...session, host, 'x-amz-content-sha256': NO_BODY, 'x-amz-date': stamp };
}

function signature({ secret, region }: S3Signer, day: string, toSign: string): string {
  const key = [day, region, SERVICE, 'aws4_request'].reduce<string | Buffer>(hmac, `AWS4${secret}`);
  return hmac(key, toSign).toString('hex');
}

/** The request as it is sent. Its target is the text that was signed, so it must go out as it is. */
export function signedForS3({ method, path, query = {}, headers = {} }: S3Ask, signer: S3Signer, at: Date): HttpRequest {
  const stamp = stampOf(at);
  const day = stamp.slice(0, 8);
  const { host, ...others } = headersOf(signer, headers, stamp);
  const lines = Object.entries({ ...others, host }).sort(([one], [other]) => (one < other ? -1 : 1));
  const names = lines.map(([name]) => name).join(';');
  const [uri, search] = [canonicalPath(path), canonicalQuery(query)];
  const canonical = [method, uri, search, ...lines.map(([name, value]) => `${name}:${value}`), '', names, NO_BODY].join('\n');
  const place = `${day}/${signer.region}/${SERVICE}/aws4_request`;
  const signed = signature(signer, day, [ALGORITHM, stamp, place, sha256(canonical)].join('\n'));
  const authorization = `${ALGORITHM} Credential=${signer.keyId}/${place},SignedHeaders=${names},Signature=${signed}`;
  // `Host` with its capital letter: `askHttp` has one of its own in that place.
  return { method, target: [uri, search].filter((part) => part !== '').join('?'), headers: { Host: host, ...others, authorization } };
}
