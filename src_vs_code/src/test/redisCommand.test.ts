import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { validateAgentFields } from '../agentFieldValidation';
import { dbEngineOf, engineFields } from '../dbEngine';
import { redisCommandOf } from '../redisCommand';
import { isEntityMetadata } from '../typeGuards';

/** What an agent may send to a Redis (issue #519, step 2): nothing that hands out the password, runs a script or leaves the entry's database, however it is written. */

test('a_command_outside_the_list_is_refused_however_it_is_written', () => {
  const refused = [
    'CONFIG GET requirepass', 'config get *', '"CONFIG" GET requirepass', "'config' GET requirepass", 'ACL GETUSER app', 'ACL LIST', 'EVAL "return 1" 0', 'EVALSHA a 0', 'FCALL f 0', 'FUNCTION DUMP',
    'SCRIPT LOAD x', 'MIGRATE h 1 k 0 1', 'REPLICAOF h 1', 'SLAVEOF h 1', 'MODULE LOAD x', 'DEBUG SLEEP 1', 'MONITOR', 'CLIENT LIST', 'SLOWLOG GET', 'SHUTDOWN', 'FLUSHALL', 'FLUSHDB', 'SELECT 1',
    'SWAPDB 0 1', 'MOVE k 1', 'COPY a b DB 1', 'copy a b replace db 1', 'COPY a b "DB\\x00" 1', 'XREAD "BLOCK\\x00" 0 STREAMS s $', 'AUTH x', 'HELLO 3 AUTH a b', 'RESET', 'MULTI', 'SUBSCRIBE c', 'BLPOP k 0', 'XREAD BLOCK 0 STREAMS s $',
    'XREADGROUP GROUP streams c block 0 STREAMS s >', 'KEYS *', 'OBJECT HELP', 'MEMORY DOCTOR', 'RESTORE k 0 x', 'JSON.GET k', 'constructor', '__proto__ x',
    // A text that does not say what runs, or that is no one command.
    '"\\x47ET" k', 'SET k "\\x61"', 'SET k "\\q"', 'GET k\nCONFIG GET requirepass', 'GET k\r\nFLUSHALL', 'GET "k', 'GET k"l"', '', '   ', '""',
    // A sign that hides, or that draws the command as another one.
    'DEL "\u202eresu:pmet"', 'SET a\u00a0b 1', 'GET k\u200b', 'GET k\u2028x', 'GET k\u{e0041}', 'GET \ud800',
  ];
  for (const query of refused) {
    assert.ok('refusal' in redisCommandOf(query), query);
  }
});

test('an_allowed_command_reaches_redis_as_it_was_written', () => {
  const allowed: [string, string[]][] = [
    ['get  k ', ['get', 'k']], ['SET "a key" \'it\\\'s "x"\' EX 10', ['SET', 'a key', 'it\'s "x"', 'EX', '10']], ['SET k "line\\nend \\"q\\" \\\\"', ['SET', 'k', 'line\nend "q" \\']],
    ['SET k ""', ['SET', 'k', '']], ['HSET h ключ значение', ['HSET', 'h', 'ключ', 'значение']], ['OBJECT ENCODING k', ['OBJECT', 'ENCODING', 'k']], ['COPY db block', ['COPY', 'db', 'block']],
    ['XREAD COUNT 2 STREAMS s 0', ['XREAD', 'COUNT', '2', 'STREAMS', 's', '0']], ['SCAN 0 MATCH a\\* COUNT 100', ['SCAN', '0', 'MATCH', 'a\\*', 'COUNT', '100']],
  ];
  for (const [query, args] of allowed) {
    const asked = redisCommandOf(query);
    assert.deepEqual('args' in asked && asked.args.map(String), args, query);
  }
  const bytes = redisCommandOf('SET k "\\x00\\xff"');
  assert.deepEqual('args' in bytes && bytes.args[2], Buffer.from([0, 0xff]));
});

test('a_redis_entry_is_saved_with_a_dbEngine_and_no_dbType_and_an_unknown_dbEngine_is_no_error', () => {
  const verdict = validateAgentFields('db', { dbType: 'redis' });
  assert.ok(verdict.ok);
  assert.deepEqual([verdict.values.details.dbType, verdict.values.details.dbEngine], [undefined, 'redis']);
  assert.equal(dbEngineOf({ dbType: 'postgres', ...engineFields('redis') }), 'redis', 'an edit leaves no older engine');
  const entry = { id: 'e', name: 'cache', kind: 'db', isSshEnabled: false, isDb: true };
  assert.ok(isEntityMetadata({ ...entry, dbEngine: 'redis' }));
  assert.ok(isEntityMetadata({ ...entry, dbEngine: 'a word of a later version' }));
});
