import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { buildDbConnectionString, parseDbConnectionString, withoutPassword } from '../dbConnString';

test('round-trips through build → parse for URI types', () => {
  const parts = { host: 'h', port: '3306', database: 'db', user: 'u u', password: 'p@ss' };
  const built = buildDbConnectionString('mysql', parts);
  assert.equal(built, 'mysql://u%20u:p%40ss@h:3306/db');
  assert.deepEqual(parseDbConnectionString(built), parts);
});

test('a connection string can be handed over without its password', () => {
  // The common ask is "which host/port/db is this" — the password rides along only
  // because it happens to live in the same string.
  const full = 'postgresql://alice:hunter2@db.corp:5432/orders';
  const safe = withoutPassword(full);

  assert.equal(safe.includes('hunter2'), false);
  assert.equal(safe.includes('alice'), true);
  assert.equal(safe.includes('db.corp'), true);
  assert.equal(safe.includes('5432'), true);
  assert.equal(safe.includes('orders'), true);
});
