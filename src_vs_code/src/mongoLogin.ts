import { createHash, createHmac, pbkdf2, randomBytes, timingSafeEqual } from 'node:crypto';
import { promisify } from 'node:util';
import { Binary, type Document } from 'bson';
import { insist } from './dbLink';
import { type Ask, helloFrom } from './mongoWire';

/**
 * SCRAM, the login of MongoDB (RFC 5802, RFC 7677): the password never goes to the server, and the server proves that it knows it too (issue #519, step 2). Pure.
 */

export interface MongoLogin {
  readonly user: string;
  readonly password: string;
  /** The database that holds the user. */
  readonly source: string;
  /** The mechanism the entry names, if it names one. */
  readonly mechanism?: string;
}

/** `denied`: the server refused the user or the password, in `said`. The others are a server this client does not go on with. */
export type MongoLoginEnd = { readonly ok: true } | { readonly ok: false; readonly why: 'denied'; readonly said: string } | { readonly ok: false; readonly why: 'weak-login' | 'not-proved' };

const derive = promisify(pbkdf2);
/** RFC 7677's floor: with fewer rounds, whoever stands in for the server could guess the password from the answer it gets. */
const MIN_ROUNDS = 4096;
/** MongoDB's own default is 15000. More than this would only keep the extension busy. */
const MAX_ROUNDS = 1_000_000;

interface Mechanism {
  readonly name: string;
  readonly hash: 'sha256' | 'sha1';
  readonly length: number;
  secret(user: string, password: string): string;
}

/** What SASLprep does to a password a person can type: spaces of other scripts, characters nobody sees, and the compatibility form. */
const prepared = (password: string): string => password.replace(/[\u00a0\u1680\u2000-\u200b\u202f\u205f\u3000]/g, ' ').replace(/[\u00ad\u034f\u1806\u180b-\u180d\u200c\u200d\u2060\ufe00-\ufe0f\ufeff]/g, '').normalize('NFKC');

const SHA_256: Mechanism = { name: 'SCRAM-SHA-256', hash: 'sha256', length: 32, secret: (_user, password) => prepared(password) };
/** The older mechanism is defined over this MD5 text; a server without the newer one has no other. */
const SHA_1: Mechanism = { name: 'SCRAM-SHA-1', hash: 'sha1', length: 20, secret: (user, password) => createHash('md5').update(`${user}:mongo:${password}`, 'utf8').digest('hex') };

/** The one the entry names; else the newer one, unless the server says that this user has only the older. */
async function mechanismFor(ask: Ask, login: MongoLogin): Promise<Mechanism> {
  if (login.mechanism !== undefined) {
    return login.mechanism === SHA_1.name ? SHA_1 : SHA_256;
  }
  const hello = await helloFrom(ask, { saslSupportedMechs: `${login.source}.${login.user}` });
  return hasOnlyTheOlder(hello.saslSupportedMechs) ? SHA_1 : SHA_256;
}

const hasOnlyTheOlder = (names: unknown): boolean => Array.isArray(names) && names.includes(SHA_1.name) && !names.includes(SHA_256.name);

const scramName = (user: string): string => user.replaceAll('=', '=3D').replaceAll(',', '=2C');
const payloadOf = (text: string): Binary => new Binary(Buffer.from(text, 'utf8'));

function payloadText(reply: Document): string {
  insist(reply.payload instanceof Binary);
  return Buffer.from((reply.payload as Binary).buffer).subarray(0, (reply.payload as Binary).position).toString('utf8');
}

/** `r=…,s=…,i=…`: the nonce must go on from ours, so an answer to another login is worth nothing. */
function challenge(text: string, nonce: string): { readonly nonce: string; readonly salt: Buffer; readonly rounds: number } {
  const found = /^r=([\x21-\x2b\x2d-\x7e]+),s=([A-Za-z0-9+/=]+),i=(\d{1,9})$/.exec(text);
  insist(found !== null && found[1].startsWith(nonce) && found[1].length > nonce.length);
  const [, joined, salt, rounds] = found as RegExpExecArray;
  return { nonce: joined, salt: Buffer.from(salt, 'base64'), rounds: Number(rounds) };
}

interface Proofs {
  readonly client: string;
  readonly server: Buffer;
}

async function proofs(how: Mechanism, login: MongoLogin, given: { salt: Buffer; rounds: number }, transcript: string): Promise<Proofs> {
  const salted = await derive(how.secret(login.user, login.password), given.salt, given.rounds, how.length, how.hash);
  const sign = (key: Buffer, text: string): Buffer => createHmac(how.hash, key).update(text, 'utf8').digest();
  const clientKey = sign(salted, 'Client Key');
  const signature = sign(createHash(how.hash).update(clientKey).digest(), transcript);
  return { client: Buffer.from(clientKey.map((byte, at) => byte ^ signature[at])).toString('base64'), server: sign(sign(salted, 'Server Key'), transcript) };
}

const denied = (reply: Document): MongoLoginEnd => ({ ok: false, why: 'denied', said: typeof reply.errmsg === 'string' ? reply.errmsg : 'the login was refused' });

function proved(text: string, expected: Buffer): boolean {
  const given = Buffer.from(/^v=([A-Za-z0-9+/=]+)/.exec(text)?.[1] ?? '', 'base64');
  return given.length === expected.length && timingSafeEqual(given, expected);
}

/** Logs in. It rejects only when the connection breaks or the server leaves the protocol. */
export async function logIn(ask: Ask, login: MongoLogin): Promise<MongoLoginEnd> {
  const how = await mechanismFor(ask, login);
  const nonce = randomBytes(24).toString('base64');
  const first = `n=${scramName(login.user)},r=${nonce}`;
  const started = await ask({ saslStart: 1, mechanism: how.name, payload: payloadOf(`n,,${first}`), options: { skipEmptyExchange: true }, $db: login.source });
  if (started.ok !== 1) {
    return denied(started);
  }
  const answer = payloadText(started);
  const given = challenge(answer, nonce);
  if (given.rounds < MIN_ROUNDS || given.rounds > MAX_ROUNDS) {
    return { ok: false, why: 'weak-login' };
  }
  const last = `c=biws,r=${given.nonce}`;
  const proof = await proofs(how, login, given, `${first},${answer},${last}`);
  return finished(ask, { source: login.source, id: started.conversationId, text: `${last},p=${proof.client}` }, proof.server);
}

async function finished(ask: Ask, last: { source: string; id: unknown; text: string }, expected: Buffer): Promise<MongoLoginEnd> {
  const next = (text: string): Promise<Document> => ask({ saslContinue: 1, conversationId: last.id, payload: payloadOf(text), $db: last.source });
  const reply = await next(last.text);
  if (reply.ok !== 1) {
    return denied(reply);
  }
  if (!proved(payloadText(reply), expected)) {
    return { ok: false, why: 'not-proved' };
  }
  return ended(reply.done === true ? reply : await next('')); // a server before 4.4 wants one more, empty exchange
}

const ended = (reply: Document): MongoLoginEnd => (reply.ok === 1 && reply.done === true ? { ok: true } : denied(reply));
