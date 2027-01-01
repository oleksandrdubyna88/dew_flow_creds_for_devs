import { clientNameOf } from './bridgedDbSentences';
import { hostPort } from './bridgedDbAddress';
import { type DbCertKey, type DbRoadPerson, PUBLIC_MARK, UNREADABLE_RECORD } from './bridgedDbRoad';
import { bridgeQuotedName } from './bridgeConsentText';

/**
 * The notices of the road to a database through a Remote Bridge: their words, and the rule that keeps an agent from flooding the person with
 * them. Pure, no `vscode`; `dbRoadPerson.ts` shows them.
 */

/** How long a key stays quiet after its notice ended without a click on its button. */
export const NOTICE_QUIET_MS = 10 * 60_000;

export type CertificateNotice = Parameters<DbRoadPerson['certificateChanged']>[0];

/**
 * At most one open notice of a key, and a pause after one that was closed. A call that comes meanwhile shows nothing and changes nothing of
 * the open notice; its line in the journal is the road's.
 */
export class QuietNotices {
  private readonly open = new Set<string>();
  private readonly quietUntil = new Map<string, number>();

  constructor(private readonly now: () => number = () => performance.now()) {}

  /** `show` answers whether the key may show its next notice at once: the person acted on this one. A `show` that fails counts as closed. */
  raise(key: string, show: () => PromiseLike<boolean>): void {
    if (this.open.has(key) || this.now() < (this.quietUntil.get(key) ?? 0)) {
      return;
    }
    this.open.add(key);
    void new Promise<boolean>((resolve) => resolve(show())).then(
      (acted) => this.closed(key, acted),
      () => this.closed(key, false),
    );
  }

  private closed(key: string, acted: boolean): void {
    this.open.delete(key);
    this.quietUntil.set(key, acted ? 0 : this.now() + NOTICE_QUIET_MS);
  }
}

/** One text per remembered certificate. */
export function certKeyText(key: DbCertKey): string {
  return JSON.stringify([key.accountId, key.entityId, key.serverAccountId, key.serverEntityId, key.address.host, key.address.port]);
}

/** A name in a notice: cleaned as in the bridged dialog, and with no `[`, because a notice (unlike a modal) turns `[text](address)` into a link. */
const noticeName = (name: string): string => bridgeQuotedName(name).replaceAll('[', '(').replaceAll(']', ')');

const SHOWN_HEX = 16;
const short = (fingerprint: string): string => `${fingerprint.slice(0, SHOWN_HEX)}…`;
const WORDS: Readonly<Record<string, string>> = { [PUBLIC_MARK]: 'a certificate of a public CA.' };

export function settingNotice(entryName: string): string {
  return (
    `The query for "${noticeName(entryName)}" was not run. Its database has a self-signed certificate, one of a private CA or one for another name, or no TLS, ` +
    'and that is not accepted through a Remote Bridge by default. If you know this database, you can turn on ' +
    '"Accept Self Signed Database Certificates" in Settings (the "…" menu of CredsForDevs); the text there says what the risk is.'
  );
}

export type PlainPasswordNotice = Parameters<DbRoadPerson['passwordInPlain']>[0];

const nameOrGone = (name: string | undefined): string => (name === undefined ? 'an entry that is not in the vault now' : `"${noticeName(name)}"`);

/** Which database it is, in the list of Settings. */
export const plainPlaceText = (entryName: string | undefined, serverName: string | undefined, at: string): string =>
  `${nameOrGone(entryName)}, as seen from ${nameOrGone(serverName)}, allowed on ${new Date(at).toLocaleString()}`;

export function plainPasswordNotice(notice: Omit<PlainPasswordNotice, 'allow'>): string {
  return (
    `The query for "${noticeName(notice.entryName)}" was not run. ${clientNameOf(notice.dbType)} at ${hostPort(notice.key.address)}, as seen from "${noticeName(notice.serverName)}", has no TLS, ` +
    `and ${clientNameOf(notice.dbType)} is sent its password as it is. A program that takes the place of this database on that server gets the password, and the agent runs on that server.`
  );
}

type Shown = Pick<CertificateNotice, 'dbType' | 'key' | 'entryName' | 'serverName' | 'remembered' | 'shown'>;

export function certificateNotice(notice: Shown): string {
  const place = `The database of "${noticeName(notice.entryName)}" at ${hostPort(notice.key.address)}, as seen from "${noticeName(notice.serverName)}", `;
  return place + (WORDS_OF[notice.remembered] ?? changedWords)(notice);
}

/** Only a database that is sent its password as it is gets here with nothing remembered: the rule asks about its first certificate. */
export const isFirst = ({ remembered }: Pick<Shown, 'remembered'>): boolean => remembered === '';

const firstWords = ({ dbType, shown }: Shown): string =>
  `shows the certificate ${short(shown)} No public CA vouches for it, and ${clientNameOf(dbType)} is sent its password as it is, so the query was not run. ` +
  'Allow it only if you know that this is your database: a program that takes its place on that server can show a certificate of its own and get the password, and the agent runs on that server.';

const unreadableWords = ({ shown }: Shown): string =>
  `shows the certificate ${short(shown)} The record of the certificate it had before cannot be read, so the two could not be compared and the query was not run. ` +
  'Trust it only if you know that this is your database: something else that answers in its place would get the password.';

const WORDS_OF: Readonly<Record<string, (notice: Shown) => string>> = { '': firstWords, [UNREADABLE_RECORD]: unreadableWords };

function changedWords(notice: Shown): string {
  return (
    'shows another certificate than the remembered one, so the query was not run. ' +
    `Remembered: ${WORDS[notice.remembered] ?? short(notice.remembered)} Shown: ${short(notice.shown)} ` +
    'This is normal after a restart of a SQL Server with no configured certificate, which makes a new one each time, and after somebody ' +
    'replaced the certificate. If neither happened, do not trust it: something else may be answering in place of the database, and it would get the password.'
  );
}
