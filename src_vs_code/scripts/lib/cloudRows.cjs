'use strict';
// What each cloud storage must pass against a real server (`cloud-storage-itest.cjs`, issue #519, step 4): one table a storage. A row asks the product's client the way an agent does, in words,
// and reads the answer as the agent gets it.
const { ACCOUNT, REGION } = require('./cloudServers.cjs');
const { BIG, BUCKETS, FILES, LONG, MANY, NAMES, ROW_KEYS, TABLES, containerOf, textOf, typeOf } = require('./cloudFill.cjs');
const { need } = require('./dbRoadKit.cjs');

const word = (name) => JSON.stringify(name);
const unword = (text) => (text.startsWith('"') ? JSON.parse(text) : text);
const AFTER = /after=("(?:[^"\\]|\\.)*"|\S+)$/;
const same = (got, wanted) => JSON.stringify([...got].sort()) === JSON.stringify([...wanted].sort());
const short = (end) => JSON.stringify({ ...end, stdout: end.stdout.slice(0, 200) });

/** An answer that is a success. */
async function good(kit, query, scope) {
  const end = await kit.say(query, { scope });
  need(end.exitCode === 0, `${query}: ${short(end)}`);
  return end;
}

/** Each page of a list, by the `after=` that the answer before it named. */
async function pagesOf(kit, query) {
  const pages = [];
  for (let after = ''; after !== undefined; ) {
    const end = await good(kit, `${query}${after}`);
    pages.push(end.stdout);
    const [next] = AFTER.exec(end.stderr) ?? [];
    need(pages.length <= 50, `${query}: more than 50 pages`);
    after = next === undefined ? undefined : ` ${next}`;
  }
  return pages;
}

// ---- Buckets and containers ----

/** `S3_CLIENT` writes the name last and `BLOB_CLIENT` first. */
const LINES = {
  s3: (line) => ({ name: unword(line.split('\t').at(-1)), isFolder: line.startsWith('folder\t') }),
  blob: (line) => ({ name: unword(line.split('\t')[0]), isFolder: line.split('\t')[1] === 'folder' }),
};
const linesIn = (kit, pages) => pages.flatMap((page) => page.split('\n').filter((line) => line !== '').map(LINES[kit.storage]));

/** Every object below a place, folder by folder. */
async function everyName(kit, place) {
  const found = linesIn(kit, await pagesOf(kit, `LIST ${word(place)}`));
  const below = [];
  for (const { name } of found.filter(({ isFolder }) => isFolder)) {
    below.push(...await everyName(kit, name));
  }
  return [...found.filter(({ isFolder }) => !isFolder).map(({ name }) => name), ...below];
}

async function list(kit) {
  const names = await everyName(kit, kit.files);
  need(same(names, Object.keys(FILES).map((name) => `${kit.files}/${name}`)), `another list: ${JSON.stringify(names)}`);
  return `${names.length} names, folder by folder, each once`;
}

async function pages(kit) {
  const all = await pagesOf(kit, `LIST ${kit.many}`);
  const names = linesIn(kit, all).map(({ name }) => name);
  need(all.length > 1, 'one page alone proves nothing');
  need(same(names, MANY.map((name) => `${kit.many}/${name}`)), `${names.length} names, ${new Set(names).size} of them different, and ${MANY.length} are there`);
  return `${names.length} names on ${all.length} pages, each once`;
}

async function places(kit) {
  const names = linesIn(kit, await pagesOf(kit, 'LIST')).map(({ name }) => name);
  need(kit.places.every((name) => names.includes(name)), `another list: ${JSON.stringify(names)}`);
  return `${names.length} names`;
}

async function head(kit) {
  const { stdout } = await good(kit, `HEAD ${word(`${kit.files}/long.txt`)}`);
  need(new RegExp(`^size: ${Buffer.byteLength(LONG)}(?: bytes)?$`, 'm').test(stdout), `another size: ${stdout}`);
  need(kit.alsoShown.test(stdout), `${kit.alsoShown} is not there: ${stdout}`);
  return `the size, and ${kit.alsoShown}`;
}

async function range(kit) {
  const { stdout } = await good(kit, `GET ${kit.files}/a/b bytes=2-6`);
  need(stdout === textOf('a/b').slice(2, 7), `other bytes: ${JSON.stringify(stdout)}`);
  return 'bytes 2-6 and no more';
}

/** Two bytes a letter, and the limit falls between them. */
async function wholeText(kit) {
  const parts = [];
  for (let next = ''; next !== undefined; ) {
    const { stdout, stderr } = await good(kit, `GET ${kit.files}/long.txt${next}`);
    parts.push(stdout);
    need(stdout !== '' && parts.length < 10, 'the reading does not get on');
    [next] = / bytes=\d+-$/.exec(stderr) ?? [];
  }
  need(parts.length > 1 && parts.join('') === LONG, `${parts.length} parts are not the text`);
  return `${parts.length} parts make the whole text`;
}

async function empty(kit) {
  const { stdout } = await good(kit, `GET ${kit.files}/empty.txt`);
  need(stdout === '', 'it is not empty');
  return 'an empty answer and no error';
}

async function missing(kit) {
  const end = await kit.say(`GET ${kit.files}/nobody.txt`);
  need(end.exitCode === 1 && end.stdout === '' && end.stderr.includes('404'), short(end));
  return 'a 404 in words of our own';
}

const nameRow = (name) => ({
  id: `name ${name}`,
  run: async (kit) => {
    const { stdout } = await good(kit, `GET ${word(`${kit.files}/${name}`)}`);
    need(stdout === textOf(name), `another object: ${JSON.stringify(stdout)}`);
    await good(kit, `HEAD ${word(`${kit.files}/${name}`)}`);
    return 'the object of this very name';
  },
});

// ---- Tables ----

const rowsOf = (stdout) => JSON.parse(stdout);

async function tables(kit) {
  const names = rowsOf((await good(kit, 'TABLES')).stdout);
  need(Object.keys(TABLES).every((name) => names.includes(name)), `another list: ${JSON.stringify(names)}`);
  return `${names.length} names`;
}

async function tablePages(kit) {
  const all = (await pagesOf(kit, 'QUERY rigmany top=3')).map(rowsOf);
  const keys = all.flat().map((row) => row.RowKey);
  need(all.length > 1 && same(keys, TABLES.rigmany.map((row) => row.RowKey)), `${all.length} pages with ${JSON.stringify(keys)}`);
  return `${keys.length} rows on ${all.length} pages, each once`;
}

async function typed(kit) {
  const { stdout } = await good(kit, 'GET rigrows typed big');
  need(stdout.includes(`"Count":"${BIG}"`) && stdout.includes(`"${typeOf('Count')}":"Edm.Int64"`), stdout);
  return 'a 64-bit number with its type and every digit';
}

async function filter(kit) {
  const rows = rowsOf((await good(kit, `QUERY rigrows filter="Text eq '${textOf('отчёт')}'" select=RowKey,Text`)).stdout);
  need(rows.length === 1 && rows[0].RowKey === 'отчёт' && rows[0].Text === textOf('отчёт'), JSON.stringify(rows));
  return 'the one row that it means';
}

async function emptyTable(kit) {
  const { stdout } = await good(kit, 'QUERY rigempty');
  need(rowsOf(stdout).length === 0, stdout);
  return 'no rows and no error';
}

async function missingRow(kit) {
  const end = await kit.say('GET rigrows names nobody');
  need(end.exitCode === 1 && end.stdout === '' && end.stderr.includes('404'), short(end));
  return 'a 404 in words of our own';
}

const keyRow = (key) => ({
  id: `key ${key === '' ? '(empty)' : key}`,
  run: async (kit) => {
    const { stdout } = await good(kit, `GET rigrows names ${word(key)}`);
    need(rowsOf(stdout).Text === textOf(key), `another row: ${stdout}`);
    return 'the row of this very key';
  },
});

// ---- All three ----

/** What an agent is told when the key is wrong; that no text holds either key is the last row's. */
async function wrongKey(kit) {
  for (const query of kit.reads) {
    const end = await kit.say(query, { wrong: true });
    need(end.exitCode === 1 && end.stdout === '' && end.stderr.includes('403'), `${query}: ${short(end)}`);
  }
  return `refused, ${kit.reads.length} commands`;
}

/** An entry of one bucket, container or table, and a key that could read the other one. */
async function otherPlace(kit) {
  await good(kit, kit.reads[0], kit.files);
  const before = kit.asked();
  for (const query of kit.others) {
    const end = await kit.say(query, { scope: kit.files });
    need(end.exitCode === 1 && end.stdout === '', `${query}: ${short(end)}`);
  }
  need(kit.asked() === before, 'a request was sent');
  return `refused with no request, ${kit.others.length} commands`;
}

async function noSecret(kit) {
  const found = kit.told().filter((text) => kit.secrets.some((secret) => text.includes(secret)));
  need(kit.told().length > 20 && found.length === 0, `${found.length} of ${kit.told().length} texts hold a key or a signature`);
  return `${kit.told().length} texts, and none holds a key or a signature`;
}

const ALL_THREE = [{ id: 'wrong-key', run: wrongKey }, { id: 'other-place', run: otherPlace }];
const OBJECTS = [
  { id: 'list', run: list }, { id: 'pages', run: pages }, { id: 'places', run: places }, { id: 'head', run: head }, { id: 'range', run: range }, { id: 'two-reads', run: wholeText },
  { id: 'empty', run: empty }, { id: 'missing', run: missing }, ...NAMES.map(nameRow), ...ALL_THREE,
];
const ROWS = {
  s3: OBJECTS,
  blob: OBJECTS,
  table: [
    { id: 'tables', run: tables }, { id: 'pages', run: tablePages }, { id: 'typed', run: typed }, { id: 'filter', run: filter }, { id: 'empty', run: emptyTable }, { id: 'missing', run: missingRow },
    ...ROW_KEYS.map(keyRow), ...ALL_THREE,
  ],
};

const objectWords = (files, other, many) => ({
  files, many, reads: [`LIST ${files}`, `HEAD ${files}/a/b`, `GET ${files}/a/b`], others: [`LIST ${other}`, `HEAD ${other}/theirs.txt`, `GET ${other}/theirs.txt`, 'LIST'],
});

/** What is different between the three: the module, the words of the rows, and the entry as the product stores it. */
const STORAGES = {
  s3: {
    // VersityGW makes its ETag out of Azure's and leaves out the quotes that Amazon writes, so the client does not show it.
    module: 's3Client', client: 'S3_CLIENT', alsoShown: /^changed: \w/m, places: Object.keys(BUCKETS), ...objectWords('rig-files', 'rig-other', 'rig-many'),
    stored: ({ writeS3 }, { s3 }, scope) => ['s3', writeS3({ ...s3, region: REGION, scope }), undefined],
  },
  blob: {
    module: 'blobClient', client: 'BLOB_CLIENT', alsoShown: /^etag: "/m, places: Object.keys(BUCKETS).map(containerOf), ...objectWords('box-files', 'box-other', 'box-many'),
    stored: (_store, { azure }, scope) => ['azureblob', `DefaultEndpointsProtocol=https;AccountName=${ACCOUNT};AccountKey=${azure};EndpointSuffix=core.windows.net`, scope],
  },
  table: {
    module: 'tableClient', client: 'TABLE_CLIENT', files: 'rigrows', reads: ['QUERY rigrows', 'GET rigrows typed big'], others: ['QUERY rigother', 'GET rigother p r', 'TABLES'],
    stored: (_store, { azure }, scope) => ['azuretables', `DefaultEndpointsProtocol=https;AccountName=${ACCOUNT};AccountKey=${azure};EndpointSuffix=core.windows.net`, scope],
  },
};

module.exports = { ROWS, STORAGES, noSecret };
