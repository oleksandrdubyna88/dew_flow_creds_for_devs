import type { Duplex } from 'node:stream';
import type { DbEngine } from './dbEngine';

/**
 * The shared words of the road a bridged database query takes on Windows (issue #519, step 1). Types and the default ports; no `vscode`.
 *
 * <p>The database is reached from the bridge's SERVER: `ssh -W <host>:<port>` over the bridge's own SSH entry. The client runs in a container with
 * no network, and its one connection is joined to that `ssh`. Before a password is sent the extension reads the server's certificate over a
 * connection of its own ({@link DbTlsSeen}), a pure rule judges it ({@link DbTlsVerdict}), and the client is told to accept what was judged and
 * nothing else ({@link JudgedTls}).</p>
 */

/** The address as the bridge's server sees it: `localhost` is that server. An IPv6 host stands without brackets. */
export interface DbAddress {
  readonly host: string;
  readonly port: number;
}

/** What a server showed when it was asked to start TLS. `chain` is the DER certificates it SENT, its own first. */
export type DbTlsSeen =
  | { readonly tls: false }
  | {
      readonly tls: true;
      readonly chain: readonly Buffer[];
      /** Whether a CA of Node's own bundled list (`tls.rootCertificates`, not the computer's) signed it and it is in date: then whether it names the host. */
      readonly publicCa: 'names-host' | 'other-name' | 'none';
    };

/**
 * What the client is held to.
 *
 * <p>`public`: a CA of the image's store AND `name`, the host's or, for a certificate of another name, the certificate's. `anchor`: `pem` is the one certificate it trusts (the server's own, or the self-signed
 * CA the server sent), and `name` a name the judged certificate carries (absent when it carries none). `none`: TLS is switched off by name.</p>
 */
export type JudgedTls =
  | { readonly kind: 'public'; readonly name: string }
  | { readonly kind: 'anchor'; readonly pem: string; readonly name?: string }
  | { readonly kind: 'none' };

/** What a remembered certificate belongs to. */
export interface DbCertKey {
  readonly accountId: string;
  readonly entityId: string;
  /** The bridge's own SSH entry and its account. */
  readonly serverAccountId: string;
  readonly serverEntityId: string;
  readonly address: DbAddress;
}

/** Why a server is not accepted. The person is told in words of `bridgedDbSentences.ts`; the agent reads only the general sentence. */
export type DbTlsRefusal =
  /** Self-signed, of a private CA, for another name, or no TLS, and the checkbox is off. */
  | 'not-accepted-by-setting'
  /** Another certificate than the remembered one. */
  | 'changed'
  /** No TLS where a certificate is remembered, where the entry asks for TLS, or where the type needs it (SQL Server). */
  | 'tls-missing'
  /** The entry's own setting asks for a CA check (`verify-ca`, `verify-full`) and no public CA signed it. */
  | 'entry-asks-for-ca'
  /** No TLS, and the entry has a password that this database is sent as it is (`sendsPasswordAsIs`); the person did not allow that for this database. */
  | 'password-in-plain'
  /** The first certificate of such a database, and no public CA vouches for it: whoever holds it would be sent the password as it is. */
  | 'first-certificate'
  /** The second connection could not be held to it: a private CA that the server did not send, or no name the client can ask for. */
  | 'cannot-be-held';

/** What is remembered of a server that showed a public certificate for its host: anything less is then a changed certificate, never a first contact. */
export const PUBLIC_MARK = 'public';
/** Stands for a record that cannot be read: it equals no certificate, so the person must trust what the server shows, unless that is a public certificate for the host. */
export const UNREADABLE_RECORD = 'unreadable';

/** The rule's answer. `remember` is to be kept before the client runs: the SHA-256 (lower-case hex) of the server's own certificate, or {@link PUBLIC_MARK}. */
export type DbTlsVerdict =
  | { readonly ok: true; readonly tls: JudgedTls; readonly remember?: string }
  | { readonly ok: false; readonly why: DbTlsRefusal; readonly shown?: string };

/** One live connection from the bridge's server to {@link DbAddress}, and the `ssh` that carries it. */
export interface DbTunnel {
  /** The bytes to and from the database. It never emits an unhandled `error`: a broken tunnel ends it. */
  readonly stream: Duplex;
  /** Resolves when that `ssh` has ended, whatever the reason. `stderr` is bounded. Never rejects. */
  readonly ended: Promise<{ readonly exitCode: number | null; readonly stderr: string }>;
  /** Ends `ssh` and removes the files of the call (key, config). Idempotent; resolves when the child is gone. */
  close(): Promise<void>;
}

/** What the wiring gives the road of the person's side. Pure here; the `vscode` half implements it. */
export interface DbRoadPerson {
  /** The checkbox `credSshManager.acceptSelfSignedDatabaseCertificates`, read at the call. */
  acceptsSelfSigned(): boolean;
  /** Tells the person about a refusal they can lift in Settings. At most one such notice of an entry is open at a time. */
  settingWouldHelp(entryName: string): void;
  /** Tells the person the certificate is another one, with *Trust the new one*, or, with `remembered` empty, asks about the first one of a database that is sent its password as it is. At most one notice of a key is open at a time; `trust` runs on the click. */
  certificateChanged(notice: { readonly dbType: DbEngine; readonly key: DbCertKey; readonly entryName: string; readonly serverName: string; readonly remembered: string; readonly shown: string; readonly trust: () => void }): void;
  /** Asks the person whether this database may get its password without TLS. At most one such notice of a key is open at a time; `allow` runs on the click. */
  passwordInPlain(notice: { readonly dbType: DbEngine; readonly key: DbCertKey; readonly entryName: string; readonly serverName: string; readonly allow: () => void }): void;
}

/** The default port of each type the road serves. */
export const DB_DEFAULT_PORTS: Readonly<Partial<Record<DbEngine, number>>> = { postgres: 5432, mysql: 3306, mssql: 1433, mongodb: 27017, redis: 6379, clickhouse: 8123, elasticsearch: 9200, cassandra: 9042 };
