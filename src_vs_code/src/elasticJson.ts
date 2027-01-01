/** JSON as strict as its checks need it: what the person reads, what the checks see and what Elasticsearch takes from it are the same (issue #519, step 3). Pure. */

/** Ends a check with the sentence the agent reads. */
export class Refused extends Error {}

export function insistThat(holds: boolean, sentence: string): asserts holds {
  if (!holds) {
    throw new Refused(sentence);
  }
}

export type JsonObject = Readonly<Record<string, unknown>>;

export const isObject = (value: unknown): value is JsonObject => typeof value === 'object' && value !== null && !Array.isArray(value);

const MAX_NESTING = 100;

/** The names and values in an object or a list; a value in a list has the name of its list. */
function partsOf(value: unknown, listName: string): readonly (readonly [string, unknown])[] {
  if (Array.isArray(value)) {
    return value.map((inner: unknown) => [listName, inner] as const);
  }
  return isObject(value) ? Object.entries(value) : [];
}

/** Every value at any depth with the name it has, from the outside in. */
export function walk(value: unknown, visit: (name: string, value: unknown) => void, listName = '', depth = 0): void {
  insistThat(depth <= MAX_NESTING, 'This JSON is nested too deeply.');
  for (const [name, inner] of partsOf(value, listName)) {
    visit(name, inner);
    walk(inner, visit, name, depth + 1);
  }
}

function countNames(value: unknown): number {
  let names = isObject(value) ? Object.keys(value).length : 0;
  walk(value, (_, inner) => {
    names += isObject(inner) ? Object.keys(inner).length : 0;
  });
  return names;
}

const STRINGS = /"[^"\\]*(?:\\.[^"\\]*)*"(\s*:)?/g;
const ESCAPES = /\\(?:u.{4}|.)/g;
/** Signs that turn the order of what is shown around them, and half of a sign that no byte can carry. */
export const MISLEADING = /[\u202a-\u202e\u2066-\u2069]|\p{Surrogate}/u;

function parsed(text: string, example: string): unknown {
  try {
    return JSON.parse(text) as unknown;
  } catch {
    throw new Refused(`The body is not JSON, or has something after it. For example: ${example}.`);
  }
}

/** Elasticsearch would take comments too, and of two fields with one name either could count. */
export function jsonIn(text: string, example: string): JsonObject {
  const value = parsed(text, example);
  insistThat(isObject(value), `The body must be one JSON object. For example: ${example}.`);
  insistThat(!MISLEADING.test(text), 'The body holds a sign that changes how the text around it is shown, or half a sign. Write it as \\u and its number.');
  insistThat([...text.matchAll(STRINGS)].filter(([, colon]) => colon !== undefined).length === countNames(value), 'A field stands twice in one object of this body. Write each field once.');
  insistThat(!(text.match(ESCAPES) ?? []).some((escape) => /^\\u00[2-7]/.test(escape)), 'Write letters and signs as they are, not as \\u and a number.');
  return value;
}
