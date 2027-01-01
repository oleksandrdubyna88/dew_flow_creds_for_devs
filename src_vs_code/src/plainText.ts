/** What makes a text read differently from what it says, for the questions in which a person allows a query of an agent (issue #519). Pure. */

/** Signs that turn the order of what is shown around them, and half of a sign that no byte can carry. */
export const MISLEADING = /[\u202a-\u202e\u2066-\u2069]|\p{Surrogate}/u;

const ESCAPES = /\\(?:u.{4}|.)/g;

/** Whether a JSON text writes a letter, a digit or a common sign as its number, such as `\u0041`. */
export const hidesLetters = (json: string): boolean => (json.match(ESCAPES) ?? []).some((escape) => /^\\u00[2-7]/.test(escape));
