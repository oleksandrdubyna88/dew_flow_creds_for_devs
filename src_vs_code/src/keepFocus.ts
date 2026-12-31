/**
 * `keepFocus` in the body of a terminal call and in its answer (#556). Pure: what the tab then does is `terminalFocus.ts`.
 */

/** The one sentence of a `keepFocus` that is not a boolean. */
const KEEP_FOCUS_SENTENCE = 'keepFocus must be true or false.';

/** `keepFocus` as the client sent it (any JSON); `undefined` is "not sent". */
function sentKeepFocus(body: unknown): unknown {
  return typeof body === 'object' && body !== null ? (body as { keepFocus?: unknown }).keepFocus : undefined;
}

/** Why the field of a terminal body is refused: it was sent and is not a boolean. */
export function keepFocusRefusal(body: unknown): string | undefined {
  const sent = sentKeepFocus(body);
  return sent === undefined || typeof sent === 'boolean' ? undefined : KEEP_FOCUS_SENTENCE;
}

/** What the connect is handed and the answer echoes: the field when it was asked for, and nothing for `false` or a call without it. */
export interface KeepFocus {
  readonly keepFocus?: true;
}

export function focusOf(body: unknown): KeepFocus {
  return sentKeepFocus(body) === true ? { keepFocus: true } : {};
}
