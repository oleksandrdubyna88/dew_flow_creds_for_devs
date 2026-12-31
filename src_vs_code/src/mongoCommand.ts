import { Code, DBRef, type Document, EJSON } from 'bson';

/**
 * What an agent may send to a MongoDB through a Remote Bridge (issue #519, step 2): one database command as JSON, and only a command of the list here. Pure.
 *
 * <p>A list of what is allowed, not of what is refused: a command that a later version adds stays out until somebody puts it here. Outside it are users and roles,
 * the server's own settings, other people's operations, sharding, replication and JavaScript that the server would run. The stored logins are in collections that a
 * reading command could reach, so a collection is named by plain text, never one of MongoDB's own (`system.…`, the oplog), and always in the entry's own database.</p>
 */

export type MongoCommand = { readonly command: Document } | { readonly refusal: string };

const EXAMPLE = '{"find": "users", "filter": {"age": {"$gt": 21}}, "limit": 10}';
const NOT_JSON = `Send one MongoDB database command as JSON (Extended JSON), not a line of mongosh. For example: ${EXAMPLE}.`;

/** Commands whose value is the name of a collection. */
const ON_COLLECTION: ReadonlySet<string> = new Set([
  'find', 'aggregate', 'count', 'distinct', 'insert', 'update', 'delete', 'findAndModify', 'create', 'drop', 'createIndexes', 'dropIndexes', 'listIndexes', 'collStats',
]);
/** Commands on the database, and `explain`, whose value is another command. */
const ON_DATABASE: ReadonlySet<string> = new Set(['ping', 'hello', 'buildInfo', 'dbStats', 'listCollections', 'explain']);

const STAGES: ReadonlySet<string> = new Set([
  '$addFields', '$bucket', '$bucketAuto', '$collStats', '$count', '$densify', '$facet', '$fill', '$geoNear', '$graphLookup', '$group', '$indexStats', '$limit', '$lookup', '$match',
  '$merge', '$out', '$project', '$redact', '$replaceRoot', '$replaceWith', '$sample', '$set', '$setWindowFields', '$skip', '$sort', '$sortByCount', '$unionWith', '$unset', '$unwind',
]);

/** Operators that hold JavaScript. The server's own (`$_internalJsEmit` and others that begin with `$_`) do too, and it takes them from any client. */
const SCRIPT = /^\$(?:where|function|accumulator|_.*)$/s;
/** Fields of the connection's own business: which database, whose session, which transaction. */
const NOT_THE_AGENTS: ReadonlySet<string> = new Set(['lsid', 'txnNumber', 'startTransaction', 'autocommit', 'apiVersion', 'apiStrict', 'apiDeprecationErrors']);
const MAX_NESTING = 100;

/** Ends the check with the sentence the agent reads. */
class NotAllowed extends Error {}

const refuse = (sentence: string): never => {
  throw new NotAllowed(sentence);
};

function insistThat(holds: boolean, sentence: string): void {
  if (!holds) {
    refuse(sentence);
  }
}

const isPlain = (value: unknown): value is Document => typeof value === 'object' && value !== null && Object.getPrototypeOf(value) === Object.prototype;
const quoted = (word: string): string => JSON.stringify(word.slice(0, 60));

/** Every name in the document, at any depth: no script, and no nesting that could not be read back. */
function insistNoScript(value: unknown, depth = 0): void {
  insistThat(depth <= MAX_NESTING, 'This command is nested too deeply.');
  insistThat(!(value instanceof Code), 'JavaScript cannot be sent to a MongoDB through a Remote Bridge.');
  for (const [key, inner] of partsOf(value)) {
    insistKey(key);
    insistNoScript(inner, depth + 1);
  }
}

/** `_bsontype` is how `bson` marks its own values: a plain document that carries it would be read as one of them. */
function insistKey(key: string): void {
  insistThat(!SCRIPT.test(key), `${quoted(key)} runs JavaScript or is the server's own, and cannot be used through a Remote Bridge.`);
  insistThat(key !== '_bsontype', 'A field cannot be named "_bsontype" here.');
}

function partsOf(value: unknown): [string, unknown][] {
  if (value instanceof DBRef) {
    return [['$id', value.oid], ['$db', value.db], ...Object.entries(value.fields)];
  }
  return Array.isArray(value) || isPlain(value) ? Object.entries(value) : [];
}

/** The name of a collection: text, and none of MongoDB's own. An id of a collection in place of its name would hide which one it is. */
function insistCollection(name: unknown): void {
  if (typeof name !== 'string' || name === '') {
    refuse('Name the collection by its name.');
  }
  if (/^(?:system\.|oplog\.|\$)/i.test(name as string)) {
    refuse(`${quoted(name as string)} is one of MongoDB's own collections and cannot be used through a Remote Bridge.`);
  }
}

/** A place in a stage that names a collection: its name, or a document with `coll`. */
function insistPlace(place: unknown): void {
  if (!isPlain(place)) {
    insistCollection(place);
    return;
  }
  if ('db' in place) {
    refuse('A command stays in the database of its entry: leave out "db".');
  }
  insistCollection(place.coll);
}

type StageRule = (body: unknown) => void;
const fieldOf = (body: unknown, field: string): unknown => (isPlain(body) ? body[field] : undefined);
const pipelineIn = (body: unknown): void => insistOptionalPipeline(fieldOf(body, 'pipeline'));

function insistOptionalPipeline(pipeline: unknown): void {
  if (pipeline !== undefined) {
    insistPipeline(pipeline);
  }
}

/** `from` may be left out by a `$lookup` that begins with `$documents`, which is not on the list. */
const lookup: StageRule = (body) => {
  insistPlace(fieldOf(body, 'from'));
  pipelineIn(body);
};

const unionWith: StageRule = (body) => {
  insistPlace(body);
  pipelineIn(body);
};

const merge: StageRule = (body) => {
  insistPlace(isPlain(body) ? body.into : body);
  const matched = fieldOf(body, 'whenMatched');
  insistOptionalPipeline(Array.isArray(matched) ? matched : undefined);
};

const facet: StageRule = (body) => partsOf(body).forEach(([, pipeline]) => insistPipeline(pipeline));

/** The stages that name a collection or hold stages of their own. */
const STAGE_RULES: ReadonlyMap<string, StageRule> = new Map([
  ['$lookup', lookup], ['$graphLookup', (body) => insistPlace(fieldOf(body, 'from'))], ['$unionWith', unionWith], ['$out', insistPlace], ['$merge', merge], ['$facet', facet],
]);

function insistStage(stage: unknown): void {
  const parts = isPlain(stage) ? Object.entries(stage) : [];
  insistThat(parts.length === 1, 'Each stage of a pipeline must be a document with one name.');
  const [name, body] = parts[0];
  insistThat(STAGES.has(name), `The stage ${quoted(name)} cannot be used through a Remote Bridge.`);
  STAGE_RULES.get(name)?.(body);
}

function insistPipeline(pipeline: unknown): void {
  if (!Array.isArray(pipeline)) {
    refuse('A pipeline must be a list of stages.');
  }
  (pipeline as unknown[]).forEach(insistStage);
}

/** `create` with `viewOn` makes a view: what it reads is named here and nowhere else. */
function insistCreate(command: Document): void {
  if (command.viewOn !== undefined) {
    insistCollection(command.viewOn);
  }
  insistOptionalPipeline(command.pipeline);
  insistNoStorage(command);
}

/** How the server's storage engine keeps a collection or an index is the administrator's business. */
function insistNoStorage(made: unknown): void {
  insistThat(['storageEngine', 'indexOptionDefaults'].every((field) => fieldOf(made, field) === undefined), 'Leave out "storageEngine" and "indexOptionDefaults".');
}

const createIndexes = ({ indexes }: Document): void => partsOf(indexes).forEach(([, index]) => insistNoStorage(index));

/** `hello` can also be asked about users of other databases and can begin a login. */
const insistAlone = (command: Document): void => insistThat(Object.keys(command).length === 1, 'Send "hello" with no other field.');

const COMMAND_RULES: ReadonlyMap<string, (command: Document) => void> = new Map([
  ['aggregate', (command: Document) => insistPipeline(command.pipeline)], ['create', insistCreate], ['createIndexes', createIndexes], ['hello', insistAlone], ['explain', (command: Document) => insistExplained(command.explain)],
]);

function insistFields(command: Document): void {
  const own = Object.keys(command).find((key) => key.startsWith('$') || NOT_THE_AGENTS.has(key));
  if (own !== undefined) {
    refuse(`Leave out ${quoted(own)}: the database is the one of the entry, and a command is sent on its own.`);
  }
}

function insistCommand(command: Document): void {
  insistFields(command);
  const name = String(Object.keys(command)[0]);
  insistThat(ON_COLLECTION.has(name) || ON_DATABASE.has(name), `The command ${quoted(name)} cannot be used through a Remote Bridge. These can: ${[...ON_COLLECTION, ...ON_DATABASE].join(', ')}.`);
  if (ON_COLLECTION.has(name)) {
    insistCollection(command[name]);
  }
  COMMAND_RULES.get(name)?.(command);
}

function insistExplained(inner: unknown): void {
  if (!isPlain(inner) || 'explain' in inner) {
    refuse('"explain" needs the command to explain, for example {"explain": {"find": "users"}}.');
  }
  insistCommand(inner as Document);
}

const STRINGS = /"(?:[^"\\]|\\.)*"(\s*:)?/g;
const count = (value: unknown): number => partsOf(value).reduce((sum, [, inner]) => sum + count(inner), Array.isArray(value) ? 0 : partsOf(value).length);

/** The person allows the text they read, so it must say what runs: JSON takes the last of two fields with one name, and a letter can be written as its number. */
function insistPlainText(query: string, value: unknown): void {
  const strings = [...query.matchAll(STRINGS)];
  insistThat(strings.filter(([, colon]) => colon !== undefined).length === count(value), 'A field stands twice in this command. Write each field once.');
  insistThat(!strings.some(([text]) => /^(?:[^\\]|\\[^u])*\\u00[2-7]/i.test(text)), 'Write letters and signs as they are, not as \\u and a number.');
}

const NUMBERS = /-?\d[\d.eE+-]*/g;

/** A number as its digits and the place of the last one, the same for every way to write it. */
function digitsOf(number: string): string {
  const [mantissa, power = '0'] = number.toLowerCase().split('e');
  const [whole, part = ''] = mantissa.split('.');
  const digits = `${whole}${part}`.replace(/^(-?)0+/, '$1');
  const kept = digits.replace(/0+$/, '');
  return /\d/.test(kept) ? `${kept}e${Number(power) - part.length + digits.length - kept.length}` : '0';
}

/** A number that JSON's own reader rounds would ask about, or change, another document than the agent named. */
function insistExactNumbers(query: string): void {
  const rounded = [...query.replace(STRINGS, '""').matchAll(NUMBERS)].map(([number]) => number).find((number) => digitsOf(number) !== digitsOf(String(Number(number))));
  insistThat(rounded === undefined, `${quoted(String(rounded))} would be rounded on the way. Write it as {"$numberLong": "…"} or {"$numberDecimal": "…"}.`);
}

/** `relaxed: false`: the types stay as the agent wrote them, a 64-bit number with all its digits. */
function parsed(query: string): Document {
  insistPlainText(query, JSON.parse(query));
  insistExactNumbers(query);
  const value: unknown = EJSON.parse(query, { relaxed: false });
  return isPlain(value) ? value : refuse(NOT_JSON);
}

/** The command in `query`, or the sentence for the agent that says why it is not sent. */
export function mongoCommandOf(query: string): MongoCommand {
  try {
    const command = parsed(query);
    insistNoScript(command);
    insistCommand(command);
    return { command };
  } catch (error) {
    return { refusal: error instanceof NotAllowed ? error.message : NOT_JSON };
  }
}
