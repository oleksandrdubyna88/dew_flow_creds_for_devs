import { X509Certificate, createHash } from 'node:crypto';
import { isIP } from 'node:net';
import type { DbTlsRefusal, DbTlsSeen, DbTlsVerdict, JudgedTls } from './bridgedDbRoad';
import type { DbType } from './types';

/**
 * Whether the server a bridged query reached is accepted, and what its client is held to (issue #519, step 1). Pure: no `vscode`, no I/O.
 *
 * <p>A refusal no setting lifts comes before the checkbox, so the person is sent to the setting only where it helps.</p>
 */

export interface DbTlsInput {
  readonly dbType: DbType;
  /** For the caller's own words; the rule does not read it. */
  readonly vendorNote?: string;
  readonly seen: DbTlsSeen;
  /** The entry's host. */
  readonly host: string;
  /** The checkbox `credSshManager.acceptSelfSignedDatabaseCertificates`. */
  readonly acceptsSelfSigned: boolean;
  /** The SHA-256 kept for this entry, server and address, when there is one. */
  readonly remembered: string | undefined;
  /** What the entry's own connection setting asks for: `require`/`REQUIRED`, or `verify-ca`/`verify-full`. */
  readonly entryTls: 'any' | 'required' | 'ca';
}

type SeenTls = Extract<DbTlsSeen, { tls: true }>;

/** The types whose login, as this road runs it, does not give the password away without TLS. */
const MAY_LACK_TLS: readonly DbType[] = ['postgres', 'mysql'];
/** No leading `-` and no leading `.`: the first reads as an option, the second matches every subdomain in OpenSSL. */
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,252}$/;

const refused = (why: DbTlsRefusal, shown?: string): DbTlsVerdict => ({ ok: false, why, ...(shown === undefined ? {} : { shown }) });

export function judgeDbTls(input: DbTlsInput): DbTlsVerdict {
  const { seen } = input;
  if (!seen.tls) {
    return judgeNoTls(input);
  }
  return seen.publiclyTrusted ? { ok: true, tls: { kind: 'public', name: input.host } } : judgePrivate(input, seen);
}

function mustHaveTls(input: DbTlsInput): boolean {
  return !MAY_LACK_TLS.includes(input.dbType) || input.entryTls !== 'any' || input.remembered !== undefined;
}

function judgeNoTls(input: DbTlsInput): DbTlsVerdict {
  if (mustHaveTls(input)) {
    return refused('tls-missing');
  }
  return input.acceptsSelfSigned ? { ok: true, tls: { kind: 'none' } } : refused('not-accepted-by-setting');
}

function judgePrivate(input: DbTlsInput, seen: SeenTls): DbTlsVerdict {
  if (input.entryTls === 'ca') {
    return refused('entry-asks-for-ca');
  }
  const tls = heldTo(input, seen.chain);
  if (tls === undefined) {
    return refused('ca-not-sent');
  }
  return input.acceptsSelfSigned ? againstRemembered(input.remembered, seen.chain[0], tls) : refused('not-accepted-by-setting');
}

/** The server's OWN certificate is compared, not its CA. */
function againstRemembered(remembered: string | undefined, own: Buffer, tls: JudgedTls): DbTlsVerdict {
  const shown = createHash('sha256').update(own).digest('hex');
  return remembered === undefined || remembered === shown ? { ok: true, tls, remember: shown } : refused('changed', shown);
}

/** `undefined`: this client cannot be held to this server. */
function heldTo(input: DbTlsInput, chain: readonly Buffer[]): JudgedTls | undefined {
  const certificates = chain.map((der) => new X509Certificate(der));
  const anchor = anchorOf(certificates);
  if (anchor === undefined) {
    return input.dbType === 'postgres' ? { kind: 'sent-alone' } : undefined;
  }
  const name = nameOf(certificates[0], input.host);
  return { kind: 'anchor', pem: anchor.toString(), ...(name === undefined ? {} : { name }) };
}

function anchorOf(chain: readonly X509Certificate[]): X509Certificate | undefined {
  const top = chain[chain.length - 1];
  const linked = chain.every((certificate, index) => signedBy(certificate, chain[index + 1] ?? top));
  if (linked) {
    return top;
  }
  return signedBy(chain[0], chain[0]) ? chain[0] : undefined;
}

function signedBy(certificate: X509Certificate, issuer: X509Certificate): boolean {
  try {
    return certificate.issuer === issuer.subject && certificate.verify(issuer.publicKey);
  } catch {
    return false; // a kind of key this Node does not know
  }
}

const isPlainName = (name: string | undefined): name is string => name !== undefined && PLAIN_NAME.test(name);

/** A name the client can ask for: the entry's host, else a DNS name, else (as TLS libraries do, only with no DNS name at all) the CN. */
function nameOf(own: X509Certificate, host: string): string | undefined {
  if (coversHost(own, host)) {
    return host;
  }
  const dns = (own.subjectAltName ?? '').split(', ').filter((entry) => entry.startsWith('DNS:')).map((entry) => entry.slice('DNS:'.length));
  return dns.length > 0 ? dns.find(isPlainName) : commonNameOf(own);
}

function coversHost(own: X509Certificate, host: string): boolean {
  return isIP(host) === 0 && isPlainName(host) && own.checkHost(host) !== undefined;
}

function commonNameOf(own: X509Certificate): string | undefined {
  const names = own.subject.split('\n').filter((line) => line.startsWith('CN=')).map((line) => line.slice('CN='.length));
  return names.length === 1 ? names.find(isPlainName) : undefined;
}
