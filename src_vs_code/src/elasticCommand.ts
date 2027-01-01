import { type BodyRule, bulkBody, countBody, documentBody, indexBody, isIndexList, isIndexName, mappingBody, searchBody, settingsBody, updateBody } from './elasticBody';
import { Refused, insistThat } from './elasticJson';

/**
 * The one request an agent may send to Elasticsearch through a Remote Bridge (issue #519, step 3), written as in the console of Kibana. Pure.
 *
 * <p>A list of what is allowed: method, path, parameters and body. An administrator can read the password hashes of the server's users in more ways than a list of refused words
 * can name, so an index of Elasticsearch's own cannot be named at all, and a request that changes something names one index. What is sent is the agent's own text, after the check.</p>
 */

export interface ElasticRequest {
  readonly method: string;
  readonly target: string;
  readonly body?: Buffer;
  /** Its answer says 200 even when a part of it failed. */
  readonly isBulk: boolean;
}

export type ElasticAsked = { readonly request: ElasticRequest } | { readonly refusal: string };

interface Endpoint {
  /** A list of indices or a pattern may be named. */
  readonly reads?: boolean;
  readonly parameters: readonly string[];
  readonly body?: BodyRule;
  /** It can be sent without its body. */
  readonly bodyIsOptional?: boolean;
}

const words = (text: string): readonly string[] => text.trim().split(/\s+/);

/** A parameter can name an index too, or hold a body (`source`), so they are listed. */
const SHOWN = words('pretty human');
const READS = [...SHOWN, ...words('filter_path ignore_unavailable allow_no_indices')];
const QUERY = [...READS, ...words('q df analyzer analyze_wildcard default_operator lenient preference routing min_score terminate_after')];
const SEARCH = [
  ...QUERY,
  ...words('from size sort _source _source_includes _source_excludes stored_fields docvalue_fields track_total_hits track_scores timeout explain version seq_no_primary_term'),
  ...words('search_type request_cache allow_partial_search_results batched_reduce_size typed_keys rest_total_hits_as_int'),
];
const WAITS = [...SHOWN, ...words('timeout master_timeout')];
const WRITES = [...SHOWN, ...words('routing refresh timeout wait_for_active_shards if_seq_no if_primary_term')];
const VERSIONED = [...WRITES, ...words('version version_type')];
const CAT = [...SHOWN, ...words('format h v s bytes time help')];

const search: Endpoint = { reads: true, parameters: SEARCH, body: searchBody, bodyIsOptional: true };
const count: Endpoint = { reads: true, parameters: QUERY, body: countBody, bodyIsOptional: true };
const writeDocument: Endpoint = { parameters: [...VERSIONED, 'op_type'], body: documentBody };
const create: Endpoint = { parameters: VERSIONED, body: documentBody };

/** By method and path; `{index}` and `{id}` stand for what the agent wrote there. */
const ENDPOINTS: ReadonlyMap<string, Endpoint> = new Map<string, Endpoint>([
  ['GET /{index}/_search', search], ['POST /{index}/_search', search], ['GET /{index}/_count', count], ['POST /{index}/_count', count],
  ['GET /{index}/_mapping', { reads: true, parameters: [...READS, 'include_type_name', 'master_timeout'] }],
  ['GET /{index}/_settings', { reads: true, parameters: [...READS, 'include_defaults', 'flat_settings', 'master_timeout'] }],
  ['GET /{index}/_stats', { reads: true, parameters: [...READS, 'level'] }],
  ['GET /{index}/_doc/{id}', { parameters: [...SHOWN, ...words('routing preference realtime refresh version version_type stored_fields _source _source_includes _source_excludes')] }],
  ['PUT /{index}/_doc/{id}', writeDocument], ['POST /{index}/_doc/{id}', writeDocument], ['POST /{index}/_doc', writeDocument],
  ['DELETE /{index}/_doc/{id}', { parameters: VERSIONED }],
  ['PUT /{index}/_create/{id}', create], ['POST /{index}/_create/{id}', create],
  ['POST /{index}/_update/{id}', { parameters: [...WRITES, ...words('retry_on_conflict _source _source_includes _source_excludes')], body: updateBody }],
  ['POST /{index}/_bulk', { parameters: [...SHOWN, ...words('routing refresh timeout wait_for_active_shards')], body: bulkBody }],
  ['POST /{index}/_refresh', { parameters: SHOWN }],
  ['PUT /{index}/_mapping', { parameters: [...WAITS, ...words('include_type_name write_index_only')], body: mappingBody }],
  ['PUT /{index}/_settings', { parameters: [...WAITS, ...words('preserve_existing flat_settings')], body: settingsBody }],
  ['PUT /{index}', { parameters: [...WAITS, ...words('include_type_name wait_for_active_shards')], body: indexBody, bodyIsOptional: true }],
  ['DELETE /{index}', { parameters: WAITS }],
  ['GET /', { parameters: SHOWN }], ['GET /_cat/indices', { parameters: [...CAT, 'health', 'pri'] }], ['GET /_cat/health', { parameters: [...CAT, 'ts'] }], ['GET /_cat/count', { parameters: CAT }],
  ['GET /_cluster/health', { parameters: [...WAITS, ...words('filter_path level wait_for_status wait_for_nodes wait_for_active_shards')] }],
]);

const FORM = 'Write the request as in the console of Kibana: on the first line the method, one space and the path, with nothing after it, for example GET /orders/_search, and the body below it.';
const NOT_LISTED = `This request cannot be sent through a Remote Bridge. These can, with {index} for a name: ${[...ENDPOINTS.keys()].join(', ')}.`;

interface Place {
  readonly shape: string;
  readonly index?: string;
  readonly id?: string;
}

/** An index alone, with a word, or with a word that an id follows. Any other path has to be on the list as it is. */
const PLACE = /^\/(?!_)([^/]+)(?:\/([^/]+)(?:\/([^/]+))?)?$/;

function placeOf(path: string): Place {
  const [, index, word, id] = PLACE.exec(path) ?? [];
  if (index === undefined) {
    return { shape: path };
  }
  return { shape: ['/{index}', word, id && '{id}'].filter((part) => part !== undefined).join('/'), index, id };
}

function decoded(text: string): string {
  try {
    return decodeURIComponent(text);
  } catch {
    throw new Refused('A "%" in the path must begin the number of a byte, such as %20, and the bytes must be UTF-8.');
  }
}

/** On 6.8 and 7.17 `/orders/_doc/_bulk` and `/orders/_doc/_mget` are requests of their own, which name any index in their body. */
const isOwnWord = (part: string): boolean => /^(?:\.{1,2}|_[a-z_]+)$/.test(part);

/** A proxy in front of the server may decode a path and go by its dots, so they are looked for after decoding. */
function insistId(id: string): void {
  insistThat(/^(?:[\w.~!$&'()*+,;=:@-]|%[0-9A-Fa-f]{2})+$/.test(id), 'In the id of a document write other signs than letters, digits and ._~!$&\'()*+,;=:@- as % and the number of the byte.');
  const read = decoded(id);
  insistThat(!/\p{Cc}/u.test(read), 'The id of a document cannot hold a control character here.');
  insistThat(!read.split('/').some(isOwnWord), 'The id of a document cannot be or hold a part of a path such as "..", "_bulk" or "_search" here.');
}

const ONE_INDEX = 'Name one index by its full name: it starts with a letter or a digit, and has only letters, digits, ".", "_" and "-". A request that changes something takes no list and no pattern.';
const SOME_INDICES = 'Name the indices by names or patterns such as logs-*, with a comma between them: each starts with a letter or a digit, and has only letters, digits, ".", "_", "-" and "*".';

function insistIndex(index: string, { reads = false }: Endpoint): void {
  insistThat(reads ? isIndexList(index) : isIndexName(index), reads ? SOME_INDICES : ONE_INDEX);
}

/** `;` is refused: Elasticsearch takes it for `&`. A name that is written with `%` is on no list. */
function insistParameters(query: string, allowed: readonly string[]): void {
  insistThat(!/[;#]/.test(query), 'Write ";" and "#" in a parameter as %3B and %23.');
  const seen = new Set<string>();
  for (const pair of query.split('&')) {
    const [name, ...value] = pair.split('=');
    // eslint-disable-next-line no-restricted-syntax -- the text of a refusal, never markup
    insistThat(allowed.includes(name), `The parameter ${JSON.stringify(name.slice(0, 60))} cannot be used with this request through a Remote Bridge. These can: ${allowed.join(', ')}.`);
    insistThat(!seen.has(name), `The parameter "${name}" stands twice.`);
    seen.add(name);
    decoded(value.join('='));
  }
}

function insistPlace({ index, id }: Place, endpoint: Endpoint): void {
  if (index !== undefined) {
    insistIndex(index, endpoint);
  }
  if (id !== undefined) {
    insistId(id);
  }
}

/** `_bulk` is read line by line, and its last line counts only with its end. */
const sent = (body: string, isBulk: boolean): Buffer => Buffer.from(isBulk ? `${body.trimEnd()}\n` : body, 'utf8');

function bodyOf(body: string, { body: rule, bodyIsOptional = false }: Endpoint, index: string): Buffer | undefined {
  if (body.trim() === '') {
    insistThat(rule === undefined || bodyIsOptional, 'This request needs its body below the first line.');
    return undefined;
  }
  insistThat(rule !== undefined, 'This request takes no body.');
  rule(body, index);
  return sent(body, rule === bulkBody);
}

function requestOf(method: string, target: string, body: string): ElasticRequest {
  const [path, ...queries] = target.split('?');
  const place = placeOf(path);
  const endpoint = ENDPOINTS.get(`${method} ${place.shape}`);
  insistThat(endpoint !== undefined, NOT_LISTED);
  insistPlace(place, endpoint);
  if (queries.length > 0) {
    insistParameters(queries.join('?'), endpoint.parameters);
  }
  return { method, target, body: bodyOf(body, endpoint, String(place.index)), isBulk: endpoint.body === bulkBody };
}

function asked(query: string): ElasticRequest {
  const [, method, target, body = ''] = /^([A-Za-z]+) (\/[!-~]*)(?:\r?\n(.*))?$/s.exec(query) ?? [];
  insistThat(target !== undefined, FORM);
  return requestOf(method.toUpperCase(), target, body);
}

/** The request in `query`, or the sentence for the agent that says why it is not sent. */
export function elasticRequestOf(query: string): ElasticAsked {
  try {
    return { request: asked(query.trimStart()) };
  } catch (error) {
    if (error instanceof Refused) {
      return { refusal: error.message };
    }
    throw error;
  }
}
