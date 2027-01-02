import { clientNameOf } from './bridgedDbSentences';
import { DB_DEFAULT_PORTS, TLS_CHECKBOX } from './dbConnString';
import type { DbEngine } from './dbEngine';
import { jsonForScript } from './webviewHtml';

/** The types with the checkbox, each with the name its hint says. */
const tlsTypes = (): object => Object.fromEntries(Object.entries(TLS_CHECKBOX).map(([type, forms]) => [type, { ...forms, name: clientNameOf(type as DbEngine) }]));

/**
 * The database section of the entry form: the connection string and its fields, each written from the other, and the checkbox "Require TLS".
 *
 * <p>Its own module because `entityFormScript.ts` sat at its limit of 800 lines. Like its neighbours it returns a FRAGMENT, which runs inside the page's one script beside the
 * `val` and `show` helpers it uses. What it writes must be what `bridgedDbProfile.ts` reads.</p>
 */
// One template literal: a browser program that reads from top to bottom.
// eslint-disable-next-line max-lines-per-function
export function dbFormScript(): string {
  return `// ---- DB: connection string <-> parts, default port per type ----
  const DB_DEFAULT_PORTS = ${jsonForScript(DB_DEFAULT_PORTS)};
  const DB_TLS = ${jsonForScript(tlsTypes())};
  const dbPartIds = { host: 'dbHost', port: 'dbPort', database: 'dbName', user: 'dbUser', password: 'dbPassword' };
  let dbSyncing = false;
  // Hidden for a type without it, and still set there by a string that asks for TLS: a change to a type that has it keeps the demand.
  const tlsBox = document.getElementById('dbTls');
  const connPlaceholder = document.getElementById('dbConnection').placeholder;
  const sideOf = (pair) => pair[tlsBox.checked ? 1 : 0];

  function updateDbTypeTexts() {
    const type = val('dbType');
    const tls = DB_TLS[type];
    const port = tls ? sideOf(tls.ports) : DB_DEFAULT_PORTS[type] || '';
    document.getElementById('dbPort').placeholder = port;
    show('dbTlsRow', !!tls);
    document.getElementById('dbTlsName').textContent = tls ? tls.name : '';
    document.getElementById('dbConnection').placeholder = tls
      ? buildConn(type, { host: 'host', port, database: 'db', user: 'user', password: 'pass' }) : connPlaceholder;
    document.getElementById('dbNameLabel').textContent = ({ redis: 'Database number', cassandra: 'Keyspace' })[type] || 'Database';
    for (const id of ['dbNameLabel', 'dbName']) { show(id, type !== 'elasticsearch'); } // it has no databases
  }

  function cleanHostValue(h) {
    h = h.trim();
    const s = h.indexOf('://');
    if (s > 0) { h = h.slice(s + 3); }
    return h.split('/')[0];
  }
  function collapseDoubleScheme(str) {
    const first = str.indexOf('://');
    if (first < 0) { return str; }
    const second = str.indexOf('://', first + 3);
    if (second < 0) { return str; }
    const between = str.slice(first + 3, second);
    // only collapse when the middle chunk looks like a bare scheme (http, https, …)
    if (new RegExp('^[a-zA-Z][a-zA-Z0-9+.-]*$').test(between)) {
      return str.slice(0, first + 3) + str.slice(second + 3);
    }
    return str;
  }
  // new URL leaves out a port that is the scheme's own.
  const OWN_PORTS = { 'http:': '80', 'https:': '443' };
  function portIn(u, str) {
    const authority = str.slice(str.indexOf('://') + 3).split(/[/?#]/)[0];
    return u.port || (/:[0-9]+$/.test(authority) && OWN_PORTS[u.protocol]) || '';
  }
  const isUrl = (str) => /^[a-z][a-z0-9+.:-]*:[/][/]/i.test(str);
  // name=value;name=value: a value in quotes or braces may hold a ";", and a doubled quote stands for one.
  const PAIR = /(?:^|;)([^;=]+)=(\\s*(?:"(?:[^"]|"")*"|'(?:[^']|'')*'|[{](?:[^}]|[}][}])*[}])?[^;]*)/g;
  // The names of each field, asked in this order; of a name written twice the last one counts. A pair with any other name is a part of the rest.
  const PAIR_NAMES = {
    server: ['server', 'host', 'data source', 'address', 'addr', 'network address'], port: ['port'], database: ['database', 'initial catalog'],
    user: ['user id', 'uid', 'user', 'username'], password: ['password', 'pwd'],
  };
  const TYPE_OF_SCHEME = { postgres: 'postgres', postgresql: 'postgres', mysql: 'mysql', mariadb: 'mysql', mongodb: 'mongodb', 'mongodb+srv': 'mongodb' };
  // What the string says and no field shows, a demand for TLS above all, and the type it says it for: an edit of a field writes it again.
  // Redis and the types with the box have their own way to keep the demand.
  const NO_REST = { type: '', query: '', hash: '', pairs: '', srv: false };
  let dbRest = NO_REST;
  function restFor(type, port) {
    if (dbRest.type !== type) { return NO_REST; }
    if (!dbRest.srv || !port) { return dbRest; }
    // mongodb+srv allows no port and means TLS: with a port it is mongodb, and the demand is written out.
    const says = dbRest.query.slice(1).split('&').some((option) => /^(tls|ssl)=/i.test(decodedOr(option)));
    return { ...dbRest, srv: false, query: says ? dbRest.query : '?tls=true' + dbRest.query.replace('?', '&') };
  }
  // PostgreSQL takes these before the address itself, so they go into the fields: left in the rest, they would undo every edit.
  const FIELD_OF_OPTION = new Map([['host', 'host'], ['port', 'port'], ['dbname', 'database'], ['user', 'user'], ['password', 'password']]);
  function takeOptions(query, fields) {
    const kept = query.slice(1).split('&').filter((option) => {
      const name = decodedOr(option.split('=')[0]), raw = option.slice(option.indexOf('=') + 1);
      const field = FIELD_OF_OPTION.get(name), value = name === 'dbname' ? raw : decodedOr(raw);
      if (!field || (name !== 'password' && /[/,]/.test(value))) { return name !== 'hostaddr'; } // no field holds a socket or a list of hosts
      fields[field] = value;
      return false;
    }).join('&');
    return kept && '?' + kept;
  }
  function parseConn(str) {
    str = str.trim();
    if (!str) { return { host: '', port: '', database: '', user: '', password: '', rest: NO_REST }; }
    return isUrl(str) ? parseUrl(collapseDoubleScheme(str)) : parsePairs(str);
  }
  function parseUrl(str) {
    try {
      const u = new URL(str);
      const dec = (x) => { try { return decodeURIComponent(x); } catch { return x; } };
      let db = u.pathname;
      if (db.startsWith('/')) { db = db.slice(1); }
      const fields = { host: u.hostname, port: portIn(u, str), database: DB_TLS[val('dbType')] ? dec(db) : db.split('?')[0], user: dec(u.username), password: dec(u.password) };
      const type = TYPE_OF_SCHEME[u.protocol.slice(0, -1)] || '';
      const query = type === 'postgres' ? takeOptions(u.search, fields) : u.search;
      return { ...fields, rest: { ...NO_REST, type, query, hash: u.hash, srv: u.protocol === 'mongodb+srv:' } };
    } catch { return null; }
  }
  function parsePairs(str) {
    const pairs = [...str.matchAll(PAIR)].map(([, name, value]) => ({ key: name.trim().toLowerCase(), value: value.trim(), text: ';' + name.trim() + '=' + value.trim() }));
    if (pairs.length === 0) { return null; } // half a word is no string yet
    const field = (name) => PAIR_NAMES[name].map((key) => pairs.filter((pair) => pair.key === key).map((pair) => pair.value).pop()).find((value) => value) || '';
    const known = Object.values(PAIR_NAMES).flat();
    let host = field('server'), port = field('port');
    const m = host.match(new RegExp('^(.*?)[,:]([0-9]+)$'));
    if (m) { host = m[1]; port = port || m[2]; }
    return { host, port, database: field('database'), user: field('user'), password: field('password'),
             rest: { ...NO_REST, type: 'mssql', pairs: pairs.filter((pair) => !known.includes(pair.key)).map((pair) => pair.text).join('') } };
  }

  function decodedOr(text) { try { return decodeURIComponent(text); } catch { return text; } }
  // Decoded, as the query itself reads it: ?%74ls=true asks for TLS too.
  // ClickHouse's own programs write secure=true. The query refuses that word, and an edit must not make a plain address of it.
  // A second scheme counts as well: collapseDoubleScheme drops it.
  function demandsTls(conn) {
    return /^(rediss|https):|^[a-z][a-z0-9+.-]*:[/][/](rediss|https):[/][/]/i.test(conn) || conn.split('#')[0].split('?').slice(1).join('?').split('&').some((part) => ['tls=true', 'secure=true', 'secure=1'].includes(decodedOr(part).toLowerCase()));
  }
  function buildConn(type, p) {
    p = { ...p, host: cleanHostValue(p.host || '') };
    if (!p.host && !p.database && !p.user && !p.password) { return ''; }
    const rest = restFor(type, p.port);
    if (type === 'mssql') {
      const out = [];
      if (p.host) { out.push('Server=' + p.host + (p.port ? ',' + p.port : '')); }
      if (p.database) { out.push('Database=' + p.database); }
      if (p.user) { out.push('User Id=' + p.user); }
      if (p.password) { out.push('Password=' + p.password); }
      return out.join(';') + rest.pairs;
    }
    // Redis: a demand for TLS stays, now in the scheme, and a password may stand with no user.
    const redis = demandsTls(val('dbConnection').trim()) ? 'rediss' : 'redis';
    const tls = DB_TLS[type];
    const scheme = tls ? sideOf(tls.schemes) : { postgres: 'postgresql', mongodb: rest.srv ? 'mongodb+srv' : 'mongodb', redis }[type] || 'mysql';
    let s = scheme + '://';
    if (p.user || (type === 'redis' && p.password)) {
      s += encodeURIComponent(p.user);
      if (p.password) { s += ':' + encodeURIComponent(p.password); }
      s += '@';
    }
    s += p.host || '';
    if (p.port) { s += ':' + p.port; }
    if (p.database && type !== 'elasticsearch') { s += '/' + (tls ? encodeURIComponent(p.database) : p.database); }
    if (tls && tls.schemes[0] === tls.schemes[1] && tlsBox.checked) { s += '?tls=true'; }
    return s + (rest.query && !p.database ? '/' : '') + rest.query + rest.hash;
  }

  function dbPartValues() {
    const out = {};
    for (const [part, id] of Object.entries(dbPartIds)) { out[part] = val(id).trim(); }
    if (val('dbType') === 'redis' || DB_TLS[val('dbType')]) { out.password = val(dbPartIds.password); } // a space at its end is part of it
    return out;
  }
  // Only a standard port follows the box: one that a person chose stays.
  function portWithBox() {
    const [plain, secure] = DB_TLS[val('dbType')].ports;
    if (val('dbPort').trim() === (tlsBox.checked ? plain : secure)) { document.getElementById('dbPort').value = sideOf([plain, secure]); }
  }
  function syncTlsFromString() {
    const conn = val('dbConnection').trim();
    if (conn.indexOf('://') > 0) { tlsBox.checked = demandsTls(conn); }
    updateDbTypeTexts();
  }
  function syncPartsFromString() {
    syncTlsFromString();
    const parsed = parseConn(val('dbConnection'));
    if (!parsed) { return; }
    dbRest = parsed.rest;
    dbSyncing = true;
    for (const [part, id] of Object.entries(dbPartIds)) {
      const el = document.getElementById(id);
      if (el) { el.value = parsed[part] || ''; }
    }
    dbSyncing = false;
  }
  document.getElementById('dbConnection').addEventListener('input', () => {
    if (!dbSyncing) { syncPartsFromString(); }
  });
  document.getElementById('dbHost').addEventListener('change', () => {
    // Users paste RDS endpoints as URLs — strip scheme/path, keep the port.
    const raw = val('dbHost').trim();
    let cleaned = cleanHostValue(raw);
    const colon = cleaned.lastIndexOf(':');
    if (colon > 0 && new RegExp('^[0-9]+$').test(cleaned.slice(colon + 1))) {
      // A whole address pasted over another one brings its own port.
      if (val('dbPort').trim() === '' || (DB_TLS[val('dbType')] && raw.includes('://'))) {
        document.getElementById('dbPort').value = cleaned.slice(colon + 1);
      }
      cleaned = cleaned.slice(0, colon);
    }
    if (cleaned !== raw) {
      document.getElementById('dbHost').value = cleaned;
      dbSyncing = true;
      document.getElementById('dbConnection').value = buildConn(val('dbType'), dbPartValues());
      dbSyncing = false;
    }
  });
  for (const [part, id] of Object.entries(dbPartIds)) {
    document.getElementById(id).addEventListener('input', () => {
      if (dbSyncing) { return; }
      // An address pasted into Host loses its scheme there, but not what the scheme asks for.
      if (part === 'host' && DB_TLS[val('dbType')] && demandsTls(val(id).trim())) { tlsBox.checked = true; portWithBox(); updateDbTypeTexts(); }
      dbSyncing = true;
      document.getElementById('dbConnection').value = buildConn(val('dbType'), dbPartValues());
      dbSyncing = false;
    });
  }
  tlsBox.addEventListener('change', () => {
    const parts = dbPartValues();
    const conn = val('dbConnection').trim();
    if (conn !== '' && (!parseConn(conn) || buildConn(val('dbType'), parts) === '')) {
      tlsBox.checked = demandsTls(conn); // a string that no field could be read from stays as it is, and so does the box
      return;
    }
    portWithBox();
    updateDbTypeTexts();
    document.getElementById('dbConnection').value = buildConn(val('dbType'), dbPartValues());
  });
  document.getElementById('dbType').addEventListener('change', () => {
    updateDbTypeTexts();
    const parts = dbPartValues();
    if (Object.values(parts).some((v) => v !== '')) {
      document.getElementById('dbConnection').value = buildConn(val('dbType'), parts);
    }
  });
  updateDbTypeTexts();
  if (val('dbConnection').trim() !== '') { syncPartsFromString(); }`;
}
