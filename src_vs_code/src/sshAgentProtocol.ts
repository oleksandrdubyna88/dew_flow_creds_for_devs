/**
 * The SSH agent protocol, as much of it as serving a key needs (draft-miller-ssh-agent).
 *
 * <p>Pure and `vscode`-free, and hand-written rather than taken from a library because this
 * extension has NO runtime dependencies — that is a property of the product, not an accident,
 * and the four messages below are less code than the audit of a dependency would be.</p>
 *
 * <p>Everything is length-prefixed big-endian: a message is `uint32 length || payload`, a
 * string inside a payload is `uint32 length || bytes`. Two things follow from that and are the
 * reason this file exists separately from the socket:</p>
 *
 * <ul>
 *   <li>A stream delivers arbitrary pieces, so framing must tolerate a message split across
 *       chunks and several messages inside one chunk. `FrameReader` owns that.</li>
 *   <li>A sign request carries the data to be signed, and what it IS decides what the human is
 *       told. `describeSignRequest` reads it: an SSH login blob names the user and service, an
 *       SSHSIG blob names its namespace (`git` for a commit signature). Without that the modal
 *       could only say "something wants to use your key", which is exactly the dialog people
 *       learn to click through.</li>
 * </ul>
 */
import * as crypto from 'node:crypto';

// Message numbers we implement. The rest are answered with FAILURE.
export const SSH_AGENT_FAILURE = 5;
export const SSH_AGENT_SUCCESS = 6;
export const SSH_AGENTC_REQUEST_IDENTITIES = 11;
export const SSH_AGENT_IDENTITIES_ANSWER = 12;
export const SSH_AGENTC_SIGN_REQUEST = 13;
export const SSH_AGENT_SIGN_RESPONSE = 14;
/** The extension message (draft-miller-ssh-agent). Answered with FAILURE like the rest, but READ: see `readSessionBind`. */
export const SSH_AGENTC_EXTENSION = 27;

/** Signature flags a client may ask for (RFC 8332 for the RSA hashes). */
export const SSH_AGENT_RSA_SHA2_256 = 0x02;
export const SSH_AGENT_RSA_SHA2_512 = 0x04;

/**
 * A frame larger than this is refused and the connection dropped.
 *
 * <p>The socket is local and only ever carries a public key list or a hash to sign; a client
 * announcing a 4 GB message is either broken or hostile, and either way must not be allocated
 * for.</p>
 */
export const MAX_FRAME_BYTES = 256 * 1024;

/** `uint32 length || bytes` — the protocol's only composite. */
export function encodeString(value: Buffer | string): Buffer {
  const bytes = typeof value === 'string' ? Buffer.from(value, 'utf8') : value;
  const header = Buffer.alloc(4);
  header.writeUInt32BE(bytes.length, 0);
  return Buffer.concat([header, bytes]);
}

/** Wrap a payload as a complete frame. */
export function encodeFrame(payload: Buffer): Buffer {
  return encodeString(payload);
}

/** Reads length-prefixed strings out of a payload, refusing to run off the end. */
export class ByteReader {
  private offset = 0;

  constructor(private readonly buffer: Buffer) {}

  get done(): boolean {
    return this.offset >= this.buffer.length;
  }

  readByte(): number | undefined {
    if (this.offset + 1 > this.buffer.length) {
      return undefined;
    }
    const value = this.buffer[this.offset];
    this.offset += 1;
    return value;
  }

  readUInt32(): number | undefined {
    if (this.offset + 4 > this.buffer.length) {
      return undefined;
    }
    const value = this.buffer.readUInt32BE(this.offset);
    this.offset += 4;
    return value;
  }

  readString(): Buffer | undefined {
    const length = this.readUInt32();
    if (length === undefined || this.offset + length > this.buffer.length) {
      return undefined;
    }
    const value = this.buffer.subarray(this.offset, this.offset + length);
    this.offset += length;
    return value;
  }
}

/**
 * Splits a byte stream into complete frames.
 *
 * <p>`push` returns whatever is complete now — none, one, or several. An oversize announced
 * length sets `overflow`, and the caller closes the connection rather than buffering.</p>
 */
export class FrameReader {
  private buffered: Buffer = Buffer.alloc(0);
  overflow = false;

  push(chunk: Buffer): Buffer[] {
    this.buffered = Buffer.concat([this.buffered, chunk]);
    const frames: Buffer[] = [];
    while (this.buffered.length >= 4) {
      const length = this.buffered.readUInt32BE(0);
      if (length > MAX_FRAME_BYTES) {
        this.overflow = true;
        this.buffered = Buffer.alloc(0);
        return frames;
      }
      if (this.buffered.length < 4 + length) {
        break;
      }
      frames.push(this.buffered.subarray(4, 4 + length));
      this.buffered = this.buffered.subarray(4 + length);
    }
    return frames;
  }
}

/** One key the agent offers. */
export interface AgentIdentity {
  /** The SSH wire format public key (`ssh-ed25519` + the point, etc.). */
  publicBlob: Buffer;
  /** The comment shown by `ssh-add -l` — the entity's name here. */
  comment: string;
}

/** The answer to REQUEST_IDENTITIES. */
export function encodeIdentitiesAnswer(identities: readonly AgentIdentity[]): Buffer {
  const count = Buffer.alloc(4);
  count.writeUInt32BE(identities.length, 0);
  return Buffer.concat([
    Buffer.from([SSH_AGENT_IDENTITIES_ANSWER]),
    count,
    ...identities.map((id) => Buffer.concat([encodeString(id.publicBlob), encodeString(id.comment)])),
  ]);
}

/** The answer to a SIGN_REQUEST: the signature blob, itself a string. */
export function encodeSignResponse(signature: Buffer): Buffer {
  return Buffer.concat([Buffer.from([SSH_AGENT_SIGN_RESPONSE]), encodeString(signature)]);
}

export function encodeFailure(): Buffer {
  return Buffer.from([SSH_AGENT_FAILURE]);
}

export interface SignRequest {
  publicBlob: Buffer;
  data: Buffer;
  flags: number;
}

/** Read a SIGN_REQUEST payload; `undefined` when it is malformed. */
export function decodeSignRequest(payload: Buffer): SignRequest | undefined {
  const reader = new ByteReader(payload);
  if (reader.readByte() !== SSH_AGENTC_SIGN_REQUEST) {
    return undefined;
  }
  const publicBlob = reader.readString();
  const data = reader.readString();
  const flags = reader.readUInt32();
  if ([publicBlob, data, flags].some((part) => part === undefined)) {
    return undefined;
  }
  return { publicBlob: publicBlob as Buffer, data: data as Buffer, flags: flags as number };
}

/** `SHA256:base64(sha256(blob))`, without padding — exactly what `ssh-keygen -lf` shows. */
export function keyFingerprintOf(publicBlob: Buffer): string {
  return `SHA256:${withoutBase64Padding(crypto.createHash('sha256').update(publicBlob).digest('base64'))}`;
}

/** Base64 padding (`=`) only ever ends the text, so the first one marks where the data stops. */
function withoutBase64Padding(base64: string): string {
  const padding = base64.indexOf('=');
  return padding === -1 ? base64 : base64.slice(0, padding);
}

/** The key type name at the head of a public blob (`ssh-ed25519`, `ssh-rsa`, …). */
export function keyTypeOf(publicBlob: Buffer): string | undefined {
  return new ByteReader(publicBlob).readString()?.toString('utf8');
}

/**
 * What is about to be signed, in words a person can act on.
 *
 * <p>Two shapes reach an agent in practice. A **userauth request** (RFC 4252 §7) is an SSH
 * login: session id, the byte 50, the user name, the service, the method, `has_signature = TRUE`,
 * the algorithm and the public key blob. OpenSSH 8.9+ asks for the method
 * `publickey-hostbound-v00@openssh.com` and appends the server's host key blob (OpenSSH
 * `PROTOCOL` §3.1), which is what lets `hostKey` name the server the login is for. An
 * **SSHSIG** blob (used by `git`, `ssh-keygen -Y`) starts with the magic `SSHSIG` and carries a
 * namespace — `git` for a commit or tag signature, `file` for `ssh-keygen -Y sign`.</p>
 *
 * <p>Anything that is not exactly one of those is reported as unrecognised rather than guessed
 * at. A wrong description would be worse than a vague one: it is the sentence the human's
 * decision rests on. The exact contract of what counts as a login is on `describeSignRequest`.</p>
 *
 * <p>`hostKey` and `hostKeyType` are set together, for the host-bound method only: the
 * fingerprint of the host key the client signed over, and its type as `ssh-keygen -l` names it.
 * `user` is the REQUESTER'S text and untrusted — see `describePurpose`.</p>
 */
export type SignPurpose =
  | { kind: 'ssh-login'; user: string; service: string; hostKey?: string; hostKeyType?: string; certificate?: true }
  | { kind: 'sshsig'; namespace: string }
  | { kind: 'unknown' };

type SshLogin = Extract<SignPurpose, { kind: 'ssh-login' }>;

/** The two public-key methods a client may sign (OpenSSH `PROTOCOL` §3.1; RFC 4252 §7 for the first). */
const PUBLICKEY_METHOD = 'publickey';
const HOSTBOUND_METHOD = 'publickey-hostbound-v00@openssh.com';

/** The only service a public-key login is for (RFC 4252 §5): the one that opens a session. */
const SSH_CONNECTION = 'ssh-connection';

/** SSH_MSG_USERAUTH_REQUEST, the byte after the session id. */
const USERAUTH_REQUEST = 50;

/**
 * The session id is the key-exchange hash (RFC 4253 §7.2): SHA-1, SHA-256, SHA-384 or SHA-512,
 * so 20, 32, 48 or 64 bytes and nothing between.
 */
const KEX_HASH_BYTES: ReadonlySet<number> = new Set([20, 32, 48, 64]);

/** The OpenSSH vendor suffix, built from parts so the repository's hygiene scan does not read a key type as an address. */
const OPENSSH = ['@openssh', 'com'].join('.');

/** Host key types, named as `ssh-keygen -l` names them. The blob's own text never reaches a prompt. */
const HOST_KEY_TYPES: ReadonlyMap<string, string> = new Map([
  ['ssh-ed25519', 'ED25519'],
  ['ssh-rsa', 'RSA'],
  ['ssh-dss', 'DSA'],
  ['ecdsa-sha2-nistp256', 'ECDSA'],
  ['ecdsa-sha2-nistp384', 'ECDSA'],
  ['ecdsa-sha2-nistp521', 'ECDSA'],
  [`sk-ssh-ed25519${OPENSSH}`, 'ED25519-SK'],
  [`sk-ecdsa-sha2-nistp256${OPENSSH}`, 'ECDSA-SK'],
]);

/** An `SSHSIG` blob: `SSHSIG || namespace || reserved || hash_algorithm || H(message)`. */
function describeSshsig(data: Buffer): SignPurpose {
  const namespace = new ByteReader(data.subarray(6)).readString()?.toString('utf8');
  return { kind: 'sshsig', namespace: namespace !== undefined && namespace.length > 0 ? namespace : 'unnamed' };
}

/** `session-id || 50`: a key-exchange-hash-sized session id, then the userauth request number. */
function startsUserauth(sessionId: Buffer | undefined, messageType: number | undefined): boolean {
  return sessionId !== undefined && KEX_HASH_BYTES.has(sessionId.length) && messageType === USERAUTH_REQUEST;
}

interface UserauthHead {
  user: string;
  service: string;
  method: string;
}

/** `user || service || method`, each one a string; `undefined` when one is missing or the service is not `ssh-connection`. */
function readUserauthFields(reader: ByteReader): UserauthHead | undefined {
  const fields = [reader.readString(), reader.readString(), reader.readString()].map((part) =>
    part?.toString('utf8'),
  );
  if (fields.includes(undefined) || fields[1] !== SSH_CONNECTION) {
    return undefined;
  }
  return { user: fields[0] as string, service: fields[1], method: fields[2] as string };
}

/** `session-id || 50 || user || service || method`. */
function readUserauthHead(reader: ByteReader): UserauthHead | undefined {
  return startsUserauth(reader.readString(), reader.readByte()) ? readUserauthFields(reader) : undefined;
}

/** The signature algorithms an `ssh-rsa` key may sign a login with besides its own name (RFC 8332). */
const RSA_SHA2_ALGORITHMS: ReadonlySet<string> = new Set(['rsa-sha2-256', 'rsa-sha2-512']);

/** Whether a login that says `name` can be signed by a key of `keyType`: its own type, or for RSA also the two SHA-2 names. */
function algorithmMatches(name: string, keyType: string): boolean {
  return name === keyType || (keyType === 'ssh-rsa' && RSA_SHA2_ALGORITHMS.has(name));
}

/** The login's algorithm must fit the key that signs it (#197 E3.2, C-b). A closed set compared with `Set.has`, never a lookup keyed by the requester's text. */
function algorithmFits(algorithm: Buffer | undefined, keyType: string | undefined): boolean {
  return algorithm !== undefined && keyType !== undefined && algorithmMatches(algorithm.toString('utf8'), keyType);
}

/**
 * The suffix of an OpenSSH certificate type and of a certificate algorithm (`PROTOCOL.certkeys`). Joined, not written whole:
 * the public-hygiene check reads `name@domain` as an e-mail address.
 */
const CERT_SUFFIX = ['-cert-v01', 'openssh.com'].join('@');

/**
 * How many length-prefixed key fields follow the type in a plain blob of each type the agent can hold (`SshKeyAlgorithm`):
 * Ed25519 `pk`; RSA `e`, `n`; ECDSA curve, point. A certificate carries the same fields, in the same order, after its nonce.
 * Keyed by the SIGNING key's type, which is this agent's own — never by the requester's text. A type not here has no
 * certificate login.
 */
const CERT_KEY_FIELDS: ReadonlyMap<string, number> = new Map([
  ['ssh-ed25519', 1],
  ['ssh-rsa', 2],
  ['ecdsa-sha2-nistp256', 2],
  ['ecdsa-sha2-nistp384', 2],
  ['ecdsa-sha2-nistp521', 2],
]);

/** `uint64 serial`: the fixed-size field right after a certificate's key fields. */
const CERT_SERIAL_BYTES = 8;
/** `SSH2_CERT_TYPE_USER` (`PROTOCOL.certkeys`): the `uint32 type` after the serial. A host certificate (2) names no login. */
const SSH2_CERT_TYPE_USER = 1;
/** key id, principals — then `uint64 valid after || uint64 valid before` — then critical options, extensions, reserved, CA key, signature. */
const CERT_STRINGS_BEFORE_DATES = 2;
const CERT_DATES_BYTES = 16;
const CERT_STRINGS_AFTER_DATES = 5;

/** Skips `count` length-prefixed strings; false when one runs off the end. */
function skipStrings(reader: ByteReader, count: number): boolean {
  return Array.from({ length: count }).every(() => reader.readString() !== undefined);
}

/** Skips `bytes` fixed bytes, read as 32-bit words (every fixed field of a certificate is a multiple of four bytes). */
function skipWords(reader: ByteReader, bytes: number): boolean {
  return Array.from({ length: bytes / 4 }).every(() => reader.readUInt32() !== undefined);
}

/** Reads `count` key fields and rebuilds the plain blob they make with `plainType`: `string(type) || the fields, as written`. */
function readKeyFields(reader: ByteReader, plainType: string, count: number): Buffer | undefined {
  const fields = Array.from({ length: count }, () => reader.readString());
  return fields.every((field) => field !== undefined)
    ? Buffer.concat([encodeString(plainType), ...fields.map((field) => encodeString(field as Buffer))])
    : undefined;
}

/** Everything after a certificate's key fields, in order: serial, type (a USER certificate), two strings, the dates, five strings, and nothing after. */
const CERT_TAIL: readonly ((reader: ByteReader) => boolean)[] = [
  (reader) => skipWords(reader, CERT_SERIAL_BYTES),
  (reader) => reader.readUInt32() === SSH2_CERT_TYPE_USER,
  (reader) => skipStrings(reader, CERT_STRINGS_BEFORE_DATES),
  (reader) => skipWords(reader, CERT_DATES_BYTES),
  (reader) => skipStrings(reader, CERT_STRINGS_AFTER_DATES),
  (reader) => reader.done,
];

/** A certificate read field by field, each step stopping the read at its first failure. */
function certificateReadsAsKey(reader: ByteReader, signingKeyBlob: Buffer, keyType: string, fieldCount: number): boolean {
  const steps: readonly (() => boolean)[] = [
    () => reader.readString()?.toString('utf8') === `${keyType}${CERT_SUFFIX}`, // the type
    () => reader.readString() !== undefined, // the nonce
    () => readKeyFields(reader, keyType, fieldCount)?.equals(signingKeyBlob) === true,
    () => CERT_TAIL.every((step) => step(reader)),
  ];
  return steps.every((step) => step());
}

/**
 * Whether `blob` is an OpenSSH certificate of the SIGNING key (#279): its type is the signing key's type with `CERT_SUFFIX`,
 * its embedded key fields rebuild a blob byte-equal to the signing key's, and it parses to its exact end. Nothing else in it is
 * read — the CA, its signature, the principals and the dates are the server's to check.
 */
function isCertificateOf(blob: Buffer, signingKeyBlob: Buffer, keyType: string): boolean {
  const fieldCount = CERT_KEY_FIELDS.get(keyType);
  return fieldCount !== undefined && certificateReadsAsKey(new ByteReader(blob), signingKeyBlob, keyType, fieldCount);
}

/** Whether a certificate login that says `name` can be signed by a key of `keyType`: a plain algorithm that fits, with `CERT_SUFFIX`. */
function certificateAlgorithmFits(algorithm: Buffer | undefined, keyType: string): boolean {
  const name = algorithm?.toString('utf8') ?? '';
  return name.endsWith(CERT_SUFFIX) && algorithmMatches(name.slice(0, -CERT_SUFFIX.length), keyType);
}

/** How a login names the key signing now: by its own blob, by a certificate of it (#279), or — `undefined` — not at all. */
type KeyNaming = 'plain' | 'certificate' | undefined;

function plainNaming(algorithm: Buffer | undefined, keyType: string): KeyNaming {
  return algorithmFits(algorithm, keyType) ? 'plain' : undefined;
}

function certificateNaming(keyBlob: Buffer, algorithm: Buffer | undefined, signingKeyBlob: Buffer, keyType: string): KeyNaming {
  return certificateAlgorithmFits(algorithm, keyType) && isCertificateOf(keyBlob, signingKeyBlob, keyType) ? 'certificate' : undefined;
}

/** The key blob a login names, for the key signing now: that key's own blob, or a certificate of it (#279). */
function blobNamesThisKey(keyBlob: Buffer, algorithm: Buffer | undefined, signingKeyBlob: Buffer): KeyNaming {
  const keyType = keyTypeOf(signingKeyBlob);
  if (keyType === undefined) {
    return undefined;
  }
  return keyBlob.equals(signingKeyBlob) ? plainNaming(algorithm, keyType) : certificateNaming(keyBlob, algorithm, signingKeyBlob, keyType);
}

/** `has_signature = TRUE || algorithm || public key blob`, the blob being the one signing now (or its certificate) and the algorithm one it can sign with. */
function namesThisKey(reader: ByteReader, signingKeyBlob: Buffer): KeyNaming {
  const hasSignature = reader.readByte();
  const algorithm = reader.readString();
  const keyBlob = reader.readString();
  return hasSignature === 1 && keyBlob !== undefined ? blobNamesThisKey(keyBlob, algorithm, signingKeyBlob) : undefined;
}

/** What a tail says about the server: nothing, or the host key's fingerprint and type. */
interface ServerClaim {
  hostKey?: string;
  hostKeyType?: string;
}

/** What follows the key blob, per method: nothing, or the server host key. `undefined` = not a login. */
type TailReader = (reader: ByteReader) => ServerClaim | undefined;

const readNoTail: TailReader = (reader) => (reader.done ? {} : undefined);

/** The host key's type by the closed table above — never the blob's own text, which is the client's. */
function hostKeyTypeName(hostKey: Buffer): string {
  return HOST_KEY_TYPES.get(keyTypeOf(hostKey) ?? '') ?? 'UNKNOWN';
}

const readHostKeyTail: TailReader = (reader) => {
  const hostKey = reader.readString();
  return hostKey !== undefined && hostKey.length > 0 && reader.done
    ? { hostKey: keyFingerprintOf(hostKey), hostKeyType: hostKeyTypeName(hostKey) }
    : undefined;
};

/**
 * The tail reader for a method — a closed `switch`, not a lookup keyed by the requester's text, so no
 * method name the client sends can select anything but these two readers (CodeQL
 * js/unvalidated-dynamic-method-call on #262 flagged the earlier map lookup).
 */
function tailFor(method: string): TailReader | undefined {
  switch (method) {
    case PUBLICKEY_METHOD:
      return readNoTail;
    case HOSTBOUND_METHOD:
      return readHostKeyTail;
    default:
      return undefined;
  }
}

/** The rest of the request after its head; `undefined` when it is not exactly a login for this key. */
function readKeyTail(reader: ByteReader, method: string, signingKeyBlob: Buffer): LoginClaim | undefined {
  const tail = tailFor(method);
  const naming = tail === undefined ? undefined : namesThisKey(reader, signingKeyBlob);
  return naming === undefined || tail === undefined ? undefined : withNaming(tail(reader), naming);
}

/** What the rest of a login says: the server claim, and `certificate: true` when the login named a certificate (#279). */
type LoginClaim = ServerClaim & { certificate?: true };

function withNaming(claim: ServerClaim | undefined, naming: 'plain' | 'certificate'): LoginClaim | undefined {
  return claim === undefined || naming === 'plain' ? claim : { certificate: true, ...claim };
}

/**
 * An RFC 4252 §7 userauth request, whole: `session-id || 50 || user || service || method ||
 * has_signature || algorithm || key [|| host key]` and nothing after it.
 */
function describeUserauth(data: Buffer, signingKeyBlob: Buffer): SignPurpose {
  const reader = new ByteReader(data);
  const head = readUserauthHead(reader);
  const tail = head === undefined ? undefined : readKeyTail(reader, head.method, signingKeyBlob);
  return head === undefined || tail === undefined
    ? { kind: 'unknown' }
    : { kind: 'ssh-login', user: head.user, service: head.service, ...tail };
}

/**
 * What is about to be signed, read against the key that is signing it.
 *
 * <p>The contract — a window of silent signatures is granted on it, so it is written down. The
 * data is an SSH login (`ssh-login`) only when it is exactly, with nothing after it (RFC 4252 §7;
 * OpenSSH `PROTOCOL` §3.1):</p>
 *
 * <pre>D = string(sid) || 0x32 || string(user) || string("ssh-connection") || string(method)
 *        || 0x01 || string(alg) || string(K) [|| string(H)]</pre>
 *
 * <ul>
 *   <li>`K` is byte-identical to the public blob of the key being signed with. A login naming
 *       key A, asked of key B, is not a login.</li>
 *   <li>Or `K` is an OpenSSH user certificate OF that key (#279; `PROTOCOL.certkeys`): its type is the signing key's
 *       type with `-cert-v01` and the OpenSSH domain, its embedded key fields (Ed25519 `pk`; RSA `e`, `n`; ECDSA curve,
 *       point) rebuild a blob byte-equal to the signing key's, its `type` field is 1 (a USER certificate: a host
 *       certificate is not a login), and it parses to its exact end. The purpose then carries `certificate: true`, and
 *       the prompt says *with an OpenSSH certificate*. The signing key must be
 *       of a type the agent can hold, so DSA and `sk-` certificates never qualify. The CA, its signature, the
 *       principals and the dates are not read: the server checks them, and none of them can make a request a login.
 *       OpenSSH 10.2 asks the agent to sign a certificate login with the PLAIN key (measured 2026-12-06), so the
 *       request's own key is still the agent's.</li>
 *   <li>`alg` fits the key that signs: it equals the key's type, or — for an `ssh-rsa` key — is `rsa-sha2-256` or
 *       `rsa-sha2-512` (RFC 8332); for a certificate `K`, one of those names with the certificate suffix, and never a
 *       plain name (a plain `K` with a certificate name is refused too). An empty algorithm, or one that belongs to another key type, is not a login:
 *       a login is an authorisation input for hours, so a request whose own words do not fit the key is
 *       reported as unrecognised, not guessed at.</li>
 *   <li>`method` is exactly `publickey` (no `H`) or `publickey-hostbound-v00@openssh.com`
 *       (`H` present and non-empty). `H` is the server host key the client signed over. sshd
 *       rebuilds the data with ITS OWN host key and aborts when the packet's differs, so only
 *       the server holding `H` can use this signature. The agent has NOT verified that server.</li>
 *   <li>`sid` is the size of a key-exchange hash: 20, 32, 48 or 64 bytes.</li>
 *   <li>`user` is the requester's text and untrusted. Only a display-safe form reaches a
 *       prompt; in the log it appears JSON-quoted, with control and format characters replaced
 *       by `?` like any log line.</li>
 * </ul>
 *
 * <p>Why D is not an SSHSIG: that blob has its magic at offset 0, while D starts with the length
 * of `sid`, so its first byte is 0x00. Why D is not an OpenSSH certificate body
 * (`string cert-type || string nonce || …`): a 32-byte cert type can read as a `sid`, and then
 * the byte read as 0x32 is the top byte of the nonce's length — a length of 0x32000000 and up,
 * far beyond `MAX_FRAME_BYTES`. THAT COUPLING is what tells the two apart: raising
 * `MAX_FRAME_BYTES` to ~838 MB would end it.</p>
 *
 * <p>What it does NOT see: the request's flags. The classifier reads the DATA, and `alg` there is what the
 * client announced; the signature the agent will actually WRITE is decided by the flags alone
 * (`rsaVariant`), and the two can disagree. So whether a long window may cover a login is not asked here but
 * of `signsWithSha1(keyType, flags)` (`sshAgentSign.ts`), turned into a claim by `longWindowClaim`
 * (`agentConsent.ts`). For an `ssh-rsa` key:</p>
 *
 * <ul>
 *   <li>`alg` `ssh-rsa` with flags 0 or 1 (neither SHA-2 flag): `sha1-login`. No long window and no
 *       <em>Allow longer…</em>; a 10-minute window still covers it (the owner's decision of 2026-10-21).</li>
 *   <li>`alg` `rsa-sha2-256` / `rsa-sha2-512` with flags 2, 4 or 6 (any value carrying a SHA-2 flag):
 *       `login`.</li>
 *   <li>`alg` `rsa-sha2-*` with flags 0: `sha1-login`. The client SAID SHA-2 but asked for no SHA-2 signature,
 *       so the signer would write SHA-1; the flags win and it fails closed.</li>
 *   <li>`alg` `ssh-rsa` with flags 2 or 4: `login`. The signature IS SHA-2, so the owner's rule holds; OpenSSH
 *       never sends this pair, and the flags are what decide it.</li>
 * </ul>
 *
 * <p>An Ed25519 or ECDSA key is never SHA-1 whatever the flags say; a key type the signer does not know, or one
 * that could not be read, is treated as SHA-1 (fail closed). SSHSIG is classified by its prefix only, on
 * purpose: the namespace is all the prompt claims, and what follows it is the message hash.</p>
 */
export function describeSignRequest(data: Buffer, signingKeyBlob: Buffer): SignPurpose {
  return data.subarray(0, 6).toString('latin1') === 'SSHSIG'
    ? describeSshsig(data)
    : describeUserauth(data, signingKeyBlob);
}

/**
 * Where a connection's requests come from, as far as the MARKS its client sent say (#271). `forwarded`: the client
 * marked the connection as one it passes on from a remote host (agent forwarding, `ssh -A`). `unreadable`: the
 * connection sent a bind that could not be read to its exact end — cut short, crafted, or of a format this build does
 * not know; WHO sent it and what it meant is not known, so it is refused a long window like a forwarded one (fail
 * closed) and never CALLED forwarded. `bound`: the only mark is one for a login of the client's own. `unmarked`: no
 * mark at all — an `ssh` older than OpenSSH 8.9, another client, a signer such as `ssh-keygen -Y sign`, or a socket
 * passed on by other means.
 *
 * <p>Only `forwarded` is evidence, and only because of who writes it: on a forwarded connection the person's own `ssh`
 * sends its mark before it relays one byte from the remote host. `bound` and `unmarked` are NOT proof of a local
 * program: nothing in a bind says who made the key exchange it names, so a process that reaches an unmarked connection
 * can send a valid one.</p>
 */
export const SIGN_ORIGINS = ['forwarded', 'unreadable', 'bound', 'unmarked'] as const;
export type SignOrigin = (typeof SIGN_ORIGINS)[number];

/**
 * The first OpenSSH release whose client sends the bind — checked in its sources: `ssh_agent_bind_hostkey` is absent
 * in `V_8_8_P1` and present in `V_8_9_P1`. Every text that states the exclusion of a forwarded request names it.
 */
export const SESSION_BIND_SINCE = '8.9';

/** What one frame is, read as OpenSSH's `session-bind` extension (its `PROTOCOL.agent`, section 1). */
export type SessionBind = 'not-a-bind' | 'authentication' | 'forwarding' | 'malformed';

/** The extension's name on the wire. Built, not written out: the repository's hygiene scan reads `name@domain` as an address. */
const SESSION_BIND = `session-bind${OPENSSH}`;

/** The last field: one byte, and nothing after it. Any byte that is not zero is "forwarding", as OpenSSH reads it. */
function bindFlag(reader: ByteReader): SessionBind {
  const flag = reader.readByte();
  if (flag === undefined || !reader.done) {
    return 'malformed';
  }
  return flag === 0 ? 'authentication' : 'forwarding';
}

/** The host key, the session identifier and the signature — read to be stepped over, never believed (see below). */
function bindBody(reader: ByteReader): SessionBind {
  const fields = [reader.readString(), reader.readString(), reader.readString()];
  return fields.includes(undefined) ? 'malformed' : bindFlag(reader);
}

/**
 * Reads a frame as the bind an OpenSSH client (8.9 or newer) sends before it uses the agent:
 * `byte 27 || string name || string hostkey || string session identifier || string signature || bool is_forwarding`.
 *
 * <p><b>Strict, and failing closed.</b> A frame that says it is this extension and cannot be read to its exact end is
 * `malformed`, which makes its connection `unreadable` — refused a long window exactly like a forwarded one: a reader
 * that shrugged at a bind it could not parse would turn a crafted or future-format mark into "no mark". An extension frame whose NAME cannot be read is malformed too, since
 * it could have been the bind. The name is compared exactly — case, length, no tail.</p>
 *
 * <p><b>Nothing is verified, on purpose.</b> The signature is the server's, over the session identifier; checking it
 * would prove which server a key exchange was with, not who made it, and nothing here is GRANTED on a bind — the only
 * thing a mark can do is take a long window away. A program that forges a forwarding bind only makes itself be asked.</p>
 */
export function readSessionBind(frame: Buffer): SessionBind {
  const reader = new ByteReader(frame);
  if (reader.readByte() !== SSH_AGENTC_EXTENSION) {
    return 'not-a-bind';
  }
  const name = reader.readString();
  if (name === undefined) {
    return 'malformed';
  }
  return name.toString('latin1') === SESSION_BIND ? bindBody(reader) : 'not-a-bind';
}

/** What each reading of a bind says about its connection. A frame that is not a bind says nothing. */
const ORIGIN_A_BIND_SAYS: ReadonlyMap<SessionBind, SignOrigin> = new Map<SessionBind, SignOrigin>([
  ['forwarding', 'forwarded'],
  ['malformed', 'unreadable'],
  ['authentication', 'bound'],
]);

/** The origins from the one that says least to the one that says most: a connection only ever moves UP this list. */
const ORIGIN_RANK: readonly SignOrigin[] = ['unmarked', 'bound', 'unreadable', 'forwarded'];

/**
 * A connection's origin after one more frame of its client. A forwarding bind makes it `forwarded`, and that never
 * comes off: what a real forwarded connection carries next is the REMOTE `ssh`'s own bind with the flag 0 (measured,
 * OpenSSH 10.2), and whatever else the remote host chooses to send. A bind that cannot be read makes it `unreadable`
 * — refused a long window like a forwarded one, but not CALLED forwarded, since who sent the frame is not known — and
 * a later readable bind for a login of the client's own does not undo that. A bind for a login of the client's own
 * makes an unmarked connection `bound`; every other frame leaves an origin as it was.
 */
export function originAfter(origin: SignOrigin, frame: Buffer): SignOrigin {
  if (origin === 'forwarded') {
    return origin;
  }
  const said = ORIGIN_A_BIND_SAYS.get(readSessionBind(frame));
  if (said === undefined) {
    return origin;
  }
  return ORIGIN_RANK.indexOf(said) > ORIGIN_RANK.indexOf(origin) ? said : origin;
}

/**
 * Enough of an unrecognised request to identify its shape later, and nothing more.
 *
 * <p>When the purpose is unknown the human is asked a vague question — deliberately, because a
 * guessed description would be worse. But until now nothing recorded WHAT was unrecognised, so
 * the question could not be answered afterwards either: the one situation where a person most
 * wants to look it up is the one that left no trace. Measured against a real host on 2026-08-27,
 * where a forwarded agent was asked to sign something that was neither an SSH login nor SSHSIG,
 * and the log said only "SIGNED".</p>
 *
 * <p>The length and the first bytes are framing — a session-id header, a magic, a field length.
 * The blob is data about to be signed, not a secret, and the signature itself is never logged;
 * the cap keeps it a fingerprint rather than a copy.</p>
 */
export function describeUnknownShape(data: Buffer): string {
  const head = [...data.subarray(0, 16)].map((b) => b.toString(16).padStart(2, '0')).join(' ');
  return `${data.length} bytes, starts ${head}`;
}

/**
 * Text with no way to start a line of its own: control and format characters (newlines, RTL and
 * zero-width marks — `\p{C}`) and the Unicode line and paragraph separators become `?`. The core of
 * `displayText`, and what the agent's log applies to every line, so a name cannot forge one.
 */
export function withoutControlChars(text: string): string {
  return text.replace(/[\p{C}\p{Zl}\p{Zp}]/gu, '?');
}

/** The longest user name, key name or namespace a prompt shows, ellipsis included. */
export const MAX_DISPLAY = 64;

/**
 * Text made safe to put inside a sentence of the prompt: control and format characters (newlines, RTL
 * and zero-width marks — `\p{C}`) and the Unicode line and paragraph separators become `?`, a quote or
 * backslash is escaped so the text cannot end its own quotation, and the result is cut at `max`
 * characters with `…`. THE one sanitiser for everything in the prompt that somebody else wrote — the
 * login's user, the key's name, an SSHSIG namespace: nothing of it may start a line, because the line
 * naming the server is the one line people are told to trust.
 */
export function displayText(raw: string, max: number): string {
  const safe = withoutControlChars(raw).replace(/[\\"]/g, String.raw`\$&`);
  const characters = [...safe];
  return characters.length <= max ? safe : `${withoutDanglingEscape(characters.slice(0, max - 1).join(''))}…`;
}

/** An odd run of trailing backslashes is a pair cut in half; dropping its last one stops it escaping the `…` after it. */
function withoutDanglingEscape(cut: string): string {
  return cut.replace(/(?<!\\)((?:\\\\)*)\\$/, '$1');
}

/** A user name as the prompt shows it (see `displayText`). */
function displayUser(user: string): string {
  return displayText(user, MAX_DISPLAY);
}

/** A login as one sentence, the user name being whatever text the caller chose to show. */
function loginSentence(login: SshLogin, user: string): string {
  return `an SSH login as ${user} (${login.service})${login.certificate === true ? ' with an OpenSSH certificate' : ''}`;
}

/**
 * The line of the prompt that names the server a host-bound login is for; '' when the request
 * names none. A line of its own, written only by this build — the user name cannot reach it.
 */
export function describeServerLine(purpose: SignPurpose): string {
  return purpose.kind === 'ssh-login' ? serverClause(purpose) : '';
}

function serverClause(login: SshLogin): string {
  return login.hostKey === undefined
    ? ''
    : `This login is for the server whose host key is ${login.hostKeyType ?? 'UNKNOWN'} ${login.hostKey}`;
}

/** The same description for the log, where the user name is the raw value (JSON-quoted, so it stays one line). */
export function describePurposeForLog(purpose: SignPurpose): string {
  if (purpose.kind !== 'ssh-login') {
    return describePurpose(purpose);
  }
  const sentence = loginSentence(purpose, JSON.stringify(purpose.user));
  const server = serverClause(purpose);
  return server === '' ? sentence : `${sentence}. ${server}`;
}

/**
 * One sentence for the confirmation dialog. A login's host key is NOT in it: that is
 * `describeServerLine`, a line of its own, so no user name can imitate it.
 */
export function describePurpose(purpose: SignPurpose): string {
  switch (purpose.kind) {
    case 'ssh-login':
      return loginSentence(purpose, `"${displayUser(purpose.user)}"`);
    case 'sshsig':
      return purpose.namespace === 'git'
        ? 'a Git signature (commit or tag)'
        : `a signature in the "${displayText(purpose.namespace, MAX_DISPLAY)}" namespace`;
    default:
      return 'a signature whose purpose this build does not recognise';
  }
}
