import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDbConnectionString, parseDbConnectionString } from '../dbConnString';
import { withoutPassword } from '../dbConnStringShown';
import { dbDisplay } from '../viewerOptions';

test('round-trips through build → parse for URI types', () => {
  const parts = { host: 'h', port: '3306', database: 'db', user: 'u u', password: 'p@ss' };
  const built = buildDbConnectionString('mysql', parts);
  assert.equal(built, 'mysql://u%20u:p%40ss@h:3306/db');
  assert.deepEqual(parseDbConnectionString(built), parts);
});

test('the port shown is the one that is asked: one written out, also where it is the own port of the scheme, or else the standard one', () => {
  const shown = (stored: string): unknown[] => [dbDisplay(stored, 'clickhouse').dbParts?.port, dbDisplay(stored, 'clickhouse').dbPortIsDefault];
  assert.deepEqual(shown('https://u:p@h:443/d'), ['443', false]);
  assert.deepEqual(shown('http://u:p@h:80'), ['80', false]);
  assert.deepEqual(shown('https://u:443@h/d'), ['8443', true]);
  assert.deepEqual(shown('clickhouse://u:p@h?tls=true'), ['8443', true]);
  assert.deepEqual(shown('clickhouse://u:p@h'), ['8123', true]);
});

/** A stored string and the exact text that is safe to show. `undefined`: where the password ends is a guess, so nothing is shown. */
const SHOWN: ReadonlyArray<readonly [string, string | undefined]> = [
  ['postgresql://alice:hunter2@db.corp:5432/orders?sslmode=require', 'postgresql://alice@db.corp:5432/orders?sslmode=require'],
  ['mysql://:hunter2@h/d', 'mysql://h/d'],
  ['mongodb://alice:hunter@2@h/d', 'mongodb://alice@h/d'],
  ['postgres://h/d?user=alice&password=hunter2&sslmode=require', 'postgres://h/d?user=alice&sslmode=require'],
  ['postgres://h/d?pass%77ord=hunter2', 'postgres://h/d'],
  ['jdbc:sqlserver://h:1433;user=alice;password=hunter2;encrypt=true', 'jdbc:sqlserver://h:1433;user=alice;encrypt=true'],
  ['Server=h,1433;Database=d;User Id=alice;Password=hunter2', 'Server=h,1433;Database=d;User Id=alice'],
  ['Server=h;PWD = "hunter;2""x";Encrypt=True;', 'Server=h;Encrypt=True'],
  ['Driver={ODBC Driver 18};Server=h;Pwd={hunter;2}', 'Driver={ODBC Driver 18};Server=h'],
  ['Server=h;User Id=alice', 'Server=h;User Id=alice'],
  ['Server=h;;Database=d;Password=hunter2', 'Server=h;;Database=d'],
  ['jdbc:sqlserver://h:1433;user=alice@srv;password=hunter2', 'jdbc:sqlserver://h:1433;user=alice@srv'],
  ['postgres://h/d?user=alice@corp&password=hun@ter#2', 'postgres://h/d?user=alice@corp'],
  // A raw character that ends the password early for a reader of the text.
  ['postgres://alice:x/hunter2@h/d', undefined],
  ['postgres://alice:x@y/hunter2@h/d', undefined],
  ['Server=h;Password=x;hunter2', undefined],
  ['Server=h;Password="hunter2', undefined],
  ['Server=h;Password= "x;a=hunter2', undefined],
  ['host=h user=alice password=hunter2', undefined],
  ['hunter2', undefined],
  ['postgres://h/d?password=x&hunter2&sslmode=require', undefined],
  // Two readers disagree about where a value or a host ends.
  ['Server=h;Application Name={x;Access Token=hunter2;Other=y}', undefined],
  ['Server=h;Application Name="x;Access Token=hunter2;Other=y"', undefined],
  ['jdbc:mysql://alice:hunter2@db1,bob:hunter2@db2/orders', undefined],
  ['jdbc:oracle:thin:alice/hunter2@db:1521:orders?a=b', undefined],
  ['jdbc:oracle:thin://alice/hunter2@db:1521/orders', undefined],
  ['postgres://h/d;v=1?%73ig=hunter2', undefined],
  ['jdbc:sqlserver://h?a=b&password={x&rest=hunter2}', undefined],
  ['Password=hunter2', undefined],
];

test('a connection string is shown without its password in every dialect, and not at all where the password cannot be told apart', () => {
  for (const [stored, shown] of SHOWN) {
    assert.equal(withoutPassword(stored), shown, stored);
  }
});
