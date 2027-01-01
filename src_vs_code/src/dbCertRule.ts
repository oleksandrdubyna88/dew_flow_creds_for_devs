import { X509Certificate, createHash } from 'node:crypto';
import { isIP } from 'node:net';
import { canMean127 } from './containerDbLaunch';
import { type DbTlsRefusal, type DbTlsSeen, type DbTlsVerdict, type JudgedTls, PUBLIC_MARK } from './bridgedDbRoad';
import { type DbEngine, sendsPasswordAsIs } from './dbEngine';

/**
 * Whether the server a bridged query reached is accepted, and what its client is held to (issue #519, step 1). Pure: no `vscode`, no I/O.
 *
 * <p>A refusal no setting lifts comes before the checkbox, so the person is sent to the setting only where it helps.</p>
 */

export interface DbTlsInput {
  readonly dbType: DbEngine;
  /** For the caller's own words; the rule does not read it. */
  readonly vendorNote?: string;
  readonly seen: DbTlsSeen;
  /** The entry's host. */
  readonly host: string;
  /** The checkbox `credSshManager.acceptSelfSignedDatabaseCertificates`. */
  readonly acceptsSelfSigned: boolean;
  /** What is kept for this entry, server and address, when there is something. */
  readonly remembered: string | undefined;
  /** For a login that sends the password as it is: whether the person allowed that without TLS for this database. With either, the first certificate is a question too. Absent when no password would be sent. */
  readonly withoutTls?: 'asks' | 'allowed';
  /** Whether the person themselves accepted the remembered certificate. An entry that was another type, or had no password, remembered one that nobody was asked about. */
  readonly personTrusts?: boolean;
  /** What the entry's own connection setting asks for: `require`/`REQUIRED`, or `verify-ca`/`verify-full`. */
  readonly entryTls: 'any' | 'required' | 'ca';
}

type SeenTls = Extract<DbTlsSeen, { tls: true }>;

/** The types whose login, as this road runs it, does not give the password away without TLS, and those where that is a question of its own (`withoutTls`). */
const mayLackTls = (dbType: DbEngine): boolean => ['postgres', 'mysql', 'mongodb'].includes(dbType) || sendsPasswordAsIs(dbType);
/** The types the extension asks itself, over the very connection that was judged (`dbOwnRoad.ts`): there is no second connection to hold to anything. */
const onOneConnection = (dbType: DbEngine): boolean => dbType === 'mongodb' || sendsPasswordAsIs(dbType);
/** No leading `-` and no leading `.`: the first reads as an option, the second matches every subdomain in OpenSSL. */
const PLAIN_NAME = /^[A-Za-z0-9_][A-Za-z0-9._-]{0,252}$/;

const refused = (why: DbTlsRefusal, shown?: string): DbTlsVerdict => ({ ok: false, why, ...(shown === undefined ? {} : { shown }) });

export function judgeDbTls(input: DbTlsInput): DbTlsVerdict {
  const { seen } = input;
  if (!seen.tls) {
    return judgeNoTls(input);
  }
  return seen.publicCa === 'names-host' ? { ok: true, tls: { kind: 'public', name: input.host }, remember: PUBLIC_MARK } : judgeOther(input, seen);
}

/** Whether a server with no TLS is refused whatever the checkbox says. */
export function needsTls(input: DbTlsInput): boolean {
  return !mayLackTls(input.dbType) || input.entryTls !== 'any' || input.remembered !== undefined;
}

function judgeNoTls(input: DbTlsInput): DbTlsVerdict {
  if (needsTls(input)) {
    return refused('tls-missing');
  }
  return input.acceptsSelfSigned ? judgeWithoutTls(input) : refused('not-accepted-by-setting');
}

const judgeWithoutTls = ({ withoutTls }: DbTlsInput): DbTlsVerdict => (withoutTls === 'asks' ? refused('password-in-plain') : { ok: true, tls: { kind: 'none' } });

/** Everything but a public certificate for the host. */
function judgeOther(input: DbTlsInput, seen: SeenTls): DbTlsVerdict {
  if (input.entryTls === 'ca') {
    return refused('entry-asks-for-ca');
  }
  const tls = heldTo(input, seen);
  if (tls === undefined) {
    return refused('cannot-be-held');
  }
  return againstRemembered(input, seen.chain[0], tls);
}

/** The server's OWN certificate is compared, not its CA. A changed one is said before the checkbox: the person must not turn that on because of it. */
function againstRemembered(input: DbTlsInput, own: Buffer, tls: JudgedTls): DbTlsVerdict {
  const { remembered, acceptsSelfSigned } = input;
  const shown = createHash('sha256').update(own).digest('hex');
  if (remembered !== undefined && remembered !== shown) {
    return refused('changed', shown);
  }
  return acceptsSelfSigned ? firstOrKnown(input, shown, tls) : refused('not-accepted-by-setting');
}

/** A permission to go without TLS says nothing about a certificate: whoever takes it back must not find one trusted that nobody was asked about. */
const firstOrKnown = ({ personTrusts, withoutTls }: DbTlsInput, shown: string, tls: JudgedTls): DbTlsVerdict =>
  withoutTls !== undefined && personTrusts !== true ? refused('first-certificate', shown) : { ok: true, tls, remember: shown };

/** `mysql` checks a name only if it can be made to mean the tunnel. */
function nameForClient(dbType: DbEngine, name: string | undefined): string | undefined {
  return dbType === 'mysql' && name !== undefined && !canMean127(name) ? undefined : name;
}

/** `undefined`: a client's own connection could not be held to this server. */
function heldTo({ host, dbType }: DbTlsInput, seen: SeenTls): JudgedTls | undefined {
  const certificates = seen.chain.map((der) => new X509Certificate(der));
  return onOneConnection(dbType) ? { kind: 'anchor', pem: certificates[0].toString() } : heldInClient(dbType, host, seen, certificates);
}

function heldInClient(dbType: DbEngine, host: string, seen: SeenTls, certificates: readonly X509Certificate[]): JudgedTls | undefined {
  const name = nameForClient(dbType, nameOf(certificates[0], host));
  return seen.publicCa === 'other-name' ? publicFor(name) : anchored(certificates[0], anchorOf(certificates), name);
}

const publicFor = (name: string | undefined): JudgedTls | undefined => (name === undefined ? undefined : { kind: 'public', name });

const anchorNamed = (anchor: X509Certificate | undefined, name: string): JudgedTls | undefined => anchor && { kind: 'anchor', pem: anchor.toString(), name };

/** The query goes over a second connection. Without a name to check there, a CA would let in every certificate it signed, so then only the server's own will do. */
function anchored(own: X509Certificate, anchor: X509Certificate | undefined, name: string | undefined): JudgedTls | undefined {
  if (name === undefined) {
    return anchor?.fingerprint256 === own.fingerprint256 ? { kind: 'anchor', pem: own.toString() } : undefined;
  }
  return anchorNamed(anchor, name);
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
