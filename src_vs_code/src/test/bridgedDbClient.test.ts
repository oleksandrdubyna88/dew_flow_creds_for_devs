import * as assert from 'node:assert/strict';
import * as fs from 'node:fs';
import { TestContext, test } from 'node:test';
import { ownedDir } from '../../scripts/lib/leftovers.cjs';
import { ClientRunner } from '../bridgedSshClient';
import { DbClientCheck, DbFiles, DbVendor, bridgedDbClientCheck, dbClientVerdict, resolveDbProgram } from '../bridgedDbClient';
import type { DbClient, DbProfileRow, DbServedClient } from '../bridgedDbProfile';

/**
 * The database client check and its reading (E1.7 spec §S7.6 and §S7.11, DC1-DC13). The version lines are written out here in the forms the clients print them (the
 * spec's N16 and the rig's own readers: `psql (PostgreSQL) 18.7 (Ubuntu 18.7-1.pgdg26.04+2)`, `mysql  Ver 8.4.13 for Linux on x86_64 (MySQL Community Server - GPL)`,
 * `Distrib 10.6.23-MariaDB`, `from 11.8.6-MariaDB`, go-sqlcmd's `Version: v1.10.0`, the ODBC client's `Version 18.6.0001.1 Linux`); each is a case, and the CI run that recorded
 * the real line goes beside it when a row is turned (§S7.7).
 */

type Reading = ReturnType<typeof dbClientVerdict>;

const SENTINEL = 'zq9x7k2m-after-the-line';
const MORE = `Copyright (c) Somebody\nusage: ${SENTINEL}\n`;

const build = (version: string, tag: string, driver?: string): { version: string; tag: string; record: string; driver?: string } => ({ version, tag, record: 'run 1 at 0123abc', ...(driver === undefined ? {} : { driver }) });
const served = (vendor: DbVendor, ...builds: ReturnType<typeof build>[]): DbServedClient => ({ vendor, builds });
const rowOf = (client: DbClient, platform: NodeJS.Platform, ...clients: DbServedClient[]): DbProfileRow => ({ client, platform, served: true, clients });

/** One recorded version line: the client it was asked of, what it printed on stdout, and what the check must read from it. */
interface Line {
  readonly id: string;
  readonly client: DbClient;
  readonly platform: NodeJS.Platform;
  readonly stdout: string;
  readonly vendor: DbVendor;
  readonly version: string;
  readonly tag: string;
  /** The version of the ODBC driver file the client loads (L11), read from its file name: `libmsodbcsql-18.6.so.1.1` is `18.6.1.1`. Absent where no driver file can be read (Windows). */
  readonly driver?: string;
}

/**
 * The version lines the clients printed on CI, each as the third probe run recorded it (CI run 44543740467, the `record (PA1-a)` lines and the `CANDIDATE` lines of its jobs; the job is named
 * in each id). Nothing here is written from memory (E1.7 spec §S7.6 item 8): the Linux lines of `mysql` and `mariadb` lead with the absolute path of the file that answered, the ODBC client's
 * version is four numbers (`18.6.0001.1`, never `18.6.1.1`) and go-sqlcmd's first line is its own name, with its version on a line of its own.
 */
const GO_SQLCMD = 'sqlcmd: Install/Create/Query SQL Server, Azure SQL, and Tools\n\nVersion: v1.10.0\nCopyright (c) Microsoft Corporation\n';
const ODBC = (version: string, system: string): string => `Microsoft (R) SQL Server Command Line Tool\nVersion ${version} ${system}\nCopyright (C) 2022 Microsoft Corporation. All rights reserved.\n\nusage: sqlcmd [-U login id]\n`;

const LINES: readonly Line[] = [
  { id: 'psql 18.7, ubuntu-latest', client: 'psql', platform: 'linux', stdout: 'psql (PostgreSQL) 18.7 (Ubuntu 18.7-1.pgdg26.04+2)\n', vendor: 'postgresql', version: '18.7', tag: '(Ubuntu 18.7-1.pgdg26.04+2)' },
  { id: 'psql 16.16, ubuntu-24.04', client: 'psql', platform: 'linux', stdout: 'psql (PostgreSQL) 16.16 (Ubuntu 16.16-1.pgdg24.04+1)\n', vendor: 'postgresql', version: '16.16', tag: '(Ubuntu 16.16-1.pgdg24.04+1)' },
  { id: 'psql 17.11 on Windows, an upstream build prints no tag, windows-latest', client: 'psql', platform: 'win32', stdout: 'psql (PostgreSQL) 17.11\r\n', vendor: 'postgresql', version: '17.11', tag: '' },
  { id: "Oracle's own mysql 8.4.13, the generic archive, ubuntu-latest", client: 'mysql', platform: 'linux', stdout: '/usr/local/mysql/bin/mysql  Ver 8.4.13 for Linux on x86_64 (MySQL Community Server - GPL)\n', vendor: 'oracle', version: '8.4.13', tag: 'for Linux on x86_64 (MySQL Community Server - GPL)' },
  { id: "the distribution's mysql 8.0.46, ubuntu-22.04", client: 'mysql', platform: 'linux', stdout: '/usr/bin/mysql  Ver 8.0.46-0ubuntu0.22.04.5 for Linux on x86_64 ((Ubuntu))\n', vendor: 'oracle', version: '8.0.46', tag: '-0ubuntu0.22.04.5 for Linux on x86_64 ((Ubuntu))' },
  { id: "Oracle's mysql 8.4.13 on Windows, its path leads the line, windows-latest", client: 'mysql', platform: 'win32', stdout: 'C:\\Program Files\\MySQL\\MySQL Server 8.4\\bin\\mysql.exe  Ver 8.4.13 for Win64 on x86_64 (MySQL Community Server - GPL)\r\n', vendor: 'oracle', version: '8.4.13', tag: 'for Win64 on x86_64 (MySQL Community Server - GPL)' },
  { id: 'MariaDB 10.6.23, Distrib, ubuntu-22.04', client: 'mysql', platform: 'linux', stdout: '/home/runner/mariadb-client/usr/bin/mariadb  Ver 15.1 Distrib 10.6.23-MariaDB, for debian-linux-gnu (x86_64) using  EditLine wrapper\n', vendor: 'mariadb', version: '10.6.23', tag: '-MariaDB, for debian-linux-gnu (x86_64) using  EditLine wrapper' },
  { id: 'MariaDB 11.8.6, from, ubuntu-latest', client: 'mysql', platform: 'linux', stdout: '/home/runner/mariadb-client/usr/bin/mariadb from 11.8.6-MariaDB, client 15.2 for debian-linux-gnu (x86_64) using  EditLine wrapper\n', vendor: 'mariadb', version: '11.8.6', tag: ', client 15.2 for debian-linux-gnu (x86_64) using  EditLine wrapper' },
  { id: 'go-sqlcmd 1.10.0, every Linux job and windows-latest', client: 'sqlcmd', platform: 'linux', stdout: GO_SQLCMD, vendor: 'go-sqlcmd', version: '1.10.0', tag: '' },
  { id: 'the ODBC sqlcmd 18.6.0001.1, the PS1 Linux job', client: 'sqlcmd', platform: 'linux', stdout: ODBC('18.6.0001.1', 'Linux'), vendor: 'odbc-sqlcmd', version: '18.6.0001.1', tag: 'Linux', driver: '18.6.1.1' },
  { id: 'the ODBC sqlcmd 18.7.0001.1, ubuntu-24.04 and ubuntu-latest', client: 'sqlcmd', platform: 'linux', stdout: ODBC('18.7.0001.1', 'Linux'), vendor: 'odbc-sqlcmd', version: '18.7.0001.1', tag: 'Linux', driver: '18.7.1.1' },
  { id: 'the ODBC sqlcmd 17.12.0001.1, ubuntu-22.04', client: 'sqlcmd', platform: 'linux', stdout: ODBC('17.12.0001.1', 'Linux'), vendor: 'odbc-sqlcmd', version: '17.12.0001.1', tag: 'Linux', driver: '17.12.1.1' },
  { id: 'the ODBC sqlcmd 16.0.1000.6 on Windows, the PS1 Windows job', client: 'sqlcmd', platform: 'win32', stdout: ODBC('16.0.1000.6', 'NT'), vendor: 'odbc-sqlcmd', version: '16.0.1000.6', tag: 'NT' },
  { id: 'the ODBC sqlcmd 15.0.1300.359 on Windows, windows-latest', client: 'sqlcmd', platform: 'win32', stdout: ODBC('15.0.1300.359', 'NT'), vendor: 'odbc-sqlcmd', version: '15.0.1300.359', tag: 'NT' },
  { id: 'MariaDB 10.11.14, Distrib, ubuntu-24.04', client: 'mysql', platform: 'linux', stdout: '/home/runner/mariadb-client/usr/bin/mariadb  Ver 15.1 Distrib 10.11.14-MariaDB, for debian-linux-gnu (x86_64) using  EditLine wrapper\n', vendor: 'mariadb', version: '10.11.14', tag: '-MariaDB, for debian-linux-gnu (x86_64) using  EditLine wrapper' },
  { id: "the distribution's mysql 8.4.13, ubuntu-latest", client: 'mysql', platform: 'linux', stdout: '/usr/bin/mysql  Ver 8.4.13-0ubuntu0.26.04.2 for Linux on x86_64 ((Ubuntu))\n', vendor: 'oracle', version: '8.4.13', tag: '-0ubuntu0.26.04.2 for Linux on x86_64 ((Ubuntu))' },
  { id: 'psql 14.24, ubuntu-22.04', client: 'psql', platform: 'linux', stdout: 'psql (PostgreSQL) 14.24 (Ubuntu 14.24-1.pgdg22.04+2)\n', vendor: 'postgresql', version: '14.24', tag: '(Ubuntu 14.24-1.pgdg22.04+2)' },
];






const dr8 = (client: string, token: string, system: string, builds: string): string =>
  `The ${client} on this computer answered ${token}. A Remote Bridge runs a query with ${client} on ${system} only for the builds that were measured: ${builds}.`;

test('DC3: a version below every recorded build, above every one, between two, a recorded version with another tag, and a vendor with no served row are DR8 with the token and the recorded builds; nothing else of the output is in the sentence', () => {
  const table = [rowOf('psql', 'linux', served('postgresql', build('16.16', '(Ubuntu 16.16-1.pgdg24.04+1)'), build('18.7', '(Ubuntu 18.7-1.pgdg26.04+2)')))];
  const builds = 'psql 16.16 (Ubuntu 16.16-1.pgdg24.04+1); psql 18.7 (Ubuntu 18.7-1.pgdg26.04+2)';
  const read = (line: string): Reading => dbClientVerdict(table, 'psql', 'linux', 0, `${line}\n${MORE}`);
  const refused = (token: string): Reading => ({ ok: false, sentence: dr8('psql', token, 'Linux', builds) });

  assert.deepEqual(read('psql (PostgreSQL) 14.24 (Ubuntu 14.24-1.pgdg22.04+2)'), refused('psql (PostgreSQL) 14.24 (Ubuntu 14.24-1.pgdg22.04+2)'), 'below');
  assert.deepEqual(read('psql (PostgreSQL) 19.1 (Ubuntu 19.1-1.pgdg26.04+1)'), refused('psql (PostgreSQL) 19.1 (Ubuntu 19.1-1.pgdg26.04+1)'), 'above');
  assert.deepEqual(read('psql (PostgreSQL) 17.2 (Ubuntu 17.2-1.pgdg26.04+1)'), refused('psql (PostgreSQL) 17.2 (Ubuntu 17.2-1.pgdg26.04+1)'), 'between two recorded builds');
  assert.deepEqual(read('psql (PostgreSQL) 18.7 (Ubuntu 18.7-1.pgdg26.04+3)'), refused('psql (PostgreSQL) 18.7 (Ubuntu 18.7-1.pgdg26.04+3)'), 'a recorded version with another build tag');
  assert.deepEqual(read('psql (PostgreSQL) 18.7'), refused('psql (PostgreSQL) 18.7'), 'a recorded version with no tag at all');
  assert.equal(read('psql (PostgreSQL) 18.7 (Ubuntu 18.7-1.pgdg26.04+2)').ok, true, 'control: a recorded build, with the same trailing output, is served');
  for (const answer of [read('psql (PostgreSQL) 14.24 (x)'), read('psql (PostgreSQL) 18.7 (Ubuntu 18.7-1.pgdg26.04+3)')]) {
    assert.equal(!answer.ok && answer.sentence.includes(SENTINEL), false, 'a sentinel in the rest of the output is in no sentence');
    assert.equal(!answer.ok && answer.sentence.includes('Copyright'), false);
  }

  const oracleOnly = [rowOf('mysql', 'linux', served('oracle', build('8.4.13', 'for Linux on x86_64 (MySQL Community Server - GPL)')))];
  assert.deepEqual(dbClientVerdict(oracleOnly, 'mysql', 'linux', 0, LINES[6].stdout), {
    ok: false,
    sentence: dr8('mysql', 'mariadb  Ver 15.1 Distrib 10.6.23-MariaDB, for debian-linux-gnu (x86_64) using  EditLine wrapper', 'Linux', "Oracle's mysql 8.4.13 for Linux on x86_64 (MySQL Community Server - GPL)"),
  }, 'a vendor with no served row');
  assert.deepEqual(dbClientVerdict([], 'psql', 'linux', 0, LINES[0].stdout), { ok: false, sentence: dr8('psql', 'psql (PostgreSQL) 18.7 (Ubuntu 18.7-1.pgdg26.04+2)', 'Linux', 'none') }, 'a table with no row for the pair lists no build');
});


/* ---------------------------------------------------------------------------------------------------------------
 * The walk (DC11) and the spawn that asks (DC5-DC10, DC12, DC13)
 * ------------------------------------------------------------------------------------------------------------- */

interface FakeFile {
  size: number;
  mtimeMs: number;
  realPath?: string;
  launcher?: boolean;
  dev?: number;
  ino?: number;
  ctimeMs?: number;
  runnable?: boolean;
}

/** The device, inode and change time of a fake file, only where the test gave them. */
const statOf = (found: FakeFile): Pick<FakeFile, 'dev' | 'ino' | 'ctimeMs'> => Object.fromEntries((['dev', 'ino', 'ctimeMs'] as const).filter((key) => found[key] !== undefined).map((key) => [key, found[key]]));

/** A file system of named files: `identityOf` is what the walk reads of a file, the identity of the file behind a link. */
function fakeFiles(files: Map<string, FakeFile>, texts: Map<string, string> = new Map(), onRead: (file: string) => void = () => undefined): DbFiles {
  return {
    readText: (file) => {
      onRead(file);
      return texts.get(file);
    },
    runnable: (file) => files.get(file)?.runnable !== false,
    identityOf: (file) => {
      const found = files.get(file);
      return found === undefined ? undefined : { realPath: found.realPath ?? file, size: found.size, mtimeMs: found.mtimeMs, ...statOf(found), launcher: found.launcher === true };
    },
  };
}

const PSQL_FILE = '/opt/found/bin/psql';
const SOURCE: NodeJS.ProcessEnv = { PATH: '/opt/found/bin:/usr/bin', HOME: '/home/someone', BRIDGE_TEST_SECRET: 'a-secret', PGPASSWORD: 'leaked', SSH_AUTH_SOCK: '/run/agent.sock' };

test('DC11: the walk takes the first file for the word in an absolute folder of PATH: a relative folder first is skipped, a link is read as the file behind it, no file at all is undefined, and on win32 the word gets .exe', () => {
  const files = new Map<string, FakeFile>([
    ['bin/psql', { size: 1, mtimeMs: 1 }],
    ['/usr/bin/psql', { size: 7, mtimeMs: 9, realPath: '/usr/lib/postgresql/18/bin/psql' }],
    ['/later/psql', { size: 2, mtimeMs: 2 }],
  ]);
  const walk = (word: string, pathValue: string | undefined, platform: NodeJS.Platform, known = files): ReturnType<typeof resolveDbProgram> => resolveDbProgram(word, pathValue, platform, fakeFiles(known));

  assert.deepEqual(walk('psql', 'bin:/usr/bin:/later', 'linux'), { program: 'psql', path: '/usr/bin/psql', realPath: '/usr/lib/postgresql/18/bin/psql', size: 7, mtimeMs: 9, launcher: false }, 'a relative folder is skipped; the identity is of the file behind the link; the path is the one found, not its real path');
  assert.equal(walk('psql', '/elsewhere:bin', 'linux'), undefined, 'no file in an absolute folder');
  assert.equal(walk('psql', undefined, 'linux'), undefined, 'no PATH');
  assert.equal(walk('psql', '.:', 'linux'), undefined, 'an empty entry and a dot are relative');
  const blocked = new Map<string, FakeFile>([['/first/psql', { size: 1, mtimeMs: 1, runnable: false }], ['/later/psql', { size: 2, mtimeMs: 2 }]]);
  assert.equal(walk('psql', '/first:/later', 'linux', blocked)?.path, '/later/psql', 'off Windows a file that cannot run is passed over, as the shell does');
  assert.equal(walk('psql', '/first', 'linux', blocked), undefined, 'and with no runnable file the word is no program');
  const win = new Map<string, FakeFile>([['C:\\tools\\psql.exe', { size: 3, mtimeMs: 4 }], ['bin\\psql.exe', { size: 5, mtimeMs: 6 }]]);
  assert.deepEqual(walk('psql', 'bin;C:\\tools', 'win32', win), { program: 'psql', path: 'C:\\tools\\psql.exe', realPath: 'C:\\tools\\psql.exe', size: 3, mtimeMs: 4, launcher: false }, 'on win32 the word with .exe, the folders split at a semicolon');
});

interface Run {
  readonly program: string | undefined;
  readonly argv: string[];
  readonly options: Parameters<ClientRunner>[1];
  readonly folder: { readonly existed: boolean; readonly files: string[] };
}

interface Rig {
  readonly check: DbClientCheck;
  readonly runs: Run[];
  readonly notes: string[];
  readonly files: Map<string, FakeFile>;
  readonly texts: Map<string, string>;
  readonly dir: string;
}

const SERVED_PSQL = [rowOf('psql', 'linux', served('postgresql', build('18.7', '(Ubuntu 18.7-1.pgdg26.04+2)')))];

/** A check over a fake file system and a runner that records what it was given and what its folder held while it ran; `answers` are used in turn, the last again. */
function rig(t: TestContext, answers: readonly (() => ReturnType<ClientRunner>)[], over: { rows?: readonly DbProfileRow[]; platform?: NodeJS.Platform; source?: NodeJS.ProcessEnv; extra?: Map<string, FakeFile>; texts?: Map<string, string>; onRead?: (file: string) => void } = {}): Rig {
  const dir = ownedDir(t, 'dbclient');
  const given = { texts: over.texts, onRead: over.onRead, rows: SERVED_PSQL, platform: 'linux' as NodeJS.Platform, source: SOURCE, extra: new Map<string, FakeFile>([[PSQL_FILE, { size: 10, mtimeMs: 100 }]]), ...over };
  const files = given.extra;
  const texts = given.texts ?? new Map<string, string>();
  const runs: Run[] = [];
  const notes: string[] = [];
  const run: ClientRunner = (argv, options) => {
    const cwd = options.cwd as string;
    runs.push({ program: options.program, argv, options, folder: { existed: fs.existsSync(cwd), files: fs.existsSync(cwd) ? fs.readdirSync(cwd) : [] } });
    return answers[Math.min(runs.length - 1, answers.length - 1)]();
  };
  const check = bridgedDbClientCheck({ storageDir: dir, rows: given.rows, run, platform: given.platform, source: given.source, files: fakeFiles(files, texts, given.onRead), note: (line) => notes.push(line) });
  return { check, runs, notes, files, texts, dir };
}



/* ---------------------------------------------------------------------------------------------------------------
 * L11: the ODBC client's verdict is bound to the driver file it loads (DC14)
 * ------------------------------------------------------------------------------------------------------------- */

const ODBC_FILE = '/opt/found/bin/sqlcmd';
const ODBCINST = '/etc/odbcinst.ini';
const DRIVER_18 = '/opt/microsoft/msodbcsql18/lib64/libmsodbcsql-18.6.so.1.1';
const DRIVER_17 = '/opt/microsoft/msodbcsql17/lib64/libmsodbcsql-17.12.so.1.1';
const iniOf = (driver18: string): string =>
  `[ODBC Driver 17 for SQL Server]\nDescription=Microsoft ODBC Driver 17 for SQL Server\nDriver=${DRIVER_17}\nUsageCount=1\n\n[ODBC Driver 18 for SQL Server]\nDescription=Microsoft ODBC Driver 18 for SQL Server\nDriver=${driver18}\nUsageCount=1\n`;
const ODBC_ROWS = [rowOf('sqlcmd', 'linux', served('odbc-sqlcmd', build('18.6.0001.1', 'Linux', '18.6.1.1')))];
const ODBC_ANSWER = (): ReturnType<ClientRunner> => Promise.resolve({ exitCode: 0, stdout: LINES[9].stdout, stderr: '' });

/** A check for the ODBC client over a fake file system that holds the client, the ODBC configuration and the driver it names. */
function odbcRig(t: TestContext, over: { files?: Map<string, FakeFile>; texts?: Map<string, string>; rows?: readonly DbProfileRow[] } = {}): Rig {
  const given = {
    files: new Map<string, FakeFile>([[ODBC_FILE, { size: 10, mtimeMs: 100 }], [DRIVER_18, { size: 500, mtimeMs: 50 }]]),
    texts: new Map([[ODBCINST, iniOf(DRIVER_18)]]),
    rows: ODBC_ROWS,
    ...over,
  };
  return rig(t, [ODBC_ANSWER], { rows: given.rows, extra: given.files, texts: given.texts });
}


const ODBC_DR8_BUILDS = 'the ODBC sqlcmd 18.6.0001.1 Linux with the driver 18.6.1.1';

test('DC14e: the driver is part of the build: a driver another than the recorded one, and a recorded build that lists no driver, are DR8 and name the driver; go-sqlcmd and the other clients never read the ODBC configuration', async (t) => {
  const other = odbcRig(t, { files: new Map([[ODBC_FILE, { size: 10, mtimeMs: 100 }], ['/opt/microsoft/msodbcsql18/lib64/libmsodbcsql-18.7.so.1.1', { size: 9, mtimeMs: 9 }]]), texts: new Map([[ODBCINST, iniOf('/opt/microsoft/msodbcsql18/lib64/libmsodbcsql-18.7.so.1.1')]]) });
  assert.deepEqual(await other.check({ client: 'sqlcmd' }), { ok: false, sentence: dr8('sqlcmd', 'Version 18.6.0001.1 Linux with the driver 18.7.1.1', 'Linux', ODBC_DR8_BUILDS) });

  const bare = odbcRig(t, { rows: [rowOf('sqlcmd', 'linux', served('odbc-sqlcmd', build('18.6.0001.1', 'Linux')))] });
  assert.deepEqual(await bare.check({ client: 'sqlcmd' }), { ok: false, sentence: dr8('sqlcmd', 'Version 18.6.0001.1 Linux with the driver 18.6.1.1', 'Linux', 'the ODBC sqlcmd 18.6.0001.1 Linux') }, 'a build of the row with no driver is not served for any driver');

  const reads: string[] = [];
  const go = rig(t, [() => Promise.resolve({ exitCode: 0, stdout: LINES[8].stdout, stderr: '' })], {
    rows: [rowOf('sqlcmd', 'linux', served('go-sqlcmd', build('1.10.0', '')))], extra: new Map([[ODBC_FILE, { size: 10, mtimeMs: 100 }]]), texts: new Map([[ODBCINST, iniOf(DRIVER_18)]]), onRead: (file) => reads.push(file),
  });
  assert.equal((await go.check({ client: 'sqlcmd' })).ok, true);
  assert.deepEqual(reads, [], 'go-sqlcmd has no driver: the ODBC configuration is not read');
});

