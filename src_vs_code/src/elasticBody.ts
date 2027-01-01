import { type JsonObject, Refused, insistThat, isObject, jsonIn, walk } from './elasticJson';

/**
 * What may stand in the body of a request to Elasticsearch (issue #519, step 3). Pure.
 *
 * <p>An administrator can read the password hashes of `.security` from a body that searches another index. Each way below was measured with 6.8.23 or 9.6.0 on 2027-01-01: a
 * `terms` lookup, the same inside a `wrapper` (base64), a runtime field of the type `lookup`, and a `percolator` field, which keeps what a lookup in a document found. A
 * document can go to another index through the setting `default_pipeline`, and on 6.8 the analysis settings that end in `_path` read the server's own files.</p>
 */

export type BodyRule = (text: string, index: string) => void;

const quoted = (word: string): string => JSON.stringify(word.slice(0, 60));

/** It starts with a letter or a digit, so it is none of Elasticsearch's own, no `_all`, no `-x` and no `<date>`; a colon would name another cluster. */
export const isIndexName = (name: string): boolean => /^[A-Za-z0-9][\w.-]{0,254}$/.test(name);
const isNameOrPattern = (name: string): boolean => /^[A-Za-z0-9][\w.*-]{0,254}$/.test(name);
/** What may be read: names and patterns such as `logs-*`, with a comma between them. */
export const isIndexList = (list: string): boolean => list.split(',').every(isNameOrPattern);

const badIndex = (name: string, said: string): string =>
  `${said} ${quoted(name)}: through a Remote Bridge the name of an index starts with a letter or a digit, and has only letters, digits, ".", "_" and "-" ("*" too where it is only read).`;

function insistReadable(list: unknown): void {
  insistThat(typeof list !== 'string' || isIndexList(list), `${badIndex(String(list), 'The body names the index')} If "index" is a field of your own, search it as {"index": {"value": "…"}}.`);
}

const NAMES_AN_INDEX: readonly string[] = ['index', '_index', 'target_index'];

const boosted = (boosts: unknown): readonly string[] => (Array.isArray(boosts) ? boosts : [boosts]).flatMap((boost: unknown) => (isObject(boost) ? Object.keys(boost) : []));

const isWrapper = (name: string, value: unknown): boolean => name === 'wrapper' && isObject(value) && typeof value.query === 'string';

const holdsText = (name: string, value: unknown): boolean => isWrapper(name, value) || (name === 'collate' && isObject(value));

/** Everything in the body of a search or a count. */
function insistSearchPart(name: string, value: unknown): void {
  if (NAMES_AN_INDEX.includes(name)) {
    insistReadable(value);
  }
  if (name === 'indices_boost') {
    boosted(value).forEach(insistReadable);
  }
  insistThat(!holdsText(name, value), `"${name}" holds a query as text that cannot be checked, and cannot be used through a Remote Bridge.`);
}

/** Without `pit` and `scroll`, which name their indices in an id that cannot be read. */
const SEARCH_FIELDS: readonly string[] = [
  'query', 'from', 'size', 'sort', '_source', 'fields', 'stored_fields', 'docvalue_fields', 'script_fields', 'runtime_mappings', 'aggs', 'aggregations', 'post_filter', 'highlight', 'suggest',
  'rescore', 'collapse', 'knn', 'retriever', 'rank', 'search_after', 'min_score', 'indices_boost', 'track_total_hits', 'track_scores', 'terminate_after', 'timeout', 'explain', 'profile', 'version',
  'seq_no_primary_term', 'stats',
];

function insistFields(body: JsonObject, allowed: readonly string[]): void {
  const other = Object.keys(body).find((name) => !allowed.includes(name));
  insistThat(other === undefined, `The field ${quoted(String(other))} cannot be used in this body through a Remote Bridge. These can: ${allowed.join(', ')}.`);
}

const SEARCH_EXAMPLE = '{"query": {"match": {"name": "x"}}, "size": 10}';

export const searchBody: BodyRule = (text) => {
  const body = jsonIn(text, SEARCH_EXAMPLE);
  insistFields(body, SEARCH_FIELDS);
  walk(body, insistSearchPart);
};

export const countBody: BodyRule = (text) => {
  const body = jsonIn(text, '{"query": {"match": {"name": "x"}}}');
  insistFields(body, ['query']);
  walk(body, insistSearchPart);
};

const LOOKS_UP = 'This document holds a query that reads another index, which a field of the type "percolator" would run. It cannot be sent through a Remote Bridge.';

/** Not the name alone: `index` is an ordinary field of a document. */
const looksUp = (value: unknown): boolean => isObject(value) && 'path' in value && typeof value.index === 'string' && /(?:^|,)[^A-Za-z0-9]/.test(value.index);

const insistDocumentPart = (name: string, value: unknown): void => insistThat(!looksUp(value) && !isWrapper(name, value), LOOKS_UP);

export const documentBody: BodyRule = (text) => walk(jsonIn(text, '{"name": "x", "price": 10}'), insistDocumentPart);

const UPDATE_FIELDS: readonly string[] = ['doc', 'doc_as_upsert', 'upsert', 'script', 'scripted_upsert', 'detect_noop', '_source'];

/** A script sees the one document: a change of `ctx._index` did nothing on 6.8 and is an error on 9.6. */
export const updateBody: BodyRule = (text) => {
  const body = jsonIn(text, '{"doc": {"price": 12}}');
  insistFields(body, UPDATE_FIELDS);
  walk(body, insistDocumentPart);
};

const NO_PERCOLATOR = 'A field of the type "percolator" cannot be made through a Remote Bridge: it runs the queries in its documents, which can read other indices.';

/** A template writes the name of a new field in place of `{name}`, so a name or a type with it says nothing yet. */
function insistMappingPart(name: string, value: unknown): void {
  insistThat(!name.includes('{'), `${quoted(name)} cannot be the name of a field in a mapping here.`);
  insistThat(name !== 'type' || !/^percolator$|\{name\}/.test(String(value)), NO_PERCOLATOR);
  if (NAMES_AN_INDEX.includes(name)) {
    insistReadable(value);
  }
}

export const mappingBody: BodyRule = (text) => walk(jsonIn(text, '{"properties": {"name": {"type": "keyword"}}}'), insistMappingPart);

/** By the first word after `index.`. Not here: pipelines and lifecycles, which write to other indices, and how the server makes an index out of another one or of a snapshot. */
const SETTINGS: readonly string[] = [
  'number_of_shards', 'number_of_replicas', 'number_of_routing_shards', 'routing_partition_size', 'auto_expand_replicas', 'refresh_interval', 'analysis', 'analyze', 'blocks', 'codec', 'mapping', 'sort',
  'similarity', 'query', 'highlight', 'gc_deletes', 'translog', 'merge', 'search', 'indexing', 'hidden', 'priority', 'soft_deletes', 'mode', 'time_series', 'routing_path', 'routing', 'unassigned', 'requests',
  'queries', 'load_fixed_bitset_filters_eagerly', 'write', 'max_result_window', 'max_inner_result_window', 'max_rescore_window', 'max_docvalue_fields_search', 'max_script_fields', 'max_ngram_diff',
  'max_shingle_diff', 'max_refresh_listeners', 'max_terms_count', 'max_regex_length', 'max_slices_per_scroll',
];

/** `{"a": {"b": 1}}` and `{"a.b": 1}` are one setting. */
const settingsIn = (value: unknown, path: string): readonly string[] =>
  isObject(value) ? Object.entries(value).flatMap(([name, inner]) => settingsIn(inner, path === '' ? name : `${path}.${name}`)) : [path];

function insistSetting(path: string): void {
  const words = path.replace(/^index\./, '').split('.');
  insistThat(SETTINGS.includes(words[0]), `The setting ${quoted(path)} cannot be changed through a Remote Bridge. These can: ${SETTINGS.join(', ')}.`);
  insistThat(words[0] !== 'analysis' || !words.some((word) => /_(?:path|files?)$|^user_dictionary$/.test(word)), `The setting ${quoted(path)} reads a file of the server. Write the words or rules into the request.`);
}

const insistSettings = (settings: unknown): void => settingsIn(settings, '').filter((path) => path !== '').forEach(insistSetting);

export const settingsBody: BodyRule = (text) => {
  const body = jsonIn(text, '{"index": {"number_of_replicas": 1}}');
  const { settings, ...rest } = body;
  insistSettings(rest);
  insistSettings(settings);
};

/** No `aliases`: a second index under a name that others write to takes their writes, or stops them. */
export const indexBody: BodyRule = (text) => {
  const body = jsonIn(text, '{"mappings": {"properties": {"name": {"type": "keyword"}}}}');
  insistFields(body, ['settings', 'mappings']);
  insistSettings(body.settings);
  walk(body.mappings, insistMappingPart);
};

const ACTIONS: readonly string[] = ['index', 'create', 'update', 'delete'];
const ACTION_FIELDS: readonly string[] = ['_index', '_id', '_type', 'routing', 'version', 'version_type', 'if_seq_no', 'if_primary_term', 'retry_on_conflict'];
const ACTION_EXAMPLE = '{"index": {"_id": "1"}}';
const BULK_FORM = `A _bulk body has one action on a line, such as ${ACTION_EXAMPLE}, and below it, unless it is a "delete", the document on one line. There are no empty lines.`;

const isAction = (entries: readonly (readonly [string, unknown])[]): boolean => entries.length === 1 && ACTIONS.includes(entries[0][0]);

/** The action of a line, which may name the index of the path and no other. */
function actionIn(line: string, index: string): string {
  insistThat(line.trim() !== '', BULK_FORM);
  const entries = Object.entries(jsonIn(line, ACTION_EXAMPLE));
  insistThat(isAction(entries), BULK_FORM);
  const [action, target] = entries[0];
  insistThat(isObject(target), BULK_FORM);
  insistFields(target, ACTION_FIELDS);
  insistThat([undefined, index].includes(target._index as string | undefined), `An action of _bulk can only name the index of the path, ${quoted(index)}.`);
  return action;
}

function insistSource(action: string, line: string | undefined, index: string): void {
  insistThat(line !== undefined && line.trim() !== '', BULK_FORM);
  (action === 'update' ? updateBody : documentBody)(line, index);
}

/** A refusal of a long body says where. */
function inLine<T>(at: number, check: () => T): T {
  try {
    return check();
  } catch (error) {
    throw error instanceof Refused ? new Refused(`Line ${at + 1} of the body: ${error.message}`) : error;
  }
}

/** The lines are cut where Elasticsearch cuts them. */
function insistActions(lines: readonly string[], index: string): void {
  for (let at = 0; at < lines.length; at++) {
    const action = inLine(at, () => actionIn(lines[at], index));
    if (action !== 'delete') {
      at += 1;
      inLine(at, () => insistSource(action, lines[at], index));
    }
  }
}

export const bulkBody: BodyRule = (text, index) => {
  insistActions(text.trimEnd().split('\n'), index);
};
