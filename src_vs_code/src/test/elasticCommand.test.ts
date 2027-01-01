import * as assert from 'node:assert/strict';
import { test } from 'node:test';
import { elasticRequestOf } from '../elasticCommand';

/**
 * Only a request of the list goes to Elasticsearch through a Remote Bridge: none reads `.security`, and none changes another index than the one of its path (issue #519, step 3).
 * What is refused here was tried as an administrator on 6.8.23 and 9.6.0 (2027-01-01); most of it gave a password hash, the server's files or another index there.
 */

const refusalOf = (query: string): string | undefined => {
  const asked = elasticRequestOf(query);
  return 'refusal' in asked ? asked.refusal : undefined;
};
const searching = (body: string): string => `POST /orders/_search\n${body}`;
const lookup = (index: string): string => `{"terms": {"pw": {"index": "${index}", "id": "user-app", "path": "password"}}}`;
const base64 = Buffer.from(lookup('.security')).toString('base64');
const indexWith = (body: string): string => `PUT /orders\n${body}`;

const OTHER_INDICES: readonly string[] = ['.security', '*', '*a', '_all', '-orders', '<orders>', 'a*,-b', 'orders,.security', 'other:orders', '%2esecurity', '%3Corders%3E', 'orders::data', 'orders/..', './orders', '/orders', '\\orders', ''];
const CHANGES: readonly ((index: string) => string)[] = [
  (index) => `DELETE /${index}`, (index) => `PUT /${index}`, (index) => `DELETE /${index}/_doc/1`, (index) => `PUT /${index}/_doc/1\n{}`, (index) => `POST /${index}/_doc\n{}`, (index) => `PUT /${index}/_create/1\n{}`,
  (index) => `POST /${index}/_update/1\n{"doc": {}}`, (index) => `POST /${index}/_bulk\n{"delete": {"_id": "1"}}`, (index) => `POST /${index}/_refresh`, (index) => `PUT /${index}/_mapping\n{}`, (index) => `PUT /${index}/_settings\n{}`,
];

const PATHS: readonly string[] = [
  // Not on the list, or not in its form.
  'GET /_search', 'GET /_security/user', 'POST /_sql\n{}', 'GET /_cat/indices/.security', 'GET /_cat/nodes', 'POST /_bulk\n{}', 'POST /_reindex\n{}', 'PATCH /orders', 'HEAD /orders', 'GET /orders', 'GET /orders/_alias',
  'GET /orders/_search/template', 'POST /orders/_delete_by_query\n{}', 'PUT /orders/_doc\n{}', 'GET /_cat/../.security/_search', 'GET http://x/', 'GET //orders/_search', 'GET /orders/_search/', 'orders/_search', '',
  // Something after the path, and a second line of headers.
  'GET /orders/_search HTTP/1.1', 'GET /orders/_search\rX: y', 'GET /orders/_search\tx', 'GET  /orders/_search', 'GET /orders/_search#x', 'GET /orders/_search?q=\u00fc', 'GET /\u00fc/_search',
  // An id that is a request of its own on 6.8 and 7.17, or becomes one behind a proxy that decodes the path.
  'PUT /orders/_doc/_bulk\n{"delete": {"_index": "second", "_id": "1"}}', 'POST /orders/_doc/_mget\n{"docs": []}', 'POST /orders/_doc/%5Fmget\n{"docs": []}', 'GET /orders/_doc/..', 'GET /orders/_doc/%2E%2e',
  'GET /orders/_doc/..%2F..%2F.security%2F_search', 'DELETE /orders/_doc/1%2F..', 'GET /orders/_doc/1%0D%0AX:y', 'GET /orders/_doc/%ff', 'GET /orders/_doc/%', 'GET /orders/_doc/', 'GET /orders/_doc/1/2', 'POST /orders/_doc/1/_update\n{"doc": {}}',
  // A parameter that names an index or holds a body, also by its bytes, twice, or after `;`, which is a `&` to Elasticsearch.
  ...['index=.security', 'source={}', '%73ource={}', 'source_content_type=application/json', 'scroll=1m', 'expand_wildcards=all', 'size=1&size=2', 'size=1&%73ize=2', 'size=1;index=.security', '&', '', 'size=%zz'].map((text) => `GET /orders/_search?${text}`),
  'GET /_cat/indices?index=.security', 'PUT /orders/_doc/1?pipeline=p\n{}', 'POST /orders/_bulk?pipeline=p\n{"delete": {"_id": "1"}}', 'POST /orders/_bulk?filter_path=took\n{"delete": {"_id": "1"}}', 'DELETE /orders?ignore_unavailable=true',
  // A body that is missing, or that would not be looked at.
  'PUT /orders/_doc/1', 'GET /orders/_doc/1\n{}', 'DELETE /orders\n{}',
];

const BODIES: readonly string[] = [
  // Another index, at any place in a search.
  ...['.security', '*', '_all', 'orders,.security', '<.security>', 'c:orders', '\\u002esecurity'].map((index) => searching(`{"query": {"bool": {"filter": [${lookup(index)}]}}}`)),
  searching('{"query": {"terms": {"pw": {"index": [".security"], "id": "1", "path": "p"}}}}'), searching('{"query": {"more_like_this": {"like": [{"_index": ".security", "_id": "1"}]}}}'),
  searching('{"query": {"geo_shape": {"g": {"indexed_shape": {"index": ".security", "id": "1"}}}}}'), searching(`{"aggs": {"a": {"filter": ${lookup('.security')}}}}`), searching('{"indices_boost": [{".security": 2}]}'),
  searching('{"runtime_mappings": {"u": {"type": "lookup", "target_index": ".security", "input_field": "a", "target_field": "type", "fetch_fields": ["password"]}}}'), `GET /orders/_count\n{"query": ${lookup('.security')}}`,
  // A query as text, and indices inside an id.
  searching(`{"query": {"wrapper": {"query": "${base64}"}}}`), searching('{"suggest": {"s": {"phrase": {"field": "a", "collate": {"query": {"source": "{}"}}}}}}'), searching('{"pit": {"id": "x"}}'),
  // Not what the person reads: a field twice, a comment, a second body, a hidden letter, text that runs backwards.
  searching('{"query": {"match_all": {}}, "query": {"match_none": {}}}'), searching('{"query": {"term": {"\u00fc": 1, "\\u00fc": 2}}}'), searching('{"size": 1 /* x */}'), searching('{} {}'), searching('[]'), searching('{"query": {"term": {"a": "\\u00fc\\u0041"}}}'),
  'PUT /orders/_doc/1\n{"a": 1, "b": [{"c": 1, "c": 2}]}', 'PUT /orders/_doc/1\n{"a": "\u202e"}', `PUT /orders/_doc/1\n${'{"a":'.repeat(500)}1${'}'.repeat(500)}`,
  // A `percolator` field keeps what a lookup in a document found, and a document is where such a query is.
  indexWith('{"mappings": {"properties": {"q": {"type": "percolator"}}}}'), 'PUT /orders/_mapping\n{"dynamic_templates": [{"t": {"match": "type", "mapping": {"{name}": "percolator"}}}]}', `PUT /orders/_doc/1\n{"q": ${lookup('.security')}}`,
  `POST /orders/_update/1\n{"doc": {"q": {"wrapper": {"query": "${base64}"}}}}`, 'PUT /orders/_mapping\n{"runtime": {"u": {"type": "lookup", "target_index": "*"}}}',
  // Settings that send documents to another index, read the server's files or make an index out of another one.
  ...['{"index": {"default_pipeline": "p"}}', '{"index.final_pipeline": "p"}', '{"settings": {"default_pipeline": "p"}}', '{"index": {"lifecycle": {"name": "p"}}}', '{"index.resize.source.uuid": "x"}', '{"analysis": {"char_filter": {"c": {"mappings_path": "users"}}}}',
    '{"index.analysis.filter.f.synonyms_path": "users"}'].map((settings) => `PUT /orders/_settings\n${settings}`),
  indexWith('{"settings": {"index": {"default_pipeline": "p"}}}'), indexWith('{"aliases": {".x": {}}}'), indexWith(`{"aliases": {"x": {"filter": ${lookup('.security')}}}}`), indexWith('{"data_stream": {}}'),
  // An action of `_bulk` on another index or with a pipeline, and lines that are not what they seem.
  ...['{"delete": {"_index": "second", "_id": "1"}}', '{"delete": {"_index": "orders", "_index": "second", "_id": "1"}}', '{"index": {"_id": "1", "pipeline": "p"}}\n{}', '{"index": {"_id": "1"}}', '{"index": {"_id": "1"}}\n{}\n\n{"delete": {"_id": "1"}}',
    '{"delete": {"_id": "1"}, "index": {"_index": "second"}}', '{"delete": {"_index": ["second"], "_id": "1"}}', '{"move": {"_id": "1"}}\n{}', '{"update": {"_id": "1"}}\n{"pipeline": "p"}', '{"index": {}}\r{"delete": {"_index": "second", "_id": "1"}}\n{}'].map((body) => `POST /orders/_bulk\n${body}`),
];

const ALLOWED: readonly string[] = [
  'GET /', 'GET /_cat/indices?format=json&h=index', 'get /_cat/health?v', 'GET /_cat/count', 'GET /_cluster/health', 'GET /orders/_search?q=name:x%3By&size=5', 'POST /orders,logs-*/_search\r\n{"query": {"match_all": {}}}', 'GET /o*/_mapping', 'GET /orders/_settings',
  'GET /orders/_stats', 'GET /orders/_count', searching(`{"query": ${lookup('users')}, "sort": [{"a": "asc"}]}`), searching('{"query": {"term": {"index": {"value": "Any thing"}}}}'), 'GET /orders/_doc/a%2Fb%20c', 'GET /orders/_doc/_Twd06IBCwfWj0C7zyt-',
  'PUT /orders/_doc/1\n{"index": ".security", "_index": "*", "type": "percolator", "tag": "\u00fc \\u00fc \\n", "b": [{"a": 1}, {"a": 2}], "log": {"index": "Any thing", "path": "/x"}}', 'POST /orders/_doc\n{"script": "x"}', 'PUT /orders/_create/1\n{}', 'DELETE /orders/_doc/1?routing=a',
  'POST /orders/_update/1\n{"script": {"source": "ctx._source.n += 1"}, "upsert": {"n": 1}}', 'POST /orders/_bulk\n{"index": {"_index": "orders", "_id": "1"}}\n{"index": ".security"}\n{"update": {"_id": "1"}}\n{"doc": {"a": 1}}\n{"delete": {"_id": "2"}}\n', 'POST /orders/_refresh',
  indexWith('{"settings": {"number_of_shards": 1, "index": {"analysis": {"analyzer": {"a": {"type": "custom", "tokenizer": "keyword"}}}}}, "mappings": {"properties": {"index": {"type": "keyword", "index": false}}}, "aliases": {"x": {"filter": {"term": {"a": 1}}}}}'),
  'PUT /orders', 'PUT /orders/_settings\n{"index.number_of_replicas": 0}', 'DELETE /logs-2027.01.01',
];

test('only_a_request_of_the_list_is_sent_and_none_reaches_security_or_changes_another_index', () => {
  [...PATHS, ...BODIES, ...OTHER_INDICES.flatMap((index) => CHANGES.map((change) => change(index)))].forEach((query) => assert.ok(refusalOf(query), JSON.stringify(query.slice(0, 160))));
  ['logs-*', 'orders,second', 'orders%2Csecond'].forEach((index) => CHANGES.forEach((change) => assert.ok(refusalOf(change(index)), change(index))));
  OTHER_INDICES.forEach((index) => assert.ok(refusalOf(`GET /${index}/_search`), index));
  ALLOWED.forEach((query) => assert.equal(refusalOf(query), undefined, query));
});
