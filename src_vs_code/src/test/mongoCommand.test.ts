import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { DBRef, deserialize, Long, serialize, Timestamp } from 'bson';
import { mongoText } from '../mongoAnswer';
import { mongoCommandOf } from '../mongoCommand';

/** Only a command of the list goes to a MongoDB through a Remote Bridge, and none of them reaches the stored logins, another database or JavaScript (issue #519, step 2). */

const pipeline = (...stages: unknown[]): string => JSON.stringify({ aggregate: 'c', pipeline: stages, cursor: {} });

const REFUSED: readonly string[] = [
  // Not one command as JSON.
  'db.users.find()', '[]', '1', '{}', '{"find": "c"} {"drop": "c"}',
  // Not on the list, in any place or letter case.
  '{"usersInfo": 1, "showCredentials": true}', '{"createUser": "x", "pwd": "y", "roles": []}', '{"getParameter": "*"}', '{"getCmdLineOpts": 1}', '{"FIND": "c"}', '{"eval": "1"}', '{"mapReduce": "c"}',
  '{"getMore": 1, "collection": "c"}', '{"comment": "x", "find": "c"}', '{"explain": {"usersInfo": 1}}', '{"explain": {"explain": {"find": "c"}}}', '{"explain": "x"}',
  // The stored logins and the oplog, which holds them too: by name, through a stage, through a view, and by an id in place of the name.
  '{"find": "system.users"}', '{"find": "SYSTEM.users"}', '{"find": "oplog.rs"}', '{"insert": "system.js", "documents": []}', '{"explain": {"find": "system.users"}}', '{"find": {"$uuid": "3b241101-e2bb-4255-8caf-4136c566a962"}}',
  '{"create": "v", "viewOn": "system.users", "pipeline": []}', '{"create": "v", "viewOn": "c", "pipeline": [{"$lookup": {"from": "system.users", "as": "u"}}]}', '{"aggregate": 1, "pipeline": []}',
  pipeline({ $lookup: { from: 'system.users', as: 'u' } }), pipeline({ $lookup: { from: { db: 'local', coll: 'oplog.rs' }, as: 'u' } }), pipeline({ $unionWith: 'system.users' }), pipeline({ $unionWith: { coll: 'system.users' } }),
  pipeline({ $graphLookup: { from: 'system.users' } }), pipeline({ $facet: { a: [{ $unionWith: 'system.users' }] } }), pipeline({ $lookup: { from: 'c', pipeline: [{ $unionWith: 'system.users' }], as: 'u' } }),
  // Another database, and stages about other people's work.
  '{"find": "c", "$db": "admin"}', pipeline({ $out: { db: 'other', coll: 'c' } }), pipeline({ $merge: { into: { db: 'other', coll: 'c' } } }), pipeline({ $currentOp: { allUsers: true } }), pipeline({ $match: {}, $currentOp: {} }),
  // JavaScript on the server, and the mark of a value of `bson`.
  '{"find": "c", "filter": {"$where": "sleep(1000)"}}', '{"find": "c", "filter": {"a": [{"$expr": {"$function": {}}}]}}', '{"insert": "c", "documents": [{"a": {"$code": "x"}}]}', pipeline({ $group: { _id: 1, x: { $accumulator: {} } } }),
  '{"find": "c", "filter": {"a": {"$ref": "c", "$id": 1, "b": {"$where": "1"}}}}', '{"find": "c", "filter": {"a": {"_bsontype": "Code", "code": "x"}}}',
  pipeline({ $project: { r: { $_internalJsEmit: { this: '$$ROOT', eval: 'function(){}' } } } }), '{"find": "c", "filter": {"$expr": {"$_internalJsReduce": {}}}}', '{"find": "c", "filter": {"$dbPointer": {"$ref": "a", "$id": 1, "$db": {"$where": "1"}}}}',
  // A text that does not say what runs.
  '{"find": "c", "filter": {"_id": 1}, "find": "salaries"}', '{"find": "c", "filter": {"a": 1, "a": 2}}', '{"\\u0064rop": "c"}', '{"find": "\\u00fc\\u0041"}', '{"drop": "\\\\\\u0063"}',
  // Other users' logins, and the storage engine.
  '{"hello": 1, "saslSupportedMechs": "admin.root"}', '{"create": "c", "storageEngine": {}}', '{"createIndexes": "c", "indexes": [{"key": {"a": 1}, "name": "a", "storageEngine": {}}]}',
  // A number that would lose its last digits before it is sent.
  ...['9007199254740993', '1e-400', '1e999', '0.99999999999999999999'].map((n) => `{"delete": "c", "deletes": [{"q": {"_id": ${n}}, "limit": 1}]}`),
  // Another value than the text says: `bson` rounds, cuts or drops it.
  ...['1000000000000000100', '{"$numberLong": "18446744073709551617"}', '{"$numberInt": "99999999999"}', '{"$numberDouble": "12abc"}', '{"$numberDouble": "9007199254740993"}', '{"$timestamp": {"t": 4294967296, "i": 1}}',
    '{"$timestamp": {"t": 5, "i": 7, "b": 1}}', '{"$date": "2025-02-29T00:00:00Z"}', '{"$date": "2025-02-03T00:00:00"}', '{"$date": "2025-02-03T00:00:00.0001Z"}',
    '{"$binary": {"base64": "AQ!!", "subType": "00"}}', '{"$binary": {"base64": "AQ==", "subType": "100"}}', '{"$numberDouble": "1.2.3"}', '{"$dbPointer": {"$ref": "c", "$id": {"$oid": "507f1f77bcf86cd799439011"}}, "b": 2}', '{"b": 1, "1": 1}',
    '{"$date": "no date"}', '{"$date": null, "b": {"$numberLong": "18446744073709551617"}}', '{"$numberDouble": "abc"}', '{"$ref": "c", "$id": 1, "b": 1, "$db": "d"}', '{"$regex": "^a", "$options": "i", "$ne": "ab"}', '{"$regularExpression": {"pattern": "^a", "options": "i", "b": 1}}', '{"$date": {"$numberLong": "9999999999999999"}}', '{"$numberInt": "1", "b": 2}', '"\\ud800"', '{"\\udc00": 1}'].map((value) => `{"delete": "c", "deletes": [{"q": {"_id": ${value}}, "limit": 1}]}`),
  // The session of the connection.
  '{"find": "c", "lsid": {"id": 1}}', '{"insert": "c", "documents": [], "txnNumber": 1, "autocommit": false}',
  `{"find": "c", "filter": ${'{"a":'.repeat(500)}1${'}'.repeat(500)}}`,
];

const ALLOWED: readonly string[] = [
  '{"find": "users", "filter": {"age": {"$gt": 21}}, "limit": 10}', '{"insert": "c", "documents": [{"note": "about system.users"}]}', '{"update": "c", "updates": [{"q": {}, "u": [{"$set": {"a": 1}}], "multi": true}]}',
  '{"delete": "c", "deletes": [{"q": {"_id": {"$oid": "507f1f77bcf86cd799439011"}}, "limit": 1}]}', '{"explain": {"find": "c"}}', '{"hello": 1}', '{"insert": "c", "documents": [{"a": "say \\"b\\": \\u00fc \\\\u0041", "b": [{"a": 1}, {"a": 2}]}]}', '{"find": "c", "filter": {"a": [0.30000000000000004, -1.50, 0.0, 1E+2, -0, 9007199254740991], "b": "9007199254740993"}}', '{"listCollections": 1}', '{"ping": 1}',
  '{"find": "c", "filter": {"a": [1000000000000000128, 1e300, {"$numberLong": "-9223372036854775808"}, {"$numberInt": "-5"}, {"$numberDouble": "-0.5"}, {"$numberDouble": "NaN"}, {"$timestamp": {"t": 4294967295, "i": 1}}, {"$date": "2026-12-31T00:00:00Z"}, {"$date": "2028-02-29T23:59:59.5+01:00"}, {"$date": "2026-12-31"}, {"$date": {"$numberLong": "0"}}, {"$date": 1700000000000}, {"$oid": "507F1F77BCF86CD799439011"}, {"$uuid": "3B241101-e2bb-4255-8caf-4136c566a962"}, {"$numberDecimal": "1.50"}, {"$numberDouble": "1e5"}, {"$binary": {"base64": "AQ==", "subType": "00"}}, {"$regularExpression": {"pattern": "^a", "options": "i"}}, {"$regex": "^a", "$options": "mi"}, {"$regex": "^a"}, {"$numberDouble": "1e300"}, {"$minKey": 1}, {"$ref": "c", "$id": 1, "$db": "d"}, null, true, "\ud83d\ude00"]}}',
  pipeline({ $match: { a: 1 } }, { $lookup: { from: 'd', localField: 'a', foreignField: 'b', as: 'e' } }, { $facet: { n: [{ $count: 'n' }] } }, { $merge: { into: 'd', whenMatched: [{ $set: { a: 1 } }] } }),
];

test('only_a_command_of_the_list_is_sent_and_none_reaches_the_stored_logins_another_database_or_javascript', () => {
  REFUSED.forEach((query) => assert.ok('refusal' in mongoCommandOf(query), query.slice(0, 120)));
  ALLOWED.forEach((query) => assert.deepEqual('refusal' in mongoCommandOf(query) ? mongoCommandOf(query) : '', '', query));
});

test('a_number_long_goes_to_the_server_with_all_its_digits', () => {
  const asked = mongoCommandOf('{"find": "c", "filter": {"n": {"$numberLong": "9007199254740993"}}}');
  assert.equal('command' in asked && (asked.command.filter.n as Long).toString(), '9007199254740993');
});

test('an_answer_keeps_a_timestamp_and_the_longs_of_a_reference', () => {
  const long = Long.fromString('9007199254740993');
  const reply = deserialize(serialize({ at: new Timestamp({ t: 5, i: 7 }), ref: new DBRef('c', long as unknown as DBRef['oid'], 'd', { x: long }), ok: 1 }), { promoteValues: false });
  assert.deepEqual(JSON.parse(mongoText({ ...reply, ok: 1 }).stdout), { at: { $timestamp: { t: 5, i: 7 } }, ref: { $ref: 'c', $id: { $numberLong: '9007199254740993' }, $db: 'd', x: { $numberLong: '9007199254740993' } }, ok: 1 });
});
