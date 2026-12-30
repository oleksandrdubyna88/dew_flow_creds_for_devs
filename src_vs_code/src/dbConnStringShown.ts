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
  return shown === undefined || SECRET_LEFT.test(shown) ? undefined : shown;
}

/** The names a secret travels under, spelled without spaces, `_` and `-`: `Password`, `Pwd`, `sslpassword`, `AccountKey`, `Access Token`. */
const SECRET_NAME = /(?:password|passwd|pwd|passphrase|secret|token|accesskey|accountkey|signature)$|^(?:pass|sig|authmechanismproperties)$/;

/** The last look over the result, for a dialect that is none of the ones below (`host=h password=p` in one value). */
const SECRET_LEFT = /(?:pass|password|passwd|pwd|passphrase|secret|token|access[\s_-]?key|account[\s_-]?key)["'\s]*=/i;

function isSecret(name: string): boolean {
  return SECRET_NAME.test(decoded(name).toLowerCase().replace(/[\s_-]/g, ''));
}

function decoded(name: string): string {
  try {
    return decodeURIComponent(name);
  } catch {
    return name;
  }
}

/** `scheme://user:password@host/db?name=value`, and JDBC's `scheme://host;name=value`. An `@` after the authority: the password may go on past the first `/`, `?`, `#` or `;`. */
function urlShown(scheme: string, rest: string): string | undefined {
  const [, authority, tail] = /^([^/?#;]*)([\s\S]*)$/.exec(rest) ?? ['', '', '@'];
  const options = tail.includes('@') ? undefined : optionsShown(tail);
  return options === undefined ? undefined : scheme + authorityShown(authority) + options;
}

function authorityShown(authority: string): string {
  const at = authority.lastIndexOf('@');
  const user = authority.slice(0, Math.max(at, 0)).split(':')[0];
  return (user === '' ? '' : `${user}@`) + authority.slice(at + 1);
}

const queryShown = (query: string): string => query.split('&').filter((option) => !isSecret(option.split('=')[0])).join('&');

function optionsShown(tail: string): string | undefined {
  const [path] = tail.split(/[?;]/, 1);
  const mark = tail.charAt(path.length);
  const options = tail.slice(path.length + 1);
  const kept = mark === ';' ? pairsShown(options) : queryShown(options);
  return kept === '' ? path : kept && path + mark + kept;
}

/** One `name=value` of the ADO.NET and ODBC dialect, with its `;`: the value bare, in `'…'` or `"…"` (a doubled quote stands for one), or in `{…}`. */
const PAIR = /([^=;]+)=(?:\s*'(?:[^']|'')*'\s*|\s*"(?:[^"]|"")*"\s*|\s*\{(?:[^}]|\}\})*\}\s*|(?!\s*['"{])[^;]*)(?:;|$)/y;

/** `Server=h;Database=d;User Id=u;Password=p`. A piece that is no pair may be the rest of a password with a raw `;`, so then nothing is shown. */
function pairsShown(text: string): string | undefined {
  const kept: string[] = [];
  const pair = new RegExp(PAIR);
  let end = 0;
  for (let found = pair.exec(text); found !== null; found = pair.exec(text)) {
    end = pair.lastIndex;
    kept.push(isSecret(found[1]) ? '' : found[0]);
  }
  return /[^\s;]/.test(text.slice(end)) ? undefined : kept.join('').replace(/;$/, '');
}
