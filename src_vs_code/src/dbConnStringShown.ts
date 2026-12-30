import { safeDecode } from './dbConnString';

/**
 * A connection string without its password, for an agent's listing, for *copy without the password* and for psql's argument list.
 *
 * <p>Textual on purpose: a round-trip through `parseDbConnectionString` would discard `sslmode`, `replicaSet` and every other option somebody
 * put there. What is certainly a password is cut out and the rest stays as it was typed. Where the end of the password is a guess, the answer
 * is `undefined` and nothing is shown: a value typed with a raw `@`, `/` or `;` must not leave its second half behind.</p>
 */
export function withoutPassword(connectionString: string): string | undefined {
  const text = connectionString.trim();
  const url = /^([a-z][a-z0-9+.:-]*:\/\/)([\s\S]*)$/i.exec(text);
  const shown = url === null ? pairsShown(text) : urlShown(url[1], url[2]);
  return !shown || holdsSecret(shown) ? undefined : shown;
}

/** The names a secret travels under, spelled without spaces, `_` and `-`: `Password`, `Pwd`, `sslpassword`, `AccountKey`, `Access Token`. */
const SECRET_NAME = /(?:password|passwd|pwd|passphrase|secret|token|accesskey|accountkey|signature)$|^(?:pass|sig|authmechanismproperties)$/;
const SECRET_LEFT = /(?:pass|password|passwd|pwd|passphrase|secret|token|accesskey|accountkey|signature|sig|authmechanismproperties)=/;

const squeezed = (text: string): string => text.replace(/%[0-9a-f]{2}/gi, safeDecode).toLowerCase().replace(/[\s_"'-]/g, '');

const isSecret = (name: string): boolean => SECRET_NAME.test(squeezed(name));

/** The last look over the result, for a dialect that is none of the ones below (`host=h password=p` in one value). */
const holdsSecret = (shown: string): boolean => SECRET_LEFT.test(squeezed(shown));

/** Its address has no user info, so an `@` is only ever part of an option (`user=alice@server`). */
const NO_USER_INFO = /^jdbc:sqlserver:/i;

/** An `@` after an authority with a `:`: the password may go on past the first `/`, `?`, `#` or `;`. And one in the path: Oracle's `user/password@host`. */
const isMaybeCut = (authority: string, tail: string): boolean => (authority.includes(':') ? tail : tail.split(/[?;]/, 1)[0]).includes('@');

/** `scheme://user:password@host/db?name=value`, and JDBC's `scheme://host;name=value`. */
function urlShown(scheme: string, rest: string): string | undefined {
  const [authority] = rest.split(/[/?#;]/, 1);
  const tail = rest.slice(authority.length);
  if (isMaybeCut(authority, tail) && !NO_USER_INFO.test(scheme)) {
    return undefined;
  }
  const parts = [scheme, authorityShown(authority), optionsShown(tail)];
  return parts.includes(undefined) ? undefined : parts.join('');
}

/** A comma in the user info: JDBC gives every host of a list its own, so which part is a password is a guess. */
function authorityShown(authority: string): string | undefined {
  const at = authority.lastIndexOf('@');
  const info = authority.slice(0, Math.max(at, 0));
  const user = info.split(':')[0];
  return info.includes(',') ? undefined : (user === '' ? '' : `${user}@`) + authority.slice(at + 1);
}

/** A piece with no `=`, a quote or a brace beside a password: it may be the rest of one with a raw `&`. */
function queryShown(query: string): string | undefined {
  const options = query.split('&');
  const kept = options.filter((option) => !isSecret(option.split('=')[0]));
  const isCut = kept.length < options.length && kept.some((option) => /^[^=]+$|["'{}]/.test(option));
  return isCut ? undefined : kept.join('&');
}

/** Options of both kinds in one string: what `;` and `?` separate is a guess. */
const ofOneKind = (kept: string | undefined, other: string): string | undefined => (kept?.includes(other) ? undefined : kept);

function optionsShown(tail: string): string | undefined {
  const [path] = tail.split(/[?;]/, 1);
  const mark = tail.charAt(path.length);
  const options = tail.slice(path.length + 1);
  const kept = mark === ';' ? ofOneKind(pairsShown(options), '?') : ofOneKind(queryShown(options), ';');
  return kept === '' ? path : kept && path + mark + kept;
}

/** One `name=value` of the ADO.NET and ODBC dialect, with the `;` around it: the value bare, in `'…'` or `"…"` (a doubled quote stands for one), or in `{…}`. */
const PAIR = /[;\s]*(\w[\w .-]*)=(\s*'(?:[^']|'')*'\s*|\s*"(?:[^"]|"")*"\s*|\s*\{(?:[^}]|\}\})*\}\s*|(?!\s*['"{])[^;]*)(?:;|$)/y;

/**
 * `Server=h;Database=d;User Id=u;Password=p`. A piece that is no pair may be the rest of a password with a raw `;`, so then nothing is shown. Nor is
 * it where a kept value holds a `;`: `{…}` quotes only for ODBC and `"…"` only for ADO.NET, so the other one reads a pair inside it.
 */
function pairsShown(text: string): string | undefined {
  const kept: string[] = [];
  const pair = new RegExp(PAIR);
  let end = 0;
  for (let found = pair.exec(text); found !== null; found = pair.exec(text)) {
    end = pair.lastIndex;
    kept.push(...(isSecret(found[1]) ? [] : [found]).map(([whole, , value]) => (value.includes(';') ? 'secret=' : whole)));
  }
  return /[^\s;]/.test(text.slice(end)) ? undefined : kept.join('').replace(/;$/, '');
}
