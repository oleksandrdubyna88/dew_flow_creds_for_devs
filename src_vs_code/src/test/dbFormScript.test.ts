import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { runInNewContext } from 'node:vm';
import { bridgedDbConnection } from '../bridgedDbProfile';
import { dbFormScript } from '../dbFormScript';
import { MiniDocument, MiniElement } from './miniDom';

/**
 * The database section of the entry form, run as the page runs it: a person types into a field, ticks the box or changes the type, and the connection string is read.
 * The string is what is stored, so a demand for TLS or a port that it loses here is lost for every later query.
 */

const IDS = ['dbType', 'dbConnection', 'dbHost', 'dbPort', 'dbName', 'dbUser', 'dbPassword', 'dbNameLabel', 'dbTlsRow', 'dbTls', 'dbTlsName'];

function form(type: string, stored = '') {
  const document = new MiniDocument();
  const el = Object.fromEntries(IDS.map((id) => [id, document.place(id)])) as Record<string, MiniElement>;
  el.dbType.value = type;
  el.dbConnection.value = stored;
  const show = (id: string, visible: boolean): void => { el[id].hidden = !visible; };
  runInNewContext(dbFormScript(), { document, URL, show, val: (id: string) => el[id].value });
  const write = (id: string, value: string, event = 'input'): string => {
    el[id].value = value;
    el[id].fire(event);
    return el.dbConnection.value;
  };
  return {
    el,
    write,
    turnInto: (next: string): string => write('dbType', next, 'change'),
    tick: (checked: boolean): string => {
      el.dbTls.checked = checked;
      el.dbTls.fire('change');
      return el.dbConnection.value;
    },
  };
}

test('a_redis_that_must_have_tls_still_must_after_a_field_of_it_was_edited', () => {
  const edited = (stored: string): string => form('redis', stored).write('dbPort', '6380');
  for (const stored of ['rediss://:pw@h', 'redis://:pw@h?tls=true', 'redis://:pw@h?db=1&TLS=true', 'redis://:pw@h?%74ls=true', 'redis://:pw@h?tls=%74rue', 'redis://:pw@h?tls=true#a', 'redis://:pw@h?secure=true']) {
    assert.equal(edited(stored), 'rediss://:pw@h:6380', stored);
  }
  assert.equal(edited('redis://:pw@h?tls=trueish'), 'redis://:pw@h:6380');
  assert.equal(edited('redis://:a&tls=true&b@h'), 'redis://:a%26tls%3Dtrue%26b@h:6380', 'a password is no option');
  assert.equal(form('redis', 'redis://h').write('dbPassword', ' pw '), 'redis://:%20pw%20@h', 'the spaces of a password stay');
});

test('a ClickHouse that must have TLS still must after any field was edited and after its type was changed and changed back', () => {
  const edits = [['dbHost', 'h2'], ['dbPort', '9999'], ['dbName', 'd2'], ['dbUser', 'u2'], ['dbPassword', 'p2 ']] as const;
  for (const stored of ['https://u:p@h/d', 'HTTPS://u:p@h/d', 'clickhouse://u:p@h/d?tls=true', 'clickhouse://u:p@h/d?a=b&%74ls=tru%65', 'clickhouse://https://u:p@h/d']) {
    for (const [id, value] of edits) {
      const page = form('clickhouse', stored);
      assert.equal(page.el.dbTls.checked, true, stored);
      assert.match(page.write(id, value), /^https:/, `${stored} ${id}`);
    }
    const page = form('clickhouse', stored);
    assert.equal(page.turnInto('redis'), 'rediss://u:p@h/d', stored);
    assert.equal(page.turnInto('postgres'), 'postgresql://u:p@h/d', stored);
    assert.equal(page.turnInto('clickhouse'), 'https://u:p@h/d', stored);
  }
  assert.equal(form('clickhouse', 'https://u:p@h').write('dbPassword', 'p '), 'https://u:p%20@h', 'the space of a password stays');
  assert.equal(form('clickhouse', 'http://u:p@h/d').write('dbHost', 'https://h2'), 'https://u:p@h2/d', 'an address pasted into Host');
  for (const stored of ['http://u:p@h/d', 'clickhouse://u:p@h/d', 'clickhouse://u:tls=true@h/d']) {
    assert.equal(form('clickhouse', stored).el.dbTls.checked, false, stored);
  }
  const page = form('clickhouse', 'https://u:p@h/d');
  page.write('dbConnection', 'http://u:p@h/d');
  assert.equal(page.el.dbTls.checked, false, 'a string typed by hand sets the box');
});

test('the box writes what the bridge reads, and changes only the standard port', () => {
  const PORTS = [
    ['http://u:p@h:8123/d', 'https://u:p@h:8443/d', '8443'],
    ['http://u:p@h/d', 'https://u:p@h/d', '8443'],
    ['http://u:p@h:80/d', 'https://u:p@h:80/d', '80'],
    ['http://u:p@h:443/d', 'https://u:p@h:443/d', '443'],
    ['http://u:p@h:18123/d', 'https://u:p@h:18123/d', '18123'],
  ] as const;
  for (const [plain, secure, port] of PORTS) {
    assert.equal(form('clickhouse', plain).tick(true), secure);
    assert.equal(form('clickhouse', secure).tick(false), plain);
    const read = bridgedDbConnection('clickhouse', secure, 'demo', 'container');
    assert.ok(read.ok);
    assert.deepEqual([read.port, read.settings], [port, { tls: 'true' }], secure);
  }
  const page = form('clickhouse', 'https://u:p@h:99999/d');
  assert.deepEqual([page.tick(false), page.el.dbTls.checked], ['https://u:p@h:99999/d', true], 'a string that cannot be read is not emptied');
});

test('an Elasticsearch keeps its demand for TLS, and is written without a database', () => {
  const page = form('clickhouse', 'https://u:p@h:9200/shop');
  assert.equal(page.turnInto('elasticsearch'), 'https://u:p@h:9200');
  assert.equal(page.el.dbName.hidden, true);
  assert.equal(page.tick(false), 'http://u:p@h:9200');
  assert.ok(bridgedDbConnection('elasticsearch', page.tick(true), 'demo', 'container').ok);
});

test('a Cassandra says its demand for TLS in the query, where the bridge reads it', () => {
  const page = form('elasticsearch', 'https://u:p@h');
  assert.equal(page.turnInto('cassandra'), 'cassandra://u:p@h?tls=true');
  assert.equal(page.write('dbName', 'shop'), 'cassandra://u:p@h/shop?tls=true');
  const read = bridgedDbConnection('cassandra', page.el.dbConnection.value, 'demo', 'container');
  assert.deepEqual(read.ok && read.settings, { tls: 'true' });
  assert.equal(page.tick(false), 'cassandra://u:p@h/shop');
});

test('what is pasted or cannot be read never turns into the address of another database', () => {
  const pasted = form('clickhouse', 'http://u:p@h:8123/d');
  pasted.write('dbHost', 'https://h2:9443');
  assert.equal(pasted.write('dbHost', pasted.el.dbHost.value, 'change'), 'https://u:p@h2:9443/d');
  assert.equal(form('clickhouse', 'http://u:p@h:8123/d').write('dbHost', 'https://h2'), 'https://u:p@h2:8443/d');

  const broken = form('clickhouse', 'http://u:p@h/d');
  broken.write('dbConnection', 'https://u:p@h2:8443x/d2');
  assert.deepEqual([broken.tick(false), broken.el.dbTls.checked], ['https://u:p@h2:8443x/d2', true]);

  const named = form('clickhouse', 'https://u:p@h/sales%20west%23');
  assert.equal(named.el.dbName.value, 'sales west#');
  assert.equal(named.write('dbUser', 'u2'), 'https://u2:p@h/sales%20west%23');
});

test('the types without the box write what they always wrote, and show nothing new', () => {
  const ALWAYS = [
    ['postgres', 'postgresql://u:p%40@h:5432/d?sslmode=require', 'postgresql://u2:p%40@h:5432/d'],
    ['mysql', 'mysql://http://u:p@h/d', 'mysql://u2:p@h/d'],
    ['mssql', 'Server=h,1433;Database=d;User Id=u;Password=p', 'Server=h,1433;Database=d;User Id=u2;Password=p'],
    ['mongodb', 'mongodb://u:p@h:27017/d', 'mongodb://u2:p@h:27017/d'],
    ['redis', 'redis://u:p@h:6379/0', 'redis://u2:p@h:6379/0'],
  ] as const;
  for (const [type, stored, written] of ALWAYS) {
    const page = form(type, stored);
    assert.deepEqual([page.el.dbTlsRow.hidden, page.write('dbUser', 'u2')], [true, written]);
  }
});
