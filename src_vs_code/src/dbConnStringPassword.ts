import { parseDbConnectionString, safeDecode, type DbConnParts } from './dbConnString';

/**
 * A stored connection string with another password in it, and every other character as it was typed: options, the scheme and the order are somebody's own words.
 *
 * <p>`undefined` where it is not certain which text the password is. The caller asks BEFORE anything changes on the far side, so a refusal costs nothing, and a wrong guess
 * would leave a server with a password that nobody has.</p>
 */
export function withNewPassword(text: string, password: string): string | undefined {
  const url = URL_TEXT.exec(text);
  const written = url === null ? pairsWith(text, password) : urlWith(url, password);
  return written !== undefined && isOnlyThePassword(parseDbConnectionString(text), parseDbConnectionString(written), password) ? written : undefined;
}

/** What the launcher and the masking will read of it: the same parts as before, and the new password whole. */
const isOnlyThePassword = (before: DbConnParts, after: DbConnParts, password: string): boolean =>
  after.password === password && (['host', 'port', 'database', 'user'] as const).every((part) => before[part] === after[part]);

/** The scheme (twice, where the parser forgives that), the authority, and the rest. */
const URL_TEXT = /^(\s*(?:[a-z][a-z0-9+.-]*:\/\/){1,2})([^/?#]*)([\s\S]*)$/i;

/** A URL with a password among its options is refused: which of the two a client takes is the client's rule. */
const PASSWORD_OPTION = /[?&;]\s*(?:password|passwd|pwd)\s*=/i;

function urlWith([, scheme, authority, rest]: RegExpExecArray, password: string): string | undefined {
  const isTwice = PASSWORD_OPTION.test(rest.replace(/%[0-9a-f]{2}/gi, safeDecode));
  const changed = isTwice ? undefined : authorityWith(authority, password);
  return changed && scheme + changed + rest;
}

/** `user:password@host`. Without a user there is no place for a password. */
function authorityWith(authority: string, password: string): string | undefined {
  const at = authority.lastIndexOf('@');
  const user = authority.slice(0, Math.max(at, 0)).split(':')[0];
  return user === '' ? undefined : `${user}:${encodeURIComponent(password)}${authority.slice(at)}`;
}

/** A value in quotes or braces with a `;` in it (a doubled quote stands for one): the readers do not agree on where it ends. */
const QUOTED_SEMICOLON = /=\s*(?:"(?:[^"]|"")*;|'(?:[^']|'')*;|\{(?:[^}]|\}\})*;)/;

/** Bare, such a value is the start of a quoted one, or makes `==`, which stands for a "=" in the name. */
const OPENS_A_QUOTE = /^["'{=]/;
const LONGER_NAME = /(?:^|;)\s*(?:password|pwd)\s*==/i;

const nameOf = (pair: string): string => pair.split('=', 1)[0].trim().toLowerCase();

const holdsPassword = (pair: string): boolean => pair.includes('=') && ['password', 'pwd'].includes(nameOf(pair));

const intoPair = (pair: string, password: string): string => `${pair.slice(0, pair.indexOf('=') + 1)}${password}`;

/** What a reader of the string could take for something else. */
const isUnclear = (text: string, password: string): boolean => QUOTED_SEMICOLON.test(text) || LONGER_NAME.test(text) || OPENS_A_QUOTE.test(password);

/** Without a user the string signs in some other way. */
const hasUser = (text: string): boolean => parseDbConnectionString(text).user !== undefined;

function pairsWith(text: string, password: string): string | undefined {
  return hasUser(text) && !isUnclear(text, password) ? intoTheOne(text, password) : undefined;
}

function intoTheOne(text: string, password: string): string | undefined {
  const pairs = text.split(';');
  const found = pairs.filter(holdsPassword);
  if (found.length === 0) {
    return `${text}${/;\s*$/.test(text) ? '' : ';'}Password=${password}`;
  }
  return found.length > 1 ? undefined : pairs.map((pair) => (pair === found[0] ? intoPair(pair, password) : pair)).join(';');
}
