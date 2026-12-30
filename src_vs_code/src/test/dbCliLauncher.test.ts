import assert from 'node:assert/strict';
import { test } from 'node:test';
import { DbType } from '../types';
import { buildDbQueryLaunch, refuseQuery } from '../dbCliLauncher';
import { REFUSED, stored } from './bridgedDbCases';
import { verdictOf } from './bridgedDbVerdicts';
import type { DbVendor } from '../bridgedDbClient';
import type { JudgedTls } from '../bridgedDbRoad';


// eslint-disable-next-line complexity
test('postgres carries the password in the environment, never in argv', () => {
  const launch = buildDbQueryLaunch(
    'postgres',
    'postgresql://alice:hunter2@db:5432/orders',
    'select 1',
  );

  assert.equal(launch?.args.join(' ').includes('hunter2'), false);
  assert.equal(launch?.env.PGPASSWORD, 'hunter2');
  // The rest of the URI survives — sslmode and friends live in the query string, and
  // decomposing into host/port/db would silently drop them.
  assert.equal(launch?.args.some((a) => a.includes('db:5432/orders')), true);
  assert.equal(launch?.args.includes(' select 1'), true);
});

test('a password in the query string of a postgres address travels by the environment too, as libpq reads it', () => {
  for (const [uri, word] of [
    ['postgres://db/orders?user=alice&password=hunter2', 'hunter2'],
    ['postgres://alice:first@db/orders?password=second&%70assword=hunter%2B2+#x', 'hunter+2+#x'],
  ]) {
    const launch = buildDbQueryLaunch('postgres', uri, 'select 1');
    assert.doesNotMatch(String(launch?.args), /hunter|first|second/);
    assert.equal(launch?.env.PGPASSWORD, word);
  }
});

// eslint-disable-next-line complexity
test('mysql passes host, port and database as flags and the password by environment', () => {
  const launch = buildDbQueryLaunch('mysql', 'mysql://bob:s3cret@h:3307/shop', 'select 2');

  assert.equal(launch?.args.join(' ').includes('s3cret'), false);
  assert.equal(launch?.env.MYSQL_PWD, 's3cret');
  assert.equal(launch?.args.includes('-h'), true);
  assert.equal(launch?.args.includes('h'), true);
  assert.equal(launch?.args.includes('select 2'), true);
});

test('mssql uses its own environment variables', () => {
  const launch = buildDbQueryLaunch('mssql', 'mssql://sa:Pw1@srv:1433/db', 'select 3');

  assert.equal(launch?.args.join(' ').includes('Pw1'), false);
  assert.equal(launch?.env.SQLCMDPASSWORD, 'Pw1');
  assert.equal(launch?.env.SQLCMDUSER, 'sa');
});

test('mongodb is refused rather than served insecurely', () => {
  // refuseQuery stays silent for it on purpose: the caller then reaches buildDbQueryLaunch,
  // whose refusal is the sentence an agent has always seen for mongodb.
  assert.equal(refuseQuery('mongodb', 'db.x.find()'), undefined);
  // mongosh has no password environment variable, and its --eval runs in the same JS
  // interpreter that could read process.env — so an agent's "query" could print the
  // password back. Refusing beats a channel that leaks by design.
  assert.equal(buildDbQueryLaunch('mongodb', 'mongodb://u:p@h:27017/d', 'db.x.find()'), undefined);
});

test('postgres hands the connection string as a `--`-guarded positional, never an option', () => {
  const launch = buildDbQueryLaunch('postgres', 'postgresql://alice:pw@db:5432/orders', 'select 1');
  const args = launch?.args ?? [];
  const sep = args.indexOf('--');
  assert.notEqual(sep, -1); // there IS a `--`
  // the connection string comes AFTER it, so psql's getopt can never read it as an option
  const uriIdx = args.findIndex((a) => a.includes('db:5432/orders'));
  assert.equal(uriIdx > sep, true);
  // and -c / the query stay BEFORE the `--`, as real options
  assert.equal(args.indexOf('-c') < sep, true);
  assert.notEqual(args.indexOf(' select 1'), -1); // indexOf's -1 would make the next line vacuously true
  assert.equal(args.indexOf(' select 1') < sep, true);
});

test('a postgres connection string that could carry psql options is refused, not launched', () => {
  // psql's own `-o |command` opens a pipe through a shell; a leading-dash bare argument
  // reaches that parser. The launcher must refuse it rather than build a psql invocation.
  assert.equal(buildDbQueryLaunch('postgres', '-o|touch /tmp/pwned', 'select 1'), undefined);
});

/**
 * Client meta-commands are a shell escape, and the shell inherits the password.
 *
 * The broker's promise is that an agent can USE a database credential without ever
 * receiving it. Every SQL client here has a client-side command language that runs local
 * programs — psql's `\!`, mysql's `\!` / `system`, sqlcmd's `:!!` — and the child process
 * carries the password in its environment by design (PGPASSWORD, MYSQL_PWD,
 * SQLCMDPASSWORD). So `\! echo $PGPASSWORD` is a syntactically valid "query" whose stdout
 * IS the password, returned to the agent verbatim, with no further consent after the first
 * Allow. mongodb was refused for exactly this reason; these three were not checked against
 * it. Prove the shape, never sanitize.
 */

const PG = 'postgresql://alice:hunter2@db:5432/orders';
const MY = 'mysql://alice:hunter2@db:3306/orders';
const MS = 'mssql://alice:hunter2@db:1433/orders';
// Spelled out rather than escaped: a backslash literal is exactly the character that gets
// mangled by every layer between an editor and a test file, and this test is ABOUT it.
const BS = String.fromCharCode(92);
const NL = String.fromCharCode(10);

test('psql: a backslash meta-command is refused, whatever it is', () => {
  for (const q of [
    BS + '! echo $PGPASSWORD',
    '  ' + BS + '! id',
    BS + "copy t to program 'cat'",
    'select 1;' + NL + BS + '! id',
  ]) {
    assert.notEqual(refuseQuery('postgres', q), undefined, `should refuse: ${q}`);
    assert.equal(buildDbQueryLaunch('postgres', PG, q), undefined, `should not launch: ${q}`);
  }
});

test('mysql: any backslash is refused — the client executes \\! wherever it sees it outside quotes', () => {
  for (const q of [BS + '! id', 'select 1 ' + BS + '! id', 'select 1; ' + BS + '. /etc/passwd']) {
    assert.notEqual(refuseQuery('mysql', q), undefined, `should refuse: ${q}`);
    assert.equal(buildDbQueryLaunch('mysql', MY, q), undefined);
  }
});

test('mysql: long-form client commands at a statement start are refused', () => {
  for (const q of [
    'system id',
    'SYSTEM id',
    'select 1; system id',
    'select 1;' + NL + 'source /etc/passwd',
    'tee /tmp/out',
    'pager cat',
  ]) {
    assert.notEqual(refuseQuery('mysql', q), undefined, `should refuse: ${q}`);
  }
  // A word that merely begins with the same letters is SQL, not a command.
  assert.equal(refuseQuery('mysql', 'select system_user()'), undefined);
  assert.equal(refuseQuery('mysql', 'select * from pager_log'), undefined);
});

test('sqlcmd: a line starting with ":" or "!!" is a client command and is refused', () => {
  for (const q of [
    ':!! echo %SQLCMDPASSWORD%',
    '!! whoami',
    ':r c:' + BS + 'x.sql',
    'select 1' + NL + 'GO' + NL + ':!! id',
    '  :out c:' + BS + 'dump.txt',
  ]) {
    assert.notEqual(refuseQuery('mssql', q), undefined, `should refuse: ${q}`);
    assert.equal(buildDbQueryLaunch('mssql', MS, q), undefined);
  }
  assert.equal(refuseQuery('mssql', 'select 1'), undefined);
});

test('sqlcmd: scripting-variable substitution is switched off, so $(SQLCMDPASSWORD) is text', () => {
  // sqlcmd resolves $(NAME) from its scripting variables and then from the environment —
  // SQLCMDPASSWORD included. -x makes the sequence literal.
  const launch = buildDbQueryLaunch('mssql', MS, "select '$(SQLCMDPASSWORD)'");
  assert.notEqual(launch, undefined);
  assert.ok(launch!.args.includes('-x'), `args: ${launch!.args.join(' ')}`);
});

/**
 * The gate against the client's own commands, row by row.
 *
 * Every refused input uses the sentinel ZQ9SENT where a command needs an argument, and
 * 127.0.0.2 where it names a host, so the last test can prove that a refusal repeats nothing
 * from the query. Rows named "guard" pass on the unfixed function by design: they pin an allow
 * or an existing refusal so a later edit cannot move it.
 */
const SENT = 'ZQ9SENT';
const HOST2 = '127.0.0.2';
const CR = String.fromCharCode(13);
const BOM = '﻿';
const FW_BS = '＼'; // fullwidth reverse solidus
const FW_COLON = '：';
const FW_SYSTEM = 'ｓｙｓｔｅｍ';

function assertRefused(dbType: DbType, query: string, named?: string): void {
  const reason = refuseQuery(dbType, query);
  assert.notEqual(reason, undefined, `should refuse (${dbType}): ${JSON.stringify(query)}`);
  if (named !== undefined) {
    assert.ok((reason ?? '').includes(`"${named}"`), `should name ${named}: ${reason}`);
  }
}

function refuses(label: string, dbType: DbType, inputs: string[], named?: string): void {
  for (const q of inputs) {
    test(`${label}: ${dbType} refuses ${JSON.stringify(q)}`, () => assertRefused(dbType, q, named));
  }
}

const MYSQL_CONNECT = [
  `connect ${SENT} ${HOST2}`,
  `CONNECT ${SENT} ${HOST2}`,
  `select 1;${NL}connect ${SENT} ${HOST2}`,
];
const MYSQL_SSL_PRINT = [`ssl_session_data_print ${SENT}`];
const MYSQL_DELIMITER = ['delimiter //'];
const MYSQL_COMMENT_HIDDEN: Array<[string, string]> = [
  [`/* ; */ connect ${SENT} ${HOST2}`, 'connect'],
  [`/*${NL}*/ connect ${SENT};`, 'connect'],
  [`connect/*x*/ ${SENT};`, 'connect'],
  [`system/*+*/ ${SENT};`, 'system'],
  [`/*!*/ system ${SENT};`, 'system'],
  [`system#x${NL}${SENT}`, 'system'],
  [`system-- x${NL}${SENT}`, 'system'],
  [`/*x*/connect ${SENT}`, 'connect'],
  [`-- x${NL}connect ${SENT}`, 'connect'],
  [`# x${NL}connect ${SENT}`, 'connect'],
  [`  /* a */ /* b */ system ${SENT}`, 'system'],
];
const MYSQL_CR = [`select 1${CR}system ${SENT}`];
const MYSQL_OVER_REFUSED = [`select a,${NL}connect${NL}from t`];
const MYSQL_INSIDE_COMMENT = [
  // Accepted over-refusal (plan 2.1): the split cuts at the end of a block comment and at every
  // line break, so a refused word first on a line INSIDE a multi-line comment is refused. Both
  // real clients would only run the comment and the select; the gate cannot tell a comment's
  // inside from a statement start without parsing SQL, which it refuses to do.
  `/*${NL}system maintenance notes${NL}*/${NL}select 1`,
];
const MYSQL_FOLDED = [`${FW_SYSTEM} ${SENT}`, `${FW_BS}! ${SENT}`];
const MYSQL_ALREADY_REFUSED = [
  `${BOM}system ${SENT}`,
  `select 1;${CR}system ${SENT}`,
  `system ${SENT}`,
  `source ${SENT}`,
  `tee ${SENT}`,
  `pager ${SENT}`,
  `select 1; system ${SENT}`,
];
const MSSQL_COMMAND_AFTER_CR = [`select 1${CR}:!! ${SENT}`, `/*x*/:!! ${SENT}`, `${FW_COLON}!! ${SENT}`];
const MSSQL_ED = ['ed', '  ED', 'ed -- x', `select 1${NL}ed`];
const MSSQL_ALREADY_REFUSED = [`:connect ${SENT}`, `select 1${NL}:!! ${SENT}`];
const PG_CR_AND_FOLDED = [`select 1${CR}${BS}! ${SENT}`, `${FW_BS}! ${SENT}`];
const PG_ALREADY_REFUSED = [`${BS}! ${SENT}`, `select 1;${NL}${BS}! ${SENT}`];

refuses('RED', 'mysql', MYSQL_CONNECT, 'connect');
refuses('RED', 'mysql', MYSQL_SSL_PRINT, 'ssl_session_data_print');
refuses('RED', 'mysql', MYSQL_DELIMITER, 'delimiter');
for (const [q, word] of MYSQL_COMMENT_HIDDEN) {
  refuses('RED comment-hidden', 'mysql', [q], word);
}
refuses('RED bare CR', 'mysql', MYSQL_CR, 'system');
refuses('RED accepted over-refusal', 'mysql', MYSQL_OVER_REFUSED, 'connect');
refuses('guard accepted over-refusal inside a comment', 'mysql', MYSQL_INSIDE_COMMENT, 'system');
refuses('RED folded', 'mysql', MYSQL_FOLDED);
refuses('guard', 'mysql', MYSQL_ALREADY_REFUSED);
refuses('guard', 'mysql', ['edit', '/*x*/edit'], 'edit');
refuses('guard fullwidth backslash inside a string', 'mysql', [`select '${FW_BS}'`]);
refuses('RED', 'mssql', MSSQL_COMMAND_AFTER_CR);
refuses('RED ed', 'mssql', MSSQL_ED);
refuses('guard', 'mssql', MSSQL_ALREADY_REFUSED);
refuses('RED', 'postgres', PG_CR_AND_FOLDED);
refuses('guard', 'postgres', PG_ALREADY_REFUSED);

function assertBetween(args: string[], flag: string, after: number, before: number): void {
  const at = args.indexOf(flag);
  assert.notEqual(at, -1, `missing ${flag}: ${args.join(' ')}`);
  assert.ok(at > after, `${flag} must follow the connection flags: ${args.join(' ')}`);
  assert.ok(at < before, `${flag} must precede -e: ${args.join(' ')}`);
}

test('mysql: the launch pins named commands, the delimiter and LOCAL INFILE after the connection flags and before -e, and never --no-defaults', () => {
  const args = buildDbQueryLaunch('mysql', MY, 'select 2')?.args ?? [];
  assert.notEqual(args.indexOf('-D'), -1);
  assert.notEqual(args.indexOf('-e'), -1);
  for (const flag of ['--skip-named-commands', '--delimiter=;', '--local-infile=0']) {
    assertBetween(args, flag, args.indexOf('-D'), args.indexOf('-e'));
  }
  assert.equal(args.includes('--no-defaults'), false);
});

test('fail closed: a database type with no rule is refused, not allowed', () => {
  // A SQL client added to DbType later, with a password variable and no case in the gate,
  // must not let every client command through.
  const reason = refuseQuery('oracle' as DbType, 'select 1');
  assert.notEqual(reason, undefined);
  assert.equal(buildDbQueryLaunch('oracle' as DbType, 'oracle://u:p@h:1521/d', 'select 1'), undefined);
});

/* ---------------------------------------------------------------------------------------------------------------
 * E1.6 B8 (Q1-Q3): the flags a bridged query adds, so the person's own client configuration is not read
 * ------------------------------------------------------------------------------------------------------------- */

/** What a bridged launch is handed after the call's client check: the vendor the check read, and the file it found. */
const bridgedWith = (vendor: DbVendor): { readonly bridged: true; readonly absentFile: string; readonly verdict: ReturnType<typeof verdictOf> } => ({ bridged: true, absentFile: ABSENT, verdict: verdictOf(vendor) });

/** What the production caller hands a bridged launch: a path from `materializedKeyPath`, in a folder nothing ever writes this name into (Y6). */
const ABSENT = '/k/keys/1/no-client-file';


test('Q7 (§S6.15 Z4, T50): a bridged mssql launch asks for none of the four; an entry with no stored password, or no user, is refused for each client', () => {
  assert.deepEqual(buildDbQueryLaunch('mssql', MS, 'select 1', bridgedWith('odbc-sqlcmd'))?.env, { SQLCMDPASSWORD: 'hunter2', SQLCMDUSER: 'alice' });
  const noPassword = { postgres: 'postgresql://alice@db:5432/orders', mysql: 'mysql://bob@h:3307/shop', mssql: 'Server=h,1433;Database=d;User Id=sa' } as const;
  const noUser = { postgres: 'postgresql://:pw@db:5432/orders', mysql: 'mysql://:pw@h:3307/shop', mssql: 'Server=h,1433;Database=d;Password=pw' } as const;
  const vendors = { postgres: 'postgresql', mysql: 'oracle', mssql: 'odbc-sqlcmd' } as const;
  for (const dbType of ['postgres', 'mysql', 'mssql'] as const) {
    assert.equal(buildDbQueryLaunch(dbType, noPassword[dbType], 'select 1', bridgedWith(vendors[dbType])), undefined, `${dbType}: no stored password`);
    assert.equal(buildDbQueryLaunch(dbType, noUser[dbType], 'select 1', bridgedWith(vendors[dbType])), undefined, `${dbType}: no user`);
    assert.notEqual(buildDbQueryLaunch(dbType, noPassword[dbType], 'select 1'), undefined, `${dbType}: off a bridge the entry is served, as today`);
  }
});

test('Q10 (§S6.15 Z4, T47, T51): a bridged launch of each refused connection of DP4-DP11 is refused, with a query that would pass', () => {
  for (const refused of REFUSED) {
    const vendor = { postgres: 'postgresql', mysql: 'oracle', mssql: 'odbc-sqlcmd', mongodb: 'postgresql' }[refused.dbType] as DbVendor;
    assert.equal(buildDbQueryLaunch(refused.dbType, stored(refused), 'select 1', bridgedWith(vendor)), undefined, refused.id);
  }
});

/* ---------------------------------------------------------------------------------------------------------------
 * The container road (#519): the client is told the tunnel's end and the judged TLS, whatever the entry says. What each word does to a real server was
 * measured with the image's clients; these tests hold the words.
 * ------------------------------------------------------------------------------------------------------------- */

/** Local entries as people hold them: each asks for no TLS, or for any certificate. */
const LOOSE = {
  postgres: 'postgresql://alice:hunter2@db.example:6543/orders?sslmode=disable',
  mysql: 'mysql://alice:hunter2@db.example:6543/orders?ssl-mode=PREFERRED',
  mssql: 'Server=db.example,6543;Database=orders;User Id=alice;Password=hunter2;Encrypt=no;TrustServerCertificate=True',
} as const;
const IMAGE_VENDOR = { postgres: 'postgresql', mysql: 'oracle', mssql: 'odbc-sqlcmd' } as const;
type RoadType = keyof typeof LOOSE;
const ROAD_TYPES = ['postgres', 'mysql', 'mssql'] as const;

const tunnelled = (dbType: RoadType, tls: JudgedTls): ReturnType<typeof buildDbQueryLaunch> =>
  buildDbQueryLaunch(dbType, LOOSE[dbType], 'select 1', { bridged: true, verdict: verdictOf(IMAGE_VENDOR[dbType]), container: { tls, port: 7001 } });

/** The arguments of a launch that must exist. */
function argsOf(launch: ReturnType<typeof tunnelled>): readonly string[] {
  assert.ok(launch !== undefined, 'a launch');
  return launch.args;
}

/** The value after a flag. */
const after = (args: readonly string[], flag: string): string => args[args.indexOf(flag) + 1];

/** libpq's reading of the keyword string: the last value of a keyword wins. */
const libpq = (launch: ReturnType<typeof tunnelled>): Record<string, string> =>
  Object.fromEntries([...argsOf(launch).slice(-1)[0].matchAll(/(\w+)='([^']*)'/g)].map(([, key, value]) => [key, value]));

const PUBLIC: JudgedTls = { kind: 'public', name: 'db.example' };
const ANCHOR: JudgedTls = { kind: 'anchor', pem: 'the certificate', name: 'inner.example' };
const NAMELESS: JudgedTls = { kind: 'anchor', pem: 'the certificate' };
const NO_TLS: JudgedTls = { kind: 'none' };

test('container road: every launch goes to the end of the tunnel, with no password and no TLS word of the entry in its arguments', () => {
  const words = { postgres: "hostaddr='127.0.0.1' port='7001'", mysql: '-P 7001', mssql: '-S tcp:127.0.0.1,7001' };
  for (const dbType of ROAD_TYPES) {
    for (const tls of [PUBLIC, ANCHOR]) {
      const text = argsOf(tunnelled(dbType, tls)).join(' ');
      assert.ok(text.includes(words[dbType]), `${dbType}: ${text}`);
      assert.doesNotMatch(text, /hunter2|6543|sslmode='disable'|PREFERRED|(?:^| )-C(?: |$)/, dbType);
    }
  }
});

test('container road, psql: each judged kind holds the server to a certificate or to SCRAM, and nothing in between', () => {
  const held = (tls: JudgedTls): unknown[] => {
    const said = libpq(tunnelled('postgres', tls));
    return [said.sslmode, said.host, said.sslrootcert, said.require_auth, said.channel_binding, said.gssencmode];
  };
  const logins = 'password,md5,scram-sha-256';
  assert.deepEqual(held(PUBLIC), ['verify-full', 'db.example', 'system', logins, undefined, 'disable']);
  assert.deepEqual(held(ANCHOR), ['verify-full', 'inner.example', '/tmp/anchor.pem', logins, undefined, 'disable']);
  assert.deepEqual(held(NAMELESS), ['verify-ca', '127.0.0.1', '/tmp/anchor.pem', logins, undefined, 'disable']);
  assert.deepEqual(held(NO_TLS), ['disable', '127.0.0.1', undefined, 'scram-sha-256', undefined, 'disable']);
});

test('container road, mysql: each judged kind has one TLS mode, and no login method of the server gets the password', () => {
  const tlsWords = (tls: JudgedTls): unknown[] => {
    const launch = tunnelled('mysql', tls);
    const args = argsOf(launch);
    return [...args.filter((arg) => arg.startsWith('--ssl')), after(args, '-h'), launch?.hostName];
  };
  assert.deepEqual(tlsWords(PUBLIC), ['--ssl-mode=VERIFY_IDENTITY', '--ssl-ca=/etc/ssl/certs/ca-certificates.crt', 'db.example', 'db.example']);
  assert.deepEqual(tlsWords(ANCHOR), ['--ssl-mode=VERIFY_IDENTITY', '--ssl-ca=/tmp/anchor.pem', 'inner.example', 'inner.example']);
  assert.deepEqual(tlsWords(NAMELESS), ['--ssl-mode=VERIFY_CA', '--ssl-ca=/tmp/anchor.pem', '127.0.0.1', undefined]);
  assert.deepEqual(tlsWords(NO_TLS), ['--ssl-mode=DISABLED', '127.0.0.1', undefined]);
  for (const tls of [PUBLIC, ANCHOR, NAMELESS, NO_TLS]) {
    const args = argsOf(tunnelled('mysql', tls));
    for (const control of ['--no-defaults', '--skip-enable-cleartext-plugin', '--server-public-key-path=/opt/creds/nobodys-key.pem', '--skip-reconnect']) {
      assert.ok(args.includes(control), `${tls.kind}: ${control}`);
    }
    assert.ok(!args.some((arg) => arg.startsWith('--get-server-public-key')), tls.kind);
  }
});

test('container road, sqlcmd: always encrypted, held to the name, and to the anchor alone when there is one', () => {
  for (const [tls, name] of [[PUBLIC, 'db.example'], [ANCHOR, 'inner.example']] as const) {
    const args = argsOf(tunnelled('mssql', tls));
    assert.ok(args.includes('-Nm'), tls.kind);
    assert.equal(after(args, '-F'), name);
  }
  assert.deepEqual(tunnelled('mssql', ANCHOR)?.env, { SQLCMDPASSWORD: 'hunter2', SQLCMDUSER: 'alice', SSL_CERT_FILE: '/tmp/anchor.pem', SSL_CERT_DIR: '/nonexistent/none' });
});

test('container road: a client that cannot be held to its server has no launch', () => {
  assert.equal(tunnelled('mysql', { kind: 'public', name: '10.0.0.5' }), undefined, 'mysql cannot be asked for an address and be sent to the tunnel');
  for (const tls of [NAMELESS, NO_TLS]) {
    assert.equal(tunnelled('mssql', tls), undefined, tls.kind);
  }
  for (const dbType of ROAD_TYPES) {
    for (const name of ['-C', 'a b', 'a\nb', "a' sslmode='disable", 'a;TrustServerCertificate=yes', '']) {
      assert.equal(tunnelled(dbType, { kind: 'anchor', pem: 'x', name }), undefined, `${dbType}: ${JSON.stringify(name)}`);
    }
  }
});
